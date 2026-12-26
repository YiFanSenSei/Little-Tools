import { convert, archive } from '/media.js';
export function mount({ $, app, on, drop, inbox, bytes, note, esc, save }) {
  let files = [],
    output = [],
    busy = false,
    stop = false;
  app.innerHTML = `<div class="panel">
    <label class="drop" id="drop"><strong>拖入一批图片，或点击选择</strong><small>支持 JPG、PNG、WebP、GIF、BMP、AVIF</small>
    <input type="file" id="files" accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,image/avif" multiple></label>
    <div class="row"><label>输出格式<select id="format"><option value="webp">WebP</option><option value="jpg">JPG · 白底</option><option value="png">PNG · 无损编码</option></select></label>
    <label>质量 <input type="range" min="15" max="100" value="82" id="quality"><strong id="value">82</strong></label>
    <label>缩放 %<input id="scale" type="number" min="1" max="100" value="100"></label>
    <label>最长边 px<input id="max" type="number" min="0" max="16384" value="1920"></label></div>
    <p>最长边填 0 可取消边长限制，两项缩放条件取较小值。通过像素重新编码，去除原始 EXIF、GPS 和相机信息。动画仅导出单帧，色彩配置可能改变。</p>
    <div class="row"><button id="process" class="primary">处理图片</button><button id="cancel" hidden>停止</button><button id="archive" hidden>下载全部 ZIP</button><button id="clear">清空</button><span id="summary"></span></div>
    <progress id="progress" max="1" value="0" hidden></progress></div>
    <div id="results" class="grid"></div>`;
  const clear = () => {
    for (const result of output) URL.revokeObjectURL(result.url);
    output = [];
    $('#results').replaceChildren();
    $('#archive').hidden = true;
  };
  inbox?.(items => {
    if (busy) throw Error('正在处理，请完成后再发送。');
    if (output.length && !confirm('追加图片会清空现有转换结果，是否已保存？')) return;
    add(items);
  }, () => !files.length && !busy);
  function add(items) {
    if (busy) return;
    if (
      items.length + files.length > 100 ||
      [...items, ...files].reduce((a, f) => a + f.size, 0) > 512 * 1024 ** 2
    )
      throw Error('请分批处理，每次最多 100 张、512 MB。');
    files.push(...items);
    clear();
    $('#summary').textContent =
      '已选 ' + files.length + ' 张 · ' + bytes(files.reduce((s, f) => s + f.size, 0));
    $('#results').innerHTML = files
      .map(
        (item, i) =>
          `<div class="tile"><strong>${esc(item.name)}</strong><p>${bytes(item.size)}</p><button data-remove="${i}">移除</button></div>`
      )
      .join('');
  }
  drop('#drop', add);
  on(
    '#files',
    e => {
      add([...e.target.files]);
      e.target.value = '';
    },
    'change'
  );
  $('#results').onclick = e => {
    if (e.target.dataset.save) {
      const item = output[Number(e.target.dataset.save)];
      save(item.blob, item.name);
    }
    if (e.target.dataset.remove && !busy) {
      files.splice(Number(e.target.dataset.remove), 1);
      add([]);
    }
  };
  $('#format').onchange = e => {
    $('#quality').disabled = e.target.value === 'png';
  };
  $('#quality').oninput = e => {
    $('#value').textContent = e.target.value;
  };
  $('#cancel').onclick = () => {
    stop = true;
  };
  on('#clear', () => {
    files = [];
    add([]);
  });
  on('#archive', async () => save(await archive(output), '图片副本.zip'));
  on('#process', async () => {
    if (!files.length) throw Error('请先添加图片。');
    const limit = Number($('#max').value),
      percent = Number($('#scale').value),
      ext = $('#format').value;
    if (limit < 0 || limit > 16384 || percent < 1 || percent > 100) throw Error('请核对尺寸和比例。');
    const settings = {
      limit,
      percent,
      type: ext === 'jpg' ? 'image/jpeg' : 'image/' + ext,
      quality: $('#quality').value / 100,
    };
    stop = false;
    busy = true;
    clear();
    const progress = $('#progress');
    progress.value = 0;
    progress.max = files.length;
    progress.hidden = false;
    $('#cancel').hidden = false;
    $('#clear').disabled = true;
    let original = 0,
      converted = 0;
    try {
      for (const file of files) {
        if (stop) break;
        try {
          const result = await convert(file, settings),
            size = result.blob.size;
          if (converted + size > 512 * 1024 ** 2) throw Error('输出总量超过上限，请减少数量。');
          const name = file.name.replace(/\.[^.]+$/, '') + '-副本.' + ext;
          const url = URL.createObjectURL(result.blob);
          const i = output.push({ ...result, name, url }) - 1;
          original += file.size;
          converted += size;
          $('#results').insertAdjacentHTML(
            'beforeend',
            `<article class="tile media-card"><img src="${url}" alt="输出预览">
            <strong>${esc(name)}</strong><p>${result.originalWidth} × ${result.originalHeight} → ${result.width} × ${result.height}<br>${bytes(file.size)} → ${bytes(size)}
            ${size >= file.size ? ' · 新文件更大' : ''}</p><button data-save="${i}">下载副本</button></article>`
          );
        } catch (e) {
          $('#results').insertAdjacentHTML(
            'beforeend',
            '<div class="tile danger">' + esc(file.name) + ' · ' + esc(e.message) + '</div>'
          );
        }
        progress.value++;
      }
      note(
        (stop ? '已停止。' : '') +
          '成功 ' +
          output.length +
          ' / ' +
          files.length +
          ' 张，' +
          bytes(original) +
          ' → ' +
          bytes(converted) +
          '。原图保留。'
      );
      $('#archive').hidden = !output.length;
    } finally {
      busy = false;
      $('#clear').disabled = false;
      $('#cancel').hidden = true;
      progress.hidden = true;
    }
  });
}
