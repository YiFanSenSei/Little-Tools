import { convert } from '/media.js';
export async function mount({ $, app, api, esc, drop, on, save, note }) {
  let clips = [],
    editing = null,
    image = '',
    limit = 24,
    generation = 0;
  app.innerHTML = `<div class="panel"><h2 id="edit-title">记下灵感</h2>
    <div class="grid"><input id="title" placeholder="标题，可留空" maxlength="120" aria-label="标题"><input id="url" type="url" placeholder="网页地址 https://…" aria-label="网页地址" maxlength="2048"></div>
    <textarea id="text" maxlength="16000" placeholder="随手记下想法、选中文字、参考出处…" aria-label="灵感文字"></textarea>
    <input class="wide" id="tags" maxlength="300" placeholder="标签　空格或逗号分隔" aria-label="标签">
    <div class="row"><label class="drop grow" id="zone">拖入或选择图片，也可 Ctrl+V 粘贴<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label>
      <img class="thumb" id="preview" alt="图片预览" hidden><button id="discard" hidden>移除图片</button></div>
    <p>网页只保存链接，不访问网页内容。图片会压缩为最长边 1600 像素的单帧副本。</p>
    <div class="actions"><button class="primary" id="store">存入收藏</button><button id="reset">清空编辑区</button></div>
  </div>
  <dialog id="photo"><img id="full" alt="图片副本"><div class="row"><button id="photo-save">保存图片</button><button id="photo-close">关闭</button></div></dialog>
  <div class="between"><h2>我的收藏 <small id="count"></small></h2><div class="row"><button id="export">导出 JSON</button><label class="button">导入 JSON<input type="file" id="import" accept=".json" hidden></label></div></div>
  <div class="row"><input id="search" type="search" placeholder="搜索标题、正文、网址和标签" aria-label="搜索收藏"><select id="tag" aria-label="筛选标签"></select>
  <select id="kind" aria-label="内容类型"><option value="">全部类型</option><option value="url">含网页</option><option value="hasImage">含图片</option><option value="text">含文字</option></select></div>
  <div class="grid" id="clips"></div><button id="more" hidden>加载更多</button>`;
  function draw() {
    const query = $('#search').value.toLowerCase().trim().split(/\s+/),
      tag = $('#tag').value,
      k = $('#kind').value;
    const items = clips.filter(
      v =>
        (!k || v[k]) &&
        (!tag || v.tags.includes(tag)) &&
        query.every(q => [v.title, v.text, v.url, ...v.tags].join(' ').toLowerCase().includes(q))
    );
    $('#count').textContent = items.length + ' / ' + clips.length;
    $('#clips').innerHTML =
      items
        .slice(0, limit)
        .map(
          v => `<article class="tile media-card">
      ${v.hasImage ? `<button class="photo-open" data-photo="${esc(v.id)}" aria-label="放大查看图片"><img loading="lazy" data-img="${esc(v.id)}" alt="图片灵感"></button>` : ''}
      <strong>${esc(v.title)}</strong><br><small>${new Date(v.at).toLocaleString('zh-CN')}</small>
      <pre>${esc(v.text.slice(0, 280) + (v.text.length > 280 ? '…' : ''))}</pre>
      ${v.url && /^https?:\/\//i.test(v.url) ? `<a target="_blank" rel="noreferrer" href="${esc(v.url)}">${esc(v.url)} ↗</a>` : ''}
      <div class="row">${v.tags.map(t => `<button class="chip" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="row"><button data-open="${esc(v.id)}">查看 / 编辑</button><button data-remove="${esc(v.id)}">删除</button></div>
    </article>`
        )
        .join('') || '<p>暂无匹配的灵感。</p>';
    const seq = ++generation;
    const images = [...document.querySelectorAll('[data-img]')];
    const load = async () => {
      while (seq === generation && images.length) {
        const el = images.shift();
        try {
          const v = await api('get', { id: el.dataset.img });
          if (seq === generation && /^data:image\/(?:webp|png|jpeg);base64,/.test(v.image)) el.src = v.image;
        } catch {
          if (seq === generation) el.alt = '图片无法读取，请刷新重试';
        }
      }
    };
    void load();
    void load();
    $('#more').hidden = limit >= items.length;
  }
  async function refresh() {
    clips = (await api('list')).sort((a, b) => b.at - a.at);
    const tag = $('#tag'),
      previous = tag.value;
    const tags = [...new Set(clips.flatMap(c => c.tags))].sort();
    tag.innerHTML =
      '<option value="">全部标签</option>' + tags.map(t => `<option>${esc(t)}</option>`).join('');
    if (tags.includes(previous)) tag.value = previous;
    draw();
  }
  function preview(value) {
    image = value;
    $('#preview').hidden = $('#discard').hidden = !image;
    if (image) $('#preview').src = image;
    else $('#preview').removeAttribute('src');
  }
  function edit(value) {
    editing = value || null;
    for (const key of ['title', 'url', 'text', 'tags'])
      $('#' + key).value = value ? (key === 'tags' ? value.tags.join(', ') : value[key]) : '';
    preview(value?.image || '');
    $('#edit-title').textContent = value ? '编辑灵感' : '记下灵感';
    $('#store').textContent = value ? '保存修改' : '存入收藏';
  }
  async function add(files) {
    if (!files[0]) return;
    const { blob } = await convert(files[0], { limit: 1600, quality: 0.8 });
    if (blob.size > 2 * 1024 ** 2) throw Error('压缩后仍超过 2 MB，请先缩小图片。');
    const reader = new FileReader();
    reader.onload = () => preview(reader.result);
    reader.readAsDataURL(blob);
  }
  document.addEventListener('paste', e => {
    if (e.clipboardData.files[0]?.type.startsWith('image/')) {
      e.preventDefault();
      void add([...e.clipboardData.files]);
    }
  });
  drop('#zone', add);
  on(
    '#image',
    async e => {
      await add([...e.target.files]);
      e.target.value = '';
    },
    'change'
  );
  on('#discard', () => preview(''));
  on('#reset', () => edit(null));
  on('#store', async () => {
    const entry = { image };
    for (const key of ['title', 'url', 'text', 'tags']) entry[key] = $('#' + key).value;
    await api('save', { entry, id: editing?.id, at: editing?.at });
    edit(null);
    await refresh();
    note('已保存在本机。');
  });
  on('#photo-close', () => $('#photo').close());
  $('#photo').onclose = () => $('#full').removeAttribute('src');
  on('#photo-save', () => {
    const [head, data] = $('#full').src.split(',');
    const type = head.slice(5, -7);
    if (data)
      save(
        new Blob(
          [
            Uint8Array.fromBase64
              ? Uint8Array.fromBase64(data)
              : Uint8Array.from(atob(data), c => c.charCodeAt(0)),
          ],
          { type }
        ),
        '灵感图片.' + type.slice(6)
      );
  });
  $('#clips').onclick = async e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const { open, remove, tag, photo } = btn.dataset;
    if (photo) {
      const img = btn.querySelector('img');
      if (img.src) {
        $('#full').src = img.src;
        $('#photo').showModal();
      }
      return;
    }
    if (tag) {
      $('#tag').value = tag;
      draw();
    }
    if (open) {
      edit(await api('get', { id: open }));
      $('#title').focus();
      window.scrollTo(0, 0);
    }
    if (remove && confirm('删除所选灵感？此操作无法撤销。')) {
      await api('remove', { id: remove, at: clips.find(c => c.id === remove).at });
      if (editing?.id === remove) edit(null);
      await refresh();
    }
  };
  for (const id of ['search', 'tag', 'kind'])
    $('#' + id).oninput = () => {
      limit = 24;
      draw();
    };
  on('#more', () => {
    limit += 24;
    draw();
  });
  on('#export', async () =>
    save(new Blob([JSON.stringify(await api('export'))], { type: 'application/json' }), '灵感备份.json')
  );
  on(
    '#import',
    async e => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 68 * 1024 ** 2) throw Error('备份超过 68 MB。');
      if (!confirm('以新增方式导入所有条目？重复记录也会保留。')) return;
      const { schema, entries } = JSON.parse(await file.text());
      await api('import', { schema, entries });
      e.target.value = '';
      await refresh();
    },
    'change'
  );
  await refresh();
}
