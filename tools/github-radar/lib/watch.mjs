import {summarizeRelease} from './release-notes.mjs';
import { getText } from './trending.mjs';
import { read, write } from './storage.mjs';
import { favorites } from './reports.mjs';
import { validRepo } from './discovery.mjs';

const day = 86400_000;
const nowISO = () => new Date().toISOString();
let refreshing;

export async function apiCoolingDown(anonymous = !process.env.GITHUB_TOKEN) {
  if (!anonymous) return null;
  const limit = await read('api-limit.json').catch(()=>null);
  const at = Date.parse(limit?.retryAt);
  return at>Date.now() && at<Date.now()+day ? limit.retryAt : null;
}

export async function rememberLimit(error, anonymous = !process.env.GITHUB_TOKEN) {
  if (![403,429].includes(error.status)) return null;
  const at = Date.parse(error.retryAt);
  const retryAt = new Date(at>Date.now() && at<Date.now()+day ? at : Date.now()+15*60000).toISOString();
  if (anonymous) await write('api-limit.json',{retryAt});
  return retryAt;
}

export async function github(name,suffix='',accept='application/vnd.github+json') {
  if (!validRepo(name) || !['','/readme','/releases/latest'].includes(suffix)) throw new Error('无效的项目地址。');
  const headers = { Accept:accept };
  if (process.env.GITHUB_TOKEN) headers.Authorization='Bearer '+process.env.GITHUB_TOKEN;
  return getText(`https://api.github.com/repos/${name}${suffix}`,headers,{timeout:8500,attempts:1});
}

export function maintenance(data,now=Date.now()) {
  if (data?.archived) return '已归档';
  const last = Date.parse(data?.pushedAt);
  if (!Number.isFinite(last)) return '维护情况未知';
  const days = Math.max(0,Math.floor((now-last)/day));
  if (days>180) return '半年以上未推送';
  if (days>30) return '最近推送距今 '+days+' 天';
  return '近 30 天有推送';
}

export async function trackedFavorites(entries) {
  const store = await read('tracking.json',{}).catch(()=>({}));
  return entries.map(item=>{
    const current = store?.[item.repo.name.toLowerCase()];
    if (!current?.checkedAt || !Number.isSafeInteger(current.stars)) return item;
    return {...item,tracking:{...current,maintenance:maintenance(current),
      delta: Number.isSafeInteger(item.repo.stars)?current.stars-item.repo.stars:null}};
  });
}

async function check(saved, get, force) {
  const previous = await read('tracking.json',{}).catch(()=>({}));
  const entries = saved.filter(item=>validRepo(item.repo.name));
  const data = Object.fromEntries(entries.map(({repo})=>[repo.name.toLowerCase(),previous?.[repo.name.toLowerCase()]||{}]));
  const pending = entries.filter(({repo})=>{
    const current=data[repo.name.toLowerCase()];
    const last=Date.parse(current.attemptAt||current.checkedAt);
    return force || !Number.isFinite(last) || Date.now()-last>(current.releasePending?15*60000:day);
  }).sort((a,b)=>{
    const last=item=>{const record=data[item.repo.name.toLowerCase()];return record.attemptAt||record.checkedAt||'';};
    return last(a).localeCompare(last(b));
  });
  let retryAt=await apiCoolingDown(), count=0, failed=0;
  for(const {repo} of pending.slice(0,8)){
    if(retryAt) break;
    const key=repo.name.toLowerCase();
    const old=data[key];
    old.attemptAt=nowISO();
    try {
      const info=JSON.parse(await get(repo.name));
      if(info?.private===true)throw Object.assign(new Error('项目已转为私有。'),{status:404});
      if(!Number.isSafeInteger(info.stargazers_count)||typeof info.archived!=='boolean')throw new Error();
      const current = { ...old, stars:info.stargazers_count, archived:info.archived,
        pushedAt:info.pushed_at, checkedAt:nowISO() };
      data[key]=current;
      current.releasePending=true;
      count++;
      try {
        const latest=JSON.parse(await get(repo.name,'/releases/latest'));
        if(typeof latest.tag_name!=='string')throw new Error();
        const tag=latest.tag_name.slice(0,120);
        if(old.release?.tag&&old.release.tag!==tag)current.previousTag=old.release.tag;
        current.release={tag,publishedAt:latest.published_at,notes:summarizeRelease(latest.body)};
        current.releaseAt=nowISO();
      } catch (error) {
        if (error.status!==404) throw error;
        current.release=null;
        current.releaseAt=nowISO();
      }
      delete current.releasePending;
    } catch(error) {
      failed++;
      retryAt=await rememberLimit(error);
      if(!error.status || [401,403,429].includes(error.status))break;
    }
  }
  await write('tracking.json',data);
  return {count,failed,retryAt,remaining:Math.max(0,pending.length-count),entries:await trackedFavorites(saved)};
}

// A bounded batch avoids an unbounded API burst for a large collection.
export async function checkFavorites({get=github,force=false}={}) {
  if (refreshing) return refreshing;
  refreshing=favorites().then(entries=>check(entries,get,force)).finally(()=>{refreshing=null;});
  return refreshing;
}
