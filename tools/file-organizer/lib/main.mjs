import { lstat, readdir, mkdir, link, unlink, realpath, access } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { problem, saveJson, readJson, pick, windows, win } from '../../../shared/local.mjs';

const groups = {
  图片: 'png jpg jpeg webp gif bmp avif heic svg tif tiff ico',
  文档: 'doc docx odt txt md rtf ppt pptx pdf xls xlsx csv',
  视频: 'mp4 mkv mov avi m4v webm wmv',
  音频: 'mp3 ogg wav m4a flac aac',
  压缩包: 'zip rar 7z gz tar bz2 xz',
  安装包: 'exe msi msix dmg apk deb msp',
  设计图: 'dwg dxf step stp stl ai psd psb skp blend',
};
const invalid = /[\\/:*?"<>|\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const safe = name =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 190 &&
  !invalid.test(name) &&
  name !== '.' &&
  name !== '..';
const norm = name => name.normalize('NFC').toLowerCase();
function parseRules(rules) {
  const map = new Map();
  for (const [label, list] of Object.entries(groups)) for (const ext of list.split(' ')) map.set(ext, label);
  if (typeof rules !== 'string' || rules.length > 3000) throw problem('规则过长。');
  for (const raw of rules.split(/\n/)) {
    if (!raw.trim()) continue;
    const [label, exts, extra] = raw.split('=').map(t => t.trim());
    if (!exts || extra !== undefined || !safe(label) || label.startsWith('.'))
      throw problem('规则格式示例　图纸=dwg,dxf');
    for (const ext of exts.toLowerCase().split(/[,，\s]+/)) {
      if (!/^[a-z0-9_-]{1,24}$/.test(ext)) throw problem('请检查规则中的后缀名。');
      map.set(ext, label);
    }
  }
  return map;
}
export function plan(names, params = {}) {
  const rules = parseRules(params.rules ?? '');
  if (!['kind', 'month', 'none'].includes(params.group)) throw problem('请选择分类方式。');
  const prefix = String(params.prefix || '')
    .trim()
    .slice(0, 60);
  const suffix = String(params.suffix || '')
    .trim()
    .slice(0, 40);
  const match = String(params.find || '').slice(0, 60),
    replacement = String(params.replace || '').slice(0, 60);
  const suffixes = String(params.only || '')
    .toLowerCase()
    .split(/[,，\s]+/)
    .map(v => v.replace(/^\./, ''))
    .filter(Boolean);
  const seen = new Set(names.map(item => norm(item.name)));
  let serial = 0;
  return names
    .filter(({ name }) => !suffixes.length || suffixes.includes(path.extname(name).slice(1).toLowerCase()))
    .map(file => {
      const ext = path.extname(file.name),
        stem = path.basename(file.name, ext);
      const kind = rules.get(ext.slice(1).toLowerCase()) || '其他';
      const d = new Date(file.mtime);
      const month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      const folder = params.group === 'none' ? '' : params.group === 'month' ? month : kind;
      const title = match ? stem.replaceAll(match, () => replacement) : stem;
      const number = params.sequence ? String(++serial).padStart(3, '0') + '-' : '';
      const base = prefix + number + title + suffix + ext;
      if (!safe(base) || base.startsWith('.') || (folder && !safe(folder)))
        throw problem('处理后存在无效文件名，请调整改名规则。');
      const target = folder ? folder + '/' + base : base;
      const collision = target !== file.name && seen.has(norm(target));
      seen.add(norm(target));
      return { ...file, target, collision };
    });
}
async function folderInfo(dir) {
  if (
    !path.isAbsolute(dir) ||
    dir.startsWith('\\\\') ||
    path.parse(dir).root === dir ||
    path.resolve(homedir()) === dir
  )
    throw problem('请选择本机普通文件夹，不能选择盘符根目录或用户主目录。');
  const info = await lstat(dir);
  const real = await realpath(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || norm(real) !== norm(path.resolve(dir)))
    throw problem('请使用真实文件夹，不能通过目录链接操作。');
  return real;
}
async function present(file) {
  try {
    await access(file);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
const same = (info, row) =>
  info.isFile() &&
  !info.isSymbolicLink() &&
  info.size === row.size &&
  info.mtimeMs === row.mtime &&
  String(info.ino) === row.ino;
async function ensure(folder, allowMissing) {
  try {
    const info = await lstat(folder);
    if (!info.isDirectory() || info.isSymbolicLink() || norm(await realpath(folder)) !== norm(folder))
      throw problem('目标不是普通目录。');
  } catch (e) {
    if (!allowMissing || e.code !== 'ENOENT') throw e;
  }
}
export async function scanFolder(dir, options) {
  const root = await folderInfo(dir);
  const items = await readdir(root, { withFileTypes: true });
  const files = items.filter(
    v =>
      v.isFile() &&
      !v.isSymbolicLink() &&
      safe(v.name) &&
      !/^\.|^~|(?:desktop\.ini|thumbs\.db|\.(?:part|crdownload|tmp|download))$/i.test(v.name)
  );
  if (files.length > 2000) throw problem('当前工具一次处理最多 2000 份普通文件。');
  const source = [];
  for (const item of files.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }))) {
    const s = await lstat(path.join(root, item.name));
    if (s.isFile() && !s.isSymbolicLink() && s.nlink === 1)
      source.push({ name: item.name, size: s.size, mtime: s.mtimeMs, ino: String(s.ino) });
  }
  const rows = plan(source, options);
  for (const row of rows) {
    const dest = path.join(root, row.target);
    await ensure(path.dirname(dest), true);
    if (row.name !== row.target && (await present(dest))) row.collision = true;
  }
  if (options.duplicates) {
    const sizes = new Map();
    for (const file of rows) {
      if (!sizes.has(file.size)) sizes.set(file.size, []);
      sizes.get(file.size).push(file);
    }
    const hashes = new Map();
    let total = 0;
    for (const group of sizes.values()) {
      if (group.length < 2) continue;
      for (const file of group) {
        total += file.size;
        if (total > 8 * 1024 ** 3) throw problem('重名候选共超过 8 GB，请缩小后缀范围后再查重。');
        const hash = createHash('sha256'),
          src = path.join(root, file.name);
        if (!same(await lstat(src), file)) throw problem('文件发生变化，请重新预览。');
        for await (const part of createReadStream(src)) hash.update(part);
        const value = hash.digest('hex');
        if (!hashes.has(value)) hashes.set(value, []);
        hashes.get(value).push(file);
      }
    }
    let index = 0;
    for (const group of hashes.values())
      if (group.length > 1) {
        index++;
        for (const file of group) file.duplicate = index;
      }
  }
  return { root, rows, token: randomUUID() };
}
function paths(root, item, undo) {
  const parts = item.target.split('/');
  if (!safe(item.name) || parts.length > 2 || !parts.every(safe)) throw problem('无效的整理记录。');
  const from = path.join(root, item.name),
    to = path.join(root, ...parts);
  return undo ? [to, from] : [from, to];
}
// Link then unlink on the same volume is fail-closed on name conflicts. Never replace a destination.
async function move(root, item, undo) {
  const [from, to] = paths(root, item, undo);
  if (!undo && path.dirname(to) !== root)
    await mkdir(path.dirname(to)).catch(e => {
      if (e.code !== 'EEXIST') throw e;
    });
  await ensure(path.dirname(from));
  await ensure(path.dirname(to));
  if (!same(await lstat(from), item)) throw problem('文件已被修改，请重新预览。');
  await link(from, to);
  const a = await lstat(from),
    b = await lstat(to);
  if (!same(a, item) || !same(b, item) || a.ino !== b.ino)
    throw problem('文件在操作中发生变化，已保留两份。');
  await unlink(from);
}
export async function applyPlan(record, journal, undo = false) {
  const root = await folderInfo(record.root);
  const items = record.rows.filter(r => r.name !== r.target);
  if (!items.length) throw problem('没有需要变更的文件。');
  for (const item of items) {
    const [from, to] = paths(root, item, undo);
    await ensure(path.dirname(from));
    await ensure(path.dirname(to), true);
    if (item.collision || (await present(to)) || !same(await lstat(from), item))
      throw problem('文件已变化或目标重名，未执行。请重新预览。');
  }
  const completed = [];
  const original = await readJson(journal, null);
  await saveJson(journal, { root, rows: items, undo, pending: true });
  try {
    for (const item of items) {
      await move(root, item, undo);
      completed.push(item);
    }
    await saveJson(journal, undo ? null : { root, rows: items });
  } catch {
    let failed = false;
    for (const item of completed.reverse()) {
      try {
        await move(root, item, !undo);
      } catch {
        failed = true;
      }
    }
    if (!failed) await saveJson(journal, original);
    throw problem(
      failed
        ? '部分操作中断，已保留恢复记录，检查目标文件后再撤销。'
        : '无法整理，已回退完成的移动。请使用本地支持硬链接的普通目录。'
    );
  }
  return items.length;
}
export async function initialize(tool) {
  let folder = '',
    preview = null,
    running = false;
  const journal = path.join(tool.data, 'last-plan.json'),
    rules = path.join(tool.data, 'rules.json');
  async function status() {
    const last = await readJson(journal, null);
    return {
      folder,
      rules: await readJson(rules, {}),
      undo: last ? { folder: last.root, count: last.rows?.length, pending: !!last.pending } : null,
    };
  }
  return {
    busy: () => running,
    async call(op, input) {
      if (running) throw problem('请等待当前操作结束。');
      running = true;
      try {
        if (op === 'status') return await status();
        if (op === 'choose' || op === 'downloads') {
          if (!win && op === 'choose') throw problem('此系统仅支持打开下载目录。');
          const selected =
            op === 'choose'
              ? await pick('folder')
              : win
                ? await windows(
                    "$app=New-Object -ComObject Shell.Application;[Console]::Write($app.NameSpace('shell:Downloads').Self.Path)"
                  )
                : path.join(homedir(), 'Downloads');
          if (selected) {
            folder = await folderInfo(selected);
            preview = null;
          }
          return await status();
        }
        if (op === 'preview') {
          if (!folder) throw problem('请先选择文件夹。');
          if ((await status()).undo?.pending) throw problem('请先恢复上次中断的操作。');
          const params = input.options;
          preview = null;
          preview = await scanFolder(folder, params);
          if (input.remember) await saveJson(rules, params);
          return preview;
        }
        if (op === 'apply') {
          if (!preview || input.token !== preview.token || !Array.isArray(input.selected))
            throw problem('预览已失效。');
          const selected = new Set(input.selected);
          const current = { root: preview.root, rows: preview.rows.filter(r => selected.has(r.name)) };
          preview = null;
          return { count: await applyPlan(current, journal) };
        }
        if (op === 'undo') {
          const last = await readJson(journal, null);
          if (!last) throw problem('暂无上次操作。');
          if (last.pending) {
            await folderInfo(last.root);
            const needed = [];
            for (const item of last.rows) {
              const [original, target] = paths(last.root, item, false);
              await ensure(path.dirname(target), true);
              if (!(await present(original)) && (await present(target))) needed.push(item);
              else if (!(await present(original)) || (await present(target)))
                throw problem('文件状态不确定，已保留恢复记录，请核对原文件和目标文件。');
            }
            last.rows = needed;
            if (!needed.length) {
              await saveJson(journal, null);
              return { count: 0 };
            }
          }
          return { count: await applyPlan(last, journal, true) };
        }
        throw problem('无效操作。');
      } finally {
        running = false;
      }
    },
  };
}
