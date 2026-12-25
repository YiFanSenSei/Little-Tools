import { fetchTrending, enrich } from './trending.mjs';
import { analyze } from './analyze.mjs';
import { read, write, lock } from './storage.mjs';
import { previousReport, compareReports } from './reports.mjs';
import { weeklyDue } from './schedule.mjs';
import { defaults } from './preferences.mjs';
import { validRepo } from './discovery.mjs';
import { validReportId } from './reports.mjs';

export { defaults };
const maxDetails = 12;
const metadataLifetime = 24 * 3600_000;
function needsDetail(repo, reference = Date.now()) {
  if (!validRepo(repo?.name)) return false;
  if (!repo.enriched) return true;
  if (!repo.metadataCachedAt) return false;
  const age = reference - Date.parse(repo.metadataCachedAt);
  return !Number.isFinite(age) || age >= metadataLifetime;
}

async function readCache(name, fallback, warnings) {
  try {
    return await read(name, fallback);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    warnings.push('本地缓存无法解析，已跳过该缓存。');
    return fallback;
  }
}

function applyCached(repo, cached) {
  const { description, topics, license, archived, pushedAt, homepage } = cached.repo;
  return {
    ...repo, description: repo.description || description, topics, license, archived,
    pushedAt, homepage, enriched: true, metadataCachedAt: cached.savedAt
  };
}

async function addDetails(repos, stale, warnings, progress, refill = false) {
  const cached = await readCache('metadata-cache.json', {}, warnings);
  const metadata = new Map();
  for (const entry of Object.values(cached || {})) {
    const repo = entry?.repo;
    if (repo?.enriched && typeof repo.name === 'string' && typeof entry.savedAt === 'string' &&
        Number.isFinite(Date.parse(entry.savedAt)) && (!repo.topics || Array.isArray(repo.topics))) {
      metadata.set(repo.name.toLowerCase(), entry);
    }
  }
  // Apply available details first, even when an earlier API request stops the queue.
  const pending = [];
  for (const [index, repo] of repos.entries()) {
    const entry = metadata.get(repo.name.toLowerCase());
    if (entry && (!refill || !repo.enriched || (repo.metadataCachedAt && entry.savedAt >= repo.metadataCachedAt))) {
      repos[index] = applyCached(repo, entry);
    }
    if (!stale && (refill || index < maxDetails) && needsDetail(repos[index])) {
      pending.push(index);
    }
  }
  // A permanently unavailable project must not block an untried project further down the list.
  pending.sort((a,b) => (repos[a].metadataAttempts || 0) - (repos[b].metadataAttempts || 0));
  pending.length = Math.min(maxDetails,pending.length);
  // A known anonymous reset applies to all listing periods. Do not fingerprint
  // credentials or delay users who have just supplied a token.
  const anonymous = !process.env.GITHUB_TOKEN;
  const cooldown = anonymous && pending.length ? await readCache('api-limit.json', null, warnings) : null;
  const resetAt = Date.parse(cooldown?.retryAt);
  const rateLimited = resetAt > Date.now() && resetAt <= Date.now() + 24 * 3600_000;
  let stopped = rateLimited;
  let retryAt = rateLimited ? new Date(resetAt).toISOString() : null;
  if (rateLimited) warnings.push('匿名访问额度尚未恢复，已跳过详情请求。主榜单正常更新。');
  let completed = 0;
  const total = pending.length;
  async function requestNext() {
    const index = pending.shift();
    const repo = repos[index];
    try {
      // Discard a cache timestamp on a successful refresh.
      const { metadataCachedAt, metadataAttempts, ...base } = repo;
      repos[index] = await enrich(base);
      metadata.set(repo.name.toLowerCase(), { savedAt: new Date().toISOString(), repo: repos[index] });
    } catch (error) {
      if (error.status && ![401,403,429].includes(error.status)) repo.metadataAttempts = (repo.metadataAttempts || 0) + 1;
      warnings.push(`${repo.name}：${error.message}`);
      const next = error.retryAt || ([403,429].includes(error.status) ? new Date(Date.now()+15*60_000).toISOString() : null);
      if (next && (!retryAt || next > retryAt)) retryAt = next;
      if (!error.status || [401, 403, 429].includes(error.status)) stopped = true;
    }
    completed++;
    progress(`正在补充仓库信息 ${completed} / ${total}…`);
  }
  // Probe with one useful request before starting concurrent workers. A limited
  // connection should cost only one failed request, even on a cold cache.
  if (!stopped && pending.length) await requestNext();
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
    while (!stopped && pending.length) await requestNext();
  }));
  if (!stale) {
    if (anonymous && !rateLimited && retryAt) await write('api-limit.json', { retryAt });
    const entries = [...metadata.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt)).slice(0, 250);
    await write('metadata-cache.json', Object.fromEntries(entries.map(entry => [entry.repo.name, entry])));
  }
  return {
    available: repos.filter(repo => repo.enriched).length,
    cached: repos.filter(repo => repo.metadataCachedAt).length,
    skipped: pending.length,
    retryAt
  };
}

