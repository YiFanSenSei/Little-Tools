import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, mkdir, rm, readFile, readdir, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { backup, verifyBackup, listBackups, within } from '../lib/backup.mjs';
import { applyUpdate, checkUpdate, repoStatus } from '../lib/update.mjs';
import { locations, manager, nodeReady, openLocal } from '../lib/tools.mjs';
import { createServer } from '../server.mjs';

async function workspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'little-tools-test-'));
  t.after(async () => {
    if (
      path.dirname(root) !== path.resolve(os.tmpdir()) ||
      !/^little-tools-test-[\w-]{6}$/.test(path.basename(root))
    )
      throw new Error('Unexpected path');
    await rm(root, { recursive: true, force: true });
  });
  const write = async (name, value) => {
    const full = path.join(root, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, typeof value === 'string' ? value : JSON.stringify(value));
  };
  return { root, write, source: path.join(root, 'profile'), output: path.join(root, 'backups') };
}

test('backup allowlist excludes local credentials, unrelated files and temporary state, and never overwrites', async t => {
  const { source, write, output } = await workspace(t);
  await write('profile/history.json', []);
  await write('profile/report-32-2.json', { items: [] });
  for (const file of ['.env', 'secret.key', 'errors.log', 'windows-task.json', 'test/report-321-4.json'])
    await write('profile/' + file, 'private');
  assert.equal(within(source, source + '-other'), false);
  await assert.rejects(backup('github-radar', source, path.join(source, 'backups')));
  const first = await backup('github-radar', source, output);
  const second = await backup('github-radar', source, output);
  assert.notEqual(first.key, second.key);
  assert.equal((await listBackups(output)).length, 2);
  assert.deepEqual((await readdir(path.join(output, first.key))).sort(), [
    'history.json',
    'manifest.json',
    'report-32-2.json',
  ]);
  assert.equal((await verifyBackup(output, first.key)).count, 2);
  await writeFile(path.join(output, first.key, 'history.json'), '{}');
  await assert.rejects(verifyBackup(output, first.key));
  await assert.rejects(verifyBackup(output, '../other'));
  assert.equal(await readFile(path.join(source, 'history.json'), 'utf8'), '[]');
});

