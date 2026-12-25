import {createLens} from './lens.js';
const assistantTheme = new URLSearchParams(location.search).get('assistant');
if (assistantTheme === 'dark' || assistantTheme === 'light') document.documentElement.dataset.assistant = assistantTheme;
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const num = value => Number(value || 0).toLocaleString('zh-CN');
const formatDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
});
const date = value => value && Number.isFinite(Date.parse(value)) ? formatDate.format(new Date(value)) : '—';
const periods = { daily: '日榜', weekly: '周榜', monthly: '月榜' };
const views = { discover: '项目发现', trial:'试用清单', favorites: '我的收藏', history: '扫描记录', settings: '偏好与计划' };
let state, report, historyId, historySignature, favoritesList;
let view = 'discover';
let category = '全部分类';
let focus = 'all';
let requestSerial = 0;
let savedSerial = 0;
let favoriteQueue = Promise.resolve();
let pollTimer;
let submitting = false;
const pendingFavorites = new Set();
const lens=createLens({$,esc,date,api,showError,state:()=>state,report:()=>report,favorites:()=>favoritesList,
  draw:renderCards,saved:renderFavorites,refresh:updateReport,match:matchesQuery});

async function api(url, body) {
  const options = { signal: AbortSignal.timeout(url==='/api/evaluate'?42000:url==='/api/guide'?75000:url==='/api/watch'?160000:url==='/api/settings'?40000:12000) };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json', 'X-Radar-Token': state?.token || '' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function showError(message) {
  const target = view === 'settings' ? $('#save-status') : view === 'favorites' ? $('#favorites-status') : $('#status');
  target.textContent = message;
  target.classList.add('error');
}

async function loadFavorites() {
  const serial = ++savedSerial;
  try {
    const list = await api('/api/favorites');
    if (serial !== savedSerial) return;
    favoritesList = list;
    $('#favorites-status').textContent = '';
    renderFavorites();
  } catch (error) {
    if (serial === savedSerial && view === 'favorites') {
      favoritesList = null;
      $('#saved-cards').replaceChildren();
      $('#export-favorites').disabled = true;
      showError(error.message);
    }
  }
}

