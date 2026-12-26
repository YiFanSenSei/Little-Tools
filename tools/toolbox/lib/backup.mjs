import {
  mkdir,
  readdir,
  lstat,
  readFile,
  writeFile,
  copyFile,
  rename,
  realpath,
  statfs,
} from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

const approved = {
  'github-radar': [
    /^(?:settings|favorites|ignored|history|latest|degraded|schedule-state|guides|tracking|metadata-cache|reading|evidence)\.json$/,
    /^report-\d{1,18}-\d{1,12}\.json$/,
    /^trending-(?:weekly|daily|monthly)\.json$/,
  ],
  'desktop-assistant': [
    /^(?:pet-config|hotkey-config|clipboard-history|capture-groups|focus-clock)\.json$/,
    /^pet-skins\/[0-9a-f]{64}\.(?:json|png|jpg|gif|webp)$/,
    /^captures\/index(?:\.backup)?\.jsonl?$/,
    /^captures\/images\/[0-9a-f-]{36}\.png$/,
    /^captures\/thumbnails\/[0-9a-f-]{36}\.txt$/,
  ],
};
export function registerBackup(id, files) {
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
    ['github-radar', 'desktop-assistant', 'toolbox'].includes(id) ||
    !Array.isArray(files) ||
    files.length > 30 ||
    files.some(
      name =>
        !/^[\w-]+\.json$/.test(name) || /pass|secret|token|credential|manifest|account|bridge/i.test(name)
    )
  )
    throw mismatch();
  approved[id] = files.map(name => new RegExp('^' + name.replace('.', '\\.') + '$'));
}
const folders = new Set(['captures', 'captures/images', 'captures/thumbnails', 'pet-skins']);
export const isSafe = (id, name) =>
  Object.hasOwn(approved, id) && typeof name === 'string' && approved[id].some(re => re.test(name));
