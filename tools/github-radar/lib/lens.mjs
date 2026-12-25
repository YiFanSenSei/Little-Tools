import { read, write } from './storage.mjs';
import { validRepo, personalize, lookup, ignoredProjects } from './discovery.mjs';
import { getReadme, ruleGuide } from './guide.mjs';
import { summarizeRelease, clean } from './release-notes.mjs';
import { getText } from './trending.mjs';
import { favorites, validReportId } from './reports.mjs';
import { apiCoolingDown, rememberLimit } from './watch.mjs';

const labels = ['later', 'trying', 'using', 'skip'];
const day = 86400000;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const positive = (source, evidence) => ({ value: 'yes', source, evidence });
const unknown = () => ({ value: 'unknown', source: '', evidence: '' });
const titleOf = repo => repo.name.toLowerCase();
export function assess(repo, readme = '', release = null) {
  const rows = String(readme)
    .split(/\r?\n/)
    .slice(0, 650)
    .map(clean)
    .filter(v => v && !/shields\.io|badge|workflow\//i.test(v))
    .map(line => ({ line, source: 'README' }));
  if (repo.description) rows.push({ line: clean(repo.description), source: 'description' });
  const tests = {
    windows: [
      /\b(?:windows (?:10|11|support|installer|version|build|x64)|(?:on|supports?|for|linux[, /]+|available on)\s*windows\b|win32|win64|windows[, |/]+(?:macos|linux))|支持\s*windows|windows\s*(?:系统|版本|安装|支持)/i,
      /windows (?:is )?(?:not supported|unsupported)|(?:does not support|no support for|not for|not on) windows|(?:linux|macos) only|no windows support|windows (?:is )?not available|doesn['’]t support windows|不支持\s*windows|仅支持\s*(?:linux|macos)/i,
    ],
    local: [
      /\b(?:works? offline|runs? (?:entirely )?locally|local[- ]first|self[- ]host(?:ed|ing)?|offline mode|on[- ]premises|fully offline)\b|离线(?:运行|可用|使用)|本地(?:运行|部署|处理)|私有部署/i,
      /cloud[- ]only|online[- ]only|requires? (?:an? )?(?:active )?internet connection|(?:does not|doesn't|cannot|can['’]t) (?:run locally|work offline)|(?:offline mode|self-hosting) (?:is )?not supported|不支持(?:离线|本地)|仅(?:限)?云端/i,
    ],
    free: [
      /free (?:of charge|to use|for personal use|forever|tier)|completely free|no (?:subscription|fees?) required|免费(?:使用|版|额度)|完全免费/i,
      /paid (?:license|plan|subscription|account) required|requires? (?:a )?paid|paid[- ]only|not free|no free (?:plan|tier)|必须付费|需(?:要)?购买|仅付费|不免费/i,
    ],
    cpu: [
      /\b(?:cpu[- ]only|cpu (?:mode|inference|supported|backend)|runs? on (?:a )?cpu|(?:no |without (?:a )?)gpu(?: required)?|gpu (?:is )?(?:optional|not required))\b|不(?:需要|需|依赖)\s*(?:独显|GPU|显卡)|支持\s*CPU|纯\s*CPU/i,
      /(?:requires?|needs?) (?:an? )?(?:nvidia )?(?:cuda|gpu)|(?:gpu|cuda) (?:is )?(?:mandatory|required)|(?:cpu mode|cpu inference|cpu) (?:is )?not supported|不支持\s*(?:纯\s*)?cpu|必须(?:有|使用)\s*(?:GPU|显卡)|仅支持\s*(?:GPU|CUDA)/i,
    ],
  };
  const facts = { installer: unknown() };
  for (const [key, [yes, no]] of Object.entries(tests)) {
    const conflicts = line =>
      no.test(
        line
          .replace(
            /\bno (?:nvidia )?(?:gpu|cuda|paid (?:account|plan|license|subscription)) (?:is )?required\b/gi,
            ''
          )
          .replace(
            /\b(?:does not|doesn['’]t|do not|not) (?:require|need)s? (?:an? )?(?:paid|gpu|cuda|internet connection)\b/gi,
            ''
          )
          .replace(/(?:不需要|无需)购买/g, '')
      );
    const against = rows.find(({ line }) => conflicts(line));
    const support = rows.find(
      ({ line }) =>
        yes.test(line) &&
        !conflicts(line) &&
        !/(?:cannot|can't|not|doesn't|no longer|without support for) (?:be |run |work |support )?(?:offline|locally|self-host|cpu|windows)|无法(?:在|使用)?\s*(?:本地|离线|CPU)|no windows support/i.test(
          line
        )
    );
    facts[key] = against
      ? {
          value: support ? 'mixed' : 'no',
          source: against.source,
          evidence: against.line.slice(0, 220),
          ...(support ? { also: support.line.slice(0, 180) } : {}),
        }
      : support
        ? positive(support.source, support.line.slice(0, 220))
        : unknown();
  }
  const assets = Array.isArray(release?.assets)
    ? release.assets.slice(0, 150).map(x => String(x?.name || '').slice(0, 180))
    : [];
  const setup = assets.find(
    s =>
      /\.(?:msixbundle|msix|msi|appx|appxbundle)$/i.test(s) || /(?:setup|install(?:er)?)[^/]*\.exe$/i.test(s)
  );
  const binary =
    setup ||
    assets.find(s => /\.(?:exe|msi|msix)$/i.test(s) || /(?:windows|win(?:32|64|[-_.]x64)).*\.zip$/i.test(s));
  if (setup) facts.installer = positive('release', setup);
  else if (binary) facts.installer = { value: 'portable', source: 'release', evidence: binary };
  if (binary)
    facts.windows = ['no', 'mixed'].includes(facts.windows.value)
      ? { ...facts.windows, value: 'mixed', also: binary }
      : positive('release', binary);
  const caveats = [];
  const cost = rows.find(({ line }) =>
    /(?:api[ _-]?key|paid plans?|pricing|billing|subscription|cloud credits|收费|付费|计费|密钥)/i.test(line)
  );
  if (cost)
    caveats.push({ text: '核对外部服务和免费范围', source: cost.source, evidence: cost.line.slice(0, 180) });
  const gpu = rows.find(({ line }) => /\b(?:VRAM|NVIDIA|CUDA)\b|显存/i.test(line));
  if (gpu) caveats.push({ text: '核对显卡与显存要求', source: gpu.source, evidence: gpu.line.slice(0, 180) });
  if (repo.archived) caveats.push({ text: '仓库已归档，更新可能停止', source: 'description', evidence: '' });
  if (!repo.license || ['NOASSERTION', '未标注'].includes(repo.license))
    caveats.push({ text: '许可范围仍需核实', source: 'description', evidence: '' });
  const guide = ruleGuide(repo, readme);
  return {
    facts,
    caveats,
    release: release?.tag_name
      ? { tag: String(release.tag_name).slice(0, 120), notes: summarizeRelease(release.body) }
      : null,
    hasReadme: !!readme,
    summary: guide.summary,
    difficulty: setup ? '较低' : guide.difficulty,
    audience: guide.audience,
    recommendation: guide.recommendation,
    first: setup ? '在 Releases 核对平台、签名与校验说明，再用示例文件试用。' : guide.steps[0],
  };
}

export function isGem(repo) {
  return (
    !repo.archived &&
    Number.isFinite(repo.stars) &&
    repo.stars > 0 &&
    repo.stars <= 5000 &&
    Number.isFinite(repo.gained) &&
    repo.gained >= 30 &&
    repo.gained / repo.stars >= 0.08
  );
}
export function changedSince(mark, repo, tag) {
  if (!mark) return true;
  if (tag && tag !== mark.tag) return true;
  if (repo.pushedAt && mark.pushedAt && Date.parse(repo.pushedAt) > Date.parse(mark.pushedAt)) return true;
  return (
    !!(repo.description && mark.description && repo.description !== mark.description) ||
    !!repo.archived !== !!mark.archived ||
    repo.stars >= (mark.stars || 0) + Math.max(100, Math.ceil((mark.stars || 0) * 0.2))
  );
}

function normalizeReading(raw) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !Object.values(raw).every(e => validRepo(e?.name) && (!e.trial || labels.includes(e.trial)))
  )
    throw bad('试用记录无法读取，已保留原文件。', 422);
  return raw;
}
async function readings() {
  return normalizeReading(await read('reading.json', {}));
}
export async function lensData() {
  const [notes, evidence, watch] = await Promise.all([
    readings().catch(() => null),
    read('evidence.json', {}).catch(() => ({})),
    read('tracking.json', {}).catch(() => ({})),
  ]);
  return { notes: notes || {}, error: !notes, evidence: evidence || {}, watch: watch || {} };
}
let writing = Promise.resolve(),
  caching = Promise.resolve();
export function markRead(repo, { trial, reportId, forget = false, existing = false, tag } = {}) {
  const job = writing.then(async () => {
    if (!validRepo(repo?.name) || (trial !== undefined && trial !== '' && !labels.includes(trial)))
      throw bad('无效的试用状态。');
    const key = titleOf(repo),
      map = await readings();
    const old = map[key] || {};
    if (forget) delete map[key];
    else if (existing) {
      if (!old.trial || trial === undefined) throw bad('试用记录已移除，请刷新列表。', 404);
      map[key] = { ...old, trial, at: new Date().toISOString() };
    } else {
      const state = trial ?? old.trial ?? '';
      map[key] = {
        name: repo.name,
        at: new Date().toISOString(),
        stars: repo.stars || 0,
        description: repo.description || '',
        archived: !!repo.archived,
        pushedAt: repo.pushedAt,
        tag: tag ?? old.tag,
        reportId: reportId ?? old.reportId,
        trial: state,
      };
    }
    const ordered = Object.entries(map).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at));
    await write('reading.json', Object.fromEntries(ordered.filter(([k, v], i) => i < 1500 || v.trial)));
    return map[key] || null;
  });
  writing = job.catch(() => {});
  return job;
}
export function attach(repo, data, reportId) {
  const key = titleOf(repo),
    note = data.notes[key],
    review = data.evidence[key];
  const latest = data.watch[key];
  const tag =
    Date.parse(latest?.releaseAt) > Date.parse(review?.at || '1970-01-01')
      ? latest?.release?.tag
      : review?.release?.tag;
  const changed = !!note && changedSince(note, repo, tag);
  const stale = review && repo.pushedAt && Date.parse(repo.pushedAt) > Date.parse(review.at);
  return {
    ...repo,
    gem: isGem(repo),
    seen: !!note,
    repeat: !!note && !changed && note.reportId !== reportId,
    changed,
    trialStatus: note?.trial || '',
    assessment: review && !stale ? review : null,
    signs: review && !stale ? review.facts : assess(repo).facts,
  };
}
export function dress(report, settings, saved, ignored, data) {
  if (!report?.repos) return report;
  const enriched = { ...report, repos: report.repos.map(r => attach(r, data, report.id)) };
  return personalize(enriched, settings, saved, ignored);
}
export async function weeklyPicks(settings) {
  const history = await read('history.json', []);
  const weekly = Array.isArray(history)
    ? history.filter(e => e?.period === 'weekly' && validReportId(e.id))
    : [];
  const valid = r =>
    r?.period === 'weekly' &&
    !r.stale &&
    validReportId(r.id) &&
    Array.isArray(r.repos) &&
    r.repos.every(repo => validRepo(repo?.name));
  let latest;
  for (const entry of weekly.slice(0, 20)) {
    const report = await read('report-' + entry.id + '.json').catch(() => null);
    if (valid(report) && report.id === entry.id) {
      latest = report;
      break;
    }
  }
  if (!latest) latest = await read('latest.json');
  if (!valid(latest)) return null;
  const report = dress(latest, settings, await favorites(), await ignoredProjects(), await lensData());
  return {
    id: report.id,
    createdAt: report.createdAt,
    picks: report.featured.map(name => ({
      name,
      summary: report.repos.find(r => r.name === name)?.task || '',
    })),
  };
}

