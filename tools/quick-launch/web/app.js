export async function mount({ $, app, esc, note, on, api, native, info }) {
  let state = await api('list'),
    cursor = 0,
    items = [],
    opening = false,
    registered = false;
  app.innerHTML = `<div class="panel"><input id="query" type="search" placeholder="搜索文件、应用或指令" aria-label="搜索启动项" autofocus>
    <p>↑ ↓ 选择，Enter 打开，Esc 清空或隐藏。仅添加和启动你信任的项目。</p>
    <div class="row"><button id="add">＋ 应用或文件</button><button id="folder">＋ 文件夹</button><button id="menu">读取开始菜单</button></div>
    <div id="hotkeys" class="row"><select aria-label="全局热键" id="key"><option>Control+Alt+Space</option><option>Control+Alt+K</option><option>Control+Shift+Space</option><option>Alt+Space</option></select><button id="register">应用热键</button></div>
    <small id="tip"></small></div>
    <div class="stack hot-list" id="items"></div>
    <dialog id="rename-dialog"><form id="rename-form"><label class="field">快捷名称<input id="rename" maxlength="80" required></label><div class="actions"><button type="button" id="dismiss">取消</button><button type="submit" class="primary">保存</button></div></form></dialog>`;
  const query = $('#query'),
    list = $('#items');
  function draw() {
    const term = query.value.toLowerCase().trim().split(/\s+/);
    items = state.items
      .filter(item =>
        term.every(q =>
          (item.label + ' ' + (item.file || '') + ' ' + (item.system ? item.id : ''))
            .toLowerCase()
            .includes(q)
        )
      )
      .slice(0, 60);
    cursor = Math.min(Math.max(cursor, 0), Math.max(0, items.length - 1));
    list.innerHTML =
      items
        .map(
          (
            item,
            i
          ) => `<div class="row"><div class="grow"><button data-action="launch" data-id="${item.id}" class="${i === cursor ? 'active' : ''}">
      <strong>${esc(item.label)}</strong><br><small>${item.system ? '系统指令' : esc(item.file)}</small></button></div>
      ${item.owned ? `<div><button data-id="${item.id}" data-action="rename">改名</button></div><div><button data-id="${item.id}" data-action="remove">移除</button></div>` : item.menu ? `<div><button data-id="${item.id}" data-action="pin">常用</button></div>` : ''}</div>`
        )
        .join('') || '<p>没有匹配项。可以读取开始菜单，或手动添加。</p>';
  }
  const rename = $('#rename-dialog');
  $('#dismiss').onclick = () => rename.close();
  function editName(value) {
    $('#rename').value = value;
    rename.showModal();
    $('#rename').select();
    return new Promise(resolve => {
      rename.onclose = () => resolve(rename.returnValue === 'save' ? $('#rename').value.trim() : '');
      rename.returnValue = '';
      $('#rename-form').onsubmit = e => {
        e.preventDefault();
        rename.close('save');
      };
    });
  }
  async function activate(action, id) {
    if (opening) return;
    const item = items.find(i => i.id === id);
    if (!item) return;
    opening = true;
    try {
      if (action === 'launch') {
        if (
          item.file &&
          /\.(?:exe|lnk)$/i.test(item.file) &&
          !confirm('确定启动这项本地程序？\\n' + item.file)
        )
          return;
        await api('launch', { id });
        if (registered) await native.action('hide');
      } else {
        const label = action === 'rename' ? await editName(item.label) : undefined;
        if (action === 'rename' && !label) return;
        state = await api(action, { id, label });
        draw();
      }
    } finally {
      opening = false;
    }
  }
  list.onclick = e => {
    const btn = e.target.closest('[data-action]');
    if (btn) void activate(btn.dataset.action, btn.dataset.id);
  };
  query.oninput = () => {
    cursor = 0;
    draw();
  };
  document.addEventListener('keydown', event => {
    if (rename.open || event.target.tagName === 'SELECT') return;
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      cursor += event.key === 'ArrowDown' ? 1 : -1;
      draw();
      list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter' && event.target === query && items.length)
      void activate('launch', items[cursor].id);
    if (event.key === 'Escape') {
      if (query.value) {
        query.value = '';
        draw();
      } else if (registered) void native.action('hide');
    }
  });
  for (const id of ['add', 'folder', 'menu'])
    on('#' + id, async () => {
      state = await api(id === 'menu' ? 'menu' : 'choose', { folder: id === 'folder' });
      cursor = 0;
      query.value = '';
      draw();
      if (id === 'menu')
        note(
          '本次加载 ' + state.items.filter(i => i.menu).length + ' 个本机快捷方式。仅“常用”写入本地清单。'
        );
    });
  $('#key').value = state.hotkey;
  async function bind() {
    const key = $('#key').value;
    const ok = await native.action('hotkey', key);
    if (!ok) {
      $('#tip').textContent = '热键被占用，试试另一个组合。';
      return;
    }
    registered = true;
    state = await api('key', { key });
    $('#tip').textContent = key + ' 可随时呼出。点击关闭会收进托盘，用“退出工具”结束。';
  }
  if (native && info.platform === 'win32') {
    native.onActive(() => {
      query.focus();
      query.select();
    });
    on('#register', bind);
    await bind();
  } else {
    $('#hotkeys').hidden = true;
    $('#tip').textContent = info.embedded && info.platform === 'win32'
      ? '当前页面可搜索。使用全局热键请点击上方的「独立热键窗口」。'
      : '浏览器模式可搜索。全局热键需要 Windows 原生窗口，可在本机工具箱安装。';
  }
  draw();
  query.focus();
}
