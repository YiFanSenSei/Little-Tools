import './lib/scheduled-env.mjs';
import http from 'node:http';
import { readFile, appendFile, mkdir, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { read, write, dataDir, isScanning } from './lib/storage.mjs';
import { completeWeekly, followScheduledReport } from './lib/weekly-followup.mjs';
import { scan, defaults, refillDue, refillDetails } from './lib/scanner.mjs';
import { preferences, saveSettings } from './lib/preferences.mjs';
import { ignoredProjects, ignoreProject, lookup } from './lib/discovery.mjs';
import { checkFavorites, trackedFavorites } from './lib/watch.mjs';
import { publicModel, projectGuide } from './lib/guide.mjs';
import { lensData, dress, evaluate, attach, markRead, evaluatePicks } from './lib/lens.mjs';
import { nextWeekly, weeklyDue } from './lib/schedule.mjs';
import { favorites, setFavorite, validReportId, withComparison } from './lib/reports.mjs';

async function updateWatch() {
  try {
    if ((await favorites()).length) await checkFavorites();
  } catch { /* Optional tracking must never discard the weekly report. */ }
}
async function logError(error) {
  try {
    await mkdir(dataDir, { recursive: true });
    await appendFile(`${dataDir}/errors.log`, `${new Date().toISOString()} ${error.stack || error}\n`);
  } catch {
    console.error('未能保存错误日志，请检查数据目录权限及磁盘空间。');
  }
}
const {version}=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'));
if (process.argv[2]==='--complete-weekly') {
  try { await completeWeekly(process.argv[3]); }
  catch { process.exitCode=1; }
} else if (process.argv.includes('--scan')) {
  try {
    const settings = await read('settings.json', defaults);
    const force = process.argv.includes('--force');
    if (!settings.weeklyEnabled && !force) {
      console.log('每周扫描已暂停。');
    } else {
      const ifDue = !force && !process.argv.includes('--now');
      const report = await scan('weekly', 'scheduled', console.log, { ifDue });
      if (!report) {
        console.log('本周扫描已完成或已暂停，跳过重复任务。');
        if (await refillDue()) await refillDetails();
      }
      else if (report.stale) {
        console.log(`榜单暂不可用，保留 ${report.repos.length} 个缓存项目，数据时间 ${report.dataFetchedAt}`);
        process.exitCode = 2;
      } else {
        console.log(`扫描完成：${report.repos.length} 个项目，报告 ${report.id}，取得 ${report.details.available} 份详情。`);
        const following=await followScheduledReport(report,ifDue).catch(()=>false);
        if (following) console.log('已启动本次周榜的后台详情续查。');
        await updateWatch();
        await evaluatePicks(report,settings).catch(()=>{});
        if (report.warnings.length) console.warn(report.warnings[0]);
      }
    }
  } catch (error) {
    await logError(error);
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const port = Number(process.env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535.');
  let cpuPrev=process.cpuUsage(),tick=performance.now(),cpu=0;
  function resourceStats(){
    const next=process.cpuUsage(),now=performance.now();
    if(now-tick>500){cpu=Math.round((next.user+next.system-cpuPrev.user-cpuPrev.system)/(now-tick))/10;cpuPrev=next;tick=now;}
    return {cpu,rss:process.memoryUsage.rss(),uptime:Math.floor(process.uptime())};
  }
  const token = randomBytes(24).toString('hex');
  const managed = process.argv.includes('--toolbox');
  const installation = createHash('sha256').update(await realpath(fileURLToPath(new URL('.', import.meta.url)))).digest('hex');
  let closing = false, tracking = 0, pendingWrites = 0;
  const busy=()=>job.running||tracking>0||pendingWrites>0;
  let job = { running: false, message: '', error: null };
  let lastAutoAttempt = 0;
  async function launch(period, trigger) {
    if (job.running) return;
    job = { running: true, message: '正在准备扫描…', error: null };
    try {
      const report = await scan(period, trigger, message => { job.message = message; }, { ifDue: trigger === 'scheduled' });
      if (report && !report.stale && report.period==='weekly') {
        tracking++;
        void (async()=>{
          if(trigger==='scheduled')await updateWatch();
          await evaluatePicks(report,await preferences());
        })().catch(()=>{}).finally(()=>{tracking--;});
      }
      const message = report?.stale ? '榜单暂不可用，已展示上次成功数据。' : report ? '扫描完成' : '';
      job = { running: false, message, error: null, reportId: report?.id };
    }
    catch (e) { job = { running: false, message: '扫描失败，已保留上次结果', error: e.message }; await logError(e); }
  }
  let lastRefillAttempt = 0;
  async function refill(id,manual) {
    job={running:true,message:'正在补充仓库详情…',error:null};
    try {
      const result=await refillDetails({id,manual,progress:message=>{job.message=message;}});
      job={running:false,message:result?'详情已更新':'没有待补全的项目',error:null,reportId:result?.id};
    }catch(error){
      job={running:false,message:'原报告已保留',error:'本次未能补充详情，将在之后重试。'};
      await logError(error);
    }
  }
  async function scheduledTick() {
    try {
      const settings = await read('settings.json', defaults);
      const state = await read('schedule-state.json', {});
      if(job.running || await isScanning() || closing)return;
      if (weeklyDue(settings,state) && Date.now() - lastAutoAttempt > 3600_000) {
        lastAutoAttempt = Date.now(); await launch('weekly', 'scheduled');
      } else if (Date.now()-lastRefillAttempt>=60000) {
        lastRefillAttempt=Date.now();
        const id=await refillDue();
        if(id&&!job.running&&!closing)await refill(id,false);
      }
    } catch (e) { await logError(e); }
  }
  const assets = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/lens.js':['lens.js','text/javascript'], '/lens.css':['lens.css','text/css'], '/style.css': ['style.css', 'text/css'] };
  async function body(req) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 8192) throw Object.assign(new Error('请求内容过大'), { status: 413 });
      chunks.push(chunk);
    }
    try {
      const data = bytes ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch { /* Report malformed JSON as a client error. */ }
    throw Object.assign(new Error('请提交有效的 JSON 对象'), { status: 400 });
  }
  const server = http.createServer(async (req, res) => {
    let writing=false;
    const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
    try {
      if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return send(403, { error: '不允许的 Host' });
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) return send(403, { error:'请从本地应用页面操作' });
      if (closing) {
        res.setHeader('Connection','close');
        return send(503,{error:'服务正在退出。'});
      }
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      if (req.method === 'POST' && req.headers['x-radar-token'] !== token) return send(403, { error: '请从本地应用页面操作' });
      if(req.method==='POST'&&url.pathname!=='/api/stop'){
        writing=true;
        pendingWrites++;
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const [settings, task, external] = await Promise.all([preferences(),read('windows-task.json'),isScanning()]);
        return send(200,{app:'github-radar',version,managed,installation,token:managed?token:undefined,
          stats:resourceStats(),busy:busy()||external,weekly:!!settings.weeklyEnabled,systemTask:!!task,
          next:settings.weeklyEnabled?nextWeekly(new Date(),settings):null});
      }
      if (req.method === 'POST' && url.pathname === '/api/stop') {
        if (!managed) return send(403,{error:'此服务由独立入口启动，请从原窗口退出。'});
        if (await isScanning() || busy() || closing) return send(409,{error:'请等待当前扫描、核对或保存完成。'});
        closing=true;
        clearInterval(timer);
        res.setHeader('Connection','close');
        res.once('finish',()=>server.closeIdleConnections());
        send(200,{ok:true});
        server.close();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const [settings, latest, history, task, saved, degraded, ignored] = await Promise.all([
          preferences(), read('latest.json'), read('history.json', []), read('windows-task.json'),
          favorites().then(entries => ({ entries,names: entries.map(item => item.repo.name) }), error => ({
            names: [], error: error.status === 422 ? error.message : '暂时无法读取本地收藏，请检查数据目录权限。'
          })),
          read('degraded.json').catch(error => { if (error instanceof SyntaxError) return null; throw error; }),
          ignoredProjects().then(items=>({items}),()=>({items:[],error:'已隐藏列表无法读取，已保留原文件。'}))
        ]);
        const lens=await lensData();
        const trials=Object.values(lens.notes).filter(n=>n.trial).sort((a,b)=>b.at.localeCompare(a.at));
        const displayed = degraded?.stale && Array.isArray(degraded.repos) && (!latest || degraded.createdAt > latest.createdAt)
          ? degraded : latest;
        const external = !job.running && await isScanning();
        return send(200, {
          app: 'github-radar', version, token, settings,
          latest: dress(await withComparison(displayed, history),settings,saved.entries,ignored.items,lens),history,
          trials,readingError:lens.error,
          ignored:ignored.items.map(item=>item.name),ignoredError:ignored.error,model:publicModel(),
          favorites: saved.names, favoritesError: saved.error || null,
          job: external ? { running: true, message: '系统任务正在扫描，结果完成后会自动显示。', error: null } : job,
          nextRun: settings.weeklyEnabled ? nextWeekly(new Date(),settings) : null, task
        });
      }
      if (url.pathname === '/api/favorites') {
        if(['GET','POST'].includes(req.method)){
          const entries=await trackedFavorites(req.method==='GET'?await favorites():await setFavorite(await body(req)));
          const lens=await lensData();
          return send(200,entries.map(item=>({...item,repo:attach(item.repo,lens)})));
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/report') {
        const id = url.searchParams.get('id');
        if (!validReportId(id)) return send(400, { error: '报告编号无效' });
        const report = await read(`report-${id}.json`);
        if (!report) return send(404, { error: '未找到报告' });
        return send(200, dress(await withComparison(report, await read('history.json', [])),await preferences(),
          await favorites().catch(()=>[]),await ignoredProjects().catch(()=>[]),await lensData()));
      }
      if (req.method === 'POST' && url.pathname === '/api/ignore') {
        const items=await ignoreProject(await body(req));
        return send(200,items.map(item=>item.name));
      }
      if(req.method==='POST'&&['/api/evaluate','/api/trial'].includes(url.pathname)){
        const input=await body(req);
        if(input.existing===true&&url.pathname==='/api/trial'){
          return send(200,await markRead({name:input.name},{trial:input.trial,existing:true}));
        }
        if(input.forget===true&&url.pathname==='/api/trial'){
          await markRead({name:input.name},{forget:true});
          return send(200,{removed:true});
        }
        const repo=await lookup(input,input.reportId?[]:await favorites());
        if(url.pathname==='/api/evaluate'){
          const evaluation=await evaluate(repo,{fresh:input.fresh===true});
          if(input.single===true)await markRead(repo,{reportId:input.reportId,tag:evaluation.release?.tag}).catch(()=>{});
          return send(200,evaluation);
        }
        const lens=await lensData(),key=repo.name.toLowerCase();
        return send(200,await markRead(repo,{trial:input.trial,reportId:input.reportId,tag:lens.watch[key]?.release?.tag||lens.evidence[key]?.release?.tag}));
      }
      if (req.method === 'POST' && url.pathname === '/api/guide') {
        const input=await body(req);
        const repo=await lookup(input,input.reportId?[]:await favorites());
        const model=publicModel();
        if(input.mode==='model' && (!model.configured || (!model.local && input.confirmHost!==model.host))) {
          return send(400,{error:'请在页面核对模型服务地址后重试。'});
        }
        const result=await projectGuide(repo,{mode:input.mode,fresh:input.fresh===true});
        const data=await lensData(),key=repo.name.toLowerCase();
        await markRead(repo,{reportId:input.reportId,tag:data.watch[key]?.release?.tag||data.evidence[key]?.release?.tag}).catch(()=>{});
        return send(200,result);
      }
      if (req.method === 'POST' && url.pathname === '/api/watch') {
        if (job.running || await isScanning())return send(409,{error:'正在更新榜单，请稍后再试。'});
        const result=await checkFavorites({force:true});
        const lens=await lensData();
        result.entries=result.entries.map(item=>({...item,repo:attach(item.repo,lens)}));
        return send(200,result);
      }
      if (req.method === 'POST' && url.pathname === '/api/refill') {
        const {id}=await body(req);
        if(!validReportId(id))return send(400,{error:'报告编号无效。'});
        if(job.running||await isScanning())return send(409,{error:'请等待当前任务结束。'});
        void refill(id,true);
        return send(202,{ok:true});
      }
      if (req.method === 'POST' && url.pathname === '/api/scan') {
        const { period = 'weekly' } = await body(req);
        if (!['daily', 'weekly', 'monthly'].includes(period)) return send(400, { error: '无效周期' });
        if (await isScanning() || job.running) return send(409, { error: '已有扫描正在进行' });
        void launch(period, 'manual'); return send(202, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const input = await body(req);
        const settings=await saveSettings(input);
        lastAutoAttempt=0;
        return send(200, settings);
      }
      if (req.method === 'GET' && Object.hasOwn(assets, url.pathname)) {
        const [name, type] = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
        return res.end(await readFile(fileURLToPath(new URL(`./web/${name}`, import.meta.url))));
      }
      send(404, { error: '未找到内容' });
    } catch (error) {
      if ([400, 404, 413, 422].includes(error.status)) return send(error.status, { error: error.message });
      await logError(error);
      if (!res.headersSent) send(500, { error: '本地数据读写失败，请检查数据目录和 errors.log。' });
      else res.end();
    } finally {
      if(writing)pendingWrites--;
    }
  });
  server.listen(port, '127.0.0.1', () => { console.log(`GitHub Radar 已启动：http://127.0.0.1:${port}`); void scheduledTick(); });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已被占用。请打开现有应用，或设置 PORT 使用其他端口。` : e.message); process.exitCode = 1; });
  const timer = setInterval(scheduledTick, 60000); timer.unref();
}
