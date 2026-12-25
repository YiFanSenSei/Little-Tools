import { mkdir, readFile, writeFile, rename, open, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const dataDir = process.env.RADAR_DATA_DIR ? path.resolve(process.env.RADAR_DATA_DIR) : fileURLToPath(new URL('../data/', import.meta.url));
const scanFile = path.join(dataDir, 'scan.lock');
const recoveryFile = path.join(dataDir, 'scan.recovery');

export async function read(name, fallback = null) {
  try { return JSON.parse(await readFile(path.join(dataDir, name), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export async function write(name, value) {
  await mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, name);
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' });
    await rename(tmp, target);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

async function lockStatus(file) {
  try {
    const pid = Number(await readFile(file, 'utf8'));
    // An interrupted or not-yet-complete write should not block all future scans.
    if (!Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647) {
      return Date.now() - (await stat(file)).mtimeMs < 60000 ? 'starting' : 'stale';
    }
    process.kill(pid, 0);
    return 'busy';
  } catch (error) {
    if (error.code === 'ENOENT') return 'absent';
    if (error.code === 'ESRCH') return 'stale';
    if (error.code === 'EPERM') return 'busy';
    throw error;
  }
}

export async function isScanning() {
  return ['starting', 'busy'].includes(await lockStatus(scanFile));
}

const busy = () => new Error('另一个扫描任务正在运行，请稍后再试。');

async function createLock(file) {
  const handle = await open(file, 'wx');
  try { await handle.writeFile(String(process.pid)); }
  finally { await handle.close(); }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  };
}

async function recoverStaleLock() {
  // Only the recovery owner may remove a stale scan file. The other process
  // must re-check the current owner, even if it observed the same dead PID.
  try {
    if (await lockStatus(recoveryFile) === 'stale') {
      await unlink(recoveryFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    const release = await createLock(recoveryFile);
    try {
      const status = await lockStatus(scanFile);
      if (status === 'stale') await unlink(scanFile);
      else if (status !== 'absent') throw busy();
      return await createLock(scanFile);
    } finally { await release(); }
  } catch (error) {
    if (error.code === 'EEXIST') throw busy();
    throw error;
  }
}

export async function lock() {
  await mkdir(dataDir, { recursive: true });
  try { return await createLock(scanFile); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await isScanning()) throw busy();
    return recoverStaleLock();
  }
}
