import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';

const root = path.resolve('data','tests');
await mkdir(root,{recursive:true});
const dir=await mkdtemp(path.join(root,'discovery-'));
assert.equal(path.dirname(dir),root);
process.env.RADAR_DATA_DIR=dir;
process.env.RADAR_NETWORK_MODE='direct';
for(const key of ['RADAR_MODEL_URL','RADAR_MODEL_KEY','RADAR_MODEL_NAME','GITHUB_TOKEN'])delete process.env[key];
const {modelConfig,modelGuide,projectGuide,ruleGuide,publicModel,getReadme}=await import('../lib/guide.mjs');
const {read,write}=await import('../lib/storage.mjs');
const {nextWeekly,lastWeekly,weeklyDue}=await import('../lib/schedule.mjs');
const {saveSettings}=await import('../lib/preferences.mjs');
const {personalize,ignoreProject,lookup,validRepo}=await import('../lib/discovery.mjs');
const {checkFavorites,maintenance,trackedFavorites}=await import('../lib/watch.mjs');
const {refillDue,refillDetails}=await import('../lib/scanner.mjs');
const {completeWeekly,followScheduledReport}=await import('../lib/weekly-followup.mjs');
const repo = {name:'sample/pen',rank:2,gained:32,stars:201,description:'Desktop screenshot app',language:'TypeScript',topics:['desktop'],category:'效率与生活'};
const report = {id:'4321-1',createdAt:'2026-01-14T06:40:00Z',period:'weekly',repos:[repo],details:{available:0},warnings:[]};
test.after(async()=>{await rm(dir,{recursive:true,force:true});});

test('arbitrary Beijing weekly boundaries include midnight and exact minute across a year',()=>{
  const schedule={weekday:5,time:'00:15'};
  assert.equal(nextWeekly(new Date('2026-12-31T16:14:00Z'),schedule),'2026-12-31T16:15:00.000Z');
  assert.equal(nextWeekly(new Date('2026-12-31T16:15:00Z'),schedule),'2027-01-07T16:15:00.000Z');
  assert.equal(lastWeekly(new Date('2026-12-31T16:15:00Z'),schedule),'2026-12-31T16:15:00.000Z');
  assert.equal(weeklyDue({...schedule,weeklyEnabled:true,scheduleChangedAt:'2026-12-31T17:00:00Z'},{},new Date('2027-01-01')),false);
  assert.throws(()=>nextWeekly(new Date(),{weekday:7,time:'24:45'}));
});

test('failed Windows task updates preserve preferences and changes apply only to the next scheduled slot',async()=>{
  const previous={weeklyEnabled:true,interests:['desk'],weekday:1,time:'09:00'};
  await write('settings.json',previous);
  const changed={...previous,time:'20:30',weekday:3};
  await assert.rejects(saveSettings(changed,async()=>{throw new Error('unavailable');}),/已保留原设置/);
  assert.deepEqual(await read('settings.json'),previous);
  let calls=0;
  const result=await saveSettings(changed,async value=>{calls++;assert.equal(value.weekday,3);});
  assert.ok(result.scheduleChangedAt);
  assert.equal(calls,1);
  await saveSettings({...changed,interests:['test']},async()=>calls++);
  assert.equal(calls,1);
  await assert.rejects(saveSettings({...changed,time:'aa:bb'}),/有效/);
});

test('local preferences prioritize related projects, diversify picks and allow hidden entries to be restored',async()=>{
  const repos=Array.from({length:8},(_,i)=>({...repo,name:'demo/tool-'+i,rank:i+1}));
  repos[1].description='design tool for images';
  repos[1].topics=['design'];
  repos[2].archived=true;
  const result=personalize({...report,repos},{interests:[]},[{repo}],[repos[4]]);
  assert.equal(result.featured.length,5);
  assert.ok(!result.featured.includes(repos[2].name));
  assert.ok(!result.featured.includes(repos[4].name));
  assert.equal(result.repos.find(item=>item.name===repos[4].name).hidden,true);
  const positive=personalize(report,{interests:[]},[{repo:{...repo,name:'demo/other'}}]);
  assert.ok(positive.repos[0].reasons.some(reason=>reason.includes('收藏')));
  await write('report-'+report.id+'.json',report);
  const value={name:repo.name,ignored:true,reportId:report.id};
  assert.equal((await ignoreProject(value)).length,1);
  assert.equal((await ignoreProject({...value,ignored:false})).length,0);
  await assert.rejects(ignoreProject({...value,name:'fake/project'}),/不在/);
  await assert.rejects(lookup({...value,reportId:'../outside'}),/编号/);
  assert.equal(validRepo('test/..'),false);
});

