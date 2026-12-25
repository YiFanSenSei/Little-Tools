import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { dataDir, isScanning, read } from './storage.mjs';
import { favorites, validReportId } from './reports.mjs';
import { refillDetails } from './scanner.mjs';
import { checkFavorites } from './watch.mjs';

const maxLifetime=90*60_000;
const maxBatches=8;
const entry=fileURLToPath(new URL('../server.mjs',import.meta.url));

// No extra Windows task. The existing weekly launcher may start one bounded
// child for the freshly committed report. Manual CLI runs remain one-shot.
export async function followScheduledReport(report, scheduled, launch=spawn) {
  if (!scheduled || !report || report.trigger!=='scheduled' || report.period!=='weekly' ||
      report.stale || !validReportId(report.id) || !report.refill?.count || !report.refill?.next) return false;
  const record=await read('windows-task.json').catch(()=>null);
  if(!/^GitHubRadar-Weekly-[A-F0-9]{8}$/.test(record?.name))return false;
  const env={...process.env,RADAR_DATA_DIR:dataDir};
  for (const key of Object.keys(env)) if (/^RADAR_MODEL_/i.test(key)) delete env[key];
  return new Promise(resolve=>{
    const child=launch(process.execPath,[entry,'--complete-weekly',report.id],{
      cwd:fileURLToPath(new URL('../',import.meta.url)), detached:true, windowsHide:true, stdio:'ignore', env
    });
    child.once('error',()=>resolve(false));
    child.once('spawn',()=>{child.unref();resolve(true);});
  });
}

export async function completeWeekly(id,{
  now=Date.now, sleep=wait, complete=refillDetails, watch=checkFavorites, busy=isScanning
}={}) {
  if (!validReportId(id)) return 0;
  const deadline=now()+maxLifetime;
  let batches=0;
  while (batches<maxBatches && now()<deadline) {
    const [settings,history,report]=await Promise.all([
      read('settings.json',{}),read('history.json',[]),read('report-'+id+'.json')
    ]);
    const latest=Array.isArray(history)&&history.find(row=>row?.period==='weekly');
    if (settings.weeklyEnabled===false || latest?.id!==id || !report || report.id!==id ||
        report.period!=='weekly' || report.trigger!=='scheduled' || report.stale)break;
    const next=Date.parse(report.refill?.next);
    if(!report.refill?.count||!Number.isFinite(next)||next>=deadline)break;
    const remaining=next-now();
    if (remaining>0 || await busy()) {
      await sleep(remaining>0?Math.min(remaining,60_000):10_000);
      continue;
    }
    try {
      // The foreground process and the worker share the scanner lock. The
      // winner re-checks the due time and report identity before any request.
      const updated=await complete({id,weeklyOnly:true,now:now()});
      if (!updated) {
        // A concurrent refill may have finished between the busy check and lock.
        const current=await read('report-'+id+'.json');
        if (Date.parse(current?.refill?.next)>now()) continue;
        break;
      }
      batches++;
      if (!updated.refill.count) {
        const preferences=await read('settings.json',{});
        if (preferences.weeklyEnabled!==false && (await favorites().catch(()=>[])).length) await watch().catch(()=>{});
        break;
      }
    }catch(error){
      if(!await busy())throw error;
      await sleep(10_000);
    }
  }
  return batches;
}
