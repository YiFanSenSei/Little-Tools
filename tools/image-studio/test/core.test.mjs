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
import { scale, archive } from '../../../shared/web/media.js';
test('dimensions keep aspect ratio, never upscale, and clamp tiny values', () => {
  assert.deepEqual(scale(5000, 2500, 1000, 80), { width: 1000, height: 500 });
  assert.deepEqual(scale(300, 150, 0, 50), { width: 150, height: 75 });
  assert.deepEqual(scale(30, 1, 480, 300), { width: 30, height: 1 });
  assert.deepEqual(scale(1, 500, 120, 1), { width: 1, height: 5 });
});
test('batch downloads use UTF-8 ZIP with collision-free, traversal-free paths and exact payload', async () => {
  const item = { name: '../相同.png', blob: new Blob(['preview']) };
  const data = Buffer.from(await (await archive([item, item])).arrayBuffer());
  assert.equal(data.readUInt32LE(0), 0x04034b50);
  assert.equal(data.readUInt16LE(6), 2048);
  assert.equal(data.readUInt16LE(data.length - 12), 2);
  assert.ok(data.includes('001-_相同.png'));
  assert.ok(data.includes('002-_相同.png'));
  assert.ok(data.includes('preview'));
  assert.ok(!data.includes('../'));
});