test('retrying a rate-limited report requests only missing metadata without scanning or changing rank and history',async()=>{
  const history=[{id:report.id,period:'weekly',createdAt:report.createdAt}];
  const full={...report,repos:[repo,{...repo,name:'demo/ready',rank:1,enriched:true}]};
  await write('history.json',history);
  await write('latest.json',full);
  await write('report-'+full.id+'.json',full);
  const before=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=async url=>{
      calls++;
      assert.equal(url,'https://api.github.com/repos/sample/pen');
      return new Response(JSON.stringify({archived:false,topics:['screenshot'],license:{spdx_id:'MIT'}}));
    };
    assert.equal(await refillDue(),full.id);
    const result=await refillDetails();
    assert.equal(result.details.available,2);
    assert.equal(result.repos.find(r=>r.name===repo.name).rank,2);
    assert.equal(result.createdAt,full.createdAt);
    assert.equal(await refillDue(),null);
    assert.equal(calls,1);
    assert.deepEqual(await read('history.json'),history);
    assert.equal((await read('latest.json')).id,report.id);
    assert.equal(await read('schedule-state.json'),null);
  }finally{globalThis.fetch=before;}
});

test('public README HTML fallback never executes HTML, and an offline tutorial labels missing material',async()=>{
  const {source,text}=await getReadme(repo.name,{get:async()=>{throw new Error('offline')},page:async()=>'<script>bad</script><article class="markdown-body"><p>Desktop screenshot editor</p><pre>npm install example</pre></article>'});
  assert.equal(source,'仓库首页 README');
  assert.doesNotMatch(text,/bad/);
  const guide=ruleGuide(repo,text);
  assert.equal(guide.difficulty,'中等');
  assert.match(guide.summary,/截图/);
  assert.match(guide.steps[0],/Node/);
  assert.match(ruleGuide(repo).limitations[0],/未取得 README/);
  let reads=0;
  const get=async()=>{reads++;return {text,source}};
  await projectGuide(repo,{load:get});
  assert.equal((await projectGuide(repo,{load:get})).cached,true);
  assert.equal(reads,1);
});

test('model use is optional, loopback HTTP or remote HTTPS only, with strict data minimization and fallback',async()=>{
  assert.equal(modelConfig({}),null);
  for(const url of ['http://example.com/v1/chat/completions','file:///bad','https://'+['name','pass'].join(':')+'@example.com/v1/chat/completions','http://127.0.0.1:11434/test']){
    assert.throws(()=>modelConfig({RADAR_MODEL_URL:url,RADAR_MODEL_NAME:'test'}));
  }
  const cfg=modelConfig({RADAR_MODEL_URL:'http://127.0.0.1:11434/v1/chat/completions',RADAR_MODEL_NAME:'local',RADAR_MODEL_KEY:'fixture'});
  const data={summary:'摘要',audience:'用户',difficulty:'中等',steps:['试一下'],limitations:['未知']};
  const result=await modelGuide({...repo,matchedInterests:['private-preference']},'example',cfg,async (url,options)=>{
    assert.equal(url,cfg.url);assert.equal(options.redirect,'error');
    assert.doesNotMatch(options.body,/private-preference|fixture/);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(data)}}]}));
  });
  assert.equal(result.summary,'摘要');
  process.env.RADAR_MODEL_NAME=cfg.model;
  process.env.RADAR_MODEL_URL=cfg.url;
  process.env.RADAR_MODEL_KEY=cfg.key;
  assert.doesNotMatch(JSON.stringify(publicModel()),/fixture/);
  const fallback=await projectGuide(repo,{mode:'model',load:async()=>({source:'README',text:'example'}),send:async()=>new Response('bad')});
  assert.equal(fallback.mode,'rules');
  assert.ok(fallback.warning);
  assert.doesNotMatch(JSON.stringify(fallback),/fixture/);
  delete process.env.RADAR_MODEL_KEY;
  delete process.env.RADAR_MODEL_NAME;
  delete process.env.RADAR_MODEL_URL;
});

