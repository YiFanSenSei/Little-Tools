import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dependencyFingerprint, verifyInstalledVersions, electronExecutable, verifyRuntimeFile } from '../scripts/validate-dependencies.mjs';
import { completeRenderer, ensureDependencies, fingerprintFiles, matchesStamp, windowsProxy } from '../scripts/setup.mjs';

async function fixture(callback) {
  const root = await mkdtemp(path.join(tmpdir(), 'little-tools-dependency-'));
  try {
    await mkdir(path.join(root, 'node_modules/example'), { recursive: true });
    await callback(root, path.join(root, 'node_modules/example/package.json'));
  } finally {
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('little-tools-dependency-')) {
      throw new Error('Unexpected temporary directory');
    }
    await rm(root, { recursive: true, force: true });
  }
}

const lock = { version: '0.6.2', packages: {
  '': { version: '0.6.2' },
  'node_modules/example': { version: '0.4.1' },
  'node_modules/unused': { version: '0.1.2', optional: true }
} };

test('requires installed packages at the exact lock version but tolerates absent optional binaries', () => fixture(async (root, file) => {
  await assert.rejects(verifyInstalledVersions(root, lock), /Missing or damaged/);
  await writeFile(file, 'invalid');
  await assert.rejects(verifyInstalledVersions(root, lock), /Missing or damaged/);
  await writeFile(file, JSON.stringify({ version: '0.6.1' }));
  await assert.rejects(verifyInstalledVersions(root, lock), /differs from lock file/);
  await writeFile(file, JSON.stringify({ version: '0.4.1' }));
  await verifyInstalledVersions(root, lock);
}));

test('a broken installation gets one repair, and a healthy version-only upgrade does not reinstall', () => fixture(async (root, file) => {
  const old = structuredClone(lock);
  old.version = old.packages[''].version = '0.6.1';
  const previous = dependencyFingerprint(old);
  assert.equal(previous, dependencyFingerprint(lock));
  old.packages['node_modules/example'].version = '0.6.1';
  assert.notEqual(previous, dependencyFingerprint(old));
  let installs = 0;
  const install = async () => {
    installs++;
    await writeFile(file, JSON.stringify({ version: '0.4.1' }));
  };
  assert.equal(await ensureDependencies(root, lock, previous, install), previous);
  await ensureDependencies(root, lock, previous, install);
  assert.equal(installs, 1);
  await unlink(file);
  await assert.rejects(ensureDependencies(root, lock, previous, async () => { installs++; }), /Missing or damaged/);
  assert.equal(installs, 2);
}));

test('a package.json alone is not a complete Electron installation', () => fixture(async root => {
  const binary = electronExecutable(root);
  const base = path.join(root, 'node_modules/electron');
  await mkdir(path.dirname(binary), { recursive: true });
  await writeFile(path.join(base, 'package.json'), JSON.stringify({ version: '33.4.11' }));
  const electronLock = { packages: { 'node_modules/electron': { version: '33.4.11' } } };
  await assert.rejects(verifyInstalledVersions(root, electronLock), /Electron binary/);
  await writeFile(path.join(base, 'path.txt'), path.relative(path.join(base, 'dist'), binary));
  await assert.rejects(verifyInstalledVersions(root, electronLock), /Electron binary/);
  await writeFile(binary, 'stand-in');
  await writeFile(path.join(base, 'dist', 'version'), '33.4.10');
  await assert.rejects(verifyInstalledVersions(root, electronLock), /binary version/);
  await writeFile(path.join(base, 'dist', 'version'), '33.4.11');
  await verifyInstalledVersions(root, electronLock);
}));

test('repairs missing or damaged OCR models even when versions match', () => fixture(async root => {
  const model = 'node_modules/@img-text-selection/model-ppocrv6-small';
  const manifest = { packages: { [model]: { version: '1.1.0' } } };
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const files = ['det.onnx', 'rec.onnx', 'dictionary.json'];
  const dir = path.join(root, model);
  await mkdir(dir, { recursive: true });
  await mkdir(path.join(root, 'electron/ocr'), { recursive: true });
  await writeFile(path.join(root, 'electron/ocr/model-hashes.json'), JSON.stringify(Object.fromEntries(files.map(f => [f, digest]))));
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: '1.1.0' }));
  let installed = 0;
  async function install() {
    installed++;
    for (const name of files) await writeFile(path.join(dir, name), 'abc');
  }
  const previous = dependencyFingerprint(manifest);
  await ensureDependencies(root, manifest, previous, install);
  await ensureDependencies(root, manifest, previous, install);
  assert.equal(installed, 1);
  await writeFile(path.join(dir, 'rec.onnx'), 'xyz');
  await assert.rejects(verifyInstalledVersions(root, manifest), /OCR rec\.onnx checksum/);
  await ensureDependencies(root, manifest, previous, install);
  assert.equal(installed, 2);
}));

test('checks actual executable bytes even when the size and version match', () => fixture(async (root,file) => {
  const expected='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  await writeFile(file,'abc');
  await verifyRuntimeFile(file,expected);
  await writeFile(file,'abb');
  await assert.rejects(verifyRuntimeFile(file,expected),/checksum/);
}));

test('detects missing or corrupt renderer files and untrusted cache entries', () => fixture(async root => {
  const files = ['index.html', 'preload.js', 'main.js', 'page.css'];
  for (const name of files) await writeFile(path.join(root, name), name);
  const stamp = { digest: 'xyz', files, hash: await fingerprintFiles(root, files) };
  assert.equal(await matchesStamp(root, stamp, 'xyz', files), true);
  assert.equal(await matchesStamp(root, stamp, 'abc', files), false);
  assert.equal(await matchesStamp(root, stamp, 'xyz', ['missing.js']), false);
  await writeFile(path.join(root, 'page.css'), 'page.js!');
  assert.equal(await matchesStamp(root, stamp, 'xyz', files), false);
  await writeFile(path.join(root, 'page.css'), 'page.css');
  await unlink(path.join(root, 'preload.js'));
  assert.equal(await matchesStamp(root, stamp, 'xyz', files), false);
  await assert.rejects(fingerprintFiles(root, ['../outside']), /Unsafe/);
}));

test('does not accept a cached build missing a lazy tool or the offline media core', () => {
  const files = ['index', 'App', 'Pet', 'matte-worker', 'media-worker'].map(name => 'dist/assets/' + name + '-1_w-Z.js');
  files.push('dist/assets/ffmpeg-core-aZ_1-3.wasm');
  assert.equal(completeRenderer(files), true);
  assert.equal(completeRenderer(null), false);
  for (const name of files) {
    const remaining = files.filter(file => file !== name);
    assert.equal(completeRenderer([...remaining, remaining[0], 'tmp/' + name]), false);
  }
});

test('Windows proxy settings accept explicit HTTP and HTTPS entries', () => {
  assert.equal(windowsProxy('HTTP=localhost:8080; HTTPS=localhost:9090;'), 'http://localhost:9090/');
  assert.equal(windowsProxy('https://localhost:444'), 'https://localhost:444/');
  assert.equal(windowsProxy('socks=localhost:1080'), null);
});
