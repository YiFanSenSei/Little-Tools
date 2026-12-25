const criteria = {
  windows: 'Windows',
  installer: '有安装包',
  local: '可本地运行',
  free: '有免费方案',
  cpu: '支持纯 CPU',
};
const values = {
  yes: '有依据',
  unknown: '待确认',
  no: '不符合',
  mixed: '依据冲突',
  portable: '仅见可执行包',
};
const stages = { later: '想试试', trying: '试用中', using: '已在用', skip: '暂不合适' };
export function createLens({
  $,
  esc,
  date,
  api,
  state,
  report,
  favorites,
  draw,
  saved,
  showError,
  refresh,
  match,
}) {
  const selection = new Map(),
    filters = new Set();
  const trialOptions = (value, first) =>
    ['', ...Object.keys(stages)]
      .map(
        key => `<option value="${key}" ${value === key ? 'selected' : ''}>${stages[key] || first}</option>`
      )
      .join('');
  let gems = false,
    unseen = false,
    batch = false,
    cancel = false,
    sequence = 0,
    topicSignature = '';
  const dialog = $('#evaluation'),
    body = $('#evaluation-body');
  $('#conditions').innerHTML = Object.entries(criteria)
    .map(([key, title]) => `<label><input type="checkbox" value="${key}"> ${title}</label>`)
    .join('');
  $('#trial-filter').innerHTML = trialOptions('', '全部状态');
  $('#evaluation-close').onclick = () => dialog.close();
  dialog.onclose = () => {
    sequence++;
  };
  const pick = (name, isSaved) =>
    isSaved ? favorites()?.find(e => e.repo.name === name)?.repo : report()?.repos.find(r => r.name === name);
  const request = (repo, isSaved) => ({ name: repo.name, ...(!isSaved ? { reportId: report()?.id } : {}) });
  const error = e => {
    const target = $('#trial-list');
    if (!$('#trial').hidden)
      target.insertAdjacentHTML('afterbegin', '<p class="error">' + esc(e.message) + '</p>');
    else showError(e.message);
  };
  function signature(s) {
    return JSON.stringify([
      s?.settings,
      s?.favorites,
      s?.ignored,
      s?.trials,
      s?.readingError,
      s?.latest?.repos?.map(r => [r.name, r.assessment?.at, r.trialStatus, r.seen, r.changed]),
    ]);
  }
  function reset() {
    gems = false;
    unseen = false;
    filters.clear();
    $('#lens-unknown').checked = false;
    $('#topic').value = '';
    document.querySelectorAll('#conditions input').forEach(c => {
      c.checked = false;
    });
    update();
  }
  function update() {
    const topics = state()?.settings?.topics || [],
      sig = JSON.stringify(topics);
    if (sig !== topicSignature) {
      topicSignature = sig;
      const previous = $('#topic').value;
      $('#topic').innerHTML =
        '<option value="">全部专题</option>' +
        topics.map(t => `<option value="${esc(t)}">专题 · ${esc(t.split(/[,，]/)[0])}</option>`).join('');
      $('#topic').value = topics.includes(previous) ? previous : '';
    }
    $('#gems').setAttribute('aria-pressed', String(gems));
    $('#unseen').setAttribute('aria-pressed', String(unseen));
    $('#compare-open').textContent = '对比 ' + selection.size + ' / 4';
    $('#compare-open').disabled = selection.size < 2;
    $('#compare-clear').hidden = selection.size === 0;
    const repos = report()?.repos || [];
    $('#lens-count').textContent =
      `已核对 ${repos.filter(r => r.assessment).length}/${repos.length}${filters.size ? '，选中 ' + filters.size + ' 项' : ''}`;
    $('#lens-batch').disabled = !repos.length && !batch;
  }
  function visible(repo) {
    if ((gems && !repo.gem) || (unseen && repo.seen && !repo.changed)) return false;
    const topic = $('#topic').value;
    if (
      topic &&
      !topic
        .split(/[,，]/)
        .map(t => t.trim().toLowerCase())
        .some(term => term && match(repo, term))
    )
      return false;
    for (const key of filters) {
      const v = repo.signs?.[key]?.value || 'unknown';
      if (v !== 'yes' && !($('#lens-unknown').checked && v === 'unknown')) return false;
    }
    return true;
  }
  function actions(repo, isSaved) {
    const facts = Object.keys(criteria).filter(k => repo.signs?.[k]?.value === 'yes');
    return `<div class="lens-card" data-lens="${esc(repo.name)}" data-source="${isSaved ? 'saved' : 'report'}">
      <div class="lens-signs">${repo.gem ? '<b title="低星高增长">✧ 潜力</b>' : ''}${repo.changed ? '<b>有变化</b>' : repo.seen ? '<em>已读</em>' : ''}
      ${facts.map(k => `<span>${criteria[k]}</span>`).join('')}</div>
      <div class="lens-tools">
        <button data-evaluate>${repo.assessment ? '查看评估' : '深度评估'}</button>
        <button data-compare aria-pressed="${selection.has(repo.name)}">${selection.has(repo.name) ? '已选对比' : '＋ 对比'}</button>
        <select aria-label="试用选择 ${esc(repo.name)}" data-trial ${state()?.readingError ? 'disabled' : ''}>${trialOptions(repo.trialStatus, '试用状态')}</select>
      </div>
      ${isSaved && selection.size > 1 ? '<button data-show-compare class="text-button">打开对比（' + selection.size + ' 项）</button>' : ''}
    </div>`;
  }
  function link(repo, source, label) {
    const part = source === 'release' ? '/releases' : source === 'README' ? '#readme' : '';
    return `<a href="https://github.com/${esc(repo.name)}${part}" target="_blank" rel="noopener noreferrer">${esc(label || (source === 'release' ? '发布文件' : source === 'README' ? 'README' : '项目描述'))} ↗</a>`;
  }
  function cell(repo, key) {
    const fact = repo.signs?.[key] || { value: 'unknown' };
    return `<b class="lens-${esc(fact.value)}">${values[fact.value] || '待确认'}</b>${fact.evidence ? `<small>${esc(fact.evidence)}${fact.also ? ' / ' + esc(fact.also) : ''} · ${link(repo, fact.source)}</small>` : ''}`;
  }
  function present(repo, result, savedSource) {
    const props = { assessment: result, signs: result.facts };
    Object.assign(repo, props);
    const other = pick(repo.name, !savedSource);
    if (other) Object.assign(other, props);
    const selected = selection.get(repo.name);
    if (selected) Object.assign(selected, props);
  }
  async function evaluate(repo, isSaved, fresh = false) {
    const serial = ++sequence;
    $('#evaluation-title').textContent = repo.name + ' · 使用评估';
    body.textContent = '正在核对 README 和最新正式发布…';
    if (!dialog.open) dialog.showModal();
    try {
      const result = await api('/api/evaluate', { ...request(repo, isSaved), fresh, single: true });
      present(repo, result, isSaved);
      repo.seen = true;
      update();
      draw();
      saved();
      if (serial !== sequence || !dialog.open) return;
      body.innerHTML = `<p class="lens-meta">${result.cached ? '缓存' : '核对'}于 ${date(result.at)} · ${link(repo, 'README')} · ${link(repo, 'release')}</p>
        ${result.partial ? `<p class="caution">${esc(result.warning || '资料不完整，未证实的条件标为待确认。')}</p>` : ''}
        <h2>适合怎样的工作</h2><p>${esc(result.summary)}</p><p>${esc(result.audience)}</p>
        ${result.release ? `<p>最新正式版　${esc(result.release.tag)}</p>` : result.releaseKnown ? '<p>未找到正式发布。</p>' : ''}
        <div class="lens-evidence">${Object.keys(criteria)
          .map(key => `<div><strong>${criteria[key]}</strong><div>${cell(repo, key)}</div></div>`)
          .join('')}</div>
        <h2>第一次试用 · 门槛${esc(result.difficulty)}</h2>
        <p>${esc(result.first)}</p><p>${esc(result.recommendation)}</p>
        ${result.caveats.map(v => `<p class="caution">${esc(v.text)}　${esc(v.evidence)} ${link(repo, v.source)}</p>`).join('')}
        ${result.release?.notes?.length ? `<h2>发布说明节选</h2><ul>${result.release.notes.map(v => `<li>${esc(v)}</li>`).join('')}</ul>` : ''}
        <p class="lens-meta">以上为公开文本的规则判断。安装包名称、免费范围和硬件条件请核对原始发布页面。未运行项目。</p>
        <button class="primary" id="evaluate-fresh">重新核对</button>`;
      $('#evaluate-fresh').onclick = () => void evaluate(repo, isSaved, true);
    } catch (e) {
      if (serial === sequence) body.textContent = e.message;
    }
  }
  function compare() {
    const items = [...selection.values()];
    if (items.length < 2) return;
    sequence++;
    $('#evaluation-title').textContent = '项目对比 · ' + items.length + ' 项';
    const rows = [
      ['适用场景', r => esc(r.task || r.useCase)],
      ['上手门槛', r => esc(r.assessment?.difficulty || '未核对')],
      ...Object.keys(criteria).map(k => [criteria[k], r => cell(r, k)]),
      ['维护与授权', r => esc((r.archived ? '已归档' : date(r.pushedAt)) + ' · ' + (r.license || '待确认'))],
      ['累计星标', r => esc(r.stars)],
      ['试用建议', r => esc(r.assessment?.recommendation || '请先核对使用条件')],
      ['风险提示', r => (r.assessment?.caveats || []).map(c => esc(c.text)).join(' · ') || '请核对原文'],
    ];
    body.innerHTML = `<p class="lens-meta">选择项目可跨报告保留到本页关闭。未知项不代表不支持。窄屏可横向滚动。</p>
      <div class="lens-table"><table><thead><tr><th>条件</th>${items.map(r => `<th>${link(r, 'description', r.name)}<br><button class="text-button" data-unpick="${esc(r.name)}">移除</button></th>`).join('')}</tr></thead>
      <tbody>${rows.map(([title, value]) => `<tr><th>${title}</th>${items.map(r => `<td>${value(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="lens-tools"><button id="compare-check">逐项核对公开资料</button><span id="compare-wait" role="status"></span></div>`;
    if (!dialog.open) dialog.showModal();
    const current = sequence;
    $('#compare-check').onclick = async event => {
      event.target.disabled = true;
      try {
        for (const [i, r] of items.entries()) {
          if (current !== sequence || !dialog.open) return;
          $('#compare-wait').textContent = '正在核对 ' + (i + 1) + ' / ' + items.length;
          const result = await api('/api/evaluate', { name: r.name, reportId: r.origin });
          present(r, result, !r.origin);
          const live = pick(r.name, false);
          if (live) Object.assign(live, { assessment: result, signs: result.facts });
        }
        update();
        draw();
        saved();
        if (current === sequence && dialog.open) compare();
      } catch (e) {
        if (current === sequence) {
          $('#compare-wait').textContent = e.message;
          event.target.disabled = false;
        }
      }
    };
  }
  function trials() {
    const items = state()?.trials || [],
      q = $('#trial-search').value.trim().toLowerCase(),
      filter = $('#trial-filter').value;
    $('#trial-count').textContent = items.length;
    const filtered = items.filter(
      n => (!filter || n.trial === filter) && (n.name + ' ' + n.description).toLowerCase().includes(q)
    );
    $('#trial-list').innerHTML = state()?.readingError
      ? '<p class="error">试用记录无法读取，请先检查本机 reading.json。</p>'
      : filtered.length
        ? filtered
            .map(
              n => `<article class="lens-trial"><div><strong>${link(n, 'description', n.name)}</strong><p>${esc(n.description)}</p>
        <small>${date(n.at)}</small></div><div class="lens-tools">
          <select aria-label="更新试用 ${esc(n.name)}" data-stage="${esc(n.name)}">${trialOptions(n.trial, '移出清单')}</select>
          <button data-forget="${esc(n.name)}">清除已读</button></div></article>`
            )
            .join('')
        : '<div class="empty">暂无匹配的试用记录。可以在项目发现页添加。</div>';
  }
  const redraw = () => {
    update();
    draw();
    saved();
  };
  $('#trial-search').oninput = trials;
  $('#trial-filter').onchange = trials;
  $('#topic').onchange = draw;
  $('#gems').onclick = () => {
    gems = !gems;
    redraw();
  };
  $('#unseen').onclick = () => {
    unseen = !unseen;
    redraw();
  };
  $('#compare-open').onclick = compare;
  $('#compare-clear').onclick = () => {
    selection.clear();
    redraw();
  };
  $('#conditions').onchange = e => {
    const { checked, value } = e.target;
    if (checked) filters.add(value);
    else filters.delete(value);
    update();
    draw();
  };
  $('#lens-unknown').onchange = draw;
  $('#lens-batch').onclick = async e => {
    if (batch) {
      cancel = true;
      e.target.disabled = true;
      return;
    }
    if (!report()) return;
    batch = true;
    cancel = false;
    e.target.textContent = '停止核对';
    const id = report().id,
      items = report()
        .repos.filter(r => !r.hidden)
        .slice(0, 40);
    const status = $('#lens-progress');
    let done = 0,
      partial = 0,
      networkMiss = 0;
    try {
      for (const repo of items) {
        if (cancel || report()?.id !== id) break;
        status.textContent = '核对 ' + (done + 1) + ' / ' + items.length + '　' + repo.name;
        const result = await api('/api/evaluate', { name: repo.name, reportId: id });
        done++;
        if (result.partial) partial++;
        if (!result.hasReadme && !result.releaseKnown) networkMiss++;
        else networkMiss = 0;
        if (report()?.id === id) {
          const live = pick(repo.name, false);
          if (live) present(live, result, false);
          update();
          draw();
        }
        if (networkMiss >= 2) break;
      }
      status.textContent =
        (networkMiss >= 2 ? '网络受限，已暂停。' : cancel ? '已停止。' : '') +
        '完成 ' +
        done +
        ' 项，资料不全 ' +
        partial +
        ' 项。';
    } catch (e) {
      status.textContent = e.message;
    } finally {
      batch = false;
      e.target.disabled = false;
      e.target.textContent = '核对本期条件';
      update();
    }
  };
  document.addEventListener('change', async e => {
    const control = e.target.closest('[data-trial],[data-stage]');
    if (!control) return;
    const target = control.closest('[data-lens]');
    const note = state().trials.find(n => n.name === control.dataset.stage);
    const payload = target
      ? request({ name: target.dataset.lens }, target.dataset.source === 'saved')
      : { name: note.name, existing: true };
    control.disabled = true;
    try {
      const updated = await api('/api/trial', { ...payload, trial: control.value });
      for (const source of [true, false]) {
        const item = pick(updated.name, source);
        if (item) item.trialStatus = updated.trial;
      }
      await refresh();
      saved();
    } catch (e) {
      error(e);
      redraw();
      trials();
    } finally {
      control.disabled = false;
    }
  });
  document.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.forget) {
      if (!confirm('清除这个项目的已读和试用记录？收藏不会删除。')) return;
      try {
        await api('/api/trial', { name: btn.dataset.forget, forget: true });
        await refresh();
        saved();
      } catch (e) {
        error(e);
      }
    }
    if (btn.dataset.unpick) {
      selection.delete(btn.dataset.unpick);
      redraw();
      if (selection.size >= 2) compare();
      else dialog.close();
    }
    if (btn.hasAttribute('data-show-compare')) compare();
    const target = btn.closest('[data-lens]');
    if (!target) return;
    const name = target.dataset.lens,
      isSaved = target.dataset.source === 'saved',
      repo = pick(name, isSaved);
    if (!repo) return;
    if (btn.hasAttribute('data-evaluate')) return evaluate(repo, isSaved);
    if (btn.hasAttribute('data-compare')) {
      if (selection.has(name)) selection.delete(name);
      else if (selection.size < 4)
        selection.set(name, { ...repo, origin: isSaved ? undefined : report()?.id });
      else return showError('最多对比四项，请先移除一项。');
      redraw();
    }
  });
  return { signature, actions, update, visible, reset, trials };
}
