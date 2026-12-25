import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, readFile, utimes, cp, copyFile } from 'node:fs/promises';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';

test('an interrupted scan can be recovered by only one of several simultaneous processes', { timeout: 20000 }, async () => {
  const root = path.resolve('data', 'tests');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'locks-'));
  assert.equal(path.dirname(dir), root);
  const children = [];
  const start = () => {
    const code = `
      import {lock} from './lib/storage.mjs';
      let release;
      try { release = await lock(); }
      catch (error) {
        if (!error.message.includes('正在运行')) throw error;
      }
      process.on('message', async () => {
        if (release) { await release(); await release(); }
        process.disconnect();
      });
      process.send(Boolean(release));
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, RADAR_DATA_DIR: dir }, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    });
    children.push(child);
    return Promise.race([once(child, 'message').then(([won]) => won), once(child, 'exit').then(() => {
      throw new Error('Lock test exited early');
    })]);
  };
  try {
    const file = path.join(dir, 'scan.lock');
    await writeFile(file, 'interrupted');
    const old = new Date(Date.now() - 120000);
    await utimes(file, old, old);
    const results = await Promise.all(Array.from({ length: 6 }, start));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(Number(await readFile(file, 'utf8')), children[results.indexOf(true)].pid);
    assert.equal(await start(), false);
    await Promise.all(children.map(async child => {
      const exited = once(child, 'exit');
      child.send('release');
      assert.equal((await exited)[0], 0);
    }));
    await assert.rejects(readFile(file), { code: 'ENOENT' });
  } finally {
    for (const child of children) {
      if (child.exitCode === null && !child.signalCode) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('the Windows scheduled command skips an already completed week or a paused schedule', async () => {
  const root = path.resolve('data', 'tests');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, 'scheduled-'));
  assert.equal(path.dirname(dir), root);
  try {
    const env = { ...process.env, RADAR_DATA_DIR: dir, RADAR_PROXY: 'invalid://offline' };
    delete env.GITHUB_TOKEN;
    delete env.RADAR_NETWORK_MODE;
    const run = () => promisify(execFile)(process.execPath, ['server.mjs', '--scan'], { env, windowsHide: true });
    await writeFile(path.join(dir, 'schedule-state.json'), JSON.stringify({ lastSuccess: new Date().toISOString() }));
    assert.match((await run()).stdout, /跳过重复任务/);
    await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ weeklyEnabled: false }));
    assert.match((await run()).stdout, /已暂停/);
    await assert.rejects(readFile(path.join(dir, 'history.json')), { code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('local HTTP API validates host, mutation token and settings; serves app and persists preferences', async () => {
  const root = path.resolve('data', 'tests');
  await mkdir(root, {recursive:true});
  const dir = await mkdtemp(path.join(root, 'http-'));
  assert.equal(path.dirname(dir), root);
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({interests:[], weeklyEnabled:false}));
  const earlier = { id: '10-1', period: 'weekly', createdAt: '2026-11-02T01:00:00Z', repos: [{ name: 'test/old', rank: 4 }] };
  const latest = { id: '20-1', period: 'weekly', createdAt: '2026-11-09T01:00:00Z', repos: [
    { name: 'test/new', rank: 2 }, { name: 'test/old', rank: 1 }
  ] };
  await writeFile(path.join(dir, 'history.json'), JSON.stringify([latest, { id: '19-1', period: 'daily' }, { id: '18-1', period: 'weekly' }, earlier]));
  await writeFile(path.join(dir, 'latest.json'), JSON.stringify(latest));
  await writeFile(path.join(dir, 'report-18-1.json'), 'not JSON');
  for (const report of [latest, earlier]) await writeFile(path.join(dir, `report-${report.id}.json`), JSON.stringify(report));
  const port = 22000 + Math.floor(Math.random()*10000);
  const child = spawn(process.execPath, ['server.mjs'], {cwd:process.cwd(), env:{...process.env, PORT:String(port), RADAR_DATA_DIR:dir}, stdio:['ignore','pipe','pipe']});
  try {
    await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(()=>{throw new Error('server exited before ready');}), new Promise((_,reject)=>{setTimeout(()=>reject(new Error('server startup timed out')),5000).unref();})]);
    const base=`http://127.0.0.1:${port}`;
    const initial=await (await fetch(`${base}/api/state`)).json();
    assert.equal(initial.settings.weeklyEnabled, false);
    assert.equal(initial.nextRun, null);
    assert.equal((await fetch(`${base}/api/settings`,{method:'POST',body:'{}'})).status,403);
    const options={method:'POST',headers:{'Content-Type':'application/json','X-Radar-Token':initial.token},body:JSON.stringify({interests:[' CLI ', 'cli', 'Cli'],weeklyEnabled:false})};
    assert.equal(initial.latest.comparison.newCount, 1);
    assert.equal(initial.latest.comparison.upCount, 1);
    assert.deepEqual(initial.favorites, []);
    const original = await (await fetch(`${base}/api/report?id=10-1`)).json();
    assert.equal(original.comparison, null);
    const health=await (await fetch(base+'/api/health')).json();
    assert.equal(health.managed,false);
    for (const key of ['token','history','interests','latest'])assert.ok(!(key in health));
    assert.equal((await fetch(base+'/api/stop',options)).status,403);
    assert.equal((await fetch(base+'/api/health',{headers:{Origin:'https://example.org'}})).status,403);
    const save = data => fetch(`${base}/api/favorites`, { ...options, body: JSON.stringify(data) });
    assert.equal((await fetch(`${base}/api/favorites`, { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await save({ name: 'test/new', reportId: '../settings', saved: true })).status, 400);
    assert.equal((await save({ name: 'test/invented', reportId: latest.id, saved: true })).status, 404);
    const saves = await Promise.all(latest.repos.map(repo => save({
      name: repo.name, saved: true, reportId: latest.id, repo: { name: 'forged/name' }
    })));
    assert.ok(saves.every(response => response.ok));
    const entries = await (await fetch(`${base}/api/favorites`)).json();
    assert.deepEqual(entries.map(entry => entry.repo.name).sort(), ['test/new', 'test/old']);
    assert.equal((await save({ name: 'test/old', reportId: latest.id, saved: true })).status, 200);
    const trial = data=>fetch(base+'/api/trial',{...options,body:JSON.stringify(data)});
    const initialTrial=await (await trial({name:'test/new',trial:'later'})).json();
    assert.equal(initialTrial.trial,'later');
    assert.equal((await save({ name: 'Test/NEW', saved: false })).status, 200);
    const edited=await (await trial({name:'test/new',trial:'using',existing:true,description:'untrusted'})).json();
    assert.equal(edited.trial,'using');
    assert.equal(edited.description,initialTrial.description);
    assert.equal((await trial({name:'test/new',trial:'',existing:true})).status,200);
    assert.equal((await trial({name:'test/new',trial:'trying',existing:true})).status,404);
    assert.deepEqual((await (await fetch(`${base}/api/state`)).json()).favorites, ['test/old']);
    for (const broken of ['not JSON', '{"repo":"bad"}', '[{"repo":{"name":"x/y","topics":4}}]']) {
      await writeFile(path.join(dir, 'favorites.json'), broken);
      await writeFile(path.join(dir, 'degraded.json'), 'invalid cache');
      const state = await (await fetch(`${base}/api/state`)).json();
      assert.equal(state.latest.id, latest.id);
      assert.match(state.favoritesError, /停止写入/);
      assert.equal((await fetch(`${base}/api/favorites`)).status, 422);
      assert.equal((await save({ name: 'test/old', saved: false })).status, 422);
      assert.equal(await readFile(path.join(dir, 'favorites.json'), 'utf8'), broken);
    }
    await writeFile(path.join(dir, 'favorites.json'), JSON.stringify(entries));
    assert.equal((await (await fetch(`${base}/api/state`)).json()).favoritesError, null);
    for (const body of ['null', '[1]', '{']) {
      assert.equal((await fetch(`${base}/api/settings`, { ...options, body })).status, 400);
    }
    assert.equal((await fetch(`${base}/api/settings`, { ...options, body: 'x'.repeat(8193) })).status, 413);
    assert.equal((await fetch(`${base}/api/settings`,options)).status,200);
    assert.deepEqual((await (await fetch(`${base}/api/state`)).json()).settings.interests,['CLI']);
    assert.equal((await fetch(`${base}/api/report?id=../../settings`)).status,400);
    assert.equal((await fetch(`${base}/api/scan`,{...options,body:JSON.stringify({period:'invalid'})})).status,400);
    const hostStatus = await new Promise((resolve,reject) => {
      const request = http.get(`${base}/api/state`, {headers:{Host:'evil.example'}}, response => { response.resume(); resolve(response.statusCode); });
      request.on('error',reject);
    });
    assert.equal(hostStatus,403);
    const page=await fetch(base);
    assert.equal(page.status,200);
    assert.match(await page.text(),/GitHub Radar/);
  } finally {
    if (child.exitCode === null) { const exited=once(child,'exit'); child.kill(); await exited; }
    await rm(dir,{recursive:true,force:true});
  }
});


