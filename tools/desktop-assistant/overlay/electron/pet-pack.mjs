import { createHash } from 'node:crypto'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { inspectSkin, readSkin, saveSkin } from './pet-skin.mjs'

const allowed = new Set(['idle','blink','look','drag','pat','wave','feed','play','sleep','wake','stretch','happy','walk','highfive','clap','heart','peek','found','toss','caught','skip'])
const digest = value => createHash('sha256').update(value).digest('hex')
const invalid = () => new Error('角色包无效。请选择含有 idle 图片的本地 pet.json，图片须在同一目录。')

async function readSmallFile(file, limit) {
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw invalid()
  const data = await readFile(file)
  if (data.length > limit) throw invalid()
  return data
}

function parsePack(data) {
  let value
  try { value = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, '')) } catch { throw invalid() }
  if (value?.version !== 1 || !value.frames?.idle || typeof value.name !== 'string' ||
      !value.name.trim() || value.name.length > 40 || /[\u0000-\u001f]/.test(value.name) ||
      Object.keys(value).some(k=>!['name','version','frames'].includes(k))) throw invalid()
  const entries = Object.entries(value.frames)
  if (entries.some(([key,file])=>!allowed.has(key) || typeof file !== 'string' ||
    !/^[\p{L}\p{N} _-]{1,90}\.(png|jpe?g|gif|webp)$/iu.test(file) ||
    /^(?:CON|AUX|NUL|PRN|COM\d|LPT\d)\./i.test(file))) throw invalid()
  return { name:value.name.trim(), entries }
}

export async function importPack(root, manifestPath) {
  const { name, entries } = parsePack(await readSmallFile(manifestPath, 16384))
  const frames = {}, pending = []
  let total = 0
  for (const [action, file] of entries) {
    const data = await readSmallFile(join(dirname(manifestPath),file),10*1024**2)
    total += data.length
    if (total > 24*1024**2) throw new Error('角色包中的图片总大小不得超过 24 MB。')
    inspectSkin(data)
    pending.push([action,data])
  }
  for (const [action,data] of pending) frames[action] = (await saveSkin(root,data)).key
  const json = JSON.stringify({ version:1, name, frames })
  const hash = digest(json)
  await writeFile(join(root,hash+'.json'),json)
  return { key:'pack:'+hash, name, frames }
}

export async function readPack(root, key) {
  if (!/^pack:[a-f0-9]{64}$/.test(key)) throw invalid()
  const data = await readSmallFile(join(root,key.slice(5)+'.json'),16384)
  if (digest(data) !== key.slice(5)) throw invalid()
  const { name, entries } = parsePack(data)
  return { name, key, frames:Object.fromEntries(entries) }
}

export async function packFrame(root, pack, action) {
  const key = allowed.has(action) ? pack.frames[action] : null
  return readSkin(root,key || pack.frames.idle)
}