test('favorites maintain the original star count and preserve old release details through an outage',async()=>{
  const entries=[{repo,savedAt:report.createdAt,period:'weekly'}];
  await write('favorites.json',entries);
  const result=await checkFavorites({get:async(name,suffix)=>{
    assert.equal(name,repo.name);
    return JSON.stringify(suffix?{tag_name:'v2.0',published_at:report.createdAt}:{stargazers_count:226,archived:false,pushed_at:new Date().toISOString()});
  }});
  assert.equal(result.entries[0].tracking.delta,25);
  assert.equal(result.entries[0].tracking.release.tag,'v2.0');
  assert.equal(maintenance({archived:true}),'已归档');
  const partial=await checkFavorites({force:true,get:async()=>{throw new Error('offline')}});
  assert.equal(partial.failed,1);
  assert.equal((await trackedFavorites(entries))[0].tracking.stars,226);
  assert.deepEqual(await read('favorites.json'),entries);
});

test('a full page of removed projects cannot starve unseen projects or an expired cached detail',async()=>{
  const repos=Array.from({length:14},(_,i)=>({...repo,rank:i+1,name:'batch/entry-'+i}));
  const savedAt=new Date(Date.now()-30*3600000).toISOString();
  repos[12]={...repos[12],enriched:true,metadataCachedAt:savedAt,topics:['old']};
  const full={...report,id:'444-1',createdAt:new Date().toISOString(),repos};
  const recent=[{id:'445-1',period:'weekly'}, {id:full.id,period:'weekly'}];
  await write('history.json',recent);
  await write('report-'+full.id+'.json',full);
  await write('latest.json',full);
  await write('metadata-cache.json',{old:{repo:repos[12],savedAt}});
  const before=globalThis.fetch,urls=[];
  try {
    globalThis.fetch=async url=>{
      urls.push(url);
      if(/entry-1[23]$/.test(url))return new Response(JSON.stringify({archived:false,topics:['new']}));
      return new Response('',{status:404});
    };
    const first=await refillDetails({manual:true});
    assert.equal(urls.length,12);
    assert.equal(first.refill.count,14);
    const second=await refillDetails({manual:true});
    assert.equal(second.refill.count,12);
    assert.match(urls[12],/entry-12$/);
    assert.ok(second.repos.find(item=>item.rank===13).topics.includes('new'));
    assert.equal(second.repos.find(item=>item.rank===13).metadataCachedAt,undefined);
    assert.deepEqual(await read('history.json'),recent);
  }finally{globalThis.fetch=before;}
});

test('an expired cache alone still gets refreshed and a private response is ignored',async()=>{
  const before=globalThis.fetch;
  const full={...report,id:'7193-1',createdAt:new Date(Date.now()-3600000).toISOString(),repos:[
    {...repo,name:'cache/entry',enriched:true,metadataCachedAt:new Date(Date.now()-48*3600000).toISOString()}
  ]};
  await write('history.json',[{id:full.id,period:'weekly'}]);
  await write('report-'+full.id+'.json',full);
  try{
    globalThis.fetch=async()=>new Response(JSON.stringify({private:true,archived:false,description:'unpublished-data'}));
    assert.equal(await refillDue(),full.id);
    const first=await refillDetails();
    assert.equal(first.refill.count,1);
    assert.doesNotMatch(JSON.stringify(first),/unpublished-data/);
    globalThis.fetch=async()=>new Response(JSON.stringify({private:false,archived:false,topics:['open']}));
    const second=await refillDetails({manual:true});
    assert.equal(second.refill.count,0);
    assert.equal(second.refill.next,null);
    assert.equal(second.repos[0].metadataCachedAt,undefined);
    let called=false;
    await assert.rejects(modelGuide({...repo,private:true},'hidden',{},()=>{called=true}));
    assert.equal(called,false);
  }finally{globalThis.fetch=before;}
});

