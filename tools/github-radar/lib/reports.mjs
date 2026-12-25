import { read, write } from './storage.mjs';

export function validReportId(id) {
  return typeof id === 'string' && /^\d{1,18}-\d{1,12}$/.test(id);
}

function hasRankedRepos(report) {
  return Array.isArray(report?.repos) && report.repos.length > 0 &&
    report.repos.every(repo => typeof repo?.name === 'string' && Number.isInteger(repo.rank) && repo.rank > 0);
}

export async function previousReport(period, history, beforeId) {
  const index = beforeId ? history.findIndex(entry => entry.id === beforeId) : -1;
  if (beforeId && index < 0) return null;
  for (const entry of history.slice(index + 1)) {
    if (entry.period !== period || !validReportId(entry.id)) continue;
    try {
      const report = await read(`report-${entry.id}.json`);
      if (report?.period === period && !report.stale && report.id === entry.id && hasRankedRepos(report)) return report;
    } catch (error) {
      // A damaged historical snapshot must not prevent today's scan.
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return null;
}

export function compareReports(report, previous) {
  if (!previous || previous.period !== report.period || report.stale || previous.stale) {
    return { ...report, comparison: null };
  }
  const ranks = new Map(previous.repos.map(repo => [repo.name.toLowerCase(), repo.rank]));
  const comparison = {
    id: previous.id, dataFetchedAt: previous.dataFetchedAt || previous.createdAt,
    newCount: 0, upCount: 0, downCount: 0
  };
  const repos = report.repos.map(repo => {
    const previousRank = ranks.get(repo.name.toLowerCase()) ?? null;
    if (previousRank === null) comparison.newCount++;
    else if (previousRank > repo.rank) comparison.upCount++;
    else if (previousRank < repo.rank) comparison.downCount++;
    return { ...repo, previousRank };
  });
  return { ...report, comparison, repos };
}

// Compute comparisons for pre-upgrade reports without rewriting local history.
export async function withComparison(report, history) {
  if (!report || report.stale || report.comparison !== undefined) return report;
  const previous = await previousReport(report.period, history, report.id);
  return compareReports(report, previous);
}

export async function favorites() {
  try {
    const entries = await read('favorites.json', []);
    if (Array.isArray(entries) && entries.every(item =>
      typeof item?.repo?.name === 'string' && /^[\w.-]+\/[\w.-]+$/.test(item.repo.name) &&
      ['daily', 'weekly', 'monthly'].includes(item.period) &&
      ['topics', 'matchedInterests', 'reasons', 'cautions'].every(key => item.repo[key] == null || Array.isArray(item.repo[key])))) {
      return entries;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw Object.assign(new Error('本地收藏文件损坏，已停止写入。请先备份并检查数据目录下的 favorites.json。'), { status: 422 });
}

let favoriteQueue = Promise.resolve();
export function setFavorite({ name, saved, reportId }) {
  const operation = favoriteQueue.then(async () => {
    if (typeof name !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(name) || typeof saved !== 'boolean' ||
        (saved && !validReportId(reportId))) {
      throw Object.assign(new Error('无效的收藏请求'), { status: 400 });
    }
    const entries = await favorites();
    const remaining = entries.filter(item => item.repo.name.toLowerCase() !== name.toLowerCase());
    if (saved) {
      let report = await read(`report-${reportId}.json`);
      if (!report) report = await read('degraded.json');
      const repo = report?.id === reportId && report.repos?.find(item => item.name === name);
      if (!repo) throw Object.assign(new Error('该报告中没有此项目，请刷新页面再试。'), { status: 404 });
      remaining.unshift({ repo, savedAt: new Date().toISOString(), period: report.period, dataFetchedAt: report.dataFetchedAt || report.createdAt });
    }
    await write('favorites.json', remaining);
    return remaining;
  });
  favoriteQueue = operation.catch(() => {});
  return operation;
}