const mismatch = () => new Error('备份目录或文件不符合清单，请检查并重新备份。');
export function backupId(key) {
  const m = typeof key === 'string' && /^([a-z0-9-]{1,64})-\d{13}-[0-9a-f]{8}(?:\.locked)?$/.exec(key);
  return m && Object.hasOwn(approved, m[1]) ? m[1] : null;
}
const isBackup = name => !!backupId(name);
export function within(root, child) {
  const rel = path.relative(root, child);
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
export async function digest(file) {
  const hash = createHash('sha256');
  for await (const buffer of createReadStream(file)) hash.update(buffer);
  return hash.digest('hex');
}

export async function collect(id, dir, prefix = '', results = [], strict = false) {
  const folder = await lstat(dir);
  if (!folder.isDirectory() || folder.isSymbolicLink()) throw mismatch();
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const name = prefix + entry.name,
      file = path.join(dir, entry.name);
    if (strict && name === 'manifest.json' && entry.isFile()) continue;
    if (id === 'desktop-assistant' && entry.isDirectory() && !entry.isSymbolicLink() && folders.has(name)) {
      await collect(id, file, name + '/', results, strict);
      continue;
    }
    if (entry.isSymbolicLink() || !entry.isFile() || !isSafe(id, name)) {
      if (strict) throw mismatch();
      continue;
    }
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw mismatch();
    results.push({ name, size: info.size, mtime: info.mtimeMs });
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

// Resolve a possibly non-existent destination before creating folders. A
// junction in any existing ancestor must not lead back into a checkout.
export async function destinationPath(output) {
  const requested = path.resolve(output);
  let ancestor = requested;
  while (true) {
    try {
      return path.resolve(await realpath(ancestor), path.relative(ancestor, requested));
    } catch (error) {
      const parent = path.dirname(ancestor);
      if (error.code !== 'ENOENT' || parent === ancestor) throw error;
      ancestor = parent;
    }
  }
}

export async function prepare(id, source, output, repository) {
  if (!Object.hasOwn(approved, id)) throw mismatch();
  const input = await realpath(source).catch(() => null);
  if (!input) throw new Error('这个工具还没有本地数据。');
  if (repository && within(repository, path.resolve(output)))
    throw new Error('备份目录必须放在代码仓库之外。');
  if (within(input, path.resolve(output)) || within(path.resolve(output), input)) throw mismatch();
  const intended = await destinationPath(output);
  const checkout = repository && (await realpath(repository));
  if (checkout && within(checkout, intended)) throw new Error('备份目录必须放在代码仓库之外。');
  if (within(input, intended) || within(intended, input)) throw mismatch();
  const entries = await collect(id, input);
  if (!entries.length) throw new Error('没有可备份的本地数据。');
  await mkdir(output, { recursive: true });
  const destination = await realpath(output);
  if (checkout && within(checkout, destination)) throw new Error('备份目录必须放在代码仓库之外。');
  if (path.relative(intended, destination)) throw mismatch();
  if (within(input, destination) || within(destination, input) || (await lstat(output)).isSymbolicLink())
    throw mismatch();
  const stats = await statfs(destination);
  const total = entries.reduce((n, f) => n + f.size, 0);
  if (stats.bavail * stats.bsize < total + 1048576) throw new Error('备份位置剩余空间不足。');
  const key = `${id}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  return { key, total, destination, entries, input };
}
export async function backup(id, source, output, repository) {
  const { key, total, destination, entries, input } = await prepare(id, source, output, repository);
  const stage = path.join(destination, '.partial-' + key);
  await mkdir(stage);
  const manifest = { id, createdAt: new Date().toISOString(), bytes: total, files: [] };
  try {
    for (const entry of entries) {
      const file = path.join(stage, entry.name);
      const original = path.join(input, entry.name);
      await mkdir(path.dirname(file), { recursive: true });
      if (!within(input, await realpath(original))) throw mismatch();
      await copyFile(original, file, constants.COPYFILE_EXCL);
      if ((await lstat(file)).size !== entry.size) throw mismatch();
      const sha256 = await digest(file);
      if (sha256 !== (await digest(original))) throw mismatch();
      manifest.files.push({ name: entry.name, size: entry.size, sha256 });
    }
    if (JSON.stringify(entries) !== JSON.stringify(await collect(id, input)))
      throw new Error('备份期间数据发生变化，请暂停收集或等待扫描完成再试。');
    await writeFile(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    await rename(stage, path.join(destination, key));
    return { key, count: entries.length, bytes: total };
  } catch (error) {
    // Never publish a partial copy as a successful backup. Do not remove user files.
    throw new Error('备份未完成，原数据不变。请暂停收集、检查空间后重试。未完成的副本在 .partial 目录中。', {
      cause: error,
    });
  }
}

export async function listBackups(output) {
  let names;
  try {
    names = await readdir(output, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter(item => item.isDirectory() && !item.isSymbolicLink() && isBackup(item.name))
    .map(item => item.name)
    .sort((a, b) => Number(b.split('-').at(-2)) - Number(a.split('-').at(-2)))
    .slice(0, 30);
}

export async function verifyBackup(output, key) {
  if (typeof key !== 'string' || !isBackup(key) || key.endsWith('.locked')) throw mismatch();
  const root = path.join(output, key);
  if ((await lstat(root)).isSymbolicLink()) throw mismatch();
  const file = path.join(root, 'manifest.json');
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024 ** 2) throw mismatch();
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(data.files) || !data.files.length || backupId(key) !== data.id) throw mismatch();
  const names = new Set();
  const base = await realpath(root);
  for (const entry of data.files) {
    if (!isSafe(data.id, entry.name) || names.has(entry.name)) throw mismatch();
    names.add(entry.name);
    const target = path.join(root, entry.name);
    const stat = await lstat(target);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      !within(base, await realpath(target)) ||
      stat.size !== entry.size ||
      (await digest(target)) !== entry.sha256
    )
      throw mismatch();
  }
  if (data.bytes !== data.files.reduce((sum, item) => sum + item.size, 0)) throw mismatch();
  if ((await collect(data.id, root, '', [], true)).length !== data.files.length) throw mismatch();
  return { key, count: names.size };
}
