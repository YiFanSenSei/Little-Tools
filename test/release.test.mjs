import test from 'node:test';
import { collect } from '../scripts/release-bundle.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'little-tools-release-'));
  t.after(async () => {
    if (path.dirname(dir) !== path.resolve(tmpdir()) || !/^little-tools-release-[\w-]{6}$/.test(path.basename(dir))) {
      throw new Error('Unexpected temporary path');
    }
    await rm(dir, { recursive: true, force: true });
  });
  const write = async (file, bytes) => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), bytes);
  };
  const json = (file, value) => write(file, JSON.stringify(value));
  const scripts = ['scripts/audit-repository.mjs', 'tools/github-radar/scripts/privacy-check.mjs', 'tools/github-radar/scripts/zip.mjs'];
  for (const name of scripts) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await copyFile(path.join(root, name), path.join(dir, name));
  }
  const registry = [
    { id: 'github-radar', path: 'tools/github-radar', defaultPort: 3210 },
    { id: 'example', path: 'tools/example', defaultPort: 3220, binaryAssets: 'binary-assets.json' }
  ];
  const roots = ['package.json', 'repository-files.json', 'tools.json', scripts[0], 'README.md'];
  const core = ['package.json', 'release-files.json'];
  const radar = [...core, 'scripts/privacy-check.mjs', 'scripts/zip.mjs', '启动.cmd', '.env.example'];
  const example = [...core, 'binary-assets.json', 'icon.png'];
  const icon = Buffer.from([0, 1, 2, 3]);
  await json('repository-files.json', roots);
  await json('tools.json', registry);
  for (const base of ['', 'tools/github-radar/', 'tools/example/']) await json(base + 'package.json', { private: true });
  await json('tools/github-radar/release-files.json', radar);
  await json('tools/example/release-files.json', example);
  await json('tools/example/binary-assets.json', [{ path: 'icon.png', sha256: digest(icon), bytes: icon.length }]);
  await write('tools/example/icon.png', icon);
  await write('tools/github-radar/启动.cmd', 'echo ok');
  await write('tools/github-radar/.env.example', 'GITHUB_TOKEN=\n');
  await write('README.md', 'Test project');
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(key)) delete env[key];
  const run = (command, args) => spawnSync(command, args, { cwd: dir, env, windowsHide: true, encoding: 'utf8', timeout: 20000 });
  const release = () => run(process.execPath, [scripts[0], '--release']);
  const expected = [...roots, ...radar.map(name => 'tools/github-radar/' + name), ...example.map(name => 'tools/example/' + name)].sort();
  return { dir, write, json, roots, registry, release, run, expected };
}

function unpack(archive) {
  const end = archive.length - 22;
  assert.equal(archive.readUInt32LE(end), 0x06054b50);
  let at = archive.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < archive.readUInt16LE(end + 10); i++) {
    assert.equal(archive.readUInt32LE(at), 0x02014b50);
    assert.equal(archive.readUInt16LE(at + 8), 0x800);
    assert.equal(archive.readUInt16LE(at + 10), 0);
    const size = archive.readUInt32LE(at + 24);
    const length = archive.readUInt16LE(at + 28);
    const name = archive.toString('utf8', at + 46, at + 46 + length);
    const local = archive.readUInt32LE(at + 42);
    assert.equal(archive.readUInt32LE(local), 0x04034b50);
    assert.equal(archive.toString('utf8', local + 30, local + 30 + length), name);
    const start = local + 30 + length;
    const contents = archive.subarray(start, start + size);
    assert.equal(archive.readUInt32LE(at + 16), crc32(contents));
    assert.ok(name.startsWith('Little-Tools/') && !files.has(name));
    files.set(name, contents);
    at += 46 + length;
  }
  assert.equal(at, end);
  return files;
}

test('source ZIP contains only approved bytes, works without Git and is repeatable', async t => {
  const { dir, write, release, expected } = await fixture(t);
  for (const unlisted of ['.env', 'notes.md', 'tools/example/.runtime/app.exe', 'tools/github-radar/data/favorites.json']) {
    await write(unlisted, 'local-only');
  }
  const result = release();
  assert.equal(result.status, 0, result.stderr);
  const output = path.join(dir, 'release');
  const [archive, checksum] = (await readdir(output)).sort();
  const bytes = await readFile(path.join(output, archive));
  assert.equal(archive, 'Little-Tools-source-' + digest(bytes).slice(0, 12) + '.zip');
  assert.equal(await readFile(path.join(output, checksum), 'utf8'), digest(bytes) + '  ' + archive + '\n');
  const files = unpack(bytes);
  assert.deepEqual([...files.keys()], expected.map(name => 'Little-Tools/' + name));
  for (const name of expected) {
    assert.deepEqual(files.get('Little-Tools/' + name), await readFile(path.join(dir, name)));
  }
  assert.equal(release().status, 0);
  assert.deepEqual((await readdir(output)).sort(), [archive, checksum]);
  await write('release/' + archive, 'preserve');
  assert.notEqual(release().status, 0);
  assert.equal(await readFile(path.join(output, archive), 'utf8'), 'preserve');
});

