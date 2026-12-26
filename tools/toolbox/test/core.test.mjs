import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
async function workspace(t) {
  const root = fileURLToPath(new URL('../data/tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const temp = await mkdtemp(path.join(root, 'case-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return temp;
}
import { backup, registerBackup, listBackups } from '../lib/backup.mjs';
import { lockedBackup, previewBackup, restoreBackup } from '../lib/vault.mjs';
import { localServer } from '../../../shared/server.mjs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
async function setup(t) {
  const dir = await workspace(t);
  const repo = path.join(dir, 'repository'),
    source = path.join(repo, 'profile'),
    output = path.join(dir, 'backups');
  await mkdir(source, { recursive: true });
  await writeFile(path.join(source, 'settings.json'), '{"test":"sensitive-fixture-text"}');
  await writeFile(path.join(source, 'reading.json'), '{"test":"private-note"}');
  await writeFile(path.join(source, '.env'), 'ignored fixture');
  return { dir, source, output, repo };
}
test('authenticated backup stores no plaintext, previews and restores a subset without replacing source', async t => {
  const { source, output, repo } = await setup(t);
  const password = randomUUID();
  const { key, count } = await lockedBackup('github-radar', source, output, repo, password);
  assert.equal(count, 2);
  assert.match(key, /\.locked$/);
  assert.deepEqual(await listBackups(output), [key]);
  const store = path.join(output, key);
  for (const file of await readdir(store)) {
    const data = await readFile(path.join(store, file));
    assert.equal(data.includes('sensitive-fixture-text'), false);
    assert.equal(data.includes('settings.json'), false);
  }
  await assert.rejects(previewBackup(output, key, 'incorrect phrase'));
  const preview = await previewBackup(output, key, password);
  assert.equal(preview.groups.settings.count, 1);
  assert.equal(preview.groups.library.count, 1);
  await writeFile(path.join(source, 'settings.json'), 'new fixture');
  const result = await restoreBackup({ output, key, password, groupName: 'settings', repository: repo });
  assert.deepEqual(await readdir(path.join(output, result.folder)), ['settings.json']);
  assert.equal(await readFile(path.join(source, 'settings.json'), 'utf8'), 'new fixture');
  assert.match(
    await readFile(path.join(output, result.folder, 'settings.json'), 'utf8'),
    /sensitive-fixture/
  );
  await assert.rejects(
    restoreBackup({
      output,
      key,
      password,
      groupName: 'all',
      repository: repo,
      source,
      mode: 'apply',
      checkClosed: async () => false,
    })
  );
  const one = path.join(store, '0000000.bin');
  const bytes = await readFile(one);
  bytes[0] ^= 1;
  await writeFile(one, bytes);
  await assert.rejects(previewBackup(output, key, password));
  assert.equal(await readFile(path.join(source, 'settings.json'), 'utf8'), 'new fixture');
});
test('restore checks service state again, allows only selected reviewed files and keeps previous copy', async t => {
  const { source, output, repo } = await setup(t);
  const { key } = await backup('github-radar', source, output, repo);
  const args = { output, key, source, repository: repo, mode: 'apply', groupName: 'library' };
  const note = path.join(source, 'reading.json');
  await writeFile(note, 'changed');
  await writeFile(path.join(source, 'settings.json'), 'other setting');
  let count = 0;
  await assert.rejects(restoreBackup({ ...args, checkClosed: async () => ++count < 2 }));
  assert.equal(await readFile(note, 'utf8'), 'changed');
  const recovered = await restoreBackup({ ...args, checkClosed: async () => true });
  assert.match(await readFile(note, 'utf8'), /private-note/);
  assert.equal(await readFile(path.join(output, recovered.previous, 'reading.json'), 'utf8'), 'changed');
  assert.equal(await readFile(path.join(source, 'settings.json'), 'utf8'), 'other setting');
  assert.equal(await readFile(path.join(source, '.env'), 'utf8'), 'ignored fixture');
  await assert.rejects(restoreBackup({ ...args, key: '../' + key, mode: 'copy' }));
});
test('restoring a screenshot library invalidates old OCR without including it in backups', async t => {
  const { source, output, repo } = await setup(t);
  const caps = path.join(source, 'captures');
  await mkdir(caps);
  const search = path.join(caps, 'search-text.json');
  await writeFile(path.join(caps, 'index.json'), '[]');
  await writeFile(path.join(source, 'pet-config.json'), '{}');
  await writeFile(path.join(source, 'pet-bridge.json'), '{}');
  await writeFile(path.join(source, 'assistant-tools.json'), '{"root":"local-only"}');
  await writeFile(search, 'old');
  await writeFile(search + '.tmp', 'temporary');
  const { key, count } = await backup('desktop-assistant', source, output, repo);
  assert.equal(count, 2);
  const args = { output, key, source, repository: repo, mode: 'apply', checkClosed: async () => true };
  await restoreBackup({ ...args, groupName: 'settings' });
  assert.equal(await readFile(search, 'utf8'), 'old');
  const result = await restoreBackup({ ...args, groupName: 'library' });
  for (const file of [
    search,
    search + '.tmp',
    path.join(output, result.previous, 'captures/search-text.json'),
  ]) {
    await assert.rejects(access(file), { code: 'ENOENT' });
  }
  assert.equal(await readFile(path.join(source, 'pet-bridge.json'), 'utf8'), '{}');
  assert.equal(await readFile(path.join(source, 'assistant-tools.json'), 'utf8'), '{"root":"local-only"}');
});
test('extension backup registrations are explicit and exclude credential entries', async t => {
  const { source, output, repo } = await setup(t);
  assert.throws(() => registerBackup('plugin', ['../item.json']));
  assert.throws(() => registerBackup('plugin', ['token.json']));
  assert.throws(() => registerBackup('desktop-assistant', ['bad.json']));
  registerBackup('test-list', ['clips.json']);
  await writeFile(path.join(source, 'clips.json'), '[]');
  const { key, count } = await backup('test-list', source, output, repo);
  assert.equal(count, 1);
  assert.equal((await previewBackup(output, key)).count, 1);
});
test('utility serving restricts host, redirects, origins and private commands', async t => {
  const dir = await workspace(t);
  const server = localServer({ id: 'sample', dir }, { call: async op => ({ op }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const init = await (await fetch(url + '/api/init')).json();
  assert.equal(init.id, 'sample');
  assert.ok(init.token);
  assert.equal((await fetch(url + '/.env')).status, 403);
  const invoke = headers =>
    fetch(url + '/api/call', { method: 'POST', headers, body: JSON.stringify({ op: 'hello' }) });
  assert.equal((await invoke({})).status, 403);
  const good = { 'X-Local-Key': init.token };
  assert.deepEqual(await (await invoke(good)).json(), { op: 'hello' });
  assert.equal((await invoke({ ...good, Origin: 'https://example.com' })).status, 403);
  assert.equal((await fetch(url + '/api/stop', { method: 'POST', headers: good })).status, 200);
});

import { utilities, utilityState, runUtility, listenerClosed, closed } from '../lib/registry.mjs';
import { createServer as localListener } from 'node:net';
test('restore checks a fresh listener every time even after a prior keep-alive disconnect', async t => {
  const listener = localListener(s => s.destroy());
  t.after(() => {
    if (listener.listening) listener.close();
  });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  const config = { extra: { fixture: { port } }, port, radarData: await workspace(t) };
  assert.equal(await closed(config, 'fixture'), false);
  assert.equal(await closed(config, 'github-radar'), false);
  assert.equal(await listenerClosed(undefined), false);
  await new Promise(resolve => listener.close(resolve));
  for (let i = 0; i < 4; i++) assert.equal(await closed(config, 'fixture'), true);
  assert.equal(await closed(config, 'github-radar'), true);
  await writeFile(path.join(config.radarData, 'scan.lock'), 'busy');
  assert.equal(await closed(config, 'github-radar'), false);
});
test('conflicting or invalid plugins do not disable the other tools', async t => {
  const root = await workspace(t);
  const items = ['ok', 'conflict', 'invalid', 'missing'].map(id => ({
    id,
    name: id,
    runtime: 'utility',
    path: 'tools/' + id,
    defaultPort: 38090,
  }));
  await writeFile(path.join(root, 'tools.json'), JSON.stringify(items));
  for (const item of items.slice(0, 3)) {
    const folder = path.join(root, item.path);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'package.json'), JSON.stringify({ version: '1' }));
    if (item.id === 'invalid') await writeFile(path.join(folder, '.env'), 'PORT=99999');
  }
  const result = await utilities(root, items, [3200]);
  assert.equal(result.ok.port, 38090);
  for (const name of ['conflict', 'invalid', 'missing']) {
    const state = await utilityState(result[name]);
    assert.equal(state.supported, false);
    assert.equal(state.status, 'unavailable');
    await assert.rejects(runUtility(result[name], 'start', () => {}));
  }
  await assert.rejects(utilities(root, [items[0], items[0]], []), /唯一/);
});

test('assistant script rejects unknown IDs, modes and attempts to embed the manager', async () => {
  const file = fileURLToPath(new URL('../scripts/assistant.mjs', import.meta.url));
  for (const args of [['bad-id','embed'], ['toolbox','embed'], ['pdf-kit','stop'], ['desktop-assistant','install']]) {
    const { stdout } = await promisify(execFile)(process.execPath, [file, ...args], { windowsHide: true });
    const result = JSON.parse(stdout);
    assert.match(result.error, /可用的系统工具/);
    assert.deepEqual(Object.keys(result), ['error']);
  }
});

test('assistant refuses to install dependencies silently on an unprepared local service', async t => {
  const dir = await workspace(t);
  const listener = localListener();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  await writeFile(path.join(dir, 'package.json'), '{"dependencies":{"test-only":"0.0.0"}}');
  const item = { id: 'fixture', dir, port, url: 'http://127.0.0.1:' + port + '/', requires:['test-only'] };
  const messages = [];
  await assert.rejects(runUtility(item, 'start', s => messages.push(s), { allowInstall: false }), /依赖/);
  assert.deepEqual(messages, []);
  assert.deepEqual(await readdir(dir), ['package.json']);
});

import { EventEmitter } from 'node:events';
import { prepareDesktop } from '../lib/prepare.mjs';
import { manager } from '../lib/tools.mjs';

test('desktop installation uses actual phases, skips cache hits and never exposes child output', async () => {
  async function exercise(repair, events, exit, where) {
    const shown = [];
    const pending = prepareDesktop('fixture', {}, repair, (...args) => shown.push(args), (_, args, options) => {
      assert.deepEqual(args, [repair ? 'repair' : 'ready']);
      assert.deepEqual(options.stdio, ['ignore','ignore','ignore','ipc']);
      const child = new EventEmitter();
      queueMicrotask(() => {
        for (const event of events) child.emit('message', event);
        child.emit('close', exit);
      });
      return child;
    });
    if (where) await assert.rejects(pending, err => where.test(err.message) && !err.message.includes('private-text'));
    else await pending;
    assert.doesNotMatch(JSON.stringify(shown), /private-text/);
    return shown.map(([, step, total]) => [step, total]);
  }
  assert.deepEqual(await exercise(false, [
    {step:'packages'}, {step:'source'}, {step:'private-text'}, {step:'build'}, {step:'verify'}
  ], 0), [[1,9],[5,9],[8,9],[9,9]]);
  await exercise(true, [{step:'upstream'}, {fault:'private-text'}], 1, /GitHub/);
  await exercise(true, [{step:'npm'}, {fault:'ENOSPC'}], 1, /磁盘空间/);
  await exercise(true, [{step:'runtime'}], 1, /Electron/);
  await exercise(false, [{step:'build'}], 0, /编译/);
});

test('repair refuses a live service, exposes only a repeatable action and leaves data intact', async t => {
  const dir = await workspace(t);
  const listener = localListener(socket => socket.end());
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(() => listener.close());
  const port = listener.address().port;
  await writeFile(path.join(dir,'kept.txt'), 'fixture');
  const item = { id:'fixture', dir, port, url:'http://127.0.0.1:' + port + '/', requires:['fixture'] };
  const service = manager({ extra:{fixture:item}, standalone:true, versions:{fixture:'1', other:'1', 'desktop-assistant':'1'} });
  for(const id of ['other','desktop-assistant','missing',['fixture']])
    assert.throws(() => service.run({ type:'repair', id }));
  const input = { type:'repair', id:'fixture' };
  service.run({ ...input, password:'private-text', command:'private-text' });
  assert.throws(() => service.run(input), /等待/);
  for (let i=0; i<80 && service.job()?.running; i++) await new Promise(resolve=>setTimeout(resolve, 50));
  assert.equal(service.job().failed, true);
  assert.deepEqual(service.job().retry, input);
  assert.doesNotMatch(JSON.stringify(service.job()), /private-text/);
  assert.deepEqual(await readdir(dir), ['kept.txt']);
});
