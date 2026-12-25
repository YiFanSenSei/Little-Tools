import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { configFor, isReady, install, openWindow, sampler, problem, root } from './local.mjs';

const types = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  wasm: 'application/wasm',
};
const contentPolicy =
  "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'";
export async function readBytes(req, max) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > max) throw problem('文件或请求过大。', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export function protect(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', contentPolicy);
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
}
export function reply(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8' });
  res.end(JSON.stringify(data));
}
export async function readBody(req, limit = 64000) {
  try {
    const data = JSON.parse((await readBytes(req, limit)).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch (error) {
    if (error.status) throw error;
  }
  throw problem('无效请求。');
}
export function localServer(tool, service = {}, managed = false) {
  const token = randomBytes(32).toString('hex'),
    sample = sampler();
  const staticFiles = new Map([
    ['/', path.join(root, 'shared/web/index.html')],
    ['/ui.js', path.join(root, 'shared/web/ui.js')],
    ['/ui.css', path.join(root, 'shared/web/ui.css')],
    ['/media.js', path.join(root, 'shared/web/media.js')],
    ['/app.js', path.join(tool.dir, 'web/app.js')],
    ...Object.entries(service.assets || {}).map(([url, file]) => [url, path.join(tool.dir, file)]),
  ]);
  let active = 0,
    closing = false,
    heartbeat = Date.now();
  const server = http.createServer(async (req, res) => {
    protect(res);
    const local = '127.0.0.1:' + server.address().port;
    try {
      if (
        req.headers.host !== local ||
        (req.headers.origin && req.headers.origin !== 'http://' + local) ||
        (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')
      )
        throw problem('仅允许本机页面访问。', 403);
      const url = new URL(req.url, 'http://' + local);
      if (closing) throw problem('已准备退出。', 409);
      if (req.method === 'GET' && staticFiles.has(url.pathname)) {
        const file = staticFiles.get(url.pathname);
        const bytes = await readFile(file);
        const type = types[path.extname(file).slice(1)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type + (type.includes('text/') ? ';charset=utf-8' : '') });
        return res.end(bytes);
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return reply(res, {
          id: tool.id,
          version: tool.version,
          installation: tool.installation,
          managed,
          stats: sample(),
          busy: !!active || !!service.busy?.(),
          token,
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/init') {
        heartbeat = Date.now();
        return reply(res, {
          id: tool.id,
          title: tool.name,
          description: tool.description,
          version: tool.version,
          platform: process.platform,
          token,
          managed,
        });
      }
      if (req.method !== 'POST' || req.headers['x-local-key'] !== token)
        throw problem('请从本机工具页面操作。', 403);
      if (url.pathname === '/api/stop') {
        if (active || service.busy?.()) throw problem('仍有操作正在进行，请先停止。', 409);
        closing = true;
        reply(res, { ok: true });
        server.close();
        return;
      }
      heartbeat = Date.now();
      if (url.pathname === '/api/alive') return reply(res, { ok: true });
      active++;
      try {
        if (url.pathname === '/api/call') {
          const { op, ...input } = await readBody(req, service.limit || 64000);
          if (typeof op !== 'string' || !service.call) throw problem('未知功能。');
          const result = await service.call(op, input);
          return reply(res, result ?? {});
        }
        if (service.raw && (await service.raw(req, res, url))) return;
        throw problem('不存在的操作。', 404);
      } finally {
        active--;
      }
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      reply(
        res,
        { error: e.status ? e.message : '操作未完成，请检查文件权限、可用空间与本机数据。' },
        e.status || 500
      );
    }
  });
  server.requestTimeout = 300000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  server.once('close', () => void service.close?.());
  server.retire = () => {
    if (!active && !service.busy?.() && Date.now() - heartbeat > 240000) server.close();
  };
  return server;
}
export async function probe(tool) {
  try {
    const res = await fetch(tool.url + 'api/health', {
      signal: AbortSignal.timeout(1650),
      redirect: 'error',
    });
    if (!res.ok) return { status: 'busy' };
    const info = await res.json();
    if (info.id !== tool.id || info.installation !== tool.installation) return { status: 'busy' };
    return {
      status: 'running',
      stats: info.stats,
      busy: info.busy,
      managed: info.managed,
      version: info.version,
      token: info.token,
    };
  } catch (error) {
    return { status: error.cause?.code === 'ECONNREFUSED' ? 'ready' : 'busy' };
  }
}
export async function serve(source, initialize) {
  const tool = await configFor(path.dirname(fileURLToPath(source)));
  const managed = process.argv.includes('--toolbox'),
    open = process.argv.includes('--open');
  const existing = await probe(tool);
  if (existing.status === 'running') {
    if (open) await openWindow(tool.id, tool.url, { browser: process.argv.includes('--browser') });
    console.log('正在运行 ' + tool.url);
    return;
  }
  if (existing.status !== 'ready') throw problem('端口已被占用，请修改此工具目录 .env 内的 PORT。');
  if (!(await isReady(tool))) {
    if (managed) throw problem('尚未安装依赖。');
    console.log('正在按锁定清单安装依赖…');
    await install(tool.dir);
  }
  await mkdir(tool.data, { recursive: true });
  const service = await initialize(tool);
  const server = localServer(tool, service, managed);
  server.on('error', () => {
    console.error('无法监听本机地址，请检查端口设置。');
    service.close?.();
    process.exitCode = 1;
  });
  server.listen(tool.port, '127.0.0.1', async () => {
    console.log(tool.name + ' · ' + tool.url);
    if (open)
      await openWindow(tool.id, tool.url, { browser: process.argv.includes('--browser') }).catch(() =>
        console.log('请在浏览器打开上方地址。')
      );
    if (open || managed) setInterval(() => server.retire(), 45000).unref();
  });
  const stop = () => server.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
