import { basename, isAbsolute } from 'node:path'
import { realpath, lstat, readFile } from 'node:fs/promises'
import { mediaKind } from './tool-routing.mjs'
import { randomUUID } from 'node:crypto'
import { transferMode } from './workspace.mjs'
import type { FileInfo } from './workspace.mjs'
import { activeCapture, isCapturePaused, onCaptureEvent } from './captures'

export type ItemRef = FileInfo & { path: string; modified: number; identity: string; capture?: string }
const deliveries = new Map<string, { target: string; items: ItemRef[]; expires: number }>()
export function ticket(target: string, items: ItemRef[]) {
  transferMode(target, items)
  const now = Date.now()
  for (const [key, d] of deliveries) if (d.expires < now || d.target === target) deliveries.delete(key)
  const id = randomUUID()
  deliveries.set(id, { target, items, expires: now + 180000 })
  return id
}
export function takeTicket(target: string, key: string) {
  const value = deliveries.get(key)
  if (!value || isCapturePaused() || value.target !== target || value.expires < Date.now())
    throw Error('交接已取消或过期。请回到选图篮或中转站重试。')
  deliveries.delete(key)
  return value.items
}
export function clearOnPause() {
  onCaptureEvent(() => {
    if (isCapturePaused()) deliveries.clear()
  })
}
export function mime(name: string) {
  return (
    (
      {
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
        gif: 'image/gif',
        avif: 'image/avif',
        bmp: 'image/bmp',
        pdf: 'application/pdf',
      } as Record<string, string>
    )[name.split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream'
  )
}

export async function reference(file: string, capture?: string): Promise<ItemRef> {
  try {
    if (typeof file !== 'string' || !isAbsolute(file) || file.includes('\0')) throw Error()
    const info = await lstat(file)
    if (!info.isFile()) throw Error()
    const path = await realpath(file)
    return {
      path,
      id: randomUUID(),
      name: basename(path),
      size: info.size,
      modified: info.mtimeMs,
      identity: info.dev + '-' + info.ino + '-' + info.ctimeMs,
      kind: mediaKind(path),
      capture,
    }
  } catch {
    throw Error('只能放入可读的普通文件，请先移除文件夹、快捷引用或失效项。')
  }
}
export async function checkedPath(item: ItemRef) {
  const fresh = await reference(item.capture ? activeCapture(item.capture) : item.path)
  if (
    fresh.path !== item.path ||
    fresh.size !== item.size ||
    fresh.modified !== item.modified ||
    fresh.identity !== item.identity
  )
    throw Error('文件已更改或移除，请重新添加。')
  return item.path
}
export async function bytesFor(item: ItemRef) {
  const data = await readFile(await checkedPath(item)).catch(() => {
    throw Error('文件被锁定或无法读取。')
  })
  if (isCapturePaused() || data.length !== item.size) throw Error('传递已暂停或文件已更改。')
  return {
    bytes: new Uint8Array(data.buffer, data.byteOffset, data.length),
    name: item.name,
    type: mime(item.name),
  }
}
