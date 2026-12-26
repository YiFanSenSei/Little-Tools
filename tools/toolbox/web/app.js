const $ = q => document.querySelector(q);
const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const time = value =>
  new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
    hour12: false,
  }).format(new Date(value));
const icons = {
  'file-organizer': '<path d="M3 8h10l4 4h12v14H3zM11 19h10M16 14v10"/>',
  'image-studio':
    '<rect x="4" y="5" width="24" height="22" rx="4"/><circle cx="11" cy="12" r="2"/><path d="M5 23l9-6 5 3 5-6 4 4"/>',
  'quick-launch': '<path d="M17 3 7 18h8l-1 11 11-16h-9z"/>',
  'pdf-kit': '<path d="M7 4h12l6 6v18H7zM19 4v7h6M12 16h8m-8 5h8"/>',
  'lan-drop':
    '<rect x="4" y="5" width="15" height="17" rx="2"/><rect x="21" y="12" width="7" height="15" rx="1.5"/><path d="M8 26h9m-5-4v4M9 14h6m-3-3 3 3-3 3"/>',
  inspiration: '<path d="M10 20a9 9 0 1 1 12 0l-1 3H11zM12 27h8M16 21v-7m-4-2 4 3 4-3"/>',
  'system-widget':
    '<rect x="3" y="6" width="26" height="19" rx="3"/><path d="M5 17h6l3-6 4 10 3-6h6M12 28h8"/>',
  'github-radar':
    '<circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="6"/><path d="M16 16 27 5M16 4v3M4 16h3M16 28v-3M28 16h-3"/>',
  'desktop-assistant':
    '<rect x="8" y="9" width="20" height="17" rx="3"/><path d="M4 19V8a3 3 0 0 1 3-3h15M9 22l5-5 4 4 4-4 5 5"/><circle cx="21" cy="14" r="1"/>',
};
let state,
  nonce,
  timer,
  meterTimer,
  busy = false,
  flow;
function notice(message, failed = false) {
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', failed);
}
const button = (action, label, id, primary = false) =>
  `<button class="${primary ? 'primary' : ''}" data-run="${action}" data-id="${esc(id)}">${label}</button>`;
const size = n =>
  n == null ? '—' : n > 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : (n / 1048576).toFixed(1) + ' MB';
