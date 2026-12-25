const $=q=>document.querySelector(q);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=value=>new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai',hour12:false}).format(new Date(value));
const icons={
  'github-radar':'<circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="6"/><path d="M16 16 27 5M16 4v3M4 16h3M16 28v-3M28 16h-3"/>',
  'desktop-assistant':'<rect x="8" y="9" width="20" height="17" rx="3"/><path d="M4 19V8a3 3 0 0 1 3-3h15M9 22l5-5 4 4 4-4 5 5"/><circle cx="21" cy="14" r="1"/>'
};
let state,nonce,timer,busy=false;
function notice(message,failed=false){
  $('#notice').textContent=message;
  $('#notice').classList.toggle('error',failed);
}
const button=(action,label,id,primary=false)=>`<button class="${primary?'primary':''}" data-run="${action}" data-id="${esc(id)}">${label}</button>`;
function card(tool) {
  const radar=tool.id==='github-radar';
  const status=radar?({ready:'可启动',running:'运行中',busy:'端口占用',other:'其他安装在运行'})[state.radar.status]:tool.installed?'已安装':'需首次安装';
  const description=radar?'发现 GitHub 热门项目，查看本周精选、中文教程与收藏动态。':'收好连续截图，支持桌面贴图、标注拼接和本机文字识别。';
  const detail=radar?'端口 '+tool.port+(state.radar.next?' · 下次扫描 '+time(state.radar.next)+' 北京时间':state.radar.status==='running'?' · 每周扫描已暂停':' · 手动与每周扫描'):
    'Win + Shift + S · 仅在开启时收集';
  return `<article>
    <div class="row"><div class="icon"><svg viewBox="0 0 32 32" aria-hidden="true">${icons[tool.id]||''}</svg></div>
      <div><h2>${esc(tool.name.split(' · ')[0])}</h2><small>${esc(tool.id)} · v${esc(tool.version||'—')}</small></div>
      <span class="status ${!tool.installed||radar&&state.radar.status==='busy'?'warn':''}">${tool.supported?status:'独立启动'}</span>
    </div>
    <p>${tool.supported?description:esc(tool.name)}</p>
    <div class="info">${tool.supported?detail:'请在工具目录查看说明。'}</div>
    ${tool.supported?`<div class="actions">
      ${button('start',radar?'打开拾星':tool.installed?'启动助手':'安装并启动',tool.id,true)}
      ${button('settings',radar?'偏好与计划':'图库设置',tool.id)}
      ${button('backup','备份数据',tool.id)}
      ${radar&&state.radar.canStop?button('stop','停止拾星',tool.id):''}
      ${!radar&&!tool.installed?button('install','仅安装',tool.id):''}
    </div>`:''}
  </article>`;
}
function render(){
  $('#tools').innerHTML=state.items.map(card).join('');
  $('#environment').innerHTML=[['操作系统',state.windows?'Windows':'非 Windows 环境'],['Node.js',state.node+(state.nodeReady?' · 可用':' · 请升级')],
    ['Git',state.git||'未检测到'],['拾星系统任务',state.radar.status==='running'?(state.radar.systemTask?'已记录安装':'未记录安装'):'打开拾星后查看']]
    .map(([name,value])=>`<div class="row"><span>${name}</span><strong>${esc(value)}</strong></div>`).join('');
  $('#repository').textContent=(state.repository.head?'本地 '+state.repository.head+' · ':'')+state.repository.message;
  $('#check').hidden=state.repository.mode!=='clean';
  $('#download').hidden=state.repository.mode!=='archive';
  $('#apply').hidden=!state.job?.canUpdate||state.repository.mode!=='clean';
  $('#snapshots').innerHTML=state.backups.map(key=>`<div class="snapshot"><span>${key.startsWith('github-radar-')?'拾星':'桌面助手'} · ${time(Number(key.split('-').at(-2)))}</span>
    <button data-run="verify" data-key="${esc(key)}">校验</button></div>`).join('');
  for(const control of document.querySelectorAll('[data-run]'))control.disabled=busy||!!state.job?.running;
}
async function refresh(){
  clearTimeout(timer);
  try{
    const res=await fetch('/api/state',{signal:AbortSignal.timeout(10000)});
    const data=await res.json();
    if(!res.ok)throw new Error(data.error);
    state=data;
    const job=state.job;
    busy=!!job?.running;
    if(job)notice(job.message,job.failed);
    else notice('环境检查完成。首次安装需要联网，备份只写入本机。');
    render();
    if(!busy&&nonce&&job?.nonce===nonce){
      nonce=null;
      if(job.url && /^http:\/\/127\.0\.0\.1:\d+\/(?:#settings)?$/.test(job.url))location.assign(job.url);
    }
    if(busy)timer=setTimeout(refresh,1250);
  }catch(error){notice('本机工具箱连接失败，请检查服务。'+error.message,true);timer=setTimeout(refresh,5000);}
}
document.addEventListener('click',async event=>{
  const el=event.target.closest('[data-run]');
  if(!el||!state||busy)return;
  const {run:type,id,key}=el.dataset;
  if(type==='backup'&&!confirm(id==='desktop-assistant'?
    '将把截图、宠物形象和已启用的文字历史等复制到本机明文备份目录。建议先暂停收集。确认备份？':
    '将在本机备份报告、收藏和偏好，不包含 .env 或密钥。确认备份？'))return;
  if(type==='stop'&&!confirm('停止拾星本机服务？已打开的拾星页面会暂时断开，系统每周计划不受影响。'))return;
  if(type==='update'&&!confirm('将快进更新到已检查的版本。请先备份数据并退出正在使用的工具。继续吗？'))return;
  busy=true;
  render();
  notice('正在准备操作…');
  try {
    const res=await fetch('/api/run',{method:'POST',headers:{'Content-Type':'application/json','X-Toolbox-Key':state.key},
      body:JSON.stringify({type,id,key}),signal:AbortSignal.timeout(7000)});
    const result=await res.json();
    if(!res.ok)throw new Error(result.error);
    nonce=result.nonce;
    await refresh();
  }catch(error){busy=false;render();notice(error.message,true);}
});
$('#refresh').onclick=refresh;
window.addEventListener('pageshow',event=>{if(event.persisted)void refresh();});
void refresh();
