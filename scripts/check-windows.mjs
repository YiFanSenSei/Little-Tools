import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { environment, root, nativeRuntime } from '../shared/local.mjs';
const runtime = nativeRuntime();
if (!runtime) {
  console.error('需要 Windows 独立窗口组件，请先运行 npm run prepare:tools。');
  process.exitCode = 1;
} else {
  const env = environment();
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(runtime, [join(root, 'scripts/check-utilities.cjs')], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env,
  });
  child.once('error', () => {
    console.error('无法启动测试窗口。');
    process.exitCode = 1;
  });
  child.once('exit', code => {
    process.exitCode = code ?? 1;
  });
}
