export async function mount({ $, app, api, esc, bytes, note, on }) {
  app.innerHTML = `<div class="panel">
    <div class="between"><strong id="folder">选择要整理的文件夹</strong><div class="row"><button id="choose">选择文件夹</button><button id="downloads">我的下载目录</button></div></div>
    <p>仅处理所选目录第一层的普通文件。跳过下载中的文件、链接、子文件夹和隐藏点文件。预览不会改动文件。</p>
    <div class="row"><label>分类<select id="group"><option value="kind">按文件类型</option><option value="month">按修改月份</option><option value="none">不分类</option></select></label>
    <label>限制后缀<input id="only" placeholder="如 jpg,png，留空为全部"></label><label><input type="checkbox" id="duplicates" checked>按内容查重</label></div>
    <div class="grid"><label class="field">文件名前添加<input id="prefix" placeholder="如 旅行-"></label><label class="field">文件名后添加<input id="suffix"></label>
    <label class="field">查找文字<input id="find"></label><label class="field">替换为<input id="replace"></label></div>
    <label><input id="sequence" type="checkbox">加三位顺序编号，保留原文件名</label>
    <details><summary>自定义分类规则</summary><p>按文件类型分类时生效，每行一个文件夹名与后缀组。</p><textarea id="rules" placeholder="施工图=dwg,dxf&#10;合同=pdf,docx"></textarea></details>
    <div class="actions"><button id="preview" class="primary">预览整理结果</button><label><input id="remember" type="checkbox">记住本次规则</label></div>
  </div>
  <div id="plan" class="panel" hidden></div><div id="last" class="panel" hidden></div>`;
  const fields = ['group', 'only', 'prefix', 'suffix', 'find', 'replace', 'rules', 'sequence', 'duplicates'];
  let data = null;
  const invalidate = () => {
    $('#plan').hidden = true;
    data = null;
  };
  fields.forEach(id => ($('#' + id).oninput = invalidate));
  function show(state, init = false) {
    invalidate();
    $('#folder').textContent = state.folder || '选择要整理的文件夹';
    if (init)
      for (const key of fields) {
        const item = $('#' + key);
        if (state.rules[key] != null) item[item.type === 'checkbox' ? 'checked' : 'value'] = state.rules[key];
      }
    const prev = state.undo;
    $('#last').hidden = !prev;
    if (prev) {
      $('#last').innerHTML =
        `<div class="between"><span>${prev.pending ? '操作中断 · 待检查' : '上一次整理'}　${esc(prev.folder)} · ${prev.count} 项</span><button id="undo">${prev.pending ? '尝试恢复' : '撤销整理'}</button></div>`;
      on('#undo', async () => {
        if (!confirm('恢复这一批文件到原路径？遇到重名或内容已更改会停止。')) return;
        const result = await api('undo');
        show(await api('status'));
        note('已恢复 ' + result.count + ' 份文件。');
      });
    }
  }
  for (const op of ['choose', 'downloads']) on('#' + op, async () => show(await api(op)));
  on('#preview', async () => {
    invalidate();
    const options = Object.fromEntries(
      fields.map(id => {
        const el = $('#' + id);
        return [id, el.type === 'checkbox' ? el.checked : el.value];
      })
    );
    note('正在读取文件并核对同大小项目…');
    data = await api('preview', { options, remember: $('#remember').checked });
    const dup = [...new Set(data.rows.map(r => r.duplicate).filter(Boolean))];
    note('预览 ' + data.rows.length + ' 份，重复 ' + dup.length + ' 组。没有文件被删除。');
    const plan = $('#plan');
    plan.hidden = false;
    plan.innerHTML = `<h2>逐项确认</h2><p>重名项自动排除。新整理会替代上一批撤销记录。仅支持同盘硬链接，原文件属性保留。</p>
      <div class="row"><label><input id="all" type="checkbox" checked>全选可整理项</label><label><input id="dup" type="checkbox">只显示重复文件</label></div>
      <div class="scroll"><table><thead><tr><th>选择</th><th>原名</th><th>整理到</th><th>大小 / 分组</th></tr></thead><tbody>${data.rows
        .map(
          (r, i) => `<tr data-dup="${r.duplicate || ''}">
      <td><input type="checkbox" aria-label="选择 ${esc(r.name)}" value="${i}" ${r.collision || r.name === r.target ? 'disabled' : 'checked'}></td><td>${esc(r.name)}</td>
      <td>${esc(r.target)}${r.collision ? '<b class="danger"> · 重名</b>' : ''}</td><td>${bytes(r.size)} ${r.duplicate ? '<b class="chip">同组 ' + r.duplicate + '</b>' : ''}</td></tr>`
        )
        .join('')}</tbody></table></div>
      <button id="apply" class="primary">整理所选文件</button>`;
    $('#all').onchange = e =>
      document.querySelectorAll('tbody input:enabled').forEach(el => (el.checked = e.target.checked));
    $('#dup').onchange = e => {
      document
        .querySelectorAll('tbody tr')
        .forEach(row => (row.hidden = e.target.checked && !row.dataset.dup));
      $('#apply').disabled = e.target.checked;
    };
    on('#apply', async () => {
      const selected = [...document.querySelectorAll('tbody input:checked')].map(
        el => data.rows[Number(el.value)].name
      );
      if (!selected.length) throw Error('请选中需要改名或分类的文件。');
      if (!confirm('确认移动或改名 ' + selected.length + ' 个文件？将保留本次撤销记录。')) return;
      try {
        const result = await api('apply', { token: data.token, selected });
        note('已完成 ' + result.count + ' 项。');
      } finally {
        show(await api('status'));
      }
    });
  });
  show(await api('status'), true);
}
