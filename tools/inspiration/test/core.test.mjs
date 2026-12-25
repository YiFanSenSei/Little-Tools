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
import { initialize, normalize } from '../lib/main.mjs';
test('local clip validation rejects active content URLs and invalid images', () => {
  assert.throws(() => normalize({ url: 'javascript:alert(1)' }));
  assert.throws(() => normalize({ image: 'data:image/svg+xml;base64,YQ==' }));
  assert.throws(() => normalize({ image: 'data:image/png;base64,YQ==' }));
  const item = normalize({ url: 'https://example.org', tags: 'test,灵感,test' });
  assert.deepEqual(item.tags, ['test', '灵感']);
  assert.equal(item.title, 'example.org');
});
test('local notes support concurrent inserts, edit conflict detection, and import/export', async t => {
  const app = await initialize({ data: await workspace(t) });
  await Promise.all(['one', 'two'].map(text => app.call('save', { entry: { text } })));
  const entries = await app.call('list', {});
  assert.equal(entries.length, 2);
  await assert.rejects(app.call('remove', { id: entries[0].id, at: 0 }));
  await app.call('remove', entries[0]);
  assert.equal((await app.call('list', {})).length, 1);
  await app.call('import', await app.call('export', {}));
  assert.equal((await app.call('list', {})).length, 2);
  await assert.rejects(app.call('import', { schema: 1, entries: [{}] }));
});
