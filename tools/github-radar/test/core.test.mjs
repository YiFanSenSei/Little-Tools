import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTrending } from '../lib/trending.mjs';
import { nextWeekly, lastWeekly } from '../lib/schedule.mjs';
import { analyze } from '../lib/analyze.mjs';
import { compareReports } from '../lib/reports.mjs';

test('rank changes compare raw positions case-insensitively and never invent a baseline', () => {
  const previous = { id: '10-2', period: 'weekly', createdAt: '2026-11-02T03:00:00Z', repos: [
    { name: 'Example/One', rank: 1 }, { name: 'Example/Two', rank: 2 }, { name: 'Example/Three', rank: 3 }
  ] };
  const current = { period: 'weekly', repos: [
    { name: 'example/Two', rank: 1 }, { name: 'Example/Four', rank: 4 },
    { name: 'Example/Three', rank: 3 }, { name: 'Example/One', rank: 2 }
  ] };
  const result = compareReports(current, previous);
  assert.deepEqual(result.repos.map(repo => repo.previousRank), [2, null, 3, 1]);
  assert.deepEqual(result.comparison, { id: '10-2', dataFetchedAt: previous.createdAt, newCount: 1, upCount: 1, downCount: 1 });
  assert.equal(current.repos[0].previousRank, undefined);
  assert.equal(compareReports(current, null).comparison, null);
  assert.equal(compareReports(current, { ...previous, period: 'daily' }).comparison, null);
  assert.equal(compareReports({ ...current, stale: true }, previous).comparison, null);
});

test('parse actual Trending structure, entities, comma counts and irrelevant links', () => {
  const html = `<article class="Box-row"><h2 class="h3"><a href="/example/cool-tool">example / cool-tool</a></h2><p>CLI &amp; AI tools &lt;3</p><span itemprop="programmingLanguage">TypeScript</span><a href="/example/cool-tool/stargazers"><svg></svg>12,345</a><a href="/example/cool-tool/forks">333</a><span>1,234 stars this week</span></article><article class="other">invalid</article>`;
  const repos = parseTrending(html);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].name, 'example/cool-tool');
  assert.equal(repos[0].stars, 12345);
  assert.equal(repos[0].gained, 1234);
  assert.equal(repos[0].description, 'CLI & AI tools <3');
  assert.equal(repos[0].language, 'TypeScript');
  assert.deepEqual(parseTrending('<html>rate limited</html>'), []);
});
test('strict parsing rejects partial or mismatched periods without treating missing numbers as zero', () => {
  const article = `<article class = 'Box-row'><h3><a href = "/demo/name">name</a></h3>
    <p>999 stars this month &amp; &#99999999;</p>
    <a href="/demo/name/stargazers">1.5k</a>
    <span><b>0</b>&nbsp;stars this month</span></article>`;
  const [repo] = parseTrending(article, 'monthly');
  assert.equal(repo.stars, 1500);
  assert.equal(repo.gained, 0);
  assert.equal(repo.description, '999 stars this month & �');
  assert.throws(() => parseTrending(article, 'weekly'), /周期不符/);
  assert.throws(() => parseTrending(article + article, 'monthly'), /不完整/);
  assert.throws(() => parseTrending(article.replace('1.5k', '?'), 'monthly'), /不完整/);
  assert.throws(() => parseTrending(article.replace('<b>0</b>', ''), 'monthly'), /不完整/);
  assert.throws(() => parseTrending('<html>sign in</html>', 'weekly'), /不完整/);
});

test('schedule respects Beijing Monday 09:00 across Sunday UTC, boundary and year change', () => {
  assert.equal(nextWeekly(new Date('2026-11-01T23:00:00Z')), '2026-11-02T01:00:00.000Z');
  assert.equal(nextWeekly(new Date('2026-11-02T01:00:00Z')), '2026-11-09T01:00:00.000Z');
  assert.equal(lastWeekly(new Date('2026-11-02T01:00:00Z')), '2026-11-02T01:00:00.000Z');
  assert.equal(nextWeekly(new Date('2026-12-31T22:00:00Z')), '2027-01-04T01:00:00.000Z');
});
test('interest boosts are bounded, archived repos are penalized and missing metadata is disclosed', () => {
  const repo = { name:'test/agent', description:'AI agent automation', stars:1000, gained:300, rank:1 };
  const a = analyze(repo, []), b = analyze(repo, ['AI']);
  assert.equal(b.category, 'AI 与智能体');
  assert.ok(b.score > a.score);
  assert.deepEqual(analyze(repo, [' AI ', 'ai', 'Ai', '']), b);
  assert.ok(b.score <= 100);
  assert.equal(b.matchedInterests[0], 'AI');
  assert.ok(b.cautions.length);
  assert.ok(analyze({...repo, archived:true, enriched:true, license:'MIT'}).score < a.score);
  assert.deepEqual(analyze({name:'test/thinkrail', description:'A mail client', stars:1, gained:1, rank:1}, ['AI']).matchedInterests, []);
  assert.deepEqual(analyze({...repo, description:'A C++ tool'}, ['C++']).matchedInterests, ['C++']);
});