test('an authenticated metadata lookup does not disable anonymous README cooldown',async()=>{
  const before=process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN='offline-fixture';
  try{
    let count=0;
    const get=async()=>{count++;throw Object.assign(new Error('quota'),{status:429})};
    const page=async()=>'<article class="markdown-body"><p>offline test material</p></article>';
    for(let i=0;i<2;i++)assert.match((await getReadme('demo/guide',{get,page})).text,/material/);
    assert.equal(count,1);
    assert.ok(Date.parse((await read('api-limit.json')).retryAt)>Date.now());
  }finally{
    if(before)process.env.GITHUB_TOKEN=before;else delete process.env.GITHUB_TOKEN;
    await write('api-limit.json',null);
  }
});

test('a local model HTTP endpoint sees only public project fields and a bounded README',async()=>{
  const {createServer}=await import('node:http');
  const {once}=await import('node:events');
  const requests=[];
  const service=createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req)raw+=chunk;
    requests.push({url:req.url,method:req.method,payload:JSON.parse(raw)});
    const result={summary:'测试摘要',audience:'本地测试',difficulty:'低',steps:['验证'],limitations:['测试']};
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));
  });
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  try{
    const cfg=modelConfig({RADAR_MODEL_NAME:'example/mini',RADAR_MODEL_URL:'http://127.0.0.1:'+service.address().port+'/v1/chat/completions'});
    const result=await modelGuide({...repo,reasons:['private-item'],matchedInterests:['private-topic']},'x'.repeat(32000),cfg);
    assert.equal(result.mode,'model');
    assert.equal(requests.length,1);
    assert.equal(requests[0].method,'POST');
    assert.equal(requests[0].url,'/v1/chat/completions');
    const data=JSON.parse(requests[0].payload.messages[1].content);
    assert.deepEqual(Object.keys(data).sort(),['description','language','name','readme']);
    assert.equal(data.readme.length,12000);
    assert.doesNotMatch(JSON.stringify(requests),/private-item|private-topic/);
    assert.match(ruleGuide(repo,'API key').cost,/另行收费/);
    assert.match(ruleGuide({...repo,archived:true},'demo').recommendation,/已归档/);
  }finally{
    const end=once(service,'close');
    service.close();
    await end;
  }
});

test('purpose-based categories, Chinese phrases and weekly picks apply to older reports on read',async()=>{
  const examples=[
    ['A distributed file system for AI training','数据与基础设施','文件'],
    ['A high-performance photo and video management solution','效率与生活','照片'],
    ['Meeting notes with local AI and SQLite','效率与生活','会议'],
    ['Motion design from code, made with a coding agent','创意与探索','动效'],
    ['Windows task manager','效率与生活','资源占用']
  ];
  for (const [description,category,word] of examples){
    const old={...repo,description,category:'其他发现',useCase:'unknown'};
    const result=personalize({...report,repos:[old]}, {interests:[word,'TypeScript']});
    assert.equal(result.repos[0].category,category);
    assert.ok(result.repos[0].task.includes(word));
    assert.deepEqual(result.repos[0].matchedInterests,[word,'TypeScript']);
    assert.ok(ruleGuide(old,'## Screenshots').summary.includes(word));
    assert.equal(old.category,'其他发现');
  }
});

test('one failed release check preserves the previous tag and a later refresh picks up the new tag',async()=>{
  const entries=[{repo,savedAt:report.createdAt,period:'weekly'}];
  await write('favorites.json',entries);
  let tag='v1';
  const get=async (name,suffix)=>{
    if(suffix&&!tag)throw Object.assign(new Error('unavailable'),{status:500});
    return JSON.stringify(suffix?{tag_name:tag,published_at:report.createdAt}:{stargazers_count:226,archived:false,pushed_at:new Date().toISOString()});
  };
  await checkFavorites({force:true,get});
  tag=null;
  const offline=await checkFavorites({force:true,get});
  assert.ok(offline.entries[0].tracking.releasePending);
  assert.equal(offline.entries[0].tracking.release.tag,'v1');
  tag='v2';
  const recovered=await checkFavorites({force:true,get});
  assert.equal(recovered.entries[0].tracking.release.tag,'v2');
  assert.equal(recovered.entries[0].tracking.releasePending,undefined);
});