const label = id => state.items.find(t => t.id === id)?.name.split(' · ')[0] || id;
const toolId = key => key.replace(/-\d{13}-[a-f0-9]{8}(?:\.locked)?$/, '');
function card(tool) {
  const radar = tool.id === 'github-radar',
    desktop = tool.id === 'desktop-assistant';
  const status =
    { ready: '可启动', running: '运行中', busy: '端口占用', other: '其他安装在运行' }[
      radar ? state.radar.status : tool.status
    ] || '已安装';
  const description =
    tool.issue ||
    tool.description ||
    (radar
      ? '发现 GitHub 热门项目，评估使用条件、比较候选与追踪更新。'
      : '双桌宠、长截图与工作组、文件中转、翻译、格式转换与专注计时。');
  const detail = tool.issue
    ? 'tools/' + tool.id
    : radar
      ? '端口 ' +
        tool.port +
        (state.radar.next
          ? ' · 下次扫描 ' + time(state.radar.next) + ' 北京时间'
          : state.radar.status === 'running'
            ? ' · 每周扫描已暂停'
            : ' · 手动与每周扫描')
      : desktop
        ? 'Win + Shift + S · 仅在开启时收集'
        : '端口 ' + tool.port + ' · ' + (tool.backup ? '本机记录可备份' : '独立运行');
  return `<article>
    <div class="row"><div class="icon"><svg viewBox="0 0 32 32" aria-hidden="true">${icons[tool.id] || '<circle cx="16" cy="16" r="11"/><path d="M16 10v12m-6-6h12"/>'}</svg></div>
      <div><h2>${esc(label(tool.id))}</h2><small>${esc(tool.id)} · v${esc(tool.version || '—')}</small></div>
      <span class="status ${!tool.installed || status === '端口占用' ? 'warn' : ''}">${tool.supported ? (tool.installed ? status : '需首次安装') : tool.issue ? '配置待修复' : '独立启动'}</span>
    </div>
    <p>${esc(description)}</p><div class="info">${esc(detail)}</div>
    ${
      tool.supported
        ? `<div class="actions">
      ${button('start', !tool.installed ? '安装并启动' : radar ? '打开拾星' : desktop ? '启动助手' : '打开工具', tool.id, true)}
      ${radar || desktop ? button('settings', radar ? '偏好与计划' : '图库设置', tool.id) : ''}
      ${tool.backup ? button('backup', '备份数据', tool.id) : ''}
      ${(radar ? state.radar.canStop : tool.canStop) ? button('stop', '停止服务', tool.id) : ''}
      ${!tool.installed ? button('install', '仅安装', tool.id) : ''}
      ${tool.repairable ? button('repair', '单独修复', tool.id) : ''}
    </div>`
        : ''
    }
  </article>`;
}
function filter() {
  const query = $('#query').value.trim().toLowerCase();
  $('#tools').innerHTML =
    state.items
      .filter(t => [t.name, t.description, t.id].join(' ').toLowerCase().includes(query))
      .map(card)
      .join('') || '<p>没有匹配工具。</p>';
  for (const control of document.querySelectorAll('[data-run]'))
    control.disabled = busy || !!state.job?.running;
}
function showProgress(job) {
  const panel = $('#progress'), bar = $('#progress progress');
  const { progress, retry, running, failed } = job || {};
  panel.hidden = !running && !retry;
  panel.classList.toggle('failed', !!failed);
  $('#retry').replaceChildren();
  if (panel.hidden) return;
  if (progress) {
    bar.max = progress.total;
    bar.value = Math.max(0, progress.step - 1);
  } else bar.removeAttribute('value');
  bar.hidden = !progress && !running;
  const stage = progress ? '步骤 ' + progress.step + ' / ' + progress.total : '';
  $('#stage').textContent = stage + (failed ? (stage ? ' · ' : '') + '操作中断' : '');
  if (retry) {
    const name = retry.id ? label(retry.id) : retry.type === 'window' ? '独立窗口' : '检查更新';
    $('#retry').innerHTML = button(retry.type, '重试 · ' + esc(name), retry.id || '');
  }
}
function render() {
  showProgress(state.job);
  $('#toolbox-version').textContent = state.toolboxVersion ? ' ' + state.toolboxVersion : '';
  $('#native').hidden = !state.windows || !!window.localWindow;
  $('#native').textContent = state.native ? '打开独立窗口' : '安装独立窗口';
  $('#environment').innerHTML = [
    ['操作系统', state.windows ? 'Windows' : '非 Windows 环境'],
    ['Node.js', state.node + (state.nodeReady ? ' · 可用' : ' · 请升级')],
    ['Git', state.git || '未检测到'],
    ['原生窗口', state.native ? '可用' : '浏览器模式'],
    [
      '拾星系统任务',
      state.radar.status === 'running'
        ? state.radar.systemTask
          ? '已记录安装'
          : '未记录安装'
        : '打开拾星后查看',
    ],
  ]
    .map(([name, value]) => `<div class="row"><span>${name}</span><strong>${esc(value)}</strong></div>`)
    .join('');
  $('#repository').textContent =
    (state.repository.head ? '本地 ' + state.repository.head + ' · ' : '') + state.repository.message;
  $('#check').hidden = state.repository.mode !== 'clean';
  $('#download').hidden = state.repository.mode !== 'archive';
  $('#apply').hidden = !state.job?.canUpdate || state.repository.mode !== 'clean';
  $('#snapshots').innerHTML =
    state.backups
      .map(
        key => `<div class="snapshot">
    <span>${esc(label(toolId(key)))} · ${time(Number(key.split('-').at(-2)))} · ${key.endsWith('.locked') ? '加密' : '明文'}</span>
    <button data-run="preview" data-key="${esc(key)}">校验 / 恢复</button></div>`
      )
      .join('') || '<small>暂无本机备份</small>';
  filter();
}
async function post(route, input, timeout = 10000) {
  const res = await fetch('/api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Toolbox-Key': state.key },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
async function refresh() {
  clearTimeout(timer);
  try {
    const res = await fetch('/api/state', { signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    state = data;
    const job = state.job;
    busy = !!job?.running;
    if (job) notice(job.message, job.failed);
    else notice('环境检查完成。首次安装需要联网，备份只写入本机。');
    render();
    if (!busy && nonce && job?.nonce === nonce) {
      nonce = null;
      if (job.url && /^http:\/\/127\.0\.0\.1:\d+\/(?:#settings)?$/.test(job.url)) {
        const opened = window.open(job.url, '_blank');
        if (!opened) {
          const a = document.createElement('a');
          a.href = job.url;
          a.textContent = ' 点击进入工具 ↗';
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          $('#notice').append(a);
        } else opened.opener = null;
      }
    }
    if (busy) timer = setTimeout(refresh, 1250);
  } catch (error) {
    notice('本机工具箱连接失败，请检查服务。' + error.message, true);
    timer = setTimeout(refresh, 5000);
  }
}

async function run(input) {
  if (busy) return;
  busy = true;
  state.job = null;
  render();
  showProgress({ running: true });
  notice('正在准备操作…');
  try {
    const result = await post('run', { ...input, browser: $('#browser').checked });
    nonce = result.nonce;
    await refresh();
  } catch (error) {
    busy = false;
    render();
    notice(error.message, true);
  }
}
function setFields() {
  const encrypted = flow.type === 'backup' ? $('#encrypt').checked : flow.key.endsWith('.locked');
  $('#password-line').hidden = !encrypted;
  $('#repeat-line').hidden = flow.type !== 'backup' || !encrypted;
}
function wizard(type, id, key) {
  flow = { type, id, key };
  const backup = type === 'backup';
  $('#wizard-title').textContent =
    label(backup ? id : toolId(key)) + (backup ? ' · 创建本机备份' : ' · 校验与恢复');
  $('#wizard-info').textContent = backup
    ? '只备份此工具清单中的数据，不含 .env、令牌或错误日志。截图、文字、灵感和文件路径可能含隐私。请先暂停写入。'
    : '将先验证内容与完整性。此步骤不写回应用。';
  $('#encrypt').checked = true;
  $('#locked').hidden = !backup;
  $('#choices').hidden = true;
  $('#preview').replaceChildren();
  $('#wizard-error').textContent = '';
  $('#proceed').textContent = backup ? '创建备份' : '验证并预览';
  setFields();
  $('#wizard').showModal();
}
$('#encrypt').onchange = setFields;
$('#wizard').onclose = () => {
  $('#password').value = $('#repeat').value = '';
  flow = null;
};
$('#cancel').onclick = () => $('#wizard').close();
$('#mode').onchange = () => {
  $('#restore-help').textContent =
    $('#mode').value === 'copy'
      ? '仅在备份目录创建明文副本。原应用保持不变。'
      : '将替换选中范围内的数据，当前文件先保留在 before- 开头的明文目录。操作完成前请勿打开应用。' +
        (flow && toolId(flow.key) === 'desktop-assistant'
          ? '写回图库时将清除旧 OCR 索引，之后可重新建立。'
          : '');
};
$('#wizard-form').onsubmit = async event => {
  event.preventDefault();
  const current = flow,
    button = $('#proceed');
  const { type, key, id } = current;
  const password = $('#password-line').hidden ? undefined : $('#password').value;
  $('#wizard-error').textContent = '';
  button.disabled = true;
  try {
    if (password !== undefined && password.length < 10) throw Error('请使用至少 10 位口令。');
    if (type === 'backup') {
      if (password !== undefined && password !== $('#repeat').value) throw Error('两次输入的口令不一致。');
      if (password === undefined && !confirm('明文备份可被本机有权限的人直接读取，确认创建？')) return;
      $('#wizard').close();
      await run({ type, id, password });
    } else if (type === 'preview') {
      $('#preview').textContent = '正在验证文件，请稍候…';
      const data = await post('preview', { key, password }, 300000);
      if (current !== flow) return;
      $('#preview').textContent =
        `${data.count} 个文件均已验证，合计 ${size(data.bytes)}。${data.canApply ? '' : '服务运行中或无法确认退出状态，仅允许恢复副本。'}`;
      $('#range').innerHTML =
        '<option value="all">完整备份</option>' +
        Object.entries(data.groups)
          .map(
            ([k, v]) =>
              `<option value="${esc(k)}">${k === 'settings' ? '配置与装扮' : '内容与历史'} · ${v.count} 项</option>`
          )
          .join('');
      $('#mode').value = 'copy';
      $('#apply-data').disabled = !data.canApply;
      $('#mode').onchange();
      $('#choices').hidden = false;
      flow.type = 'restore';
      button.textContent = '确认恢复';
    } else {
      const mode = $('#mode').value;
      if (mode === 'apply' && !confirm('确认已关闭工具？即将写回选中范围。')) return;
      $('#wizard').close();
      await run({ type, key, confirm: key, password, mode, groupName: $('#range').value });
    }
  } catch (e) {
    $('#preview').textContent = '';
    $('#wizard-error').textContent = e.message;
  } finally {
    button.disabled = false;
  }
};
document.addEventListener('click', async event => {
  const el = event.target.closest('[data-run]');
  if (!el || !state || busy) return;
  const { run: type, id, key } = el.dataset;
  if (type === 'backup' || type === 'preview') return wizard(type, id, key);
  if (type === 'repair' && !confirm('将重新安装「' + label(id) + '」的锁定依赖，可能需要联网。仅处理该工具，请先将它退出。本机资料将保留。')) return;
  if (type === 'stop' && !confirm('停止所选服务？未保存的页面操作会中断。每周计划不受影响。')) return;
  if (type === 'update' && !confirm('将快进更新到已检查的版本。请先备份数据并退出正在使用的工具。继续吗？'))
    return;
  await run({ type, id, key });
});
async function meter() {
  clearTimeout(meterTimer);
  if ($('#monitor').hidden || !state) return;
  try {
    const info = await post('usage', {}, 15000);
    const rows = ['toolbox', ...state.items.map(t => t.id)];
    $('#stats').innerHTML =
      `<table><thead><tr><th>本地服务</th><th>CPU</th><th>内存</th><th>数据目录</th></tr></thead><tbody>${rows
        .map(id => {
          const st = info.stats[id];
          return `<tr><td>${id === 'toolbox' ? '工具箱' : esc(label(id))}</td><td>${st?.cpu == null ? '—' : Number(st.cpu) + '%'}</td><td>${size(st?.rss)}</td><td>${size(info.disk[id])}</td></tr>`;
        })
        .join('')}</tbody></table>`;
  } catch {
    $('#stats').textContent = '未取得采样数据，稍后重试。';
  }
  if (!$('#monitor').hidden) meterTimer = setTimeout(meter, 5000);
}
$('#meter').onclick = () => {
  $('#monitor').hidden = !$('#monitor').hidden;
  $('#meter').textContent = $('#monitor').hidden ? '资源用量' : '收起用量';
  void meter();
};
$('#quit').onclick = async () => {
  if (!state || busy) {
    notice('请等待当前操作完成。');
    return;
  }
  if (!confirm('退出本机工具箱服务？单独启动的工具将继续运行。')) return;
  try {
    await post('quit', {});
    clearTimeout(timer);
    clearTimeout(meterTimer);
    if (window.localWindow) await window.localWindow.action('quit');
    else document.querySelector('main').textContent = '工具箱已退出。你可以关闭此页。';
  } catch (error) {
    notice(error.message, true);
  }
};
$('#refresh').onclick = refresh;
$('#query').oninput = () => state && filter();
window.addEventListener('pageshow', event => {
  if (event.persisted) void refresh();
});
void refresh();
