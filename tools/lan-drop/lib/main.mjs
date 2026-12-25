import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { createReadStream, createWriteStream } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, mkdir, mkdtemp, rm, unlink, readdir, lstat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { join } from 'node:path';
import { problem } from '../../../shared/local.mjs';
import { protect, readBody, reply } from '../../../shared/server.mjs';
export function privateIp(ip) {
  return typeof ip === 'string' && isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}
export function addresses() {
  return [
    ...new Set(
      Object.values(networkInterfaces())
        .flat()
        .filter(o => o?.family === 'IPv4' && !o.internal && privateIp(o.address))
        .map(o => o.address)
    ),
  ];
}
const max = 200 * 1024 ** 2,
  quota = 500 * 1024 ** 2;
function fileName(input) {
  const safe = String(input || '')
    .replace(/[\x00-\x1f\\/:*?"<>|\u202A-\u202E\u2066-\u2069]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 150)
    .trim();
  if (!safe || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safe)) return 'file.bin';
  return safe;
}
export async function session(dir, ip, minutes, { testing = false } = {}) {
  if (testing ? ip !== '127.0.0.1' : !addresses().includes(ip) || !privateIp(ip))
    throw problem('请选择本机可用的私有 IPv4 网络。');
  if (![5, 10, 20, 30].includes(minutes)) throw problem('无效的有效期。');
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, 'session-'));
  const items = [],
    key = randomBytes(24).toString('base64url');
  let address = '',
    closed = false,
    transfers = 0,
    timer,
    used = 0;
  const expires = Date.now() + minutes * 60000;
  const sockets = new Set(),
    jobs = new Set();
  const status = () => ({ expires, transfers, used, items, closed });
  async function transfer(req, res, url, from) {
    if (closed || Date.now() >= expires) throw problem('本次传输已结束。', 410);
    const action = url.pathname.split('/').at(-1);
    if (action === 'list') {
      reply(res, status());
      return true;
    }
    if (action === 'text') {
      const { text } = await readBody(req, 65000);
      if (typeof text !== 'string' || !text.trim() || text.length > 16000 || items.length >= 80)
        throw problem('文字需为 1 至 16000 字，每次会话最多 80 项。');
      items.unshift({ id: randomUUID(), text, from, at: Date.now() });
      reply(res, { ok: true });
      return true;
    }
    if (action === 'send') {
      const size = Number(req.headers['content-length']);
      if (
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > max ||
        size + used > quota ||
        items.length + transfers >= 80
      )
        throw problem('每个文件最多 200 MB，本次会话最多 500 MB、80 项。');
      const id = randomUUID(),
        file = join(temp, id);
      const name = fileName(url.searchParams.get('name'));
      let count = 0;
      used += size;
      transfers++;
      try {
        await pipeline(
          req,
          new Transform({
            transform(chunk, _enc, cb) {
              count += chunk.length;
              if (count > size || closed) return cb(problem('上传中断。'));
              cb(null, chunk);
            },
          }),
          createWriteStream(file, { flags: 'wx', mode: 0o600 })
        );
        if (count !== size || closed) throw Error('invalid size');
        items.unshift({ id, name, size, from, at: Date.now() });
        reply(res, { ok: true });
      } catch {
        used -= size;
        await unlink(file).catch(() => {});
        throw problem('发送未完成，请重试。');
      } finally {
        transfers--;
      }
      return true;
    }
    if (action === 'get') {
      const record = items.find(item => item.id === url.searchParams.get('id') && item.name);
      if (!record) throw problem('文件不存在。', 404);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition':
          "attachment; filename*=UTF-8''" + encodeURIComponent(record.name).replaceAll("'", '%27'),
        'Content-Length': record.size,
      });
      transfers++;
      try {
        await pipeline(createReadStream(join(temp, record.id)), res);
      } finally {
        transfers--;
      }
      return true;
    }
    throw problem('无效请求。', 404);
  }
  function tracked(...args) {
    const job = transfer(...args).finally(() => jobs.delete(job));
    jobs.add(job);
    return job;
  }
  const files = new Map([
    ['/', ['mobile.html', 'text/html']],
    ['/phone.js', ['phone.js', 'text/javascript']],
    ['/share.js', ['share.js', 'text/javascript']],
    ['/mobile.css', ['mobile.css', 'text/css']],
  ]);
  const server = http.createServer(async (req, res) => {
    protect(res);
    try {
      if (
        closed ||
        req.headers.host !== address ||
        (req.headers.origin && req.headers.origin !== 'http://' + address)
      )
        throw problem('地址无效。', 403);
      if (req.method === 'GET' && files.has(req.url)) {
        const [file, type] = files.get(req.url);
        const data = await readFile(new URL('../web/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type + ';charset=utf-8' });
        return res.end(data);
      }
      if (req.method !== 'POST' || req.headers['x-session'] !== key)
        throw problem('请重新扫描电脑端的临时二维码。', 403);
      return await tracked(req, res, new URL(req.url, 'http://' + address), '手机端');
    } catch (e) {
      if (!res.headersSent) reply(res, { error: e.status ? e.message : '传输未完成。' }, e.status || 500);
      else res.destroy();
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 180000;
  server.maxConnections = 12;
  server.on('connection', s => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close();
    for (const socket of sockets) socket.destroy();
    await Promise.allSettled([...jobs]);
    items.length = 0;
    await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, ip, resolve);
    });
  } catch {
    await close();
    throw problem('无法启动传输，请确认本机地址。');
  }
  address = ip + ':' + server.address().port;
  timer = setTimeout(() => void close().catch(() => {}), minutes * 60000);
  timer.unref();
  return { url: 'http://' + address + '/#' + key, status, transfer: tracked, close };
}
export async function initialize(tool) {
  let current = null,
    changing = false;
  const dir = join(tool.data, 'temporary');
  await mkdir(dir, { recursive: true });
  // Only disposable subfolders created by this service, never user-selected paths.
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.isDirectory() && !item.isSymbolicLink() && /^session-[a-z0-9]{6}$/i.test(item.name)) {
      const old = join(dir, item.name);
      const info = await lstat(old).catch(() => null);
      // Another instance may be serving a transfer for up to 30 minutes.
      if (!info?.isDirectory() || Date.now() - info.mtimeMs < 31 * 60000) continue;
      const files = await readdir(old, { withFileTypes: true }).catch(() => null);
      if (!files) continue;
      if (files.every(f => f.isFile() && /^[a-f0-9-]{36}$/.test(f.name)))
        await rm(old, { recursive: true, force: true }).catch(() => {});
    }
  }
  return {
    assets: { '/qr.mjs': 'node_modules/qrcode-generator/dist/qrcode.mjs', '/share.js': 'web/share.js' },
    busy: () => changing || (!!current && !current.status().closed),
    async call(op, input) {
      if (changing) throw problem('请等待上次切换完成。');
      changing = true;
      try {
        if (op === 'open') {
          if (current && !current.status().closed) throw problem('已开启一次会话，请先结束。');
          current = await session(dir, input.ip, Number(input.minutes));
        } else if (op === 'close') {
          await current?.close();
          current = null;
        } else if (op !== 'status') throw problem('无效操作。');
        return { addresses: addresses(), link: current && !current.status().closed ? current.url : null };
      } finally {
        changing = false;
      }
    },
    raw(req, res, url) {
      if (!current) throw problem('请先开启临时收发。');
      return current.transfer(req, res, url, '电脑端');
    },
    close: () => current?.close(),
  };
}
