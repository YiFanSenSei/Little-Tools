import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve('data/tests');
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, 'lens-'));
process.env.RADAR_DATA_DIR = dir;
const { assess, attach, dress, evaluate, isGem, markRead, changedSince, lensData, weeklyPicks } =
  await import('../lib/lens.mjs');
const { summarizeRelease } = await import('../lib/release-notes.mjs');
const { read, write } = await import('../lib/storage.mjs');
const { saveSettings } = await import('../lib/preferences.mjs');
const { checkFavorites } = await import('../lib/watch.mjs');
test.after(() => rm(dir, { recursive: true, force: true }));
const repo = {
  name: 'sample/kit',
  description: 'Design toolkit',
  rank: 3,
  stars: 300,
  gained: 48,
  language: 'Python',
  topics: ['design'],
  license: 'MIT',
};
const info = 'Runs locally on Windows 11. Free for personal use.\nNo GPU required.\nAPI key optional.';
const rel = {
  tag_name: 'v1.1',
  assets: [{ name: 'kit-setup.exe' }],
  body: '## What’s changed\n- Fixed a file dialog\n- Improved launch time',
};
test('evidence distinguishes explicit support, absent data, contradictions and portable builds', () => {
  const negated = assess(
    repo,
    'No Windows support\nOffline mode is not supported\nNo paid subscription required\nNo GPU is required. CPU mode available.'
  );
  assert.equal(negated.facts.windows.value, 'no');
  assert.equal(negated.facts.local.value, 'no');
  assert.equal(negated.facts.free.value, 'unknown');
  assert.equal(negated.facts.cpu.value, 'yes');
  const base = assess(repo);
  assert.equal(base.facts.free.value, 'unknown');
  const review = assess(repo, info, rel);
  for (const result of Object.values(review.facts)) assert.equal(result.value, 'yes', result.evidence);
  assert.equal(review.facts.installer.source, 'release');
  assert.equal(review.caveats.length, 1);
  const mixed = assess(repo, 'Windows is not supported.\nRequires an NVIDIA GPU.\nCloud-only', {
    assets: [{ name: 'app.exe' }],
  });
  assert.equal(mixed.facts.installer.value, 'portable');
  assert.equal(mixed.facts.windows.value, 'mixed');
  assert.equal(mixed.facts.cpu.value, 'no');
  assert.equal(mixed.facts.local.value, 'no');
  assert.notEqual(assess(repo, 'Cannot run locally. Not free to use.').facts.free.value, 'yes');
  assert.equal(isGem(repo), true);
  assert.equal(isGem({ ...repo, stars: 5200 }), false);
});
test('evidence caching and network degradation retain good data', async () => {
  let called = 0;
  const load = async () => {
    called++;
    return { text: info };
  };
  const release = async () => rel;
  const first = await evaluate(repo, { load, release });
  assert.equal(first.partial, false);
  assert.equal((await evaluate(repo, { load, release })).cached, true);
  assert.equal(called, 1);
  const fail = async () => {
    throw Error('offline');
  };
  const degraded = await evaluate(repo, { load: fail, release: fail, fresh: true });
  assert.equal(degraded.partial, true);
  assert.ok(degraded.warning);
  assert.equal((await read('evidence.json'))[repo.name].release.tag, rel.tag_name);
  await assert.rejects(evaluate({ ...repo, private: true }, { load, release }));
});
test('seen projects stay in reports but do not reappear in picks until meaningful changes', async () => {
  const settings = { suppressSeen: true, interests: ['design'] };
  const note = await markRead(repo, { reportId: '1-1', trial: 'trying', tag: 'v1.1' });
  assert.equal(changedSince(note, repo, 'v1.1'), false);
  assert.equal(changedSince(note, repo, 'v2.0'), true);
  assert.equal(changedSince(note, { ...repo, stars: 401 }), true);
  assert.equal(changedSince(note, { ...repo, stars: 302 }), false);
  const data = await lensData();
  const report = { id: '2-1', repos: [repo], period: 'weekly' };
  const current = dress(report, settings, [], [], data);
  assert.equal(current.repos[0].trialStatus, 'trying');
  assert.deepEqual(current.featured, []);
  assert.deepEqual(dress(report, { ...settings, suppressSeen: false }, [], [], data).featured, [repo.name]);
  assert.equal(attach(repo, data, '1-1').repeat, false);
  await write('history.json', [
    { id: '4-1', period: 'weekly' },
    { id: '3-1', period: 'weekly' },
    { id: '2-1', period: 'weekly' },
  ]);
  await write('report-3-1.json', { id: '3-1', period: 'weekly', stale: true, repos: [repo] });
  await write('report-2-1.json', report);
  assert.equal((await weeklyPicks(settings)).id, '2-1');
  await assert.rejects(markRead(repo, { trial: 'invalid' }));
  await markRead(repo, { forget: true });
  assert.equal((await weeklyPicks(settings)).picks[0].name, repo.name);
  await write('reading.json', null);
  await assert.rejects(markRead(repo));
  assert.equal(await read('reading.json'), null);
});
test('release updates retain former tag and bounded plain excerpts', async () => {
  assert.deepEqual(summarizeRelease(rel.body), ['Fixed a file dialog', 'Improved launch time']);
  await write('favorites.json', [{ period: 'weekly', repo }]);
  await write('tracking.json', { [repo.name]: { release: { tag: 'v1.0' } } });
  const get = async (_name, path) => JSON.stringify(path ? rel : { stargazers_count: 450, archived: false });
  const result = await checkFavorites({ force: true, get });
  assert.equal(result.entries[0].tracking.previousTag, 'v1.0');
  assert.equal(result.entries[0].tracking.release.notes.length, 2);
});
test('custom topics validate independently of the existing schedule', async () => {
  const input = {
    interests: ['CAD'],
    weeklyEnabled: false,
    topics: [' CAD,DXF ', 'CAD,DXF'],
    autoEvaluate: true,
  };
  const settings = await saveSettings(input, () => {
    throw Error('schedule should not move');
  });
  assert.deepEqual(settings.topics, ['CAD,DXF']);
  await assert.rejects(saveSettings({ ...input, topics: ['1'.repeat(120)] }));
});