test('toolbox stop requires an authenticated, idle managed server and frees the HTTP port',async()=>{
  const root=path.resolve('data','tests');
  await mkdir(root,{recursive:true});
  const dir=await mkdtemp(path.join(root,'owned-'));
  const port=32001+Math.floor(Math.random()*9500);
  const base='http://127.0.0.1:'+port;
  await writeFile(path.join(dir,'settings.json'),JSON.stringify({interests:['not-in-health'],weeklyEnabled:false}));
  const child=spawn(process.execPath,['server.mjs','--toolbox'],{windowsHide:true,
    env:{...process.env,RADAR_DATA_DIR:dir,PORT:String(port)},stdio:['ignore','pipe','pipe']});
  try{
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('server not available')})]);
    const info=await (await fetch(base+'/api/health')).json();
    assert.equal(info.managed,true);
    assert.doesNotMatch(JSON.stringify(info),/not-in-health/);
    const stop=token=>fetch(base+'/api/stop',{method:'POST',headers:{'X-Radar-Token':token}});
    assert.equal((await stop('invalid')).status,403);
    await writeFile(path.join(dir,'scan.lock'),String(process.pid));
    assert.equal((await stop(info.token)).status,409);
    assert.ok((await (await fetch(base+'/api/health')).json()).busy);
    await rm(path.join(dir,'scan.lock'));
    // A slow write must keep the store in use until the handler has finished.
    const slow=http.request(base+'/api/trial',{method:'POST',headers:{'X-Radar-Token':info.token}});
    const response=once(slow,'response');
    slow.write('{"name":"demo/sample",');
    let pending=false;
    for(let n=0;n<25&&!pending;n++){
      pending=(await (await fetch(base+'/api/health')).json()).busy;
      if(!pending)await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.equal(pending,true);
    assert.equal((await stop(info.token)).status,409);
    slow.end('"forget":true}');
    const [saved]=await response;
    saved.resume();
    assert.equal(saved.statusCode,200);
    const exited=once(child,'exit');
    assert.equal((await stop(info.token)).status,200);
    await Promise.race([exited,new Promise((_,reject)=>setTimeout(()=>reject(Error('exit timeout')),6000).unref())]);
    assert.equal(child.exitCode,0);
    await assert.rejects(fetch(base+'/api/health',{signal:AbortSignal.timeout(4000)}));
  }finally{
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}
    await rm(dir,{recursive:true,force:true});
  }
});

