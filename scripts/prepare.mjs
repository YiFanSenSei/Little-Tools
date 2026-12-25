import { join } from 'node:path';
import { readJson, configFor, isReady, install, nativeRuntime, root, win } from '../shared/local.mjs';
const registry = await readJson(join(root, 'tools.json'));
const single = process.argv[2];
if (single && !registry.some(t => t.id === single && t.runtime === 'utility')) throw Error('Unknown tool');
for (const tool of registry.filter(t => t.runtime === 'utility' && (!single || t.id === single))) {
  try {
    const config = await configFor(join(root, tool.path));
    if (!(await isReady(config))) {
      console.log('准备 ' + tool.name + '…');
      await install(config.dir);
      if (!(await isReady(config))) throw Error();
    }
  } catch {
    console.warn(tool.name + ' 依赖未就绪，请检查网络或端口配置。');
    process.exitCode = 1;
  }
}
if (!single && win && !nativeRuntime()) {
  console.log('准备独立窗口…');
  try {
    await install(join(root, 'shared/window'), { electron: true });
  } catch {
    console.warn('暂时使用系统浏览器。');
    process.exitCode = 1;
  }
}
