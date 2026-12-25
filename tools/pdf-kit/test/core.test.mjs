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
import { pageOrder } from '../lib/ranges.mjs';
test('reorder, reverse, repeat and combine page ranges', () => {
  assert.deepEqual(pageOrder('3-1,5，5', 5), [2, 1, 0, 4, 4]);
  assert.deepEqual(pageOrder('', 3), [0, 1, 2]);
  assert.throws(() => pageOrder('0', 20));
  assert.throws(() => pageOrder('3-100', 99));
  assert.throws(() => pageOrder('1-3000,1-3000', 3000));
  assert.throws(() => pageOrder('1;3', 9));
});