export async function scan(period = 'weekly', trigger = 'manual', progress = () => {}, { ifDue = false } = {}) {
  if (!['daily', 'weekly', 'monthly'].includes(period)) throw new Error('不支持的榜单周期');
  const release = await lock();
  try {
    const settings = await read('settings.json', defaults);
    if (ifDue) {
      // The browser and Task Scheduler may have checked the same week before
      // either acquired this lock. Only the winner needs to contact GitHub.
      const state = await read('schedule-state.json', {});
      if (!weeklyDue(settings,state)) return null;
    }
    const history = await read('history.json', []);
    const previous = await previousReport(period, history);
    const warnings = [];
    progress('正在读取 GitHub Trending…');
    let listing;
    let fetchError = null;
    try {
      listing = { ...await fetchTrending(period), dataFetchedAt: new Date().toISOString() };
    } catch (error) {
      fetchError = error.message;
      listing = await readCache(`trending-${period}.json`, null, warnings);
      if (!Array.isArray(listing?.repos) || !listing.repos.length || listing.repos.some(repo =>
          typeof repo?.name !== 'string' || !Number.isInteger(repo.rank) ||
          !Number.isFinite(repo.stars) || !Number.isFinite(repo.gained))) {
        const fallback = previous || await read('latest.json');
        if (fallback?.period !== period || !fallback.repos?.length) throw error;
        listing = { ...fallback, dataFetchedAt: fallback.dataFetchedAt || fallback.createdAt };
      }
      progress('榜单暂不可用，正在读取同周期的上次成功数据…');
    }
    const stale = fetchError !== null;
    const { repos, source, dataFetchedAt } = listing;
    if (stale) {
      for (const repo of repos) {
        if (repo.enriched && !repo.metadataCachedAt) repo.metadataCachedAt = dataFetchedAt;
      }
    }
    const details = await addDetails(repos, stale, warnings, progress);
    const report = compareReports({
      id: `${Date.now()}-${process.pid}`, createdAt: new Date().toISOString(),
      period, trigger, source, warnings, details, dataFetchedAt, stale, fetchError,
      methodology: '根据公开描述与主题做关键词分类；评分综合周期新增 Star、累计 Star、增长比例与个人兴趣。属于规则筛选，未运行或审计项目。',
      repos: repos.map(repo => analyze(repo, settings.interests)).sort((a, b) => b.score - a.score || a.rank - b.rank)
    }, previous);
    if (stale) {
      await write('degraded.json', report);
      return report;
    }
    report.refill = refillPlan(report);
    await write(`report-${report.id}.json`, report);
    const entry = { id: report.id, createdAt: report.createdAt, period, count: report.repos.length, trigger };
    await write('history.json', [entry, ...history].slice(0, 100));
    await write('latest.json', report);
    await write(`trending-${period}.json`, { repos, source, dataFetchedAt });
    await write('degraded.json', null);
    if (trigger === 'scheduled' && period === 'weekly') await write('schedule-state.json', { lastSuccess: report.createdAt });
    return report;
  } finally {
    await release();
  }
}

const delay = 15 * 60_000;
function refillPlan(report, attempt = 0, now = Date.now()) {
  const reference = Date.parse(report.createdAt) || now;
  const count = report.repos.filter(item=>needsDetail(item,reference)).length;
  const retry = Date.parse(report.details?.retryAt);
  const cooldown = retry > now && retry < now+86400_000 ? retry+5000 : 0;
  const backoff = Math.min(6*3600_000, delay * 2 ** Math.min(attempt,5));
  const after = cooldown || now + (report.warnings?.length ? backoff : 60_000);
  return { attempt, count, next: count && attempt < 8 ? new Date(after).toISOString() : null };
}

export async function refillDetails({ id, manual = false, weeklyOnly = false, progress = () => {}, now = Date.now() } = {}) {
  const release = await lock();
  try {
    const history = await read('history.json',[]);
    const seen = new Set();
    const settings = await read('settings.json',defaults);
    if (weeklyOnly && (settings.weeklyEnabled===false || !id || history.find(row=>row?.period==='weekly')?.id!==id)) return null;
    for(const entry of history) {
      if (!validReportId(entry?.id) || (id && id!==entry.id) || seen.has(entry.period)) continue;
      const report = await readCache(`report-${entry.id}.json`,null,[]);
      if (report?.id!==entry.id || report.period!==entry.period || report.stale || !Array.isArray(report.repos)) continue;
      if (weeklyOnly && (report.trigger !== 'scheduled' || report.period !== 'weekly')) return null;
      seen.add(entry.period);
      const plan = report.refill || refillPlan(report,0,Date.parse(report.createdAt)||now);
      if (!plan.count || (!manual && (!plan.next || Date.parse(plan.next)>now))) continue;
      if (!manual && !report.details) continue;
      const warnings=[];
      const repos=report.repos.map(item=>({...item})).sort((a,b)=>a.rank-b.rank);
      const details = await addDetails(repos,false,warnings,progress,true);
      const updated={...report,details,warnings,detailsAt:new Date(now).toISOString(),
        repos:repos.map(repo=>analyze(repo,settings.interests)).sort((a,b)=>b.score-a.score||a.rank-b.rank)};
      updated.refill=refillPlan(updated,manual?1:plan.attempt+1,now);
      await write(`report-${updated.id}.json`,updated);
      const latest=await read('latest.json');
      if(latest?.id===updated.id)await write('latest.json',updated);
      return updated;
    }
    return null;
  } finally { await release(); }
}

export async function refillDue(now = Date.now()) {
  const history = await read('history.json',[]);
  const seen=new Set();
  for(const entry of history){
    if(!validReportId(entry?.id)||seen.has(entry.period))continue;
    const report=await readCache(`report-${entry.id}.json`,null,[]);
    if(report?.id!==entry.id||report.period!==entry.period||!Array.isArray(report.repos)||report.stale)continue;
    seen.add(entry.period);
    if(!report.details)continue;
    const plan=report.refill || refillPlan(report,0,Date.parse(report.createdAt)||now);
    if(plan.count && plan.next && Date.parse(plan.next)<=now)return entry.id;
  }
  return null;
}
