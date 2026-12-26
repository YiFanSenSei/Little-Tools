const $ = s => document.querySelector(s);
const esc = v =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const bytes = num => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let k = 0,
    n = Number(num) || 0;
  while (n >= 1024 && k < 4) {
    k++;
    n /= 1024;
  }
  return n.toFixed(k ? 1 : 0) + ' ' + units[k];
};
function note(message, error = false) {
  const el = $('#status');
  el.hidden = !message;
  el.textContent = String(message || '');
  el.classList.toggle('danger', error);
}
function save(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 90000);
}
function on(selector, handler, event = 'click') {
  const element = $(selector);
  element.addEventListener(event, async e => {
    e.preventDefault();
    const btn = element.tagName === 'BUTTON';
    if (btn) {
      if (element.disabled) return;
      element.disabled = true;
    }
    try {
      note('');
      await handler(e);
    } catch (error) {
      note(error.message || String(error), true);
    } finally {
      if (btn) element.disabled = false;
    }
  });
}
function drop(selector, accept) {
  const el = $(selector);
  for (const event of ['dragenter', 'dragover', 'drop', 'dragleave'])
    el.addEventListener(event, async e => {
      e.preventDefault();
      el.classList.toggle('over', event === 'dragenter' || event === 'dragover');
      try {
        if (event === 'drop') await accept([...e.dataTransfer.files]);
      } catch (error) {
        note(error.message, true);
      }
    });
}
const theme = new URLSearchParams(location.search).get('assistant');
const embedded = theme === 'dark' || theme === 'light';
if (embedded) document.documentElement.dataset.assistant = theme;
async function start() {
  const info = await (await fetch('/api/init')).json();
  info.embedded = embedded;
  if (!info.token) throw Error('连接未就绪，请重新打开工具。');
  document.title = info.title + ' · Little Tools';
  document.body.dataset.tool = info.id;
  $('#heading').textContent = info.title;
  $('#description').textContent = info.description;
  $('#edition').textContent = 'v' + info.version;
  const request = async (path, body, headers = {}, signal) => {
    const res = await fetch(path, {
      method: 'POST',
      headers: { ...headers, 'X-Local-Key': info.token },
      body,
      signal,
    });
    if (!res.ok) throw Error((await res.json()).error || '操作未完成。');
    return res;
  };
  const api = async (op, data = {}) =>
    (
      await request('/api/call', JSON.stringify({ ...data, op }), { 'Content-Type': 'application/json' })
    ).json();
  let failures = 0;
  const timer = setInterval(
    async () => {
      try {
        await request('/api/alive', undefined, {}, AbortSignal.timeout(4000));
        failures = 0;
      } catch {
        if (++failures < 2) return;
        clearInterval(timer);
        note('本机服务已停止。未导出的结果仍可下载，需要继续操作请重新打开工具。', true);
        if (info.id === 'quick-launch' && window.localWindow) await window.localWindow.action('quit');
      }
    },
    info.id === 'quick-launch' ? 8000 : 30000
  );
  on('#quit', async () => {
    if (!confirm('退出本机工具？未导出的内容会丢失。')) return;
    await request('/api/stop');
    clearInterval(timer);
    if (window.localWindow) await window.localWindow.action('quit');
    else {
      $('#app').replaceChildren();
      note('已退出，可关闭本页。');
    }
  });
  function inbox(accept, canStart) {
    if (!embedded || !['pdf-kit', 'image-studio', 'lan-drop'].includes(info.id)) return;
    const tray = document.createElement('section');
    tray.className = 'panel';
    tray.id = 'assistant-inbox';
    tray.hidden = true;
    tray.innerHTML = '<div class="row"><strong></strong><button class="primary">加入列表</button><button>取消接收</button></div>';
    $('#app').prepend(tray);
    const [add, cancel] = tray.querySelectorAll('button');
    let queued = [], pending = false;
    const render = () => {
      tray.hidden = !queued.length && !pending;
      document.documentElement.dataset.inboxState = pending ? 'receiving' : queued.length ? 'waiting' : 'ready';
      tray.querySelector('strong').textContent = pending ? '正在接收…' : '桌面助手待接收 ' + queued.length + ' 项';
      cancel.disabled = add.disabled = pending;
    };
    cancel.onclick = () => { queued = []; render(); };
    add.onclick = async () => {
      if (pending || !queued.length) return;
      pending = true;
      render();
      const items = queued.splice(0);
      try { await accept(items); }
      catch (e) { note(e.message, true); }
      finally { pending = false; render(); }
    };
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== window || event.data?.kind !== 'little-tools-inbox') return;
      const rows = event.data.files;
      if (!Array.isArray(rows) || !rows.length || pending || queued.length)
        return note('还有待接收文件，处理完后请重新发送。', true);
      queued = rows.map(row => new File([row.bytes], row.name, { type: row.type }));
      render();
      if (canStart()) add.click();
      else tray.scrollIntoView({ block: 'nearest' });
    });
    render();
    document.documentElement.dataset.fileInbox = info.id;
  }
  const { mount } = await import('/app.js');
  await mount({
    $,
    esc,
    note,
    bytes,
    info,
    api,
    request,
    on,
    save,
    drop,
    inbox,
    app: $('#app'),
    native: window.localWindow,
  });
}
window.addEventListener('unhandledrejection', e => {
  note(e.reason?.message || '操作失败，请重试。', true);
});
void start().catch(e => note(e.message, true));
