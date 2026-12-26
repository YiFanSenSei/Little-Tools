import { readFile, writeFile, rename, unlink, mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash, randomUUID } from 'node:crypto'
import packs from './language-files.json' with { type: 'json' }

export const languages = Object.keys(packs)
export function languageSize(id) {
  return pack(id).reduce((n, f) => n + f.size, 0)
}
function pack(id) {
  if (!languages.includes(id)) throw Error('没有此语言包。')
  return packs[id]
}
const directory = (root, id) => join(root, 'translation-v1', id)
async function valid(dir, f) {
  try {
    const path = join(dir, f.filename)
    if ((await stat(path)).size !== f.size) return
    const data = await readFile(path)
    if (createHash('sha256').update(data).digest('hex') === f.hash) return data
  } catch {
    /* Missing or incomplete files are left intact until a verified replacement exists. */
  }
}
export async function checkLanguages(root) {
  const result = {}
  for (const id of languages) {
    const files = pack(id),
      ready = await Promise.all(
        files.map(f =>
          stat(join(directory(root, id), f.filename)).then(
            x => x.size === f.size,
            () => false
          )
        )
      )
    result[id] = { size: languageSize(id), ready: ready.every(Boolean) }
  }
  return result
}
const chunkSize = 2 * 1024 * 1024
function pieces(f) {
  return Array.from({ length: Math.ceil(f.size / chunkSize) }, (_, i) => ({
    name: f.hash + '-' + i + '.partial',
    lo: i * chunkSize,
    hi: Math.min(f.size, (i + 1) * chunkSize) - 1,
  }))
}
async function clearPieces(dir, f) {
  await Promise.all(pieces(f).map(p => unlink(join(dir, p.name)).catch(() => {})))
}
// Some CDNs return HTTP 406 for Chromium range requests, while other networks
// only allow downloads through Chromium's system proxy. Never mix incomplete
// responses. Only accept an exact range, or the entire file for tiny models.
export async function fetchPart(url, lo, hi, size, signal, transports) {
  let failure
  for (const transport of transports) {
    signal.throwIfAborted()
    const firstByte = new AbortController()
    const timeout = setTimeout(() => firstByte.abort(), 20000)
    const attempt = AbortSignal.any([signal, firstByte.signal])
    try {
      const response = await transport(url, {
        signal: attempt,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        headers: { Range: 'bytes=' + lo + '-' + hi },
      })
      const range =
        response.status === 206 &&
        response.headers.get('content-range') === 'bytes ' + lo + '-' + hi + '/' + size
      if (response.body && (range || (response.status === 200 && lo === 0 && hi + 1 === size)))
        return response
      await response.body?.cancel().catch(() => {})
      failure = Error('下载站点未返回所需分片（HTTP ' + response.status + '），请检查网络后重试。')
    } catch (e) {
      signal.throwIfAborted()
      failure = e
    } finally {
      clearTimeout(timeout)
    }
  }
  throw failure || Error('没有可用的下载方式。')
}
export async function installLanguage(
  root,
  id,
  { signal, progress = () => {}, fetchFile = globalThis.fetch, fallbackFetch } = {}
) {
  const transports = fallbackFetch ? [fetchFile, fallbackFetch] : [fetchFile]
  const files = pack(id),
    total = languageSize(id),
    dir = directory(root, id)
  await mkdir(dir, { recursive: true })
  let done = 0
  progress(0, total)
  for (const f of [...files].sort((a, b) => a.size - b.size)) {
    signal?.throwIfAborted()
    if (!(await valid(dir, f))) {
      const dest = join(dir, f.filename),
        tmp = dest + '.' + randomUUID() + '.part'
      const url = 'https://firefox-settings-attachments.cdn.mozilla.net/' + f.location
      const todo = pieces(f),
        chunks = Array(todo.length),
        loaded = Array(todo.length).fill(0)
      let cursor = 0,
        last = -1
      const report = (index, count) => {
        loaded[index] = count
        const current = done + loaded.reduce((a, b) => a + b, 0),
          stage = Math.floor((1000 * current) / total)
        if (stage !== last) {
          last = stage
          progress(current, total)
        }
      }
      const abort = new AbortController()
      async function piece(i) {
        const { name, lo, hi } = todo[i],
          size = hi - lo + 1,
          path = join(dir, name)
        if (
          await stat(path).then(
            s => s.isFile() && s.size === size,
            () => false
          )
        ) {
          chunks[i] = await readFile(path)
          report(i, size)
          return
        }
        for (let round = 0; round < 3; round++) {
          const attempt = AbortSignal.any([abort.signal, signal || abort.signal, AbortSignal.timeout(240000)])
          try {
            const response = await fetchPart(url, lo, hi, f.size, attempt, transports)
            const parts = []
            let length = 0
            for await (const part of response.body) {
              attempt.throwIfAborted()
              length += part.byteLength
              if (length > size) throw Error('分片大小异常。')
              parts.push(part)
              report(i, length)
            }
            if (length !== size) throw Error('分片下载不完整。')
            chunks[i] = Buffer.concat(parts)
            await unlink(path).catch(() => {})
            await writeFile(path, chunks[i], { flag: 'wx' })
            return
          } catch (e) {
            if (round === 2 || abort.signal.aborted || signal?.aborted) throw e
            report(i, 0)
            await delay((round + 1) * 850, undefined, {
              signal: AbortSignal.any([abort.signal, signal || abort.signal]),
            })
          }
        }
      }
      const work = async () => {
        while (cursor < todo.length) {
          signal?.throwIfAborted()
          abort.signal.throwIfAborted()
          await piece(cursor++)
        }
      }
      const tasks = Array.from({ length: Math.min(4, todo.length) }, work)
      try {
        await Promise.all(tasks)
      } catch (e) {
        abort.abort()
        await Promise.allSettled(tasks)
        throw e
      }
      signal?.throwIfAborted()
      const bytes = Buffer.concat(chunks)
      if (bytes.length !== f.size || createHash('sha256').update(bytes).digest('hex') !== f.hash) {
        await clearPieces(dir, f)
        throw Error('模型校验失败，问题分片已清理。请重试。')
      }
      try {
        await writeFile(tmp, bytes, { flag: 'wx' })
        await rename(tmp, dest)
      } catch {
        await unlink(tmp).catch(() => {})
        throw Error('无法写入语言包，请检查权限和剩余空间。')
      }
      await clearPieces(dir, f)
    }
    done += f.size
    progress(done, total)
  }
}
export async function loadLanguage(root, id) {
  const files = pack(id),
    buffers = {}
  for (const f of files) {
    const data = await valid(directory(root, id), f)
    if (!data) throw Error('语言包缺失或已损坏，点击「安装或修复」后重试。')
    buffers[f.fileType] = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  }
  return {
    model: buffers.model,
    shortlist: buffers.lex,
    vocabs: buffers.vocab ? [buffers.vocab] : [buffers.srcvocab, buffers.trgvocab],
    config: {},
  }
}
export async function removeLanguage(root, id) {
  for (const f of pack(id)) {
    await clearPieces(directory(root, id), f)
    await unlink(join(directory(root, id), f.filename)).catch(e => {
      if (e.code !== 'ENOENT') throw Error('无法移除语言文件。')
    })
  }
}