async function releaseOf(name) {
  if (await apiCoolingDown(true)) return undefined;
  try {
    const result = await getText(
      'https://api.github.com/repos/' + name + '/releases/latest',
      { Accept: 'application/vnd.github+json' },
      { timeout: 7500, attempts: 1 }
    );
    const release = JSON.parse(result);
    return release?.tag_name && !release.draft ? release : undefined;
  } catch (error) {
    await rememberLimit(error, true).catch(() => {});
    return error.status === 404 ? null : undefined;
  }
}
const active = new Map();
export async function evaluate(repo, { fresh = false, load = getReadme, release = releaseOf } = {}) {
  if (!validRepo(repo.name) || repo.private) throw bad('只支持公开的榜单项目。');
  const key = titleOf(repo);
  const old = (await read('evidence.json', {}).catch(() => ({})))?.[key];
  if (
    !fresh &&
    old &&
    Date.now() - Date.parse(old.at) < (old.partial ? 1800000 : day) &&
    !(Date.parse(repo.pushedAt) > Date.parse(old.at))
  )
    return { ...old, cached: true };
  if (active.has(key)) return active.get(key);
  if (active.size >= 3) throw bad('已有三个项目在核对，请稍候。', 422);
  const job = (async () => {
    const [doc, latest] = await Promise.all([
      load(repo.name).catch(() => null),
      release(repo.name).catch(() => undefined),
    ]);
    if (old && ((!doc?.text && old.hasReadme) || (latest === undefined && old.release))) {
      return {
        ...old,
        cached: true,
        partial: true,
        warning: '本次资料不全，保留上次核对结果，请以仓库最新说明为准。',
      };
    }
    const result = {
      ...assess(repo, doc?.text, latest),
      at: new Date().toISOString(),
      partial: !doc?.text || latest === undefined,
      releaseKnown: latest !== undefined,
    };
    const update = caching.then(async () => {
      const cache = await read('evidence.json', {}).catch(() => ({}));
      const other = Object.entries(cache || {})
        .filter(([name]) => name !== key)
        .slice(0, 179);
      await write('evidence.json', Object.fromEntries([[key, result], ...other]));
    });
    caching = update.catch(() => {});
    await update;
    return result;
  })().finally(() => active.delete(key));
  active.set(key, job);
  return job;
}
export async function evaluatePicks(report, settings) {
  if (!settings.autoEvaluate || report?.stale || report?.period !== 'weekly') return;
  const rated = dress(report, settings, await favorites(), await ignoredProjects(), await lensData());
  for (const name of rated.featured) {
    if (await apiCoolingDown(true)) break;
    const repo = await lookup({ name, reportId: report.id });
    const result = await evaluate(repo);
    if (result.partial && !result.hasReadme) break;
  }
}
