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
import { initialize, safeTarget, validateStore } from '../lib/main.mjs';
test('launcher accepts only selected items and built-in commands, no command line input', async t => {
  const dir = await workspace(t);
  const app = await initialize({ data: dir });
  assert.ok((await app.call('list', {})).items.length >= 8);
  assert.throws(() => safeTarget('..\\bad.exe'));
  assert.throws(() => safeTarget(path.resolve(dir, 'script.cmd')));
  assert.throws(() => safeTarget(path.resolve(dir, 'script.ps1')));
  assert.throws(() => validateStore({ list: [{ file: 'a', id: 'nope' }] }));
  await assert.rejects(app.call('launch', { id: 'not-registered', file: 'cmd.exe' }));
  await assert.rejects(app.call('launch', { id: '__proto__' }));
  await assert.rejects(app.call('key', { key: 'Ctrl+E' }));
  await app.call('key', { key: 'Control+Alt+K' });
  assert.equal((await (await initialize({ data: dir })).call('list', {})).hotkey, 'Control+Alt+K');
});
