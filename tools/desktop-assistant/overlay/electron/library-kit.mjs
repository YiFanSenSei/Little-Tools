import { readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export function makeBasket({ records, copy, notify, shortcut }) {
  let ids = [],
    cursor = 0,
    active = false,
    working = false,
    serial = 0,
    message = ''
  const current = () =>
    new Set(
      records()
        .filter(item => !item.deletedAt)
        .map(item => item.id)
    )
  const stop = () => {
    if (active) shortcut(false)
    active = false
  }
  const state = () => ({ ids: [...ids], cursor, active, working, message })
  function prune() {
    const allowed = current()
    if (ids.some(id => !allowed.has(id))) set(ids.filter(id => allowed.has(id)))
  }
  function set(next) {
    const allowed = current()
    if (
      !Array.isArray(next) ||
      next.length > 48 ||
      new Set(next).size !== next.length ||
      next.some(id => typeof id !== 'string' || !allowed.has(id))
    )
      throw new Error('只能选择图库中的图片，最多 48 张。')
    serial++
    stop()
    ids = [...next]
    cursor = 0
    message = ''
    notify()
    return state()
  }
  async function advance(start = false) {
    prune()
    if (working || !ids.length) return state()
    if (start) {
      stop()
      cursor = 0
      active =
        ids.length > 1 &&
        shortcut(true, () => {
          void advance()
        })
    }
    if (cursor >= ids.length) cursor = 0
    const request = serial
    working = true
    try {
      await copy(ids[cursor])
      if (request === serial) {
        cursor++
        if (cursor === ids.length) stop()
        message =
          '已复制 ' +
          cursor +
          '/' +
          ids.length +
          '，Ctrl + V 粘贴。' +
          (active
            ? '按 Ctrl + Shift + J 复制下一张。'
            : cursor === ids.length
              ? '已到最后一张。'
              : '可点「下一张」，快捷键未启用。')
      }
    } catch {
      stop()
      if (request === serial) message = '未能复制，请检查原图和剪贴板。'
    } finally {
      working = false
      notify()
    }
    return state()
  }
  return {
    state,
    set,
    prune,
    advance,
    stop() {
      serial++
      stop()
      message = '已结束连续复制。'
      notify()
    },
  }
}

export function normalizeLabels(input) {
  const clean = s =>
    typeof s === 'string'
      ? s
          .trim()
          .replace(/[\u0000-\u001f]/g, '')
          .slice(0, 32)
      : ''
  return {
    folder: clean(input?.folder),
    tags: [...new Set((Array.isArray(input?.tags) ? input.tags : []).map(clean).filter(Boolean))].slice(
      0,
      12
    ),
  }
}

const compact = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, '')
export function makeTextIndex(root, { records, recognize, paused, notify }) {
  const file = join(root, 'search-text.json')
  let map = new Map(),
    queue = Promise.resolve(),
    generation = 0
  let controller
  let running = false,
    total = 0,
    done = 0,
    failed = 0,
    message = ''
  const active = () =>
    new Set(
      records()
        .filter(r => !r.deletedAt)
        .map(r => r.id)
    )
  const status = () => ({ running, total, done, failed, count: map.size, message })
  async function load() {
    try {
      const json = JSON.parse(await readFile(file, 'utf8'))
      if (!Array.isArray(json)) throw Error()
      for (const [id, body] of json)
        if (typeof id === 'string' && typeof body === 'string') map.set(id, compact(body.slice(0, 100000)))
    } catch (e) {
      if (e.code !== 'ENOENT') {
        map.clear()
        message = '无法读取文字索引，请清除后重建。'
      }
    }
    try {
      await prune()
      await unlink(file + '.tmp').catch(e => {
        if (e.code !== 'ENOENT') throw e
      })
    } catch {
      message = '旧文字索引未能清理，请检查磁盘权限并清空索引。'
    }
  }
  function save() {
    const action = queue.then(async () => {
      if (!map.size) {
        for (const name of [file, file + '.tmp'])
          await unlink(name).catch(e => {
            if (e.code !== 'ENOENT') throw e
          })
        return
      }
      await writeFile(file + '.tmp', JSON.stringify([...map]), 'utf8')
      await rename(file + '.tmp', file)
    })
    queue = action.catch(() => {})
    return action
  }
  async function prune() {
    const allowed = active()
    let dirty = false
    for (const id of map.keys())
      if (!allowed.has(id)) {
        map.delete(id)
        dirty = true
      }
    if (dirty) await save()
  }
  async function build(ids) {
    if (running || paused()) throw new Error('任务进行中或已隐私暂停。')
    const allowed = active()
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !allowed.has(id)))
      throw new Error('请先选择要识别的原图。')
    const batch = [...new Set(ids)]
    const request = ++generation
    controller = new AbortController()
    running = true
    total = batch.length
    done = failed = 0
    message = ''
    notify()
    try {
      for (const id of batch) {
        if (generation !== request || paused()) break
        try {
          const value = await recognize(id, controller.signal)
          if (generation !== request || paused()) break
          if (active().has(id)) map.set(id, compact(value.text.slice(0, 100000)))
        } catch {
          if (generation !== request || paused()) break
          failed++
        }
        done++
        if (done % 10 === 0) await save()
        notify()
      }
      if (generation !== request) {
        await save()
      } else {
        await save()
        message =
          (done < total ? '索引已暂停' : '索引完成') +
          '，成功 ' +
          (done - failed) +
          ' 张，失败 ' +
          failed +
          ' 张。'
      }
    } catch {
      message = '索引写入失败，请检查磁盘空间。'
    } finally {
      controller = undefined
      running = false
      notify()
    }
  }
  return {
    load,
    prune,
    status,
    build,
    stop() {
      generation++
      controller?.abort()
      if (running) {
        message = '已停止识别。'
        notify()
      }
    },
    async clear() {
      generation++
      controller?.abort()
      map.clear()
      await save()
      message = '已清除本机文字索引。'
      notify()
    },
    search(term) {
      const query = compact(String(term).slice(0, 300))
      if (!query) return []
      const allowed = active()
      return [...map.keys()].filter(id => allowed.has(id) && map.get(id).includes(query))
    },
  }
}
