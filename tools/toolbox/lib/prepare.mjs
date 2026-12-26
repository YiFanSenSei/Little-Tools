import { fork } from 'node:child_process';
import { join } from 'node:path';

const phases = {
  source: ['检查安装清单与本地缓存', '请检查合集是否完整，以及目录是否可写。'],
  upstream: ['核对上游版本，按需下载', '请检查 Git 安装、GitHub 连接及代理设置。'],
  patch: ['组装桌面助手源码', '请确认使用完整的同一版合集，退出桌面助手后再修复。'],
  art: ['校验形象与图标', '请检查素材下载连接、curl 与 Windows PowerShell。'],
  packages: ['检查本机依赖版本', '请退出桌面助手，检查文件占用并尝试单独修复。'],
  npm: ['按锁定清单安装依赖', '请确认 npm 可用、网络畅通且磁盘空间充足。'],
  runtime: ['准备和校验 Electron', '请检查 Electron 下载连接或镜像，确认文件未被占用。'],
  build: ['核对构建结果，按需编译', '请检查 Node.js 与 npm 版本，确认有足够的可用内存。'],
  verify: ['核验桌面助手输出文件', '请检查目录权限，退出桌面助手后再修复。'],
};
const faults = {
  ENOSPC: '磁盘空间不足，请清理安装盘后重试。',
  EACCES: '无法写入，请检查安装目录权限。',
  EPERM: '文件被占用或无法写入，请退出当前工具并检查目录权限。',
  EBUSY: '文件被占用，请退出当前工具后重试。',
};

export function prepareDesktop(dir, env, repair, notify, launch = fork) {
  const steps = Object.keys(phases);
  let step = steps[0],
    fault;
  const show = () => notify(phases[step][0] + '…', steps.indexOf(step) + 1, steps.length);
  show();
  return new Promise((resolve, reject) => {
    const child = launch(join(dir, 'scripts/run.mjs'), [repair ? 'repair' : 'ready'], {
      cwd: dir,
      env,
      windowsHide: true,
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child.on('message', data => {
      if (Object.hasOwn(faults, data?.fault)) fault = faults[data.fault];
      if (steps.includes(data?.step) && steps.indexOf(data.step) > steps.indexOf(step)) {
        step = data.step;
        show();
      }
    });
    child.once('error', () => reject(Error('无法启动安装进程。请检查 Node.js 与合集目录。')));
    child.once('close', code => {
      if (code === 0 && step === 'verify') resolve();
      else reject(Error(phases[step][0] + '失败。' + (fault || phases[step][1])));
    });
  });
}
