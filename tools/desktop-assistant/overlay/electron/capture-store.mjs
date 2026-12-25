import { mkdir, readFile, writeFile, rename, copyFile, unlink, readdir, appendFile, stat, realpath, open } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const imageId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const invalidIndex = () => new Error('截图索引格式无效，原图已保留。')
const digest = data => createHash('sha256').update(data).digest('hex')
const checkpointInterval = 128
const MB = 1024 ** 2
const backupWarning = '主索引已保存，备份更新失败。请检查本机磁盘空间和目录权限。'
const baseName = backup => backup ? 'index.backup' : 'index'
const validId = id => typeof id === 'string' && imageId.test(id)

function validateRecord(record, legacy = false) {
  if (!record || !validId(record.id) || !Number.isSafeInteger(record.bytes) || record.bytes < 0 ||
      !Number.isFinite(record.timestamp) || typeof record.title !== 'string' ||
      (legacy && typeof record.thumbnail !== 'string') ||
      (record.folder!==undefined && typeof record.folder!=='string') ||
      (record.tags!==undefined && (!Array.isArray(record.tags)||!record.tags.every(t=>typeof t==='string'))) ||
      (record.hash !== undefined && !/^[a-f0-9]{64}$/.test(record.hash))) throw invalidIndex()
  return record
}

export function validateSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidIndex()
  const safe = {}
  for (const name of ['enabled', 'textEnabled', 'quickKey']) {
    if (!(name in value)) continue
    if (typeof value[name] !== 'boolean') throw invalidIndex()
    safe[name] = value[name]
  }
  for (const [name, min, max] of [['quotaMB', 128, 102400], ['retentionDays', 0, 3650], ['pausedUntil', -1, 8640000000000000]]) {
    if (!(name in value)) continue
    if (!Number.isSafeInteger(value[name]) || value[name] < min || value[name] > max) throw invalidIndex()
    safe[name] = value[name]
  }
  return safe
}

export function privacyPaused(settings) {
  // Expiry is applied explicitly, after the new clipboard baseline is established.
  return !!settings.pausedUntil
}