test('backups stay outside repositories even through a directory junction, and extra private files fail verification', async t => {
  const { root, write, source, output } = await workspace(t);
  const repo = path.join(root, 'project');
  const alias = path.join(root, 'alias');
  await mkdir(repo);
  await write('profile/settings.json', { weeklyEnabled: true });
  await assert.rejects(backup('github-radar', source, path.join(repo, 'backups'), repo), /仓库之外/);
  let linked = false;
  try {
    await symlink(repo, alias, process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
    t.diagnostic(
      'Directory links are not available in this environment. Direct repository checks still run.'
    );
  }
  if (linked) {
    try {
      await assert.rejects(backup('github-radar', source, path.join(alias, 'backups'), repo), /仓库之外/);
      assert.deepEqual(await readdir(repo), []);
    } finally {
      await unlink(alias);
    }
  }
  const result = await backup('github-radar', source, output, repo);
  await writeFile(path.join(output, result.key, '.env'), 'private');
  await assert.rejects(verifyBackup(output, result.key), /清单/);
});

test('desktop backup includes only explicit profile records, screenshots, thumbnails and recovery journals', async t => {
  const { source, write, output } = await workspace(t);
  const id = '4a0529cb-bfc7-4958-b862-061a337d8bfd';
  await write('profile/captures/images/' + id + '.png', 'test');
  await write('profile/captures/thumbnails/' + id + '.txt', 'test');
  await write('profile/captures/index.json', { records: [] });
  await write('profile/captures/index.backup.jsonl', '');
  await write('profile/clipboard-history.json', []);
  await write('profile/capture-groups.json', []);
  await write('profile/focus-clock.json', {});
  await write('profile/translation-v1/data.bin', 'ignore');
  await write('profile/capture-groups.json.tmp', 'ignore');
  await write('profile/Cache/unrelated', 'ignore');
  await write('profile/captures/images/private.png', 'ignore');
  const result = await backup('desktop-assistant', source, output);
  assert.equal(result.count, 7);
  assert.equal((await verifyBackup(output, result.key)).count, 7);
  await assert.rejects(backup('unknown', source, output));
});

test('updates require a recognized remote, clean main branch and unchanged fast-forward target', async t => {
  const { root } = await workspace(t);
  assert.equal((await repoStatus(root)).mode, 'archive');
  await mkdir(path.join(root, '.git'));
  let dirty = true,
    head = 'a'.repeat(40),
    target = 'b'.repeat(40),
    remote = 'https://github.com/YiFanSenSei/Little-Tools.git';
  const calls = [];
  const git = async (_, args) => {
    calls.push(args);
    switch (args[0]) {
      case 'branch':
        return 'main';
      case 'remote':
        return remote;
      case 'status':
        return dirty ? ' M local' : '';
      case 'rev-parse':
        return args[1] === 'HEAD' ? head : target;
      case 'fetch':
      case 'merge-base':
        return '';
      case 'merge':
        assert.deepEqual(args, ['merge', '--ff-only', '--no-overwrite-ignore', target]);
        head = target;
        return '';
      default:
        throw Error();
    }
  };
  assert.equal((await checkUpdate(root, git)).mode, 'dirty');
  assert.ok(!calls.some(args => args[0] === 'fetch'));
  dirty = false;
  const checked = await checkUpdate(root, git);
  assert.equal(checked.target, target);
  target = 'c'.repeat(40);
  await assert.rejects(applyUpdate(root, checked, git), /仓库已变化/);
  assert.equal((await applyUpdate(root, await checkUpdate(root, git), git)).mode, 'updated');
  remote = 'https://example.com/other.git';
  assert.equal((await checkUpdate(root, git)).mode, 'custom');
});

test('isolated tool directories honor custom ports and data paths without exposing local settings or accepting arbitrary commands', async t => {
  const { root, write } = await workspace(t);
  const local = path.join(root, 'tools/toolbox');
  const ids = ['github-radar', 'desktop-assistant', 'toolbox'];
  await write(
    'tools.json',
    ids.map(id => ({ id, name: id, path: 'tools/' + id }))
  );
  for (const id of ids) await write('tools/' + id + '/package.json', { version: '1.0.0' });
  await write('tools/github-radar/.env', 'PORT=23001\nRADAR_DATA_DIR=local-data\n');
  await write('tools/toolbox/.env', 'TOOLBOX_BACKUPS=local-backups\n');
  await assert.rejects(locations(root, local), /仓库之外/);
  await write('tools/toolbox/.env', 'TOOLBOX_BACKUPS=../../../local-test-backups\n');
  const config = await locations(root, local);
  assert.equal(config.port, 23001);
  assert.equal(config.radarData, path.join(root, 'tools/github-radar/local-data'));
  assert.equal(nodeReady('22.20.0'), false);
  assert.equal(nodeReady('22.21.0'), true);
  assert.throws(() => openLocal('https://example.com'));
  assert.throws(() => manager(config).run({ type: 'start', id: '../../bad' }));
  assert.throws(() => manager(config).run({ type: 'exec', cmd: 'test' }));
  await write('tools/github-radar/.env', 'PORT=' + config.toolboxPort + '\n');
  const conflict = await locations(root, local);
  assert.ok(conflict.issues['github-radar']);
  assert.equal(conflict.versions['desktop-assistant'], '1.0.0');
  assert.throws(() => manager(conflict).run({ type: 'start', id: 'github-radar' }));
  await write(
    'tools/toolbox/.env',
    'LOCAL_DESKTOP_SOURCE=../missing-folder\nTOOLBOX_BACKUPS=../../../local-test-backups\n'
  );
  await write('tools/github-radar/.env', 'PORT=23001\n');
  const missing = await locations(root, local);
  assert.ok(missing.issues['desktop-assistant']);
  assert.equal(missing.versions['github-radar'], '1.0.0');
  assert.throws(() => manager(missing).run({ type: 'start', id: 'desktop-assistant' }));
});

test('HTTP requires valid local host, origin and private session header before starting any action', async t => {
  let calls = 0;
  let busy = true;
  const server = createServer({
    state: async () => ({ app: 'little-tools' }),
    job: () => ({ running: busy }),
    run: () => ++calls,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(url + '/api/state');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { key, toolboxVersion } = await response.json();
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(toolboxVersion, manifest.version);
  const run = (headers, body = '{}') => fetch(url + '/api/run', { method: 'POST', headers, body });
  assert.equal((await run({})).status, 403);
  assert.equal((await run({ 'X-Toolbox-Key': key, Origin: 'https://example.com' })).status, 403);
  assert.equal((await run({ 'X-Toolbox-Key': key }, '[')).status, 400);
  assert.equal((await run({ 'X-Toolbox-Key': key }, 'X'.repeat(2049))).status, 413);
  assert.equal(calls, 0);
  assert.equal((await run({ 'X-Toolbox-Key': key, Origin: url })).status, 202);
  assert.equal(calls, 1);
  assert.equal((await fetch(url + '/.env')).status, 404);
  assert.match(await (await fetch(url)).text(), /我的工具箱/);
  const quit = k => fetch(url + '/api/quit', { method: 'POST', headers: { 'X-Toolbox-Key': k }, body: '{}' });
  assert.equal((await quit('bad')).status, 403);
  assert.equal((await quit(key)).status, 409);
  busy = false;
  assert.equal((await quit(key)).status, 200);
});
