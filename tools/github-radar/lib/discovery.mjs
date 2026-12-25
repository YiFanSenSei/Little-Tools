import { read, write } from './storage.mjs';
import { analyze } from './analyze.mjs';
import { validReportId } from './reports.mjs';

const bad = (message,status=400) => Object.assign(new Error(message),{status});
export function validRepo(name) {
  return typeof name === 'string' && /^[a-z\d][a-z\d-]{0,38}\/[\w.-]{1,100}$/i.test(name) &&
    !['.','..'].includes(name.split('/')[1]);
}

export async function lookup({name,reportId}, saved = []) {
  if (!validRepo(name)) throw bad('无效的仓库名称。');
  if (reportId != null && !validReportId(reportId)) throw bad('报告编号无效。');
  let project;
  if (reportId) {
    const report = await read(`report-${reportId}.json`) || await read('degraded.json');
    if (report?.id === reportId) project = report.repos?.find(repo=>repo.name===name);
  } else project = saved.find(item=>item.repo.name===name)?.repo;
  if (!project) throw bad('此项目不在对应的报告或收藏中。',404);
  return project;
}

export async function ignoredProjects() {
  try {
    const items = await read('ignored.json',[]);
    if (Array.isArray(items) && items.every(item=>validRepo(item?.name))) return items;
  } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  throw bad('已隐藏列表无法读取。请先检查 ignored.json，原文件已保留。',422);
}

let updating = Promise.resolve();
export function ignoreProject({name,reportId,ignored}) {
  const action = updating.then(async()=>{
    if (!validRepo(name) || typeof ignored !== 'boolean') throw bad('隐藏设置无效。');
    const items = (await ignoredProjects()).filter(item=>item.name.toLowerCase()!==name.toLowerCase());
    if (ignored) {
      const repo = await lookup({name,reportId});
      items.unshift({name,category:repo.category,topics:repo.topics?.slice(0,12)||[],language:repo.language});
    }
    await write('ignored.json',items);
    return items;
  });
  updating = action.catch(()=>{});
  return action;
}

function affinity(repo, examples) {
  const topics = new Set(repo.topics || []);
  let best = 0;
  for (const item of examples) {
    if (item.name.toLowerCase() === repo.name.toLowerCase()) continue;
    const category = repo.category !== '其他发现' && repo.category === item.category;
    const shared = (item.topics || []).filter(topic=>topics.has(topic)).length;
    const language = repo.language && repo.language !== '未标注' && repo.language===item.language;
    if (category || shared) best = Math.max(best, (category?4:0)+Math.min(6,shared*3)+(language?1:0));
  }
  return best;
}

export function personalize(report,settings,saved=[],ignored=[]) {
  if (!report?.repos) return report;
  const positive = saved.map(item=>item.repo);
  const hidden = new Set(ignored.map(repo=>repo.name.toLowerCase()));
  const favorites = new Set(positive.map(repo=>repo.name.toLowerCase()));
  const repos = report.repos.map(item=>{
    const repo = analyze({...item,gained:item.gained||0,stars:item.stars||0}, settings.interests);
    const bonus=affinity(repo,positive)-affinity(repo,ignored);
    if (bonus>0) repo.reasons.push(`与收藏项目的分类或主题相近，偏好加 ${bonus} 分。`);
    if (bonus<0) repo.reasons.push(`与已隐藏项目的分类或主题相近，偏好减 ${-bonus} 分。`);
    repo.score=Math.min(100,Math.max(0,repo.score+bonus));
    return {...repo,hidden:hidden.has(repo.name.toLowerCase())};
  }).sort((a,b)=>b.score-a.score||a.rank-b.rank);
  // Favor fresh discoveries and different use cases without changing the official rank.
  const candidates = repos.filter(r=>!r.hidden&&!r.archived&&r.trialStatus!=='skip'&&(!settings.suppressSeen||!r.repeat));
  const featured = [], categories = new Set();
  for (const pass of [0,1,2]) {
    for (const repo of candidates) {
      if (featured.length>=5 || featured.includes(repo.name)) continue;
      if (pass < 2 && favorites.has(repo.name.toLowerCase())) continue;
      if (pass === 0 && categories.has(repo.category)) continue;
      categories.add(repo.category);
      featured.push(repo.name);
    }
  }
  return {...report,repos,featured};
}
