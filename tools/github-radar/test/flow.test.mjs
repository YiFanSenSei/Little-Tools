import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';

test('scan persists history and does not overwrite successful report when source fails; cross-process lock rejects duplicate work', async () => {
  const root = path.resolve('data', 'tests');
  await mkdir(root, {recursive:true});
  const dir = await mkdtemp(path.join(root, 'run-'));
  process.env.RADAR_DATA_DIR = dir;
  delete process.env.GITHUB_TOKEN;
  process.env.RADAR_NETWORK_MODE = 'direct';
  const { scan } = await import('../lib/scanner.mjs');
  const { read, write, lock, isScanning } = await import('../lib/storage.mjs');
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      if (String(url).includes('/trending')) return new Response('<article class="Box-row"><h2><a href="/test/cli">Test</a></h2><p>developer CLI tools</p><a href="/test/cli/stargazers">1,000</a><span>100 stars this week</span></article>');
      return new Response(JSON.stringify({ description:'Developer CLI tools', topics:['developer'], license:{spdx_id:'MIT'}, pushed_at:'2026-11-01T10:00:00Z', archived:false }));
    };
    const report = await scan('weekly', 'scheduled');
    assert.equal(report.repos.length, 1);
    assert.equal(report.repos[0].license, 'MIT');
    assert.equal((await read('latest.json')).id, report.id);
    assert.equal((await read('history.json')).length, 1);
    assert.equal((await read('schedule-state.json')).lastSuccess, report.createdAt);
    globalThis.fetch = async () => { throw new Error('duplicate scheduled scan'); };
    assert.equal(await scan('weekly', 'scheduled', () => {}, { ifDue: true }), null);
    globalThis.fetch = async () => new Response('Temporarily unavailable', {status:503});
    const degraded=await scan('weekly','scheduled');
    assert.equal(degraded.stale,true);
    assert.equal(degraded.dataFetchedAt,report.dataFetchedAt);
    assert.equal(degraded.repos[0].license, 'MIT');
    assert.ok(degraded.repos[0].metadataCachedAt);
    assert.equal(degraded.comparison, null);
    assert.equal((await read('schedule-state.json')).lastSuccess,report.createdAt);
    assert.equal((await read('degraded.json')).stale,true);
    await assert.rejects(scan('monthly'), /503/);
    globalThis.fetch = async () => new Response('<article class="Box-row"><h2><a href="/test/cli">Test</a></h2><p>Unknown layout</p></article>');
    const incomplete = await scan('weekly', 'scheduled');
    assert.equal(incomplete.stale, true);
    assert.match(incomplete.fetchError, /不完整/);
    assert.equal(incomplete.repos[0].stars, 1000);
    assert.equal((await read('schedule-state.json')).lastSuccess, report.createdAt);
    assert.equal((await read('latest.json')).id, report.id);
    assert.equal((await read('history.json')).length, 1);
    globalThis.fetch=async url=>new Response(String(url).includes('/trending')?'<article class="Box-row"><h2><a href="/test/cli">Test</a></h2><p>developer CLI tools</p><a href="/test/cli/stargazers">1,200</a><span>200 stars this week</span></article>':'{}');
    const recovered=await scan('weekly');
    assert.equal(recovered.stale,false);
    assert.equal(recovered.repos[0].stars,1200);
    assert.equal(recovered.repos[0].license,'MIT');
    assert.ok(recovered.repos[0].metadataCachedAt);
    assert.equal(recovered.comparison.id, report.id);
    assert.equal(recovered.repos[0].previousRank, 1);
    const expired = '2020-01-01T00:00:00.000Z';
    await write('metadata-cache.json', { 'Test/CLI': { savedAt: expired, repo: { ...report.repos[0], name: 'Test/CLI' } } });
    let calls = 0;
    const reset = Math.floor(Date.now() / 1000) + 1800;
    globalThis.fetch = async url => {
      if (url.includes('/trending')) return new Response(['new', 'another', 'third', 'cli'].map(name =>
        `<article class="Box-row"><h2><a href="/test/${name}">Repo</a></h2><p>Current text</p><a href="/test/${name}/stargazers">4,321</a><span>80 stars ${url.includes('=daily') ? 'today' : 'this week'}</span></article>`
      ).join(''));
      calls++;
      return new Response('limited', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } });
    };
    const limited = await scan('weekly');
    assert.equal(calls, 1);
    assert.deepEqual(limited.details, { available: 1, cached: 1, skipped: 3, retryAt: new Date(reset * 1000).toISOString() });
    const cached = limited.repos.find(repo => repo.name === 'test/cli');
    assert.equal(cached.metadataCachedAt, expired);
    assert.equal(cached.rank, 4);
    assert.equal(cached.description, 'Current text');
    assert.equal(cached.stars, 4321);
    assert.equal(cached.license, 'MIT');
    assert.equal(limited.comparison.newCount, 3);
    const daily = await scan('daily');
    assert.equal(daily.comparison, null);
    assert.equal(calls, 1);
    assert.equal(daily.details.skipped, 4);
    assert.equal(daily.details.retryAt, limited.details.retryAt);
    assert.deepEqual(await read('api-limit.json'), { retryAt: limited.details.retryAt });
    process.env.GITHUB_TOKEN = 'synthetic';
    const weekly = await scan('weekly');
    assert.equal(calls, 2);
    delete process.env.GITHUB_TOKEN;
    await write('api-limit.json', { retryAt: expired });
    await scan('daily');
    assert.equal(calls, 3);
    assert.equal(weekly.comparison.id, limited.id);
    assert.equal(weekly.comparison.newCount, 0);
    assert.equal((await read('schedule-state.json')).lastSuccess, report.createdAt);
    assert.equal(await read('degraded.json'),null);
    const release = await lock();
    try { assert.equal(await isScanning(), true); await assert.rejects(scan(), /正在运行/); }
    finally { await release(); }
    assert.equal(await isScanning(), false);
  } finally { globalThis.fetch = original; await rm(dir, {recursive:true,force:true}); }
});