test('a scheduled worker fills its original report from cache without rewriting history or schedule', {timeout:20000}, async()=>{
  const root=path.resolve('data','tests');
  await mkdir(root,{recursive:true});
  const dir=await mkdtemp(path.join(root,'complete-'));
  assert.equal(path.dirname(dir),root);
  const write=(file,value)=>writeFile(path.join(dir,file),JSON.stringify(value));
  const read=async file=>JSON.parse(await readFile(path.join(dir,file),'utf8'));
  try {
    const createdAt=new Date(Date.now()-60000).toISOString();
    const repo={name:'test/day',rank:1,stars:12,gained:2,description:'Local test'};
    const report={id:'12345-1',period:'weekly',trigger:'scheduled',createdAt,repos:[repo],details:{available:0},warnings:[],
      refill:{attempt:0,count:1,next:createdAt}};
    const history=[{id:report.id,period:'weekly',createdAt,count:1,trigger:'scheduled'}];
    const state={lastSuccess:createdAt};
    const name='report-'+report.id+'.json';
    await write('settings.json',{weeklyEnabled:true,interests:[]});
    await write('history.json',history);
    await write('schedule-state.json',state);
    await write('metadata-cache.json',{[repo.name]:{savedAt:new Date().toISOString(),
      repo:{...repo,enriched:true,archived:false,topics:['desktop'],license:'MIT'}}});
    await write(name,report);
    await write('latest.json',report);
    const env={...process.env,RADAR_DATA_DIR:dir,RADAR_PROXY:'invalid://offline'};
    delete env.GITHUB_TOKEN;
    const run=()=>promisify(execFile)(process.execPath,['server.mjs','--complete-weekly',report.id],
      {env,cwd:process.cwd(),windowsHide:true,timeout:7000});
    await run();
    const updated=await read(name);
    assert.equal(updated.id,report.id);
    assert.equal(updated.createdAt,createdAt);
    assert.equal(updated.refill.count,0);
    assert.equal(updated.details.available,1);
    assert.equal(updated.repos[0].license,'MIT');
    await run();
    assert.deepEqual(await read(name),updated);
    assert.deepEqual(await read('latest.json'),updated);
    assert.deepEqual(await read('history.json'),history);
    assert.deepEqual(await read('schedule-state.json'),state);
  } finally { await rm(dir,{force:true,recursive:true}); }
});

