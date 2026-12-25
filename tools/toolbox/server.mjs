import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openWindow } from '../../shared/local.mjs';
import toolbox from './package.json' with { type: 'json' };
import { locations, manager } from './lib/tools.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
export function createServer(service) {
  const key = randomBytes(32).toString('hex');
  let closing = false,
    previews = 0;
  const server = http.createServer(async (req, res) => {
    const port = server.address().port;
    const hosts = ['127.0.0.1:' + port, 'localhost:' + port];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
    );
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      if (closing) return reply(409, { error: '工具箱正在退出。' });
      if (
        !hosts.includes(req.headers.host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
      )
        return reply(403, { error: '仅允许本机工具箱访问。' });
      if (req.method === 'GET' && assets.has(req.url)) {
        const [file, type] = assets.get(req.url);
        const bytes = await readFile(new URL('./web/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return res.end(bytes);
      }
      if (req.method === 'GET' && req.url === '/api/state')
        return reply(200, { ...(await service.state()), toolboxVersion: toolbox.version, key });
      if (
        req.method === 'POST' &&
        ['/api/run', '/api/usage', '/api/preview', '/api/quit'].includes(req.url)
      ) {
        if (req.headers['x-toolbox-key'] !== key) return reply(403, { error: '请重新打开工具箱。' });
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > 2048) return reply(413, { error: '请求过大。' });
          chunks.push(chunk);
        }
        let input;
        try {
          input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return reply(400, { error: '无效的请求。' });
        }
        if (closing) return reply(409, { error: '工具箱正在退出。' });
        if (req.url === '/api/quit') {
          if (previews || service.job?.()?.running) return reply(409, { error: '请等待当前操作完成。' });
          closing = true;
          reply(200, { ok: true });
          server.close();
          return;
        }
        if (req.url === '/api/usage') return reply(200, await service.usage());
        if (req.url === '/api/preview') {
          previews++;
          try {
            return reply(200, await service.preview(input));
          } catch {
            return reply(400, { error: '未能验证备份，请检查口令、文件和磁盘权限。' });
          } finally {
            previews--;
          }
        }
        return reply(202, { nonce: service.run(input) });
      }
      reply(404, { error: '没有此操作。' });
    } catch (error) {
      if ([400, 409].includes(error.status)) return reply(error.status, { error: error.message });
      reply(500, { error: '环境检查失败，请核对本地配置。' });
    }
  });
  return server;
}

async function start() {
  const config = await locations(),
    url = 'http://127.0.0.1:' + config.toolboxPort + '/';
  const show = () =>
    openWindow('toolbox', url, { browser: process.argv.includes('--browser') }).catch(() =>
      console.log('请打开 ' + url)
    );
  const server = createServer(manager(config));
  server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
      try {
        const res = await fetch(url + 'api/state', { signal: AbortSignal.timeout(3000), redirect: 'error' });
        const prior = await res.json();
        if (prior.app === 'little-tools' && prior.installation === config.toolboxId) {
          if (process.argv.includes('--open')) await show();
          console.log('工具箱已在运行 ' + url);
          return;
        }
      } catch {
        /* A different service owns this port. */
      }
    }
    console.error(
      '工具箱无法启动，请检查是否有另一份工具箱正在运行，或在 tools/toolbox/.env 中调整 TOOLBOX_PORT。'
    );
    process.exitCode = 1;
  });
  server.listen(config.toolboxPort, '127.0.0.1', () => {
    console.log('Little Tools · ' + url);
    if (process.argv.includes('--open')) void show();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch(() => {
    console.error('工具箱无法读取安装信息，请检查 Node.js 版本、工具清单和本机 .env。');
    process.exitCode = 1;
  });
}
