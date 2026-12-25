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
import { session, privateIp } from '../lib/main.mjs';
test('only private IPv4 interfaces qualify for sharing', () => {
  for (const addr of ['0.0.0.0', '127.0.0.1', '172.32.0.1', '169.254.1.1', '8.8.8.8', '10.2.3.256'])
    assert.equal(privateIp(addr), false);
  for (const addr of ['10.0.0.2', '172.31.1.1', '192.168.22.1']) assert.equal(privateIp(addr), true);
});
test('loopback fixture pairs by fragment, rejects untrusted origins, relays both ways and expires cleanly', async t => {
  const dir = await workspace(t);
  await assert.rejects(session(dir, '127.0.0.1', 10));
  const link = await session(dir, '127.0.0.1', 5, { testing: true });
  t.after(() => link.close());
  const [url, token] = link.url.split('#');
  const request = (op, body, headers = {}) =>
    fetch(url + 'transfer/' + op, { method: 'POST', headers: { 'X-Session': token, ...headers }, body });
  assert.equal((await request('list', null, { 'X-Session': 'wrong' })).status, 403);
  assert.equal((await request('list', null, { Origin: 'https://example.com' })).status, 403);
  assert.ok(!(await (await fetch(url)).text()).includes(token));
  assert.equal((await request('text', JSON.stringify({ text: '<b>hello</b>' }))).status, 200);
  assert.equal((await request('send?name=..%2Fsample.txt', 'test bytes')).status, 200);
  const data = await (await request('list')).json();
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].name, '_sample.txt');
  const file = await request('get?id=' + data.items[0].id);
  assert.match(file.headers.get('content-disposition'), /attachment/);
  assert.equal(await file.text(), 'test bytes');
  assert.equal((await request('get?id=..%2Fanything')).status, 404);
  await link.close();
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(request('list'));
});

import { initialize } from '../lib/main.mjs';
import { utimes } from 'node:fs/promises';
test('cleanup does not touch active sessions or unrelated folders', async t => {
  const data = await workspace(t),
    dir = path.join(data, 'temporary');
  const active = path.join(dir, 'session-123456'),
    stale = path.join(dir, 'session-654321'),
    other = path.join(dir, 'session-abcdef');
  for (const folder of [active, stale, other]) await mkdir(folder, { recursive: true });
  await writeFile(path.join(other, 'ordinary.txt'), 'keep');
  const old = new Date(Date.now() - 3600000);
  for (const folder of [stale, other]) await utimes(folder, old, old);
  const state = await initialize({ data });
  assert.deepEqual((await readdir(dir)).sort(), ['session-123456', 'session-abcdef']);
  assert.equal(await readFile(path.join(other, 'ordinary.txt'), 'utf8'), 'keep');
  await state.close();
});
