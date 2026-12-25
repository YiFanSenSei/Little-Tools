import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { uniqueInterests } from './analyze.mjs';
import { scheduleOf } from './schedule.mjs';
import { read, write } from './storage.mjs';

export const defaults = { interests: ['AI', 'developer', 'productivity'], weeklyEnabled: true, autoEvaluate:false, suppressSeen:true, topics:['CAD,AutoCAD,DXF,STEP','OCR,截图,screen capture','local-first,offline,本地'], ...scheduleOf() };
const execute = promisify(execFile);
const installer = fileURLToPath(new URL('../scripts/install-task.ps1', import.meta.url));
let queue = Promise.resolve();

export async function preferences() {
  const settings = await read('settings.json', defaults);
  return { ...defaults, ...settings, ...scheduleOf(settings) };
}

async function syncTask(schedule) {
  if (process.platform !== 'win32' || !await read('windows-task.json')) return;
  await execute('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',installer,
    '-UpdateOnly','-Weekday',String(schedule.weekday),'-Time',schedule.time], { timeout:30000, windowsHide:true });
}

export function saveSettings(input, sync = syncTask) {
  const pending = queue.then(async () => {
    if (!Array.isArray(input.interests) || input.interests.length > 15 ||
        input.interests.some(x => typeof x !== 'string' || x.length > 40) || typeof input.weeklyEnabled !== 'boolean') {
      throw Object.assign(new Error('最多 15 个兴趣词，每个不超过 40 字'), { status:400 });
    }
    const previous = await preferences();
    const schedule = scheduleOf({ ...previous, ...input });
    const updated = { ...previous, interests:uniqueInterests(input.interests), weeklyEnabled:input.weeklyEnabled, ...schedule };
    if (input.topics!==undefined) {
      if(!Array.isArray(input.topics)||input.topics.length>10||input.topics.some(t=>typeof t!=='string'||t.length>100)) {
        throw Object.assign(new Error('最多保存 10 个专题，每行不超过 100 字。'),{status:400});
      }
      updated.topics=[...new Set(input.topics.map(t=>t.trim()).filter(Boolean))];
    }
    for(const key of ['autoEvaluate','suppressSeen'])if(typeof input[key]==='boolean')updated[key]=input[key];
    const changed = schedule.weekday !== previous.weekday || schedule.time !== previous.time;
    if (changed) {
      updated.scheduleChangedAt = new Date().toISOString();
      try { await sync(schedule); }
      catch {
        throw Object.assign(new Error('已有 Windows 任务无法同步，已保留原设置。请检查计划任务或重新运行安装脚本。'), { status:422 });
      }
    }
    try { await write('settings.json',updated); }
    catch (error) {
      if (changed) await sync(previous).catch(()=>{});
      throw error;
    }
    return updated;
  });
  queue = pending.catch(()=>{});
  return pending;
}
