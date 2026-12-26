const valid = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif', 'image/avif']);
export async function decode(file) {
  if (!valid.has(file.type) || file.size > 64 * 1024 ** 2)
    throw Error('请使用 64 MB 内的 PNG、JPEG、WebP、GIF、AVIF 或 BMP 图片。');
  // A hidden Chromium view can defer HTMLImageElement.decode until the next paint.
  // Decode directly from the blob so a batch keeps moving after switching tools.
  let image, release;
  try {
    if (typeof createImageBitmap === 'function') {
      image = await createImageBitmap(file);
      release = () => image.close();
    } else {
      image = new Image();
      const url = URL.createObjectURL(file);
      release = () => {
        image.src = '';
        URL.revokeObjectURL(url);
      };
      image.src = url;
      await image.decode();
    }
    const width = image.naturalWidth ?? image.width, height = image.naturalHeight ?? image.height;
    if (!width || !height || width * height > 60e6 || Math.max(width, height) > 20000)
      throw Error('图片超过解码尺寸限制。');
    return { image, width, height, release };
  } catch (e) {
    release?.();
    throw Error(e.message || '图片解码失败。');
  }
}
export function scale(width, height, limit, percent) {
  const factor = Math.min(
    1,
    Math.max(1, Number(percent) || 100) / 100,
    limit > 0 ? Number(limit) / Math.max(width, height) : 1
  );
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}
export async function convert(file, { limit = 0, percent = 100, type = 'image/webp', quality = 0.82 } = {}) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw Error('格式无效。');
  const src = await decode(file);
  const { width, height } = scale(src.width, src.height, limit, percent);
  let canvas;
  try {
    if (width * height > 4e7 || Math.max(width, height) > 16384) throw Error('输出分辨率过大，请降低尺寸。');
    if (typeof OffscreenCanvas !== 'undefined' && OffscreenCanvas.prototype.convertToBlob) {
      canvas = new OffscreenCanvas(width, height);
    } else {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d', { alpha: type !== 'image/jpeg' });
    if (type === 'image/jpeg') {
      context.fillStyle = 'white';
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(src.image, 0, 0, width, height);
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type, quality: Number(quality) })
      : await new Promise(resolve => canvas.toBlob(resolve, type, Number(quality)));
    if (!blob || blob.type !== type) throw Error('当前浏览器不支持该编码格式。');
    return { blob, width, height, originalWidth: src.width, originalHeight: src.height };
  } finally {
    src.release();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
const table = Array.from({ length: 256 }, (_, i) => {
  let x = i;
  for (let j = 0; j < 8; j++) x = x & 1 ? (x >>> 1) ^ 0xedb88320 : x >>> 1;
  return x >>> 0;
});
export async function archive(items) {
  if (!items.length || items.length > 200 || items.reduce((n, i) => n + i.blob.size, 0) > 512 * 1024 ** 2)
    throw Error('单次最多 200 项、512 MB，请分批导出。');
  let offset = 0,
    centralSize = 0;
  const pieces = [],
    central = [];
  for (let i = 0; i < items.length; i++) {
    const { blob, name } = items[i],
      base = String(name || 'file')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 170);
    const filename = new TextEncoder().encode(String(i + 1).padStart(3, '0') + '-' + base);
    const data = new Uint8Array(await blob.arrayBuffer());
    let crc = 0xffffffff;
    for (let j = 0; j < data.length; j++) crc = table[(crc ^ data[j]) & 255] ^ (crc >>> 8);
    const header = central => {
      const buf = new ArrayBuffer(central ? 46 : 30),
        view = new DataView(buf);
      let pos = 0;
      const word = v => {
          view.setUint16(pos, v, true);
          pos += 2;
        },
        long = v => {
          view.setUint32(pos, v, true);
          pos += 4;
        };
      long(central ? 0x02014b50 : 0x04034b50);
      if (central) word(20);
      word(20);
      word(0x800);
      word(0);
      word(0);
      word(33);
      long((crc ^ 0xffffffff) >>> 0);
      long(data.length);
      long(data.length);
      word(filename.length);
      word(0);
      if (central) {
        word(0);
        word(0);
        word(0);
        long(0);
        long(offset);
      }
      return buf;
    };
    pieces.push(header(false), filename, blob);
    central.push(header(true), filename);
    offset += 30 + filename.length + data.length;
    centralSize += 46 + filename.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...pieces, ...central, end], { type: 'application/zip' });
}
