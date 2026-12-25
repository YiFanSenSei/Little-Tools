import path from 'node:path';
import { lstat, mkdir, readFile, readdir, writeFile, rename, realpath, rm, copyFile } from 'node:fs/promises';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  prepare,
  collect,
  digest,
  within,
  isSafe,
  verifyBackup,
  backupId,
  destinationPath,
} from './backup.mjs';

const derive = promisify(scrypt);
const bad = () => new Error('口令错误或备份文件不完整，未使用此备份。');
const encode = buf => buf.toString('base64');
const take = (value, size) => {
  if (typeof value !== 'string' || value.length > 200) throw bad();
  const buf = Buffer.from(value, 'base64');
  if (buf.length !== size) throw bad();
  return buf;
};
const suite = 'aes-256-gcm';
async function secret(password, salt) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 160 || !password.trim())
    throw new Error('请使用 10 至 160 位的备份口令。');
  return derive(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 ** 2 });
}
function makeCipher(key, aad) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(suite, key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  return { cipher, nonce: encode(nonce) };
}
function unseal(key, entry, aad) {
  const decipher = createDecipheriv(suite, key, take(entry.nonce, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(take(entry.tag, 16));
  return decipher;
}
const slot = i => String(i).padStart(7, '0') + '.bin';
export async function lockedBackup(id, source, output, repository, password) {
  const salt = randomBytes(16),
    secretKey = await secret(password, salt);
  let stage;
  try {
    const plan = await prepare(id, source, output, repository);
    const { total, destination, input, entries } = plan,
      key = plan.key + '.locked';
    const dir = path.join(destination, '.partial-' + key);
    await mkdir(dir, { mode: 0o700 });
    stage = dir;
    const contents = { id, bytes: total, createdAt: new Date().toISOString(), files: [] };
    for (const [i, entry] of entries.entries()) {
      const original = path.join(input, entry.name);
      if (!within(input, await realpath(original)) || (await lstat(original)).isSymbolicLink()) throw bad();
      const hash = createHash('sha256');
      const { cipher, nonce } = makeCipher(secretKey, key + '/' + slot(i));
      const stream = createReadStream(original);
      stream.on('data', data => hash.update(data));
      await pipeline(
        stream,
        cipher,
        createWriteStream(path.join(dir, slot(i)), { flags: 'wx', mode: 0o600 })
      );
      const sha256 = hash.digest('hex');
      if (sha256 !== (await digest(original))) throw bad();
      contents.files.push({
        name: entry.name,
        size: entry.size,
        sha256,
        nonce,
        tag: encode(cipher.getAuthTag()),
      });
    }
    if (JSON.stringify(entries) !== JSON.stringify(await collect(id, input)))
      throw new Error('备份期间数据发生变化，请暂停收集后重试。');
    const { cipher, nonce } = makeCipher(secretKey, key);
    const body = Buffer.concat([cipher.update(JSON.stringify(contents), 'utf8'), cipher.final()]);
    await writeFile(
      path.join(dir, 'vault.json'),
      JSON.stringify({
        version: 1,
        salt: encode(salt),
        nonce,
        tag: encode(cipher.getAuthTag()),
        data: encode(body),
      }),
      { flag: 'wx', mode: 0o600 }
    );
    await rename(dir, path.join(destination, key));
    stage = null;
    return { key, bytes: total, count: contents.files.length };
  } finally {
    secretKey.fill(0);
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
async function checkedFile(base, file, size) {
  const info = await lstat(file);
  if (info.isSymbolicLink() || !info.isFile() || info.size !== size || !within(base, await realpath(file)))
    throw bad();
}
async function decryptEntry(folder, key, entry, i, secretKey, target) {
  const file = path.join(folder, slot(i));
  await checkedFile(folder, file, entry.size);
  const cipher = unseal(secretKey, entry, key + '/' + slot(i));
  const hash = createHash('sha256');
  cipher.on('data', b => hash.update(b));
  await pipeline(
    createReadStream(file),
    cipher,
    target
      ? createWriteStream(target, { flags: 'wx', mode: 0o600 })
      : new Writable({
          write(_buf, _enc, done) {
            done();
          },
        })
  );
  if (hash.digest('hex') !== entry.sha256) throw bad();
}
async function inspect(output, key, password, callback) {
  const id = backupId(key);
  if (!id) throw bad();
  const location = path.join(output, key);
  const folder = await realpath(location);
  if ((await lstat(location)).isSymbolicLink() || !within(await realpath(output), folder)) throw bad();
  if (!key.endsWith('.locked')) {
    await verifyBackup(output, key);
    const file = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
    if (file.id !== id || !file.files.every(item => isSafe(id, item.name))) throw bad();
    return callback(file, folder, null);
  }
  let derived, manifest;
  try {
    const pathToVault = path.join(folder, 'vault.json'),
      info = await lstat(pathToVault);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024 ** 2) throw bad();
    const envelope = JSON.parse(await readFile(pathToVault, 'utf8'));
    if (envelope.version !== 1) throw bad();
    derived = await secret(password, take(envelope.salt, 16));
    const reader = unseal(derived, envelope, key);
    manifest = JSON.parse(
      Buffer.concat([reader.update(envelope.data, 'base64'), reader.final()]).toString('utf8')
    );
    if (
      manifest.id !== id ||
      !Array.isArray(manifest.files) ||
      !manifest.files.length ||
      (await readdir(folder)).length !== manifest.files.length + 1
    )
      throw bad();
    const names = new Set();
    let bytes = 0;
    for (const [i, entry] of manifest.files.entries()) {
      if (
        !isSafe(id, entry.name) ||
        names.has(entry.name) ||
        !Number.isSafeInteger(entry.size) ||
        entry.size < 0
      )
        throw bad();
      names.add(entry.name);
      bytes += entry.size;
      await decryptEntry(folder, key, entry, i, derived);
    }
    if (bytes !== manifest.bytes) throw bad();
  } catch {
    derived?.fill(0);
    throw bad();
  }
  try {
    return await callback(manifest, folder, derived);
  } finally {
    derived.fill(0);
  }
}
function group(name) {
  if (
    /^(?:pet-config|hotkey-config|settings|rules|shortcuts)\.json$/.test(name) ||
    name.startsWith('pet-skins/')
  )
    return 'settings';
  return 'library';
}
export async function previewBackup(output, key, password) {
  return inspect(output, key, password, async data => {
    const groups = {};
    for (const file of data.files) {
      const category = group(file.name);
      groups[category] ??= { count: 0, bytes: 0 };
      groups[category].count++;
      groups[category].bytes += file.size;
    }
    return {
      id: data.id,
      key,
      createdAt: data.createdAt,
      bytes: data.bytes,
      count: data.files.length,
      groups,
    };
  });
}
async function assertDirectory(dir) {
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(path.resolve(dir), await realpath(dir)))
    throw bad();
}
async function optionalStat(file) {
  try {
    return await lstat(file);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return null;
  }
}
// Restore to a new directory by default. In-place mode moves only selected,
// reviewed files aside. Other settings, keys, logs and history are never replaced.
export async function restoreBackup({
  output,
  key,
  password,
  groupName = 'all',
  mode = 'copy',
  source,
  repository,
  checkClosed,
}) {
  if (!['settings', 'library', 'all'].includes(groupName) || !['copy', 'apply'].includes(mode)) throw bad();
  await assertDirectory(output);
  const base = await realpath(output);
  if (repository && within(await realpath(repository), base)) throw bad();
  return inspect(output, key, password, async (data, folder, derived) => {
    const list = data.files
      .map((item, i) => ({ ...item, i }))
      .filter(item => groupName === 'all' || group(item.name) === groupName);
    if (!list.length) throw new Error('备份中没有所选的内容。');
    const name = data.id + '-' + Date.now() + '-' + randomUUID().slice(0, 8);
    let dest = path.join(base, 'restored-' + name);
    const apply = mode === 'apply';
    if (apply) {
      if (!source || !checkClosed || !(await checkClosed(data.id)))
        throw new Error('请先退出对应工具和后台服务，或恢复为独立副本。');
      const resolved = await destinationPath(source);
      if (within(base, resolved) || within(resolved, base) || path.relative(path.resolve(source), resolved))
        throw bad();
      dest = resolved;
    }
    const stage = path.join(base, '.recover-' + name);
    await mkdir(stage, { mode: 0o700 });
    let complete = false;
    try {
      for (const entry of list) {
        if (!isSafe(data.id, entry.name)) throw bad();
        const file = path.join(stage, entry.name);
        await mkdir(path.dirname(file), { recursive: true });
        if (derived) await decryptEntry(folder, key, entry, entry.i, derived, file);
        else {
          const from = path.join(folder, entry.name);
          await checkedFile(folder, from, entry.size);
          await copyFile(from, file, constants.COPYFILE_EXCL);
        }
        if ((await digest(file)) !== entry.sha256) throw bad();
      }
      if (!apply) {
        await rename(stage, dest);
        complete = true;
        return { count: list.length, folder: path.basename(dest), id: data.id };
      }
      if (!(await checkClosed(data.id))) throw new Error('工具已在运行，已取消恢复。');
      await mkdir(dest, { recursive: true });
      await assertDirectory(dest);
      const originals = (await collect(data.id, dest)).filter(
        entry => groupName === 'all' || group(entry.name) === groupName
      );
      const rollback = path.join(base, 'before-' + name);
      const changed = [],
        created = [];
      await mkdir(rollback, { mode: 0o700 });
      for (const entry of originals) {
        const old = path.join(dest, entry.name),
          target = path.join(rollback, entry.name);
        if (!within(dest, await realpath(old))) throw bad();
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(old, target, constants.COPYFILE_EXCL);
        if ((await digest(old)) !== (await digest(target))) throw bad();
      }
      if (!(await checkClosed(data.id))) throw new Error('工具已在运行，未修改原数据。');
      // Store rollback bytes inside the same volume before installing the verified files.
      const local = path.join(dest, '.rollback-' + name);
      await mkdir(local, { mode: 0o700 });
      try {
        // Text indexes are derived from screenshots. Do not carry old OCR into a
        // restored library or the long-lived recovery copy. Roll back on failure.
        if (data.id === 'desktop-assistant' && groupName !== 'settings') {
          for (const name of ['captures/search-text.json', 'captures/search-text.json.tmp']) {
            const from = path.join(dest, name),
              to = path.join(local, name);
            const info = await optionalStat(from);
            if (!info) continue;
            if (!info.isFile() || info.isSymbolicLink() || !within(dest, await realpath(from))) throw bad();
            await assertDirectory(path.dirname(from));
            await mkdir(path.dirname(to), { recursive: true });
            await rename(from, to);
            changed.push({ from, to });
          }
        }
        for (const entry of originals) {
          const from = path.join(dest, entry.name),
            to = path.join(local, entry.name);
          if ((await digest(from)) !== (await digest(path.join(rollback, entry.name)))) throw bad();
          await mkdir(path.dirname(to), { recursive: true });
          await rename(from, to);
          changed.push({ from, to });
        }
        for (const entry of list) {
          const target = path.join(dest, entry.name),
            parent = path.dirname(target);
          if (!within(dest, await destinationPath(parent))) throw bad();
          await mkdir(parent, { recursive: true });
          await assertDirectory(parent);
          if (await optionalStat(target)) throw bad();
          await copyFile(path.join(stage, entry.name), target, constants.COPYFILE_EXCL);
          created.push(target);
          if ((await digest(target)) !== entry.sha256) throw bad();
        }
      } catch {
        let failed = false;
        for (const file of created)
          try {
            await rm(file);
          } catch {
            failed = true;
          }
        for (const { from, to } of changed.reverse()) {
          try {
            if (await optionalStat(from)) throw bad();
            await rename(to, from);
          } catch {
            failed = true;
          }
        }
        if (failed) throw new Error('回退未完全完成，请从备份目录查看 before-' + name + ' 原数据副本。');
        throw new Error('恢复中断，已回退原文件。请检查文件权限。');
      }
      await rm(local, { recursive: true, force: true }).catch(() => {});
      return { count: list.length, id: data.id, previous: path.basename(rollback) };
    } finally {
      if (!complete) await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  });
}