test('sensitive text, unsafe paths, duplicate ports and altered media block packaging', async t => {
  const { dir, write, json, roots, registry, release } = await fixture(t);
  const secret = 'ghp_' + 'x'.repeat(32);
  await write('README.md', secret);
  const result = release();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /credential/);
  assert.ok(!(result.stderr + result.stdout).includes(secret));
  await write('README.md', 'Test');
  for (const file of ['private/.env', 'docs/../notes', 'README.MD', 'data/.env.example', 'tools/example/secret.txt']) {
    await json('repository-files.json', [...roots, file]);
    assert.match(release().stderr, /manifest|source entry/);
  }
  await json('repository-files.json', roots);
  await json('tools.json', [registry[0], { ...registry[1], defaultPort: 3210 }]);
  assert.match(release().stderr, /duplicate default port/);
  await json('tools.json', registry);
  await write('tools/example/icon.png', Buffer.from([0, 1, 2, 4]));
  assert.match(release().stderr, /changed-or-unreviewed-binary/);
  await assert.rejects(readdir(path.join(dir, 'release')), { code: 'ENOENT' });
});

test('Git check catches unreviewed files, including files tracked before being ignored', async t => {
  const { dir, write, json, roots, release, run } = await fixture(t);
  const git = args => run('git', args);
  const init = git(['init', '--quiet']);
  if (init.error?.code === 'ENOENT') return t.skip('Git unavailable');
  assert.equal(init.status, 0, init.stderr);
  await write('.gitignore', '.env\nrelease/\n');
  await json('repository-files.json', [...roots, '.gitignore']);
  await write('draft.txt', 'unreviewed');
  assert.match(release().stderr, /draft\.txt: unreviewed-or-private-file/);
  await write('.env', 'local-only');
  assert.equal(git(['add', '-f', '--', '.env']).status, 0);
  assert.match(release().stderr, /\.env: unreviewed-or-private-file/);
  await assert.rejects(readdir(path.join(dir, 'release')), { code: 'ENOENT' });
});

test('Git check rejects ignored release assets unless already tracked', async t => {
  const { write, release, run, expected } = await fixture(t);
  const init = run('git', ['init', '--quiet']);
  if (init.error?.code === 'ENOENT') return t.skip('Git unavailable');
  assert.equal(init.status, 0, init.stderr);
  await write('.git/info/exclude', '/tools/example/icon.png\n');
  const missing = release();
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /icon\.png: approved-source-ignored-by-git/);
  const add = run('git', ['add', '-f', '--', ...expected]);
  assert.equal(add.status, 0, add.stderr);
  const tracked = release();
  assert.equal(tracked.status, 0, tracked.stderr);
});

test('release bundle is isolated and rejects missing, duplicate or stale artifacts', async t => {
  const {dir} = await fixture(t);
  const output = path.join(dir, 'release');
  const roles = path.join(output, 'roles');
  await mkdir(roles, {recursive:true});
  const source = Buffer.from('inspected bytes');
  const hash = digest(source);
  const name = 'Little-Tools-source-' + hash.slice(0, 12) + '.zip';
  await writeFile(path.join(output, name), source);
  await writeFile(path.join(output, name + '.sha256'), hash + '  ' + name + '\n');
  const names = ['gpt','claude','gemini'].map(id => 'desktop-pet-' + id + '.zip');
  const checks = names.map(file => digest(file) + '  ' + file + '\n');
  const list = path.join(roles, 'SHA256SUMS.txt');
  for (const file of names) await writeFile(path.join(roles, file), file);
  await writeFile(path.join(roles, 'ignored.zip'), 'never included');
  await writeFile(path.join(output, 'Little-Tools-source-aaaaaaaaaaaa.zip'), 'not this build');
  await writeFile(list, checks.slice(0, 2).join(''));
  await assert.rejects(collect(output, hash), /Incomplete checksum/);
  await writeFile(list, checks.join('') + checks[0]);
  await assert.rejects(collect(output, hash), /Unexpected checksum/);
  await writeFile(list, checks.join(''));
  const current = await collect(output, hash);
  assert.deepEqual((await readdir(current)).sort(), [...names, name, 'SHA256SUMS.txt'].sort());
  assert.equal(await readFile(path.join(current, 'SHA256SUMS.txt'), 'utf8'), hash + '  ' + name + '\n' + checks.join(''));
  assert.notEqual(current, await collect(output, hash));
  await writeFile(path.join(roles, names[0]), 'changed after checking');
  await assert.rejects(collect(output, hash), /Checksum failed/);
  await writeFile(path.join(output, name), 'stale archive');
  await assert.rejects(collect(output, hash), /Checksum failed/);
});
