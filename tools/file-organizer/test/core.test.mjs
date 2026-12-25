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
import { plan, scanFolder, applyPlan } from '../lib/main.mjs';
test('plan uses suffixes, date and deterministic numbers, rejects traversal', () => {
  const names = [
    { name: 'drawing.DXF', mtime: 100000000 },
    { name: 'b.jpg', mtime: 200000000 },
  ];
  assert.equal(
    plan(names, { group: 'kind', rules: '图纸=dxf', prefix: 'v-', only: 'dxf', sequence: true })[0].target,
    '图纸/v-001-drawing.DXF'
  );
  assert.equal(plan(names, { group: 'month' })[0].target, '1970-01/drawing.DXF');
  assert.throws(() => plan(names, { group: 'kind', rules: '../dir=jpg' }));
  assert.throws(() => plan(names, { group: 'none', prefix: '../' }));
});
test('deduplicate without removing anything, apply and undo without overwrites', async t => {
  const dir = await workspace(t),
    root = path.join(dir, 'input'),
    journal = path.join(dir, 'journal.json');
  await mkdir(root);
  const file = name => path.join(root, name);
  for (const name of ['a.txt', 'b.txt', 'skip.tmp']) await writeFile(file(name), 'fixture');
  const preview = await scanFolder(root, { group: 'kind', duplicates: true });
  assert.equal(preview.rows.length, 2);
  assert.equal(preview.rows[0].duplicate, 1);
  assert.equal(preview.rows[1].duplicate, 1);
  assert.equal(await applyPlan(preview, journal), 2);
  assert.equal(await readFile(file('文档/a.txt'), 'utf8'), 'fixture');
  await writeFile(file('a.txt'), 'new');
  await assert.rejects(applyPlan(preview, journal, true));
  assert.equal(await readFile(file('a.txt'), 'utf8'), 'new');
  await rm(file('a.txt'));
  assert.equal(await applyPlan(preview, journal, true), 2);
  assert.equal(await readFile(file('b.txt'), 'utf8'), 'fixture');
  await writeFile(file('文档/a.txt'), 'conflict');
  const conflict = await scanFolder(root, { group: 'kind' });
  assert.ok(conflict.rows.some(item => item.collision));
  await assert.rejects(applyPlan(conflict, journal));
  await writeFile(file('b.txt'), 'different size');
  await assert.rejects(applyPlan(preview, journal));
});
