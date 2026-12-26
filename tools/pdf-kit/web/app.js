import { archive, convert } from '/media.js';
import { pageOrder } from '/ranges.js';

export async function mount({ $, app, on, drop, inbox, bytes, note, esc, save }) {
  app.innerHTML = `<div class="panel">
    <div class="row"><label>操作<select id="mode">
      <option value="combine">合并 / 提取 / 重排</option><option value="split">逐页拆分为 ZIP</option>
      <option value="optimize">结构重打包</option><option value="compress">图片化压缩</option><option value="images">多图转 PDF</option></select></label>
      <label>旋转<select id="turn"><option value="0">不旋转</option><option value="90">顺时针 90°</option><option value="180">180°</option><option value="270">逆时针 90°</option></select></label>
      <label id="preset" hidden>质量<select id="quality"><option value=".8">清晰</option><option value=".56">小体积</option><option value=".93">高保真</option></select></label></div>
    <label class="drop" id="drop"><strong id="hint">选择或拖入 PDF</strong><input type="file" id="files" multiple accept=".pdf"></label>
    <p>按列表顺序处理，每个文件可填写页码范围，如 1-3,5,9-7。留空为全部。拆分最多 200 页，每批输入总计不超过 150 MB。</p>
    <p id="notice" class="warning note">导出新副本。签名、表单、附件或书签可能不保留。暂不支持受密码保护的文档。</p>
    <div class="row"><button id="build" class="primary">生成副本</button><button id="clear">清空列表</button><button id="cancel" hidden>停止</button><span id="total"></span></div>
    <progress hidden id="progress"></progress>
    <div class="row" id="result" hidden><strong id="size"></strong><button id="save">下载结果</button></div>
  </div><div id="list" class="stack"></div>`;
  const library = document.createElement('script');
  library.src = '/pdf-lib.js';
  await new Promise((resolve, reject) => {
    library.onload = resolve;
    library.onerror = () => reject(Error('请按锁定清单安装 PDF 依赖。'));
    document.head.append(library);
  });
  const { PDFDocument, degrees } = window.PDFLib;
  const files = [];
  const mode = $('#mode'),
    progress = $('#progress'),
    list = $('#list');
  let busy = false,
    aborted = false,
    ready = null;
  const invalidate = () => {
    ready = null;
    $('#result').hidden = true;
  };
  const refresh = () => {
    invalidate();
    $('#total').textContent = files.length + ' 份 · ' + bytes(files.reduce((s, r) => s + r.file.size, 0));
    list.innerHTML = files
      .map(
        ({ file, count, range }, i) => `<div class="tile"><div class="between">
      <strong>${i + 1}. ${esc(file.name)}</strong><small>${bytes(file.size)} ${count ? ' · ' + count + ' 页' : ''}</small></div>
      <div class="row">${count ? `<label>页码<input data-range="${i}" value="${esc(range)}" placeholder="全部" maxlength="4000"></label>` : ''}
      <button data-shift="-1" data-index="${i}">上移</button><button data-shift="1" data-index="${i}">下移</button><button data-shift="0" data-index="${i}">移除</button></div></div>`
      )
      .join('');
  };
  function detail() {
    const image = mode.value === 'images';
    $('#files').accept = image ? 'image/png,image/jpeg,image/webp,image/avif' : '.pdf';
    $('#hint').textContent = image ? '拖入图片，每张生成一页' : '选择或拖入 PDF';
    $('#preset').hidden = !(mode.value === 'compress' || image);
    $('#notice').textContent =
      mode.value === 'compress'
        ? '图片化压缩会丢失文字搜索、链接、签名和表单。仅建议用于扫描件，请核对文字、图片与字体。原件保留，结果也可能更大。'
        : mode.value === 'optimize'
          ? '重建文档结构，保留文字图层。部分文档可能变大，书签、签名、表单及附件可能丢失。'
          : '保留原件，导出新副本。签名、表单、附件或书签可能不保留。暂不支持受密码保护的文档。';
    if (files.some(f => !!f.count === image)) {
      files.length = 0;
      refresh();
    }
    invalidate();
  }
  inbox?.(async items => {
    if (busy) throw Error('正在操作，请完成后再发送。');
    const next = items.every(f => f.type === 'application/pdf') ? 'combine' : 'images';
    if ((ready || files.length && (mode.value === 'images') !== (next === 'images')) &&
        !confirm('切换内容会清空上次的结果或不同类型的列表，确定已保存？')) return;
    if (!files.length || (mode.value === 'images') !== (next === 'images')) mode.value = next;
    detail();
    await add(items);
  }, () => !busy && !files.length && !ready);
  mode.onchange = detail;
  $('#quality').onchange = invalidate;
  $('#turn').onchange = invalidate;
  const load = async file => {
    try {
      return await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    } catch {
      throw Error(file.name + ' 无法打开，请检查格式和加密状态。');
    }
  };
  async function add(newFiles) {
    if (busy) return;
    if (
      files.length + newFiles.length > 100 ||
      [...files.map(f => f.file), ...newFiles].reduce((n, f) => n + f.size, 0) > 150 * 1024 ** 2
    )
      throw Error('每次最多 100 个文件、150 MB。');
    busy = true;
    mode.disabled = true;
    try {
      for (const file of newFiles) {
        const image = mode.value === 'images';
        if (image && !file.type.startsWith('image/')) throw Error('请只选图片。');
        const count = image ? 0 : (await load(file)).getPageCount();
        if (!image) pageOrder('', count);
        files.push({ file, count, range: '' });
      }
    } finally {
      busy = false;
      mode.disabled = false;
      refresh();
    }
  }
  drop('#drop', add);
  on(
    '#files',
    async e => {
      const data = [...e.target.files];
      e.target.value = '';
      await add(data);
    },
    'change'
  );
  list.oninput = e => {
    if (!busy) {
      files[Number(e.target.dataset.range)].range = e.target.value;
      invalidate();
    }
  };
  list.onclick = e => {
    if (!e.target.dataset.shift || busy) return;
    const i = Number(e.target.dataset.index),
      move = Number(e.target.dataset.shift),
      j = i + move;
    if (!move) files.splice(i, 1);
    else if (j >= 0 && j < files.length) [files[i], files[j]] = [files[j], files[i]];
    refresh();
  };
  on('#clear', () => {
    if (!busy) {
      files.length = 0;
      refresh();
    }
  });
  $('#cancel').onclick = () => {
    aborted = true;
  };
  on('#save', () => {
    if (ready) save(ready.blob, ready.name);
  });
  const serialize = async doc =>
    new Blob([await doc.save({ useObjectStreams: true, objectsPerTick: 40 })], { type: 'application/pdf' });
  async function embed(result, jpeg, width, height, turn) {
    const image = await result.embedJpg(await jpeg.arrayBuffer());
    const page = result.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
    page.setRotation(degrees(turn));
  }
  function check() {
    if (aborted) throw Error('操作已取消。');
  }
  on('#build', async () => {
    if (!files.length || busy) throw Error('请先添加文件。');
    const action = mode.value,
      turn = Number($('#turn').value),
      quality = Number($('#quality').value);
    const ranges = files.map(r => (r.count ? pageOrder(r.range, r.count) : [0]));
    const total = ranges.reduce((n, a) => n + a.length, 0);
    if ((action === 'split' && total > 200) || total > 3000 || (action === 'compress' && total > 350))
      throw Error('页数较多，请拆分处理。图片化压缩一次最多 350 页。');
    if (action === 'compress' && !confirm('继续将每页转为图片？文字将无法选中，表单、签名和链接也会丢失。'))
      return;
    busy = true;
    aborted = false;
    invalidate();
    $('#cancel').hidden = false;
    progress.hidden = false;
    progress.value = 0;
    progress.max = total;
    const controls = [mode, $('#quality'), $('#turn'), $('#files'), ...list.querySelectorAll('input')];
    controls.forEach(el => (el.disabled = true));
    try {
      const preserve =
        action === 'optimize' &&
        files.length === 1 &&
        ranges[0].length === files[0].count &&
        ranges[0].every((n, i) => n === i);
      const doc = preserve ? await load(files[0].file) : await PDFDocument.create(),
        chunks = [];
      let outputSize = 0;
      for (const [i, { file }] of files.entries()) {
        check();
        const order = ranges[i];
        if (action === 'images') {
          const { blob, width, height } = await convert(file, { type: 'image/jpeg', limit: 3600, quality });
          await embed(doc, blob, width * 0.75, height * 0.75, turn);
          progress.value++;
          continue;
        }
        if (action === 'compress') {
          const pdf = await import('/pdf.mjs');
          pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
          const task = pdf.getDocument({
            data: new Uint8Array(await file.arrayBuffer()),
            isEvalSupported: false,
            useWasm: false,
            useSystemFonts: true,
            cMapUrl: '/cmaps/',
            cMapPacked: true,
            standardFontDataUrl: '/standard_fonts/',
            maxImageSize: 26000000,
            stopAtErrors: true,
          });
          try {
            task.onPassword = () => void task.destroy();
            const src = await task.promise;
            for (const index of order) {
              check();
              const page = await src.getPage(index + 1),
                original = page.getViewport({ scale: 1 });
              const target = quality < 0.7 ? 1180 : quality < 0.9 ? 1680 : 2350;
              const view = page.getViewport({
                scale: Math.min(3, target / Math.max(original.width, original.height)),
              });
              const canvas = document.createElement('canvas');
              canvas.width = Math.ceil(view.width);
              canvas.height = Math.ceil(view.height);
              await page.render({
                canvas,
                canvasContext: canvas.getContext('2d'),
                viewport: view,
                background: 'white',
              }).promise;
              const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
              if (!blob) throw Error('页面转图片失败。');
              await embed(doc, blob, original.width, original.height, turn);
              page.cleanup();
              canvas.width = 0;
              progress.value++;
            }
          } finally {
            await task.destroy();
          }
          continue;
        }
        const source = preserve ? doc : await load(file);
        // Keep a complete document intact, and share imported resources across pages.
        const pages = preserve
          ? doc.getPages()
          : action === 'split'
            ? null
            : await doc.copyPages(source, order);
        for (const [position, idx] of order.entries()) {
          check();
          const dest = action === 'split' ? await PDFDocument.create() : doc;
          const page = pages ? pages[position] : (await dest.copyPages(source, [idx]))[0];
          if (turn) page.setRotation(degrees((page.getRotation().angle + turn) % 360));
          if (!preserve) dest.addPage(page);
          if (action === 'split') {
            const blob = await serialize(dest);
            outputSize += blob.size;
            if (outputSize > 320 * 1024 ** 2) throw Error('拆分输出过大，请分批处理。');
            chunks.push({ name: file.name.slice(0, -4) + '-第' + (idx + 1) + '页.pdf', blob });
          }
          progress.value++;
          if (progress.value % 10 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      check();
      const split = action === 'split';
      ready = {
        blob: split ? await archive(chunks) : await serialize(doc),
        name: split ? '拆分页面.zip' : '处理副本.pdf',
      };
      const original = files.reduce((sum, r) => sum + r.file.size, 0);
      $('#size').textContent =
        '已生成 ' +
        total +
        ' 页 · ' +
        bytes(original) +
        ' → ' +
        bytes(ready.blob.size) +
        (ready.blob.size >= original ? '（体积未减小）' : '');
      $('#result').hidden = false;
      note('结果已生成，请预览下载的副本后再使用。');
    } finally {
      busy = false;
      controls.forEach(el => (el.disabled = false));
      progress.hidden = true;
      $('#cancel').hidden = true;
    }
  });
}
