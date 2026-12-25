import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { locations, manager } from '../lib/tools.mjs';
import { detach, openWindow, environment, root } from '../../../shared/local.mjs';
import { pathToFileURL } from 'node:url';
import { join, isAbsolute, delimiter } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
const id = process.argv[2];
// The packaged pet starts in Electron's Node mode. Hand service startup to
// real Node, so Electron never becomes the background tool server.
if (process.versions.electron && !['weekly', 'metrics'].includes(id)) {
  const env = environment();
  delete env.ELECTRON_RUN_AS_NODE;
  const paths = [
    join(root, '.runtime', 'node-v24.24.0-win-' + process.arch),
    ...(process.env.PATH || '').split(delimiter).map(p => p.trim().replace(/^"|"$/g, '')),
  ];
  const node = paths
    .filter(p => isAbsolute(p))
    .map(p => join(p, 'node.exe'))
    .find(f => existsSync(f));
  if (!node) throw Error('请先运行安装工具箱。');
  const { stdout } = await promisify(execFile)(node, [fileURLToPath(import.meta.url), id], {
    env,
    cwd: root,
    windowsHide: true,
    timeout: 26000,
  });
  process.stdout.write(stdout);
} else await dispatch();

async function dispatch() {
  const config = await locations();
  const respond = info => console.log(JSON.stringify(info));
  if (id === 'weekly') {
    if (config.issues['github-radar']) return respond({ text: config.issues['github-radar'] });
    process.env.RADAR_DATA_DIR = config.radarData;
    const imp = name => import(pathToFileURL(join(config.radar, 'lib', name + '.mjs')).href);
    const { weeklyPicks } = await imp('lens');
    const { preferences } = await imp('preferences');
    const report = await weeklyPicks(await preferences());
    respond(
      report
        ? {
            week: report.id,
            text:
              report.picks
                .map((item, i) => i + 1 + '. ' + item.name + (item.summary ? ' · ' + item.summary : ''))
                .join('\n') || '本周没有新的精选项目。',
          }
        : { text: '还没有已完成的周报。' }
    );
  } else if (id === 'metrics') {
    const { brief } = await import('../../system-widget/lib/metrics.mjs');
    respond({ text: await brief() });
  } else if (id === 'toolbox') {
    await detach(process.execPath, [join(config.root, 'tools/toolbox/server.mjs'), '--open'], config.root);
    respond({ text: '已请求打开本地工具箱。' });
  } else {
    if (!config.registry.some(item => item.id === id) || id === 'desktop-assistant')
      throw Error('Unknown tool');
    const service = manager(config);
    const state = await service.state();
    const tool = state.items.find(t => t.id === id);
    if (!tool?.installed) respond({ text: tool?.issue || '请先在工具箱安装这项工具。' });
    else {
      service.run({ type: 'start', id });
      let result;
      for (let i = 0; i < 50; i++) {
        await wait(250);
        result = service.job();
        if (!result.running) break;
      }
      if (result.url) await openWindow(id, result.url, { browser: true });
      respond({ text: result.message || '已请求启动。' });
    }
  }
}
