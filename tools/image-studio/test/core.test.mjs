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
import { scale, archive, convert } from '../../../shared/web/media.js';

test('a hidden tool can encode an image and free its bitmap on success or failure', async t => {
  let releases = 0, dimensions;
  const old = new Map(['createImageBitmap', 'OffscreenCanvas'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => {
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.createImageBitmap = async file => ({
    width: file.width, height: file.height, close: () => { releases++; },
  });
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { dimensions = [w, h]; }
    getContext() { return { drawImage() {} }; }
    async convertToBlob({ type }) {
      if (type === 'image/webp') throw Error('encoder unavailable');
      return new Blob(['synthetic'], { type });
    }
  };
  const file = { type: 'image/png', width: 400, height: 220, size: 230 };
  const result = await convert(file, { percent: 50, type: 'image/png' });
  assert.deepEqual(dimensions, [200, 110]);
  assert.equal(result.blob.type, 'image/png');
  await assert.rejects(convert(file), /encoder unavailable/);
  await assert.rejects(convert({ ...file, width: 25000 }), /解码尺寸/);
  await assert.rejects(convert({ ...file, width: 18000 }), /输出分辨率/);
  assert.equal(releases, 4);
});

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