test('legacy weekly invocation loads the project env before choosing a data directory and respects explicit overrides', {timeout:20000},async()=>{
  const root=path.resolve('data','tests');
  await mkdir(root,{recursive:true});
  const dir=await mkdtemp(path.join(root,'old-task-'));
  assert.equal(path.dirname(dir),root);
  try {
    const fromEnv=path.join(dir,'本机 周榜');
    const other=path.join(dir,'overridden');
    await mkdir(fromEnv);
    await mkdir(other);
    await Promise.all([
      cp('lib',path.join(dir,'lib'),{recursive:true}),
      copyFile('server.mjs',path.join(dir,'server.mjs')),
      copyFile('package.json',path.join(dir,'package.json')),
      writeFile(path.join(dir,'.env'),'RADAR_DATA_DIR="./本机 周榜"\nRADAR_PROXY=invalid://offline\n'),
      writeFile(path.join(fromEnv,'settings.json'),JSON.stringify({weeklyEnabled:false})),
      writeFile(path.join(other,'schedule-state.json'),JSON.stringify({lastSuccess:new Date().toISOString()}))
    ]);
    const env={...process.env};
    for (const name of Object.keys(env)) if (/^(?:RADAR_|GITHUB_TOKEN$)/i.test(name)) delete env[name];
    const run=(args,overrides)=>promisify(execFile)(process.execPath,[...args,'server.mjs','--scan'],
      {env:{...env,...overrides},cwd:dir,windowsHide:true,timeout:5000});
    for(const args of [[],['--env-file-if-exists=.env']]){
      assert.match((await run(args)).stdout,/已暂停/);
      assert.match((await run(args,{RADAR_DATA_DIR:other})).stdout,/跳过重复任务/);
    }
    for(const data of [fromEnv,other,path.join(dir,'data')]){
      await assert.rejects(readFile(path.join(data,'history.json')),{code:'ENOENT'});
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('Windows ownership check accepts only this exact installation and the two known scheduled commands',
  {skip:process.platform!=='win32',timeout:20000},async()=>{
    const script=String.raw`
$ErrorActionPreference='Stop'
. .\scripts\task-location.ps1
$root=(Resolve-Path -LiteralPath '.').Path
$info=Get-RadarTaskLocation $root
$action=[pscustomobject]@{Arguments=$info.Arguments;Execute=$info.Node;WorkingDirectory=$root}
$task=[pscustomobject]@{TaskPath='\';TaskName=$info.Name;Actions=@($action)}
function Test-Refusal {
  try {Assert-RadarTaskOwner $task $info $root} catch {return}
  throw 'Unexpected ownership match'
}
Assert-RadarTaskOwner $task $info $root
$action.Arguments='"'+(Join-Path $root 'server.mjs')+'" --scan'
Assert-RadarTaskOwner $task $info $root
$action.Arguments+=' --force'
Test-Refusal
$action.Arguments=$info.Arguments
$action.Execute=Join-Path $root 'other\node.exe'
Test-Refusal
$action.Execute=$info.Node
$action.WorkingDirectory=Join-Path $root 'other'
Test-Refusal
$action.WorkingDirectory=$root
$task.Actions=@($action,$action)
Test-Refusal
Write-Output 'Verified ownership'
`;
    const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
      '-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000});
    assert.match(result.stdout,/Verified ownership/);
});
