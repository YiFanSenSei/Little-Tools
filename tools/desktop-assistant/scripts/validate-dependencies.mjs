import { readFile, lstat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Changing the local application's version alone does not change npm's graph.
export function dependencyFingerprint(lock) {
  const manifest = structuredClone(lock);
  delete manifest.version;
  if (manifest.packages['']) delete manifest.packages[''].version;
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

export function electronExecutable(appDir) {
  const name = process.platform === 'win32' ? 'electron.exe'
    : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';
  return path.resolve(appDir, 'node_modules/electron/dist', name);
}

// Hash of the extracted executable from the checksum-verified official release.
// Keep the zip checksum from the Electron package on every architecture.
const runtimeHashes = {
  '45.8.2-win32-x64': '6c5e608d5ad6aabc47d95d1ff1769187f511c8d25a3c825ea8c06f47a2063391'
};

export async function verifyRuntimeFile(file, expected, label = 'Electron binary') {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error(label + ' checksum mismatch.');
}

// npm's warm cache can hide a changed tarball URL when its old integrity still matches.
// Missing *optional* packages are normal for native binaries on other platforms.
export async function verifyInstalledVersions(appDir, lock) {
  const entries = Object.entries(lock.packages).filter(([name, entry]) => name && entry.version);
  async function check([name, entry]) {
    if (!name.startsWith('node_modules/') || name.includes('\\') || name.split('/').includes('..')) {
      throw new Error('Unexpected package path in dependency lock');
    }
    let installed;
    try {
      installed = JSON.parse(await readFile(path.join(appDir, name, 'package.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' && entry.optional) return;
      if (error.code === 'ENOENT' || error instanceof SyntaxError) throw new Error(`Missing or damaged dependency: ${name}`);
      throw error;
    }
    if (installed?.version !== entry.version) {
      throw new Error(`Installed dependency differs from lock file: ${name} (expected ${entry.version}, found ${installed?.version})`);
    }
  }
  // Bound parallel I/O on Windows, including when the tree is incomplete.
  for (let i = 0; i < entries.length; i += 24) {
    await Promise.all(entries.slice(i, i + 24).map(check));
  }
  // npm can leave an apparently current package.json next to a missing
  // data file. Use the worker's pinned hashes so setup can repair the cache.
  const model = 'node_modules/@img-text-selection/model-ppocrv6-small';
  if (lock.packages[model]) {
    const hashes = JSON.parse(await readFile(path.join(appDir, 'electron/ocr/model-hashes.json'), 'utf8'));
    for (const name of ['det.onnx', 'rec.onnx', 'dictionary.json']) {
      const file = path.join(appDir, model, name);
      if (!(await lstat(file)).isFile()) throw new Error('Invalid OCR model file.');
      await verifyRuntimeFile(file, hashes[name], 'OCR ' + name);
    }
  }
  if (process.platform === 'win32' && lock.packages['node_modules/onnxruntime-node']) {
    const runtime = path.join(appDir, 'node_modules/onnxruntime-node/bin/napi-v6/win32', process.arch);
    for (const name of ['onnxruntime_binding.node', 'onnxruntime.dll', 'DirectML.dll', 'dxcompiler.dll']) {
      const stat = await lstat(path.join(runtime, name));
      if (!stat.isFile() || !stat.size) throw new Error('Missing or damaged OCR runtime component: ' + name);
    }
  }
  if (lock.packages['node_modules/electron']) {
    const executable = electronExecutable(appDir);
    const marker = path.join(appDir, 'node_modules/electron/path.txt');
    const relative = await readFile(marker, 'utf8').catch(() => '');
    const stats = await lstat(executable).catch(() => null);
    const version = (await readFile(path.join(path.dirname(marker),'dist','version'),'utf8').catch(() => '')).trim();
    if (version !== lock.packages['node_modules/electron'].version) throw new Error('Electron binary version mismatch.');
    if (!relative.trim() || path.resolve(path.dirname(marker), 'dist', relative.trim()) !== executable || !stats?.isFile() || !stats.size) {
      throw new Error('Electron binary is missing. Check the network and npm install script settings.');
    }
    const expected = runtimeHashes[[version,process.platform,process.arch].join('-')];
    if (expected) await verifyRuntimeFile(executable, expected);
  }
}