async function maybeRead(file) {
  try { return await readFile(file, 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

async function readIndex(root, backup) {
  const base = join(root, baseName(backup))
  const raw = await maybeRead(base + '.json')
  if (raw === null) return null
  const data = JSON.parse(raw)
  if (!Array.isArray(data?.records) || (data.version !== undefined && data.version !== 2)) throw invalidIndex()
  const legacy = !data.version
  if (!legacy && data.checksum !== undefined) {
    const { checksum, ...payload } = data
    if (checksum !== digest(JSON.stringify(payload))) throw invalidIndex()
  }
  const records = new Map()
  for (const record of data.records) {
    validateRecord(record, legacy)
    if (records.has(record.id)) throw invalidIndex()
    records.set(record.id, record)
  }
  let settings = validateSettings(data.settings === undefined ? {} : data.settings)
  const start = legacy ? 0 : data.sequence
  if (!Number.isSafeInteger(start) || start < 0) throw invalidIndex()
  let sequence = start
  const order = []
  if (!legacy) {
    const journal = await maybeRead(base + '.jsonl')
    // Each transaction is one complete checksummed line. The snapshot is committed
    // before log truncation, so an interrupted checkpoint can safely replay the tail.
    if (journal === null) throw invalidIndex()
    if (journal && !journal.endsWith('\n')) throw invalidIndex()
    for (const line of journal.split('\n')) {
      if (!line) continue
      const [checksum, json] = JSON.parse(line)
      if (typeof json !== 'string' || checksum !== digest(json)) throw invalidIndex()
      const tx = JSON.parse(json)
      if (tx.sequence <= start) continue
      if (tx.sequence !== sequence + 1) throw invalidIndex()
      if (tx.settings) settings = validateSettings(tx.settings)
      for (const record of tx.put || []) {
        validateRecord(record)
        if (!records.has(record.id)) order.push(record.id)
        records.set(record.id, record)
      }
      for (const id of tx.remove || []) {
        if (!validId(id)) throw invalidIndex()
        records.delete(id)
      }
      sequence++
    }
  }
  const ids = [...order.reverse(), ...data.records.map(record => record.id)]
  return { records: ids.filter(id => records.has(id)).map(id => records.get(id)), settings, legacy, sequence, start }
}

async function replaceFile(file, content) {
  const temp = file + '.tmp'
  try {
    await writeFile(temp, content)
    await rename(temp, file)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}


export class CaptureStore {
  constructor(root, maxBytes = 2 * 1024 ** 3) {
    this.root = root
    this.defaultQuota = maxBytes
    this.records = []
    this.settings = { enabled: true, textEnabled: false }
    this.queue = Promise.resolve()
    this.warning = null
    this.sequence = 0
    this.checkpoint = -1
    this.mirrorDirty = false
    this.writeBlocked = false
  }

  get maxBytes() { return this.settings.quotaMB ? this.settings.quotaMB * MB : this.defaultQuota }
  get enabled() { return this.settings.enabled && !privacyPaused(this.settings) }
  imagePath(id) {
    if (!validId(id) || !this.records.some(record => record.id === id)) throw new Error('截图不存在')
    return join(this.root, 'images', id + '.png')
  }

  async load() {
    const images = join(this.root, 'images')
    await mkdir(images, { recursive: true })
    await mkdir(join(this.root, 'thumbnails'), { recursive: true })
    let data, primaryError, recovered = false
    try { data = await readIndex(this.root, false) }
    catch (error) { if (error.code) throw error; primaryError = error }
    // Losing an entire final line produces a syntactically valid but older log.
    // Read BOTH copies before choosing a recovery source or rewriting the mirror.
    const other = data ? await readIndex(this.root, true).catch(() => null) : await readIndex(this.root, true)
    if (other && (!data || other.sequence > data.sequence || (data.legacy && !other.legacy))) {
      recovered = true
      data = other
      data.settings = { enabled: false, textEnabled: false, ...(data.settings.quotaMB ? { quotaMB: data.settings.quotaMB } : {}) }
    } else if (data && other && !data.legacy && !other.legacy && data.sequence === other.sequence &&
        (!isDeepStrictEqual(data.records, other.records) || !isDeepStrictEqual(data.settings, other.settings))) {
      throw new Error('两个截图索引的进度相同但内容不一致。已停止收集并保留两份文件，请先备份数据目录。')
    } else if (!data && (primaryError || (await readdir(images)).some(file => file.endsWith('.png')) ||
               (await readdir(this.root)).some(name => name.endsWith('.jsonl')))) {
      throw new Error('未找到可用的截图索引或备份，原图仍在本机 images 目录。请备份原图后恢复索引。')
    }
    if (data) {
      this.settings = { ...this.settings, ...data.settings }
      this.sequence = data.sequence
      this.checkpoint = data.start
      if (data.legacy) {
        // Leave both old indexes intact until all thumbnails have been copied.
        for (const record of data.records) {
          await replaceFile(join(this.root, 'thumbnails', record.id + '.txt'), record.thumbnail)
          delete record.thumbnail
        }
      }
      this.records = data.records
      if (data.legacy || recovered) {
        if (recovered) this.sequence++
        await this.snapshot(false)
        await this.mirror()
        if (recovered) this.warning = '已从备份恢复截图索引。图片收集和文字历史已暂停，请核对后按需开启。' + (this.warning || '')
      } else {
        // A previous run could have crashed between the primary and mirror writes.
        if (!other || other.sequence !== this.sequence || other.legacy) await this.mirror()
      }
    }
    return this.state()
  }

  state() {
    return {
      records: this.records.map(({ hash, ...record }) => record),
      settings: { ...this.settings },
      bytes: this.records.reduce((total, record) => total + record.bytes, 0),
      trashBytes: this.records.reduce((total, record) => total + (record.deletedAt ? record.bytes : 0), 0),
      maxBytes: this.maxBytes,
      warning: this.warning
    }
  }

  async thumbnails(ids, regenerate) {
    if (!Array.isArray(ids) || ids.length > 48 || !ids.every(validId)) throw new Error('无效的预览请求')
    const known = new Set(this.records.map(record => record.id))
    const result = {}
    await Promise.all([...new Set(ids)].filter(id => known.has(id)).map(async id => {
      const file = join(this.root, 'thumbnails', id + '.txt')
      try { result[id] = await readFile(file, 'utf8') }
      catch { result[id] = '' }
      if (!result[id] && regenerate) {
        // Serialize missing previews with permanent deletion, never recreating a deleted file.
        await this.run(async () => {
          if (!this.records.some(record => record.id === id)) return
          try {
            const preview = regenerate(await readFile(this.imagePath(id)))
            if (!preview) return
            result[id] = preview
            await replaceFile(file, preview)
          } catch { /* A missing original still shows the normal preview error. */ }
        })
      }
    }))
    return result
  }

  async usage() {
    const size = async folder => {
      let total = 0
      const dir = join(this.root, folder)
      const files = (await readdir(dir, { withFileTypes: true })).filter(f => f.isFile() && (folder || f.name.startsWith('index.')))
      for (let i = 0; i < files.length; i += 32) {
        await Promise.all(files.slice(i, i + 32).map(async f => { const info = await stat(join(dir, f.name)).catch(() => null); total += info?.size || 0 }))
      }
      return total
    }
    const [images, thumbnails, indexes] = await Promise.all(['images', 'thumbnails', ''].map(size))
    return { images, thumbnails, indexes, total: images + thumbnails + indexes }
  }

  recent(limit=6) {
    const records = []
    let total = 0
    for (const record of this.records) {
      if (record.deletedAt) continue
      total++
      if (records.length < limit) records.push({ ...record })
    }
    return { records, total }
  }

  run(action) {
    const operation = this.queue.then(action)
    this.queue = operation.catch(() => {})
    return operation
  }


  async snapshot(backup) {
    const base = join(this.root, baseName(backup))
    const snapshot = { version: 2, sequence: this.sequence, records: this.records, settings: this.settings }
    const contents = JSON.stringify({ ...snapshot, checksum: digest(JSON.stringify(snapshot)) })
    // Create the log before the first snapshot. For compaction keep the old log
    // available until the new snapshot is in place.
    await appendFile(base + '.jsonl', '')
    await replaceFile(base + '.json', contents)
    if (!backup) this.checkpoint = this.sequence
    await replaceFile(base + '.jsonl', '').catch(() => {})
  }

  async mirror(line) {
    try {
      if (line && !this.mirrorDirty) await appendFile(join(this.root, 'index.backup.jsonl'), line)
      else await this.snapshot(true)
      this.mirrorDirty = false
      if (this.warning === backupWarning) this.warning = null
    } catch {
      this.mirrorDirty = true
      this.warning = backupWarning
    }
  }

  async persist(delta, force = false) {
    if (this.writeBlocked) throw new Error('索引写入中断，请重新启动以恢复备份。')
    this.sequence++
    let line
    try {
      if (force || this.checkpoint < 0 || this.sequence - this.checkpoint >= checkpointInterval) {
        await this.snapshot(false)
      } else {
        const json = JSON.stringify({ sequence: this.sequence, ...delta })
        line = JSON.stringify([digest(json), json]) + '\n'
        await appendFile(join(this.root, 'index.jsonl'), line)
      }
    } catch (error) {
      this.sequence--
      // Never append anything after a possible short write to the primary log.
      this.writeBlocked = true
      this.warning = '索引无法保存，已在本次运行中暂停图片和文字收集。请检查磁盘空间和权限，重新启动后核对设置。'
      this.settings = { ...this.settings, enabled: false, textEnabled: false }
      throw error
    }
    await this.mirror(line)
  }

  add(png, thumbnail, size, label = '截图') {
    return this.run(async () => {
      if (this.writeBlocked) throw new Error(this.warning)
      if (!Buffer.isBuffer(png) || png.length < 8 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        throw new Error('不是有效的 PNG 图片')
      }
      const used = this.records.reduce((total, record) => total + record.bytes, 0)
      if (used + png.length > this.maxBytes) throw new Error('截图库已达到容量上限，请调整额度或导出并清理回收站后继续。')
      const id = randomUUID(), timestamp = Date.now()
      const target = join(this.root, 'images', id + '.png')
      await replaceFile(target, png)
      // A preview is a cache. Keep the original indexed even if the preview cannot be saved.
      await replaceFile(join(this.root, 'thumbnails', id + '.txt'), thumbnail).catch(() => {})
      const record = {
        id, timestamp, title: label + ' ' + new Date(timestamp).toLocaleString('zh-CN', { hour12: false }),
        hash: digest(png), width: size.width, height: size.height, bytes: png.length, favorite: false, deletedAt: null
      }
      const previous = this.records
      this.records = [record, ...previous]
      try {
        await this.persist({ put: [record] })
      } catch {
        this.records = previous
        throw new Error('图片已写入但索引保存失败，请检查磁盘空间。原图已保留在 images 目录。')
      }
      return record
    })
  }

  update(ids, patch) {
    return this.run(async () => {
      if (!Array.isArray(ids) || ids.length > 10000) throw new Error('无效的截图选择')
      const selected = new Set(ids), previous = this.records
      this.records = this.records.map(record => selected.has(record.id) ? { ...record, ...patch, ...(record.deletedAt && patch.deletedAt === null ? { restoredAt: Date.now() } : {}), id: record.id } : record)
      try { await this.persist({ put: this.records.filter(record => selected.has(record.id)) }) } catch (error) { this.records = previous; throw error }
      return this.state()
    })
  }

  configure(patch) {
    return this.run(async () => {
      const previous = this.settings
      this.settings = { ...previous, ...validateSettings(patch) }
      try { await this.persist({ settings: this.settings }) }
      catch (error) {
        this.settings = this.writeBlocked ? { ...previous, enabled: false, textEnabled: false } : previous
        if (this.writeBlocked) throw new Error(this.warning)
        throw error
      }
      return this.state()
    })
  }

  // Retention is opt-in. A restored record gets a new grace period.
  expire(now = Date.now()) {
    return this.run(async () => {
      const days = this.settings.retentionDays
      if (!days || privacyPaused(this.settings)) return 0
      const cutoff = now - days * 86400000
      const previous = this.records, put = []
      this.records = previous.map(record => {
        if (record.deletedAt || record.favorite || Math.max(record.timestamp, record.restoredAt || 0) >= cutoff) return record
        const changed = { ...record, deletedAt: now }
        put.push(changed)
        return changed
      })
      if (put.length) {
        try { await this.persist({ put }) } catch (error) { this.records = previous; throw error }
      }
      return put.length
    })
  }

  async duplicates() {
    await this.queue
    const groups = new Map(), missing = []
    // Files may have been edited or removed outside the app. Use actual sizes
    // to skip unique files, then stream the remaining candidates one at a time.
    const sizes = new Map()
    const active = this.records.filter(record => !record.deletedAt)
    for (let i = 0; i < active.length; i += 24) {
      const batch = active.slice(i, i + 24)
      const stats = await Promise.all(batch.map(({id}) => stat(join(this.root, 'images', id + '.png')).catch(() => null)))
      for (const [index, {id}] of batch.entries()) {
        const info = stats[index]
        if (!info?.isFile()) { missing.push(id); continue }
        if (!sizes.has(info.size)) sizes.set(info.size, [])
        sizes.get(info.size).push(id)
      }
    }
    for (const ids of sizes.values()) {
      if (ids.length < 2) continue
      for (const id of ids) {
        const hasher = createHash('sha256')
        try {
          for await (const chunk of createReadStream(join(this.root, 'images', id + '.png'))) hasher.update(chunk)
        } catch { missing.push(id); continue }
        const hash = hasher.digest('hex')
        if (!groups.has(hash)) groups.set(hash, [])
        groups.get(hash).push(id)
      }
    }
    return { groups: [...groups.values()].filter(ids => ids.length > 1), missing }
  }

  async image(id) {
    await this.queue
    if (!this.records.some(record => record.id === id)) throw new Error('截图不存在')
    try {
      return await readFile(join(this.root, 'images', id + '.png'))
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('原图文件缺失，请检查数据目录中的 images 文件夹。')
      throw error
    }
  }

  async export(ids, parent) {
    await this.queue
    const selected = new Set(ids)
    const records = this.records.filter(record => selected.has(record.id) && !record.deletedAt)
    if (!records.length) throw new Error('请先选择截图')
    const destination = join(parent, 'Screenshots-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6))
    await mkdir(destination)
    let count = 0
    try {
      for (const record of records.reverse()) {
        const name = String(++count).padStart(3, '0') + '-' + record.id + '.png'
        await copyFile(join(this.root, 'images', record.id + '.png'), join(destination, name), constants.COPYFILE_EXCL)
      }
    } catch {
      throw new Error('导出未完成，已导出的文件仍在所选目录的新文件夹中，请检查空间和权限后重试。')
    }
    return { count, destination }
  }

  exportLegacy(parent, regenerate) {
    return this.run(async () => {
      const entries = this.records.filter(record => !record.deletedAt)
      if (!entries.length) throw new Error('没有可以导出的截图。')
      const destination = await realpath(parent)
      const rel = relative(await realpath(this.root), destination)
      if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
        throw new Error('请在当前截图库之外选择文件夹。')
      }
      const name = 'DesktopCapture-0.6-' + randomUUID().slice(0, 10)
      const folder = join(destination, name)
      const stage = join(destination, '.partial-' + name)
      await mkdir(stage)
      try {
        const captures = join(stage, 'captures')
        await mkdir(join(captures, 'images'), { recursive: true })
        const index = join(captures, 'index.json')
        const file = await open(index, 'wx')
        try {
          await file.writeFile('{"settings":{"enabled":false,"textEnabled":false},"records":[')
          for (const [i, record] of entries.entries()) {
            const { hash, restoredAt, ...saved } = record
            const output = join(captures, 'images', record.id + '.png')
            await copyFile(this.imagePath(record.id), output, constants.COPYFILE_EXCL)
            const png = await readFile(output)
            if (png.length !== saved.bytes || digest(png) !== (hash || digest(await readFile(this.imagePath(record.id))))) {
              throw new Error('原图校验失败')
            }
            const thumbnail = await maybeRead(join(this.root, 'thumbnails', record.id + '.txt')) || regenerate?.(png)
            if (!thumbnail) throw new Error('缺少缩略图')
            await file.writeFile((i ? ',' : '') + JSON.stringify({ ...saved, thumbnail }))
          }
          await file.writeFile(']}')
        } finally { await file.close() }
        await copyFile(index, join(captures, 'index.backup.json'), constants.COPYFILE_EXCL)
        await rename(stage, folder)
        return { count: entries.length, destination: folder }
      } catch {
        throw new Error('旧版副本未完成，请检查原图、容量和权限。未完成的文件保留在 .partial- 开头的文件夹内。当前图库不变。')
      }
    })
  }

  emptyTrash() {
    return this.run(async () => {
      if (this.writeBlocked) throw new Error(this.warning)
      const removed = new Set()
      let failed = 0
      for (const record of this.records) {
        if (!record.deletedAt) continue
        try {
          // If removing the preview fails, keep the original and its trash entry.
          // A missing preview can be regenerated if deleting the original fails.
          for (const file of [join(this.root, 'thumbnails', record.id + '.txt'), join(this.root, 'images', record.id + '.png')]) {
            try { await unlink(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
          }
        } catch {
          failed++
          continue
        }
        removed.add(record.id)
      }
      // Files still in use remain visible in the trash and count against quota.
      if (removed.size) {
        const previous = this.records
        this.records = previous.filter(record => !removed.has(record.id))
        try { await this.persist({ remove: [...removed] }, true) } catch (error) { this.records = previous; throw error }
      }
      if (failed) throw new Error(`有 ${failed} 张截图的原图或预览无法删除，已保留在回收站，请关闭占用文件的程序后重试。`)
      return this.state()
    })
  }
}
