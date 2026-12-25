// Embedded tools only. This script returns a verified service identity, never executable code.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { environment, isReady, root, openWindow, detach } from '../../../shared/local.mjs';
import { locations, startRadar, nodeReady } from '../lib/tools.mjs';
import { runUtility } from '../lib/registry.mjs';

const [, , id, action] = process.argv;
const modes = ['embed', 'install', 'separate'];
const ids = ['github-radar','file-organizer','image-studio','pdf-kit','lan-drop',
  'inspiration','quick-launch','system-widget'];
const reply = info => process.stdout.write(JSON.stringify(info));

async function dispatch() {
  if (!modes.includes(action) || !(ids.includes(id) || (id === 'toolbox' && action === 'separate')))
    throw Error('请选择可用的系统工具。');
  if (process.versions.electron) {
    const paths = [
      join(root, '.runtime', 'node-v24.24.0-win-' + process.arch),
      ...(process.env.PATH || '').split(delimiter).map(p => p.trim().replace(/^"|"$/g, '')),
    ];
    const node = paths.filter(p => isAbsolute(p)).map(p => join(p, 'node.exe')).find(f => existsSync(f));
    if (!node) throw Error('请先双击合集根目录中的「安装工具箱.cmd」准备本机运行环境。');
    const env = environment();
    delete env.ELECTRON_RUN_AS_NODE;
    const { stdout } = await promisify(execFile)(node, [fileURLToPath(import.meta.url), id, action], {
      cwd: root,
      env,
      windowsHide: true,
      timeout: action === 'install' ? 330000 : 28000,
      maxBuffer: 65536,
    });
    return JSON.parse(stdout);
  }
  if (!nodeReady()) throw Error('需要 Node.js 22.21 以上版本，请先运行「安装工具箱.cmd」。');
  const config = await locations();
  if (id === 'toolbox') {
    await detach(process.execPath, [join(config.root, 'tools/toolbox/server.mjs'), '--open'], config.root);
    return { opened: 'manager' };
  }
  const radar = id === 'github-radar';
  const info = radar ? config : config.extra[id];
  if (!info || !config.registry.some(item => item.id === id)) throw Error('请检查合集是否完整。');
  if (config.issues[id] || info.issue) throw Error(config.issues[id] || info.issue);
  if (!radar && !(await isReady(info)) && action !== 'install') return { needsInstall: true };
  const result = radar
    ? await startRadar(config, false)
    : await runUtility(info, 'start', () => {}, { allowInstall: action === 'install' });
  if (result.url !== 'http://127.0.0.1:' + info.port + '/') throw Error('工具没有提供可用的本机地址。');
  if (action === 'separate') return { opened: await openWindow(id, result.url) };
  return { id, port: info.port, version: config.versions[id], installation: info.installation };
}

try {
  reply(await dispatch());
} catch (error) {
  reply({ error: error.code || error instanceof SyntaxError
    ? '无法启动工具，请检查运行环境与合集配置，或运行「安装工具箱.cmd」。'
    : String(error.message || '请稍后重试。').slice(0, 230) });
}