function showView(name) {
  view = name;
  document.querySelectorAll('.view').forEach(el => { el.hidden = el.id !== name; });
  document.querySelectorAll('.nav').forEach(el => {
    el.classList.toggle('active', el.dataset.view === name);
    if (el.dataset.view === name) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  $('#page-label').textContent = views[name];
  if (name === 'favorites') void loadFavorites();
  if(name==='trial')lens.trials();
  window.scrollTo(0, 0);
}

function rankChange(repo) {
  if (repo.previousRank === null) return '新上榜';
  const change = repo.previousRank - repo.rank;
  if (change === 0) return '持平';
  return change > 0 ? `↑ ${change} 名` : `↓ ${-change} 名`;
}

function chip(value, label, active, count) {
  return `<button class="chip ${active ? 'active' : ''}" data-value="${esc(value)}" aria-pressed="${active}">
    ${esc(label)}${count === undefined ? '' : ` <small>${num(count)}</small>`}</button>`;
}

function renderReport() {
  const repos = report?.repos || [];
  renderPicks();
  lens.update();
  const comparison = report?.comparison;
  const visible = repos.filter(repo=>!repo.hidden);
  const matched = visible.filter(repo => repo.matchedInterests?.length).length;
  const fetchedAt = report?.dataFetchedAt || report?.createdAt;
  $('#stat-count').textContent = report ? num(repos.length) : '—';
  $('#stat-new').textContent = comparison ? num(comparison.newCount) : '—';
  $('#comparison-label').textContent = comparison ? `对比 ${date(comparison.dataFetchedAt)}` : report?.stale ? '旧榜单不重复比较' : '等待同周期的第二份榜单';
  $('#stat-match').textContent = report ? num(matched) : '—';
  $('#stat-stars').textContent = report ? num(repos.reduce((sum, repo) => sum + repo.gained, 0)) : '—';
  $('#stat-date').textContent = report ? `${report.stale ? '上次成功抓取' : '榜单抓取'} · ${date(fetchedAt)}` : 'GITHUB TRENDING';
  $('#stat-period').textContent = report ? `${periods[report.period]} · ${report.trigger === 'scheduled' ? '自动扫描' : '手动扫描'}${report.stale ? ' · 旧数据' : ''}` : '等待第一次扫描';
  $('#historical').hidden = !historyId;
  $('#export-button').disabled = !report;
  const categories = ['全部分类', ...new Set(visible.map(repo => repo.category))];
  if (!categories.includes(category)) category = '全部分类';
  if (!comparison && ['new', 'up'].includes(focus)) focus = 'all';
  $('#sort option[value=rise]').disabled = !comparison;
  if (!comparison && $('#sort').value === 'rise') $('#sort').value = 'score';
  $('#focus-filters').innerHTML = [
    chip('all', '全部项目', focus === 'all', visible.length),
    comparison ? chip('new', '新上榜', focus === 'new', visible.filter(repo=>repo.previousRank===null).length) : '',
    comparison ? chip('up', '排名上升', focus === 'up', visible.filter(repo=>repo.previousRank>repo.rank).length) : '',
    chip('matched', '兴趣命中', focus === 'matched', matched)
  ].join('');
  $('#categories').innerHTML = repos.length ? categories.map(item => chip(item, item, category === item)).join('') : '';
  const warnings = report?.warnings || [];
  const cached = report?.details?.cached ?? repos.filter(repo => repo.metadataCachedAt).length;
  const available = report?.details?.available ?? repos.filter(repo => repo.enriched).length;
  const retry = report?.details?.retryAt;
  const limited = retry || warnings.some(item => /HTTP_403|HTTP_429/.test(item));
  const status = $('#detail-status');
  const missing = Math.max(repos.length-available,report?.refill?.count||0);
  status.hidden = !report || !(warnings.length || cached || missing);
  $('#refill').hidden = !report || report.stale || !missing;
  $('#refill').disabled=!!state.job.running;
  status.textContent = [
    limited ? '本次扫描时 GitHub API 限流或访问受限。' : '',
    `有 ${available}/${repos.length} 个项目附带仓库详情${cached ? `，其中 ${cached} 个来自缓存` : ''}。`,
    report?.refill?.next && missing ? '计划于 '+date(report.refill.next)+' 后自动补全。' :
      retry && Date.parse(retry)>Date.now() ? '额度预计于 '+date(retry)+' 恢复。' : ''
  ].join('');
  $('#report-note').innerHTML = report ? `
    <a href="https://github.com/trending?since=${esc(report.period)}" target="_blank" rel="noopener noreferrer">GitHub Trending ↗</a>
    · ${esc(report.methodology)}
    ${report.fetchError ? `<p class="caution">${esc(report.fetchError)}</p>` : ''}
    ${warnings.length ? `<details><summary>扫描提示（${warnings.length}）</summary>${warnings.map(item => `<p>${esc(item)}</p>`).join('')}</details>` : ''}` : '';
  renderCards();
}

function matchesQuery(repo, query) {
  return [repo.name, repo.description, repo.language, repo.category, repo.task, ...(repo.topics || [])].join(' ').toLowerCase().includes(query);
}

function isFavorite(name) {
  return state?.favorites.some(saved => saved.toLowerCase() === name.toLowerCase());
}

function favoriteButton(name, saved) {
  const label = saved ? '取消收藏' : '收藏';
  return `<button class="save-project" data-favorite="${esc(name)}" aria-pressed="${saved}" aria-label="${label} ${esc(name)}"
    ${(state?.favoritesError || pendingFavorites.has(name)) ? 'disabled' : ''}>${saved ? '★ 已收藏' : '☆ 收藏'}</button>`;
}

function projectCard(repo, savedEntry) {
  const [owner, name] = repo.name.split('/');
  const compared = !savedEntry && report?.comparison;
  const change = compared ? rankChange(repo) : '';
  const changeStyle = repo.previousRank === null ? 'new' : repo.previousRank > repo.rank ? 'up' : 'neutral';
  const tags = (repo.matchedInterests || []).map(word => `<span class="interest">${esc(word)}</span>`).join('');
  const gainPeriod = periods[savedEntry?.period || report?.period];
  return `<article class="card">
    <div class="card-top">
      <span class="rank">#${num(repo.rank)}</span>
      ${compared ? `<span class="movement ${changeStyle}">${esc(change)}</span>` : ''}
      <span class="category">${esc(repo.category)}</span>
      ${favoriteButton(repo.name, !!savedEntry || isFavorite(repo.name))}
    </div>
    <a class="repo-name" href="https://github.com/${esc(repo.name)}" target="_blank" rel="noopener noreferrer">
      <span>${esc(owner)} /</span>${esc(name)} ↗
    </a>
    <p class="description">${esc(repo.description || '暂无公开描述，请查看仓库说明。')}</p>
    <div class="use-case">${esc(repo.useCase)}${tags ? `<div class="interests">${tags}</div>` : ''}</div>
    <div class="card-bottom"><span>● ${esc(repo.language)}</span><span>☆ ${num(repo.stars)}</span><span class="gain">+${num(repo.gained)} · ${gainPeriod}</span></div>
    <details><summary>推荐理由 · 发现指数 ${num(repo.score)}</summary>
      <ul>${(repo.reasons || []).map(reason => `<li>${esc(reason)}</li>`).join('')}</ul>
      ${repo.enriched ? `<p>许可证：${esc(repo.license)} · 最近提交：${date(repo.pushedAt)}</p>` : ''}
      ${(repo.cautions || []).map(note => `<p class="caution">${esc(note)}</p>`).join('')}
    </details>
    ${lens.actions(repo,!!savedEntry)}
    <div class="card-actions"><button class="text-button" data-guide="${esc(repo.name)}">查看教程 ↗</button>
      ${savedEntry?'':`<button data-hide="${esc(repo.name)}" ${state.ignoredError?'disabled':''}>不感兴趣</button>`}
    </div>
    ${savedEntry?.tracking?trackingCard(savedEntry.tracking):''}
    ${savedEntry ? `<small class="snapshot">${date(savedEntry.savedAt)} 收藏 · 榜单时间 ${date(savedEntry.dataFetchedAt)}</small>` : ''}
  </article>`;
}

function renderCards() {
  const query = $('#search').value.trim().toLowerCase();
  const repos = (report?.repos || []).filter(repo => {
    if (repo.hidden||!lens.visible(repo)) return false;
    if (category !== '全部分类' && repo.category !== category) return false;
    if (focus === 'new' && repo.previousRank !== null) return false;
    if (focus === 'up' && !(repo.previousRank > repo.rank)) return false;
    if (focus === 'matched' && !repo.matchedInterests?.length) return false;
    return matchesQuery(repo, query);
  });
  const rise = repo => repo.previousRank === null ? -Infinity : repo.previousRank - repo.rank;
  const sorters = {
    rank: (a, b) => a.rank - b.rank,
    gained: (a, b) => b.gained - a.gained || a.rank - b.rank,
    rise: (a, b) => rise(b) - rise(a) || a.rank - b.rank,
    score: (a, b) => b.score - a.score || a.rank - b.rank
  };
  repos.sort(sorters[$('#sort').value]);
  $('#result-count').textContent = report ? `${repos.length} / ${report.repos.length}` : '';
  $('#cards').innerHTML = repos.length ? repos.map(repo => projectCard(repo)).join('') : report ?
    '<div class="empty"><strong>没有匹配的项目</strong><button id="reset" class="text-button">清除筛选</button></div>' :
    '<div class="empty"><strong>还没有榜单</strong>点「立即扫描」获取 GitHub Trending，或等待每周任务完成。</div>';
}

function renderFavorites() {
  if (!favoritesList) return;
  const query = $('#favorites-search').value.trim().toLowerCase();
  const entries = favoritesList.filter(entry => matchesQuery(entry.repo, query));
  $('#export-favorites').disabled = !favoritesList.length;
  $('#saved-cards').innerHTML = entries.length ? entries.map(item => projectCard(item.repo, item)).join('') :
    `<div class="empty"><strong>${favoritesList.length ? '没有匹配的收藏' : '还没有收藏的项目'}</strong>
      ${favoritesList.length ? '试试其他关键词。' : '在发现页点击项目右上角的「☆ 收藏」。'}</div>`;
}

function updateFavoriteButtons() {
  $('#favorites-count').textContent = state.favoritesError ? '!' : num(state.favorites.length);
  for (const button of document.querySelectorAll('#cards [data-favorite]')) {
    const name = button.dataset.favorite;
    const saved = isFavorite(name);
    button.disabled = !!state.favoritesError || pendingFavorites.has(name);
    button.setAttribute('aria-pressed', String(saved));
    button.setAttribute('aria-label', `${saved ? '取消收藏' : '收藏'} ${name}`);
    button.textContent = saved ? '★ 已收藏' : '☆ 收藏';
  }
}

async function toggleFavorite(button) {
  const name = button.dataset.favorite;
  if (!state || state.favoritesError || pendingFavorites.has(name)) return;
  const saved = button.getAttribute('aria-pressed') !== 'true';
  pendingFavorites.add(name);
  button.disabled = true;
  try {
    const reportId = report?.id;
    const mutation = favoriteQueue.then(() => api('/api/favorites', { name, saved, reportId }));
    favoriteQueue = mutation.catch(() => {});
    const entries = await mutation;
    savedSerial++;
    favoritesList = entries;
    state.favorites = entries.map(item => item.repo.name);
    $('#favorites-status').textContent = '';
    renderFavorites();
  } catch (error) {
    showError(error.message);
  } finally {
    pendingFavorites.delete(name);
    button.disabled = false;
    updateFavoriteButtons();
    void updateReport().catch(error=>showError(error.message));
  }
}

function renderState() {
  const { job, settings, task, nextRun, history } = state;
  $('#scan-button').disabled = job.running || submitting;
  $('#scan-button').textContent = job.running || submitting ? '◌ 正在扫描…' : '↻ 立即扫描';
  $('#status').classList.toggle('error', !!job.error || !!report?.stale);
  let message = report ? '榜单已就绪' : '等待首次扫描';
  if (report?.stale) message = `当前为旧榜单，数据时间 ${date(report.dataFetchedAt)}。请稍后重试。`;
  if (job.running || job.error) message = job.error || job.message;
  $('#refill').disabled=!!job.running;
  $('#status').textContent = message;
  $('#run-label').textContent = settings.weeklyEnabled ? '每周'+'日一二三四五六'[settings.weekday??1]+' '+(settings.time||'09:00')+' 自动扫描' : '每周自动扫描已暂停';
  $('#schedule-summary').textContent = settings.weeklyEnabled ?
    `下次 ${date(nextRun)} · 北京时间${task ? '' : ' · 系统任务未安装'}` : '仍可手动扫描';
  $('#task-status').textContent = task ? `已记录系统任务 ${task.name}，运行状态以 Windows 任务计划程序为准。` :
    '尚未找到系统任务安装记录。目前仅在本应用后台运行时自动扫描。';
  const signature = history.map(entry => entry.id).join(',');
  if (signature !== historySignature) {
    $('#history-list').innerHTML = history.length ? history.map(entry => `
      <button class="history-row" data-report="${esc(entry.id)}">
        <div><strong>${date(entry.createdAt)} · ${periods[entry.period]}</strong>
          <small>${entry.trigger === 'scheduled' ? '每周自动扫描' : '手动扫描'} · ${num(entry.count)} 个项目</small>
        </div><span>查看报告 ↗</span>
      </button>`).join('') : '<div class="empty">首次扫描完成后，记录就会出现在这里。</div>';
    historySignature = signature;
  }
}

function resetFilters() {
  category = '全部分类';
  focus = 'all';
  $('#search').value = '';
  lens.reset();
}

function showLatest() {
  historyId = null;
  report = state.latest;
  resetFilters();
  renderReport();
  renderState();
}

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (!document.hidden) pollTimer = setTimeout(refresh, delay);
}

async function refresh(force=false) {
  const serial = ++requestSerial;
  try {
    const favoriteVersion = savedSerial;
    const next = await api('/api/state');
    if (serial !== requestSerial) return;
    const initial = !state;
    const completed=state?.job?.running&&!next.job.running;
    const changed = initial || force || state.latest?.id !== next.latest?.id || state.latest?.detailsAt!==next.latest?.detailsAt ||
      lens.signature(state)!==lens.signature(next);
    if (!initial && favoriteVersion !== savedSerial && !next.favoritesError) next.favorites = state.favorites;
    const changedSaved = initial || state.favoritesError !== next.favoritesError ||
      state.favorites.join(',') !== next.favorites.join(',');
    state = next;
    if(changed)lens.trials();
    if (initial) {
      $('#interests').value = state.settings.interests.join(', ');
      $('#topics').value=(state.settings.topics||[]).join('\n');
      $('#auto-evaluate').checked=!!state.settings.autoEvaluate;
      $('#suppress-seen').checked=state.settings.suppressSeen!==false;
      $('#weekly-enabled').checked = state.settings.weeklyEnabled;
      $('#weekday').value=String(state.settings.weekday??1);
      $('#weekly-time').value=state.settings.time||'09:00';
      if(location.hash==='#settings')showView('settings');
      $('#settings-form button').disabled = false;
    }
    if(changed)renderPreferences();
    if((completed || force) && historyId && !state.job.running && state.job.reportId===historyId){
      const id=historyId;
      const current=await api('/api/report?id='+encodeURIComponent(id));
      if(historyId===id){report=current;renderReport();}
    }
    if (changed && !historyId) {
      report = state.latest;
      renderReport();
    }
    if (changedSaved) {
      $('#favorites-error').hidden = !state.favoritesError;
      $('#favorites-error').textContent = state.favoritesError || '';
      updateFavoriteButtons();
      if (view === 'favorites') void loadFavorites();
    }
    renderState();
    schedulePoll(state.job.running ? 1000 : 15000);
  } catch (error) {
    if (serial !== requestSerial) return;
    showError(`本地服务连接失败，正在重试。${error.message}`);
    schedulePoll(3000);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(pollTimer);
  else void refresh();
});
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
$('#back-latest').addEventListener('click', showLatest);
$('#scan-button').addEventListener('click', async () => {
  if (!state || submitting || state.job.running) return;
  submitting = true;
  renderState();
  try {
    await api('/api/scan', { period: $('#period').value });
    showLatest();
    await refresh();
  } catch (error) {
    showError(error.message);
    schedulePoll(2000);
  } finally {
    submitting = false;
    $('#scan-button').disabled = state.job.running;
    $('#scan-button').textContent = state.job.running ? '◌ 正在扫描…' : '↻ 立即扫描';
  }
});

for (const id of ['categories', 'focus-filters']) {
  $('#' + id).addEventListener('click', event => {
    const button = event.target.closest('[data-value]');
    if (!button) return;
    if (id === 'categories') category = button.dataset.value;
    else focus = button.dataset.value;
    renderReport();
    Array.from($('#' + id).children).find(item => item.dataset.value === button.dataset.value)?.focus({ preventScroll: true });
  });
}
$('#search').addEventListener('input', renderCards);
$('#sort').addEventListener('change', renderCards);
$('#favorites-search').addEventListener('input', renderFavorites);
document.addEventListener('click', event => {
  const button = event.target.closest('[data-favorite]');
  if (button) void toggleFavorite(button);
  if (event.target.id === 'reset') {
    resetFilters();
    renderReport();
  }
});
$('#history-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-report]');
  if (!button) return;
  try {
    const selected = await api(`/api/report?id=${encodeURIComponent(button.dataset.report)}`);
    if (view !== 'history') return;
    report = selected;
    historyId = report.id;
    resetFilters();
    renderReport();
    renderState();
    showView('discover');
  } catch (error) {
    showView('discover');
    showError(error.message);
  }
});
$('#settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#settings-form button');
  button.disabled = true;
  try {
    const settings = await api('/api/settings', {
      interests: $('#interests').value.split(/[,，\n]/).map(word => word.trim()).filter(Boolean),
      topics:$('#topics').value.split(/\r?\n/).map(t=>t.trim()).filter(Boolean),
      suppressSeen:$('#suppress-seen').checked,autoEvaluate:$('#auto-evaluate').checked,
      weeklyEnabled: $('#weekly-enabled').checked, weekday:Number($('#weekday').value),time:$('#weekly-time').value
    });
    $('#interests').value = settings.interests.join(', ');
    $('#save-status').textContent = '已保存，推荐已更新。';
    await updateReport();
  } catch (error) {
    $('#save-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function markdownText(value) {
  return String(value || '').replace(/\s+/g, ' ').replace(/[\\`*_[\]<>!#|]/g, '\\$&');
}

function markdownProject(repo, compared) {
  const change = compared ? ` · ${rankChange(repo)}` : '';
  return `## ${markdownText(repo.name)}\n\nhttps://github.com/${repo.name}\n\n${markdownText(repo.description)}\n\n` +
    `榜单第 ${repo.rank} 名${change} · ${repo.category} · 发现指数 ${repo.score} · Star ${repo.stars} · 本期新增 ${repo.gained}\n\n` +
    [...(repo.reasons || []),...(repo.trial?['试用建议　'+repo.trial+'。']:[]), ...(repo.cautions || []).map(note => '注意　' + note)].map(line => '- ' + markdownText(line)).join('\n') + '\n\n';
}

function download(name, markdown) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('#export-button').addEventListener('click', () => {
  if (!report) return;
  const compared = report.comparison;
  const header = `# 拾星 · ${periods[report.period]}\n\n扫描时间：${date(report.createdAt)}（北京时间）\n\n` +
    `榜单数据时间：${date(report.dataFetchedAt || report.createdAt)}（北京时间）\n\n来源：${report.source}\n\n` +
    (report.stale ? '注意：此报告使用旧榜单，当前抓取未成功。\n\n' : '') +
    (compared ? `对比 ${date(compared.dataFetchedAt)}，新上榜 ${compared.newCount} 个，排名上升 ${compared.upCount} 个。\n\n` : '') +
    report.methodology + '\n\n';
  download(`github-radar-${report.id}.md`, header + report.repos.filter(repo=>!repo.hidden).map(repo => markdownProject(repo, compared)).join(''));
});
$('#export-favorites').addEventListener('click', () => {
  if (!favoritesList?.length) return;
  const content = favoritesList.map(item =>
    `收藏于 ${date(item.savedAt)} · ${periods[item.period]}数据时间 ${date(item.dataFetchedAt)}（北京时间）\n\n` +
    markdownProject(item.repo, false)).join('');
  download('github-radar-favorites.md', '# 拾星 · 我的收藏\n\n' + content);
});
function trackingCard(data) {
  const change = data.delta == null ? '' : ' · 收藏以来 '+(data.delta>0?'+':'')+num(data.delta);
  return `<div class="tracking">
    <strong>☆ ${num(data.stars)}${esc(change)}</strong><span>${esc(data.maintenance)}</span>
    <small>最近推送 ${date(data.pushedAt)} · 检查于 ${date(data.checkedAt)}</small>
    <small>${data.releasePending?'发布信息本次未更新 · ':''}${data.release ? '最新发布 '+esc(data.release.tag)+' · '+date(data.release.publishedAt) :
      data.releaseAt?'没有正式发布记录':'暂未取得发布信息'}${data.releasePending&&data.releaseAt?' · 上次核对于 '+date(data.releaseAt):''}</small>
    ${data.release&&data.previousTag?`<strong>版本变化　${esc(data.previousTag)} → ${esc(data.release.tag)}</strong>`:''}
    ${data.release?.notes?.length?`<details><summary>更新摘要 · 发布原文节选</summary><ul>${data.release.notes.map(t=>`<li>${esc(t)}</li>`).join('')}</ul></details>`:''}
  </div>`;
}

function renderPicks() {
  const featured = report?.period==='weekly' ? report.featured || [] : [];
  $('#picks').hidden=!featured.length;
  $('#picks-date').textContent=featured.length ? (report.stale?'缓存 · ':'')+date(report.dataFetchedAt||report.createdAt) : '';
  $('#pick-list').innerHTML=featured.map((name,index)=>{
    const repo=report.repos.find(item=>item.name===name);
    if(!repo)return '';
    const summary=repo.task||repo.category;
    return `<button data-guide="${esc(name)}" title="${esc(name+' · '+summary)}"><b>0${index+1}</b>
      <span>${esc(name.split('/')[1])}<em>${esc(summary)}</em><small>${esc(repo.matchedInterests?.[0]||repo.category)} · +${num(repo.gained)} ☆</small></span></button>`;
  }).join('');
}

function renderPreferences() {
  const model=state.model;
  $('#model-setting').textContent=model?.configured?
    '可选模型 · '+model.model+' · '+(model.local?'本机':'远程')+' '+model.host+'。只在点选模型分析后调用。':
    model?.invalid?'模型地址或名称无效，已使用本机规则。':'当前以本机规则解读，无需密钥。';
  $('#ignored-list').innerHTML=state.ignoredError?esc(state.ignoredError):state.ignored?.length?
    state.ignored.map(name=>`<button class="chip" data-restore="${esc(name)}">${esc(name)} · 恢复</button>`).join(''):'暂无已隐藏项目。';
}

let reading=0;
async function showGuide(name,saved,mode='rules',fresh=false) {
  const model=state.model;
  if(mode==='model' && (!model?.configured || (!model.local&&!window.confirm(
    '将把此项目的公开名称、语言、描述和 README 节选交给 '+model.host+' 进行分析。不会发送收藏、兴趣或截图。继续吗？'))))return;
  const serial=++reading;
  const dialog=$('#guide');
  $('#guide-title').textContent=name;
  $('#guide-actions').replaceChildren();
  $('#guide-body').textContent=mode==='model'?'正在生成模型解读…':'正在读取仓库公开说明…';
  if(!dialog.open)dialog.showModal();
  const reportId=report?.id;
  try{
    const result=await api('/api/guide',{name,reportId:saved?undefined:reportId,mode,fresh,confirmHost:mode==='model'?model.host:undefined});
    if(serial!==reading||!dialog.open)return;
    const list=items=>items.map(item=>`<li>${esc(item)}</li>`).join('');
    $('#guide-body').innerHTML=`<div class="guide-meta">${result.mode==='model'?'模型解读 · '+esc(result.model):'本机规则'} · ${esc(result.source)} · ${result.cached?'缓存于 ':''}${date(result.at)}</div>
      ${result.warning?`<p class="error">${esc(result.warning)}</p>`:''}
      <h2>它能帮你做什么</h2><p>${esc(result.summary)}</p>
      <p>适合人群 · ${esc(result.audience)}</p>
      ${result.recommendation?`<p><strong>试用建议</strong>　${esc(result.recommendation)}</p>`:''}
      <h2>怎么试用 <small>门槛 · ${esc(result.difficulty)}</small></h2>
      <ol>${list(result.steps)}</ol>
      <h2>使用前确认</h2>
      ${result.cost?`<p><strong>费用</strong>　${esc(result.cost)}</p>`:''}
      <ul>${list(result.limitations)}</ul>
      ${result.evidence.length?`<h2>原文依据</h2>${result.evidence.map(line=>`<blockquote>${esc(line)}</blockquote>`).join('')}`:''}
      <small>根据公开资料整理，未经实际试用。请先核对原文和权限，避免直接运行陌生命令。</small>`;
    $('#guide-actions').innerHTML=`<a class="text-button" href="https://github.com/${esc(name)}#readme" target="_blank" rel="noopener noreferrer">阅读原文 ↗</a>
      <button class="text-button" data-refresh-guide>刷新教程</button>
      ${model?.configured?`<button class="primary" data-model>用${model.local?'本机':'远程'}模型分析</button>`:''}`;
    $('[data-refresh-guide]').onclick=()=>void showGuide(name,saved,'rules',true);
    if($('[data-model]'))$('[data-model]').onclick=()=>void showGuide(name,saved,'model',false);
  }catch(error){
    if(serial===reading)$('#guide-body').textContent=error.message;
  }
}

async function updateReport() {
  await refresh(true);
  if(historyId){
    const id=historyId;
    const current=await api('/api/report?id='+encodeURIComponent(id));
    if(historyId===id){report=current;renderReport();}
  }
}

document.addEventListener('click',async event=>{
  const guide=event.target.closest('[data-guide]');
  if(guide)return showGuide(guide.dataset.guide,!!guide.closest('#saved-cards'));
  const button=event.target.closest('[data-hide],[data-restore]');
  if(!button)return;
  button.disabled=true;
  try{
    await api('/api/ignore',{name:button.dataset.hide||button.dataset.restore,reportId:report?.id,ignored:!!button.dataset.hide});
    await updateReport();
  }catch(error){showError(error.message);}finally{button.disabled=false;}
});
$('#guide-close').onclick=()=>$('#guide').close();
$('#guide').addEventListener('close',()=>{reading++;});
$('#watch').onclick=async()=>{
  const button=$('#watch');
  button.disabled=true;
  $('#favorites-status').textContent='正在核对 GitHub 发布与维护情况…';
  try{
    const result=await api('/api/watch',{});
    favoritesList=result.entries;
    renderFavorites();
    $('#favorites-status').textContent='更新 '+result.count+' 个项目。'+
      (result.retryAt?'GitHub 访问受限，可在 '+date(result.retryAt)+' 后重试。':
      result.failed?'部分动态暂不可用，已保留最近成功记录。':result.remaining?'还有 '+result.remaining+' 个项目，可再次检查。':'');
  }catch(error){showError(error.message);}finally{button.disabled=false;}
};
$('#refill').onclick=async()=>{
  $('#refill').disabled=true;
  try{await api('/api/refill',{id:report.id});await refresh(true);}
  catch(error){showError(error.message);}finally{$('#refill').disabled=!!state.job.running;}
};
$('#export-picks').onclick=()=>{
  if(!report?.featured?.length)return;
  const picks=report.featured.map(name=>report.repos.find(item=>item.name===name)).filter(Boolean);
  const text='# 拾星 · 每周精选\n\n榜单时间 '+date(report.dataFetchedAt||report.createdAt)+'（北京时间）\n\n'+
    picks.map(repo=>markdownProject(repo,report.comparison)).join('');
  download('weekly-picks-'+report.id+'.md',text);
};

void refresh();
