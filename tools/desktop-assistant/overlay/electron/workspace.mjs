import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'

export * from './tool-routing.mjs'
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const cleanTitle = raw =>
  typeof raw === 'string'
    ? raw
        .replace(/[\x00-\x1f]/g, ' ')
        .trim()
        .slice(0, 40)
    : ''
export function checkSelection(ids, available, max = 48) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > max ||
    new Set(ids).size !== ids.length ||
    ids.some(id => typeof id !== 'string' || !uuid.test(id) || !available.has(id))
  )
    throw Error('所选项目无效或已移除，请重新选择。')
  return ids.slice()
}
export async function atomicJSON(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, JSON.stringify(data), { flag: 'wx' })
    await rename(tmp, file)
  } catch {
    await unlink(tmp).catch(() => {})
    throw Error('本机记录写入失败，原文件保留。请检查磁盘和权限。')
  }
}

// Groups are ordered references. Neither OCR text nor thumbnails are persisted in this file.
export function captureGroups(root, available) {
  const path = join(root, 'capture-groups.json')
  let tail = Promise.resolve()
  async function read() {
    try {
      const entries = JSON.parse(await readFile(path, 'utf8'))
      if (
        !Array.isArray(entries) ||
        entries.length > 200 ||
        entries.some(
          g =>
            !g ||
            !uuid.test(g.key) ||
            !cleanTitle(g.title) ||
            !Number.isFinite(g.time) ||
            !Array.isArray(g.ids) ||
            !g.ids.length ||
            g.ids.length > 48 ||
            new Set(g.ids).size !== g.ids.length ||
            g.ids.some(id => typeof id !== 'string' || !uuid.test(id))
        )
      )
        throw Error()
      return entries
    } catch (e) {
      if (e.code === 'ENOENT') return []
      throw Error('工作组文件暂时无法读取，已保留原件。')
    }
  }
  return function run(action, input = {}) {
    const work = tail.then(async () => {
      const rows = await read(),
        active = available()
      if (action !== 'list') {
        const i = rows.findIndex(g => g.key === input.key)
        if (action !== 'save' && i < 0) throw Error('找不到这组截图。')
        if (action === 'delete') rows.splice(i, 1)
        else if (action === 'save' || action === 'rename' || action === 'replace') {
          if (action === 'save' && rows.length >= 200) throw Error('已有 200 组，请先移除不用的工作组。')
          const title = cleanTitle(action === 'replace' ? rows[i].title : input.title)
          if (!title || rows.some((r, j) => r.title === title && (action === 'save' || i !== j)))
            throw Error('请使用不同的工作组名称。')
          const ids = action === 'rename' ? rows[i].ids : checkSelection(input.ids, active)
          if (action === 'save') rows.unshift({ key: randomUUID(), title, ids, time: Date.now() })
          else rows.unshift({ ...rows.splice(i, 1)[0], title, ids, time: Date.now() })
        } else throw Error('未知的工作组操作。')
        await atomicJSON(path, rows)
      }
      return rows.map(g => ({
        ...g,
        ids: g.ids.filter(id => active.has(id)),
        missing: g.ids.flatMap((id, i) => (active.has(id) ? [] : [i + 1])),
      }))
    })
    tail = work.catch(() => {})
    return work
  }
}
