export function exchange({ request, root, note, ended, sent }) {
  root.innerHTML = `<div class="panel"><div class="between"><h2>发送到另一台设备</h2><span id="remaining"></span></div>
    <input type="file" id="transfer-files" multiple>
    <textarea id="message" maxlength="16000" placeholder="或粘贴一段文字"></textarea>
    <div class="row"><button class="primary" id="send">发送</button><small>单文件 200 MB · 会话最多 500 MB</small></div></div>
    <div class="panel"><h2>本次收发</h2><p>只下载认识的文件。双方都能查看本次会话内的内容。</p><div id="entries" class="stack"></div></div>`;
  const $ = s => root.querySelector(s);
  let last = '',
    done = false,
    failures = 0,
    timer;
  function dispose() {
    done = true;
    clearTimeout(timer);
  }
  async function update() {
    if (done) return;
    clearTimeout(timer);
    try {
      const data = await (await request('list')).json();
      if (done) return;
      failures = 0;
      const seconds = Math.ceil((data.expires - Date.now()) / 1000);
      $('#remaining').textContent =
        '剩余 ' + Math.max(0, seconds) + ' 秒 · ' + (data.used / 1024 ** 2).toFixed(1) + ' MB';
      const next = data.items.map(x => x.id).join('-');
      if (next !== last || !next) {
        const list = $('#entries');
        list.replaceChildren();
        last = next;
        if (!next) list.textContent = '等待发送…';
        for (const item of data.items) {
          const row = document.createElement('div');
          row.className = 'tile';
          const caption = document.createElement('small');
          caption.textContent = item.from + ' · ' + new Date(item.at).toLocaleTimeString();
          row.append(caption);
          if (item.name) {
            const btn = document.createElement('button');
            btn.textContent = '下载 ' + item.name + ' · ' + Math.ceil(item.size / 1024) + ' KB';
            btn.onclick = async () => {
              btn.disabled = true;
              try {
                const data = await request('get?id=' + encodeURIComponent(item.id));
                const a = document.createElement('a'),
                  url = URL.createObjectURL(await data.blob());
                a.href = url;
                a.download = item.name;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 90000);
              } catch (e) {
                note(e.message, true);
              } finally {
                btn.disabled = false;
              }
            };
            row.append(document.createElement('br'), btn);
          } else {
            const area = document.createElement('textarea');
            area.readOnly = true;
            area.value = item.text;
            area.onclick = () => area.select();
            row.append(area);
          }
          list.append(row);
        }
      }
    } catch (e) {
      failures++;
      if (failures >= 3 || e.status === 410 || e.status === 403) {
        dispose();
        ended();
        return;
      }
    }
    if (!done) timer = setTimeout(update, 2200);
  }
  $('#send').onclick = async e => {
    const btn = e.target;
    btn.disabled = true;
    try {
      const files = [...$('#transfer-files').files],
        text = $('#message').value;
      if (!files.length && !text.trim()) throw Error('请选择文件或输入文字。');
      for (const [i, file] of files.entries()) {
        note('发送中 ' + (i + 1) + ' / ' + files.length);
        if (!file.size || file.size > 200 * 1024 ** 2) throw Error('单文件应为 1 B 至 200 MB。');
        await request('send?name=' + encodeURIComponent(file.name), file);
      }
      $('#transfer-files').value = '';
      sent?.();
      if (text.trim()) {
        await request('text', JSON.stringify({ text }));
        $('#message').value = '';
      }
      note('已发送。');
      await update();
    } catch (e) {
      note(e.message, true);
    } finally {
      btn.disabled = false;
    }
  };
  void update();
  return dispose;
}
