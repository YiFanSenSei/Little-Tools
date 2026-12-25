import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { stat } from 'node:fs/promises';
import { readJson, saveJson, problem } from '../../../shared/local.mjs';

const bounded = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export function normalize(value) {
  const title = bounded(value?.title, 120),
    text = bounded(value?.text, 16000);
  const href = bounded(value?.url, 2048);
  const tags = [
    ...new Set(
      (Array.isArray(value?.tags) ? value.tags : [value?.tags])
        .flatMap(s => bounded(s, 300).split(/[,，、\s]+/))
        .map(s => s.slice(0, 36))
        .filter(Boolean)
    ),
  ].slice(0, 18);
  let url = '',
    image = '';
  if (href) {
    let link;
    try {
      link = new URL(href);
    } catch {
      throw problem('网页地址格式不正确。');
    }
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password)
      throw problem('只支持不含账号和密码的网页地址。');
    url = link.href;
  }
  if (value?.image) {
    const data = value.image;
    if (
      typeof data !== 'string' ||
      data.length > 2800000 ||
      !/^data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/=]+$/i.test(data)
    )
      throw problem('收藏的图片需要小于 2 MB。');
    const buf = Buffer.from(data.split(',')[1], 'base64');
    if (
      !(
        buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        (buf.toString('ascii', 8, 12) === 'WEBP' && buf.toString('ascii', 0, 4) === 'RIFF') ||
        (buf[0] === 255 && buf[1] === 216 && buf[2] === 255)
      )
    )
      throw problem('无法识别图片。');
    image = data;
  }
  if (!text && !url && !image && !title) throw problem('请填写文字、网址或添加图片。');
  return {
    title: title || text.split('\n')[0].slice(0, 60) || (url ? new URL(url).hostname : '图片灵感'),
    text,
    url,
    image,
    tags,
  };
}
export async function initialize(tool) {
  const file = path.join(tool.data, 'clips.json');
  let last = Promise.resolve(),
    active = 0,
    cache,
    signature;
  async function revision() {
    const info = await stat(file, { bigint: true }).catch(e => {
      if (e.code !== 'ENOENT') throw e;
    });
    return info ? [info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/') : 'empty';
  }
  async function execute(op, input) {
    const rev = await revision();
    const entries = rev === signature && cache ? cache.slice() : await readJson(file, []);
    if (
      !Array.isArray(entries) ||
      entries.some(v => !v || typeof v.id !== 'string' || !Array.isArray(v.tags))
    )
      throw problem('本机记录无法读取，已保留原文件。');
    if (rev !== signature) {
      cache = entries.slice();
      signature = rev;
    }
    if (op === 'list') return entries.map(({ image, ...rest }) => ({ ...rest, hasImage: !!image }));
    if (op === 'get') {
      const record = entries.find(v => v.id === input.id);
      if (!record) throw problem('找不到这条记录。');
      return record;
    }
    if (op === 'export') return { schema: 1, entries };
    const id = input.id;
    const idx = entries.findIndex(v => v.id === id);
    if (op === 'import') {
      if (input.schema !== 1 || !Array.isArray(input.entries) || input.entries.length > 500)
        throw problem('请使用本工具导出的清单。');
      const incoming = input.entries.map(normalize);
      for (const item of incoming)
        entries.push({ ...item, id: randomUUID(), createdAt: Date.now(), at: Date.now() });
    } else if (op === 'save' && !id) {
      const entry = normalize(input.entry);
      entries.unshift({ ...entry, id: randomUUID(), createdAt: Date.now(), at: Date.now() });
    } else {
      if (idx < 0) throw problem('记录已移除。');
      if (input.at !== entries[idx].at) throw problem('记录已修改，请刷新后重试。');
      if (op === 'remove') entries.splice(idx, 1);
      else if (op === 'save') entries[idx] = { ...entries[idx], ...normalize(input.entry), at: Date.now() };
      else throw problem('未知操作。');
    }
    if (entries.length > 500 || Buffer.byteLength(JSON.stringify(entries)) > 64 * 1024 ** 2)
      throw problem('本机收藏最多 500 项、64 MB。请先导出整理。');
    if ((await revision()) !== rev) throw problem('收藏已在其他窗口中改变，请刷新重试。');
    await saveJson(file, entries);
    signature = cache = undefined;
    return { count: entries.length };
  }
  return {
    limit: 68 * 1024 ** 2,
    busy: () => !!active,
    call(op, input) {
      active++;
      const task = last.then(() => execute(op, input)).finally(() => active--);
      last = task.catch(() => {});
      return task;
    },
  };
}