test('only the Windows weekly entry starts a hidden, report-bound follow-up without model credentials',async()=>{
  const pending={...report,trigger:'scheduled',refill:{count:1,next:new Date().toISOString()}};
  const launches=[];
  let released=0;
  function launch(exe,args,options) {
    launches.push({exe,args,options});
    const child=new EventEmitter();
    child.unref=()=>released++;
    process.nextTick(()=>child.emit('spawn'));
    return child;
  }
  await write('windows-task.json',{name:'unrelated'});
  assert.equal(await followScheduledReport(pending,true,launch),false);
  await write('windows-task.json',{name:'GitHubRadar-Weekly-ABCDEF12'});
  for(const change of [{period:'daily'},{stale:true},{trigger:'manual'},{id:'invalid'},{refill:{count:0}},{refill:null}]){
    assert.equal(await followScheduledReport({...pending,...change},true,launch),false);
  }
  assert.equal(await followScheduledReport(pending,false,launch),false);
  process.env.RADAR_MODEL_KEY='test-only';
  try { assert.equal(await followScheduledReport(pending,true,launch),true); }
  finally {delete process.env.RADAR_MODEL_KEY;}
  assert.equal(launches.length,1);
  assert.equal(released,1);
  const {exe,args,options}=launches[0];
  assert.equal(exe,process.execPath);
  assert.equal(path.basename(args[0]),'server.mjs');
  assert.deepEqual(args.slice(1),['--complete-weekly',report.id]);
  assert.ok(options.detached&&options.windowsHide);
  assert.equal(options.stdio,'ignore');
  assert.equal(options.env.RADAR_DATA_DIR,dir);
  assert.equal(options.env.RADAR_MODEL_KEY,undefined);
});

test('scheduled follow-up respects due times, scanner locks, newer reports, pause and finite retry limits',async()=>{
  const start=Date.now();
  let clock=start, calls=0, busy=true, watched=0;
  const row={period:'weekly',id:report.id};
  const file='report-'+report.id+'.json';
  const fixture=ms=>({...report,trigger:'scheduled',refill:{count:1,attempt:0,next:new Date(clock+ms).toISOString()}});
  await write('settings.json',{weeklyEnabled:true,interests:[]});
  await write('favorites.json',[{repo,savedAt:report.createdAt,period:'weekly'}]);
  await write('history.json',[row]);
  await write(file,fixture(75000));
  const opts={now:()=>clock,sleep:async ms=>{assert.ok(ms>0&&ms<=60000);clock+=ms;},
    busy:async()=>{const first=busy;busy=false;return first;},
    complete:async input=>{calls++;assert.deepEqual(input,{id:row.id,weeklyOnly:true,now:clock});return {refill:{count:0}};},
    watch:async()=>{watched++;}};
  assert.equal(await completeWeekly(row.id,opts),1);
  assert.equal(clock,start+85000);
  assert.equal(watched,1);
  await write(file,fixture(90*60000+1));
  assert.equal(await completeWeekly(row.id,opts),0);
  await write(file,fixture(30000));
  assert.equal(await completeWeekly(row.id,{...opts,sleep:async ms=>{
    clock+=ms;
    await write('settings.json',{weeklyEnabled:false});
  }}),0);
  await write('settings.json',{weeklyEnabled:true,interests:[]});
  await write('history.json',[{period:'weekly',id:'5566-2'},row]);
  assert.equal(await completeWeekly(row.id,opts),0);
  assert.equal(await refillDetails({id:row.id,weeklyOnly:true}),null);
  await write('history.json',[row]);
  await write(file,{...fixture(0),trigger:'manual'});
  assert.equal(await completeWeekly(row.id,opts),0);
  assert.equal(await refillDetails({id:row.id,weeklyOnly:true}),null);
  await write(file,fixture(0));
  assert.equal(await completeWeekly(row.id,{...opts,complete:async()=>({refill:{count:1}})}),8);
  assert.equal(calls,1);
  let raced=false;
  assert.equal(await completeWeekly(row.id,{...opts,complete:async input=>{
    if(raced)return opts.complete(input);
    raced=true;
    await write(file,fixture(30000));
    return null;
  }}),1);
  assert.equal(calls,2);
  assert.equal(watched,2);
  assert.equal(clock,start+145000);
});
