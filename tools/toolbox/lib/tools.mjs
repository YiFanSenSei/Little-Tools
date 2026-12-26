import { readFile, mkdir, stat, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { lockedBackup, previewBackup, restoreBackup } from './vault.mjs';
import {
  utilities,
  utilityState,
  runUtility,
  dataFor,
  showResult,
  closed,
  monitoring,
  listenerClosed,
} from './registry.mjs';
import { nativeRuntime, install, openWindow, environment } from '../../../shared/local.mjs';
import { backup, listBackups, within, backupId } from './backup.mjs';
import { prepareDesktop } from './prepare.mjs';
import { repoStatus, checkUpdate, applyUpdate } from './update.mjs';

const execute = promisify(execFile);
export const home = fileURLToPath(new URL('../', import.meta.url));
const toolsRoot = path.resolve(home, '../..');
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
async function optionalEnv(directory) {
  try {
    return parseEnv(await readFile(path.join(directory, '.env'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}
const onWindows = process.platform === 'win32';

export function nodeReady(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 21);
}

function childEnv(source) {
  const env = environment();
  for (const key of Object.keys(env)) {
    if (
      /^(?:TOOLBOX_|RADAR_|LOCAL_RADAR_|LOCAL_DESKTOP_|GITHUB_TOKEN$|GH_TOKEN$|PORT$|CAPTURE_DATA_DIR$|NODE_OPTIONS$|npm_execpath$)/i.test(
        key
      )
    )
      delete env[key];
  }
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  return { ...env, ...source };
}

export async function locations(root = toolsRoot, local = home) {
  const config = await optionalEnv(local);
  const registry = await readJson(path.join(root, 'tools.json'));
  const radar = path.resolve(local, config.LOCAL_RADAR_SOURCE || path.join(root, 'tools/github-radar'));
  const desk = path.resolve(local, config.LOCAL_DESKTOP_SOURCE || path.join(root, 'tools/desktop-assistant'));
  const app = config.LOCAL_DESKTOP_SOURCE ? desk : path.join(desk, '.runtime/app');
  const radarEnv = await optionalEnv(radar).catch(() => null);
  const port = Number(radarEnv?.PORT || 3210);
  const profile = process.env.APPDATA || path.join(os.homedir(), '.local/share');
  const deskData = path.resolve(
    local,
    config.LOCAL_CAPTURE_DATA_DIR || path.join(profile, 'LittleTools', 'DesktopCapture')
  );
  const output = path.resolve(local, config.TOOLBOX_BACKUPS || path.join(profile, 'LittleTools', 'Backups'));
  if (within(root, output)) throw new Error('请将 TOOLBOX_BACKUPS 设置为代码仓库之外的本机目录。');
  const actualRadar = await realpath(radar).catch(() => null);
  const installation = actualRadar ? createHash('sha256').update(actualRadar).digest('hex') : null;
  const toolboxPort = Number(process.env.TOOLBOX_PORT || config.TOOLBOX_PORT || 3200);
  const validPort = n => Number.isInteger(n) && n >= 1 && n <= 65535;
  if (!validPort(toolboxPort)) throw new Error('请检查工具箱 .env 中的 TOOLBOX_PORT。');
  if (
    !Array.isArray(registry) ||
    !registry.every(item => /^[a-z0-9-]+$/.test(item.id) && item.path === 'tools/' + item.id)
  )
    throw new Error('工具清单无效。');
  const toolboxId = createHash('sha256')
    .update(await realpath(root))
    .digest('hex');
  const deskManifest = await readJson(path.join(desk, 'package.json')).catch(() => null);
  const radarManifest = await readJson(path.join(radar, 'package.json')).catch(() => null);
  const issues = {};
  if (!actualRadar || !radarEnv || !radarManifest?.version)
    issues['github-radar'] = '请检查拾星目录、配置或工具箱的 LOCAL_RADAR_SOURCE。';
  else if (!validPort(port) || port === toolboxPort)
    issues['github-radar'] = '请在拾星 .env 内设置可用且独立的 PORT，然后重启工具箱。';
  if (!deskManifest?.version) issues['desktop-assistant'] = '请检查桌面助手目录或 LOCAL_DESKTOP_SOURCE。';
  const extra = await utilities(root, registry, [toolboxPort, ...(validPort(port) ? [port] : [])]);
  const packed = path.join(
    app,
    'build-output',
    'pet-' + (deskManifest?.version || 'missing'),
    'win-unpacked',
    '桌面助手.exe'
  );
  const runtime = path.join(app, 'node_modules', 'electron', 'dist', 'electron.exe');
  return {
    root,
    toolboxId,
    registry,
    issues,
    extra,
    radar,
    desk,
    app,
    packed,
    runtime,
    deskData,
    output,
    port,
    toolboxPort,
    installation,
    standalone: !!config.LOCAL_DESKTOP_SOURCE,
    radarData: path.resolve(radar, radarEnv?.RADAR_DATA_DIR || 'data'),
    versions: {
      ...(!issues['github-radar'] ? { 'github-radar': radarManifest.version } : {}),
      ...(!issues['desktop-assistant'] ? { 'desktop-assistant': deskManifest.version } : {}),
      ...Object.fromEntries(
        Object.values(extra)
          .filter(t => !t.issue)
          .map(t => [t.id, t.version])
      ),
    },
  };
}

async function health(port) {
  const url = 'http://127.0.0.1:' + port + '/api/health';
  const res = await fetch(url, { signal: AbortSignal.timeout(1800), redirect: 'error' });
  if (!res.ok) throw new Error('服务不支持状态查询。');
  const state = await res.json();
  if (state.app !== 'github-radar' || typeof state.version !== 'string') throw new Error('拾星端口被占用。');
  return state;
}

export async function radarStatus(port, installation) {
  try {
    const info = await health(port);
    if (installation !== info.installation) return { status: 'other' };
    return {
      status: 'running',
      version: info.version,
      weekly: !!info.weekly,
      next: info.next,
      systemTask: !!info.systemTask,
      canStop: !!info.managed,
      busy: !!info.busy,
    };
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return { status: 'ready' };
    return { status: 'busy' };
  }
}

async function stopRadar(config) {
  const info = await health(config.port);
  if (!info.managed || config.installation !== info.installation || !info.token)
    throw new Error('只可停止此工具箱启动的拾星服务。');
  if (info.busy) throw new Error('请先等待当前扫描或追踪完成。');
  const res = await fetch('http://127.0.0.1:' + config.port + '/api/stop', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
    headers: { 'X-Radar-Token': info.token },
  });
  if (!res.ok) throw new Error('服务忙碌或已重启，请刷新状态后重试。');
  await res.json();
  // Wait for the listener to close and for stale HTTP connections to drain.
  for (let count = 0; count < 12; count++) {
    await delay(120);
    if (await listenerClosed(config.port))
      return { message: '拾星本机服务已停止。已安装的系统每周任务仍保留。' };
  }
  throw new Error('已请求退出，端口状态尚未确认，请稍后刷新。');
}

async function gitVersion() {
  try {
    return (
      (await execute('git', ['--version'], { windowsHide: true, timeout: 4000 })).stdout.match(
        /\d+\.\d+\.\d+/
      )?.[0] || '已安装'
    );
  } catch {
    return '';
  }
}

function detached(executable, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, detached: true, windowsHide: true, stdio: 'ignore' });
    child.once('error', () => reject(new Error('启动失败，请检查文件权限和运行环境。')));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export function openLocal(url) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/(?:#settings)?$/.test(url)) throw new Error('无效的本地工具地址。');
  return onWindows
    ? detached('rundll32.exe', ['url.dll,FileProtocolHandler', url], home, childEnv())
    : detached(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], home, childEnv());
}

export async function startRadar(config, settings) {
  const url = 'http://127.0.0.1:' + config.port + '/' + (settings ? '#settings' : '');
  const current = await radarStatus(config.port, config.installation);
  if (current.status === 'other')
    throw new Error('另一个拾星目录正在使用这个端口。请先关闭它，或为不同目录设置不同端口。');
  if (current.status === 'busy')
    throw new Error(
      '拾星端口被其他应用或较早的版本占用，请确认原窗口已关闭，或调整拾星 .env 文件中的 PORT。'
    );
  if (current.status === 'ready') {
    await detached(
      process.execPath,
      ['--env-file-if-exists=.env', 'server.mjs', '--toolbox'],
      config.radar,
      childEnv()
    );
    for (let i = 0; i < 65; i++) {
      await delay(150);
      const status = await radarStatus(config.port, config.installation);
      if (status.status === 'running') return { message: '拾星已启动。', url };
    }
    throw new Error('未能确认拾星已启动，请在拾星目录运行 npm run doctor。');
  }
  if (current.version !== config.versions['github-radar'])
    throw new Error('旧版拾星正在运行，请先退出旧版，再打开新版本。');
  return { message: '拾星已在运行。', url };
}

async function setupDesktop(config, notify, repair = false) {
  if (!onWindows) throw new Error('桌面助手需要 Windows。');
  if (config.standalone) {
    if (repair) throw Error('自定义安装由本机维护，工具箱不会改写该目录。');
    if (!existsSync(config.packed) && !existsSync(config.runtime))
      throw new Error('本机桌面助手未安装，请检查自定义位置。');
    return;
  }
  if (repair && !(await closed(config, 'desktop-assistant')))
    throw Error('请先从托盘退出桌面助手，再单独修复。');
  await prepareDesktop(config.desk, childEnv({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }), repair, notify);
}

async function launchDesktop(config, settings, notify) {
  await setupDesktop(config, notify);
  const args = settings ? ['--settings'] : [];
  const env = childEnv({ CAPTURE_DATA_DIR: config.deskData });
  delete env.ELECTRON_RUN_AS_NODE;
  // Recipe downloads always start their verified build. A local standalone
  // installation may point to its already packaged Windows application.
  if (config.standalone && existsSync(config.packed)) await detached(config.packed, args, config.app, env);
  else await detached(config.runtime, ['.', ...args], config.app, env);
  return { message: settings ? '已请求打开图库设置。' : '已请求启动桌面助手，请查看桌宠或托盘图标。' };
}

export function manager(config) {
  let checked, job;
  const usage = monitoring(config);
  async function state() {
    // Take the job snapshot before listing files so a completed operation
    // is never reported alongside a stale backup list.
    const snapshot = job && { ...job };
    const [git, repository, radar, backups] = await Promise.all([
      gitVersion(),
      repoStatus(config.root),
      config.issues?.['github-radar']
        ? { status: 'unavailable' }
        : radarStatus(config.port, config.installation),
      listBackups(config.output).catch(() => []),
    ]);
    const ready =
      (config.standalone && existsSync(config.packed)) ||
      [
        config.runtime,
        path.join(config.app, 'dist/index.html'),
        path.join(config.app, 'dist-electron/main.js'),
      ].every(file => existsSync(file));
    const items = await Promise.all(
      config.registry
        .filter(item => item.id !== 'toolbox')
        .map(async item => {
          if (Object.hasOwn(config.extra || {}, item.id)) return utilityState(config.extra[item.id]);
          if (config.issues?.[item.id])
            return {
              id: item.id,
              name: item.name,
              supported: false,
              installed: false,
              issue: config.issues[item.id],
            };
          const isRadar = item.id === 'github-radar';
          return {
            id: item.id,
            name: item.name,
            version: config.versions[item.id],
            supported: !!config.versions[item.id],
            backup: true,
            repairable: item.id === 'desktop-assistant' && !config.standalone && onWindows,
            installed: isRadar || (item.id === 'desktop-assistant' && ready),
            port: isRadar ? config.port : item.defaultPort,
          };
        })
    );
    return {
      app: 'little-tools',
      installation: config.toolboxId,
      node: process.versions.node,
      nodeReady: nodeReady(),
      git,
      windows: onWindows,
      native: !!nativeRuntime(),
      repository,
      radar,
      items,
      backups,
      job: snapshot,
    };
  }

  async function action({ type, id, key, password, mode, groupName, browser, confirm }, notify) {
    if (type === 'window') {
      if (!onWindows) throw Error('此版本原生窗口需要 Windows，现可使用浏览器。');
      if (!nativeRuntime()) {
        notify('正在安装独立窗口所需的锁定 Electron 运行时。', 1, 2);
        await install(path.join(config.root, 'shared/window'), { electron: true });
      }
      notify('正在启动独立窗口。', 2, 2);
      const mode = await openWindow('toolbox', 'http://127.0.0.1:' + config.toolboxPort + '/');
      return { message: mode === 'native' ? '已打开本机独立窗口。' : '已回退到系统浏览器。' };
    }
    if (type === 'restore') {
      const toolId = backupId(key);
      if (
        !toolId ||
        (mode === 'apply' && !Object.hasOwn(config.versions, toolId)) ||
        confirm !== key ||
        !['copy', 'apply'].includes(mode)
      )
        throw new Error('请先预览并确认恢复范围。');
      const result = await restoreBackup({
        output: config.output,
        key,
        password,
        mode,
        groupName,
        source: dataFor(config, toolId),
        repository: config.root,
        checkClosed: async name => closed(config, name),
      });
      return {
        message:
          '已恢复 ' +
          result.count +
          ' 个文件。' +
          (result.folder
            ? '独立副本位于备份目录内的 ' + result.folder
            : '原数据副本位于备份目录内的 ' + result.previous) +
          '。请妥善保管明文副本。',
      };
    }
    if (type === 'check') {
      notify('正在检查分支与远程版本。', 1, 2);
      checked = null;
      checked = await checkUpdate(config.root);
      notify('已核对可用版本。', 2, 2);
      return { message: checked.message, canUpdate: !!checked.target, commit: checked.target?.slice(0, 9) };
    }
    if (type === 'update') {
      notify('正在检查服务与本地更改。', 1, 3);
      const radar = config.issues?.['github-radar']
        ? { status: 'unavailable' }
        : await radarStatus(config.port, config.installation);
      if (radar.status === 'running' && within(config.root, config.radar))
        throw new Error('请先关闭或停止本仓库运行中的拾星，再更新源码。');
      notify('正在确认各工具已经退出。', 2, 3);
      const ids = Object.keys(config.versions).filter(id => id !== 'github-radar' &&
        (id !== 'desktop-assistant' || (!config.standalone && onWindows)));
      await Promise.all(ids.map(async id => {
        if (!await closed(config, id))
          throw Error('请先退出 ' + id + '，确认服务已停止后再更新。');
      }));
      notify('正在核对目标并快进更新。', 3, 3);
      const selected = checked;
      checked = null;
      return applyUpdate(config.root, selected);
    }
    if (type === 'verify') {
      const result = await previewBackup(config.output, key, password);
      return { message: '校验通过，' + result.count + ' 个文件与备份清单一致。' };
    }
    if (type === 'folder') {
      await mkdir(config.output, { recursive: true });
      if (!(await stat(config.output)).isDirectory()) throw new Error('备份位置不可用。');
      await detached(
        onWindows ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
        [config.output],
        home,
        childEnv()
      );
      return { message: '已打开本机备份目录。' };
    }
    if (!Object.hasOwn(config.versions, id)) throw new Error('未知工具。');
    if (type === 'stop' && id === 'github-radar') return stopRadar(config);
    if (type === 'backup') {
      if (!dataFor(config, id) || (config.extra?.[id] && !config.extra[id].backup?.length))
        throw Error('该工具不保存需要备份的数据。');
      const saved =
        password !== undefined
          ? await lockedBackup(id, dataFor(config, id), config.output, config.root, password)
          : await backup(id, dataFor(config, id), config.output, config.root);
      return {
        message: '已备份 ' + saved.count + ' 个文件，共 ' + (saved.bytes / 1048576).toFixed(2) + ' MB。',
        backup: saved.key,
      };
    }
    if (config.extra?.[id]) {
      const result = await runUtility(config.extra[id], type, notify);
      return showResult(config, id, result, browser);
    }
    if (['install', 'repair'].includes(type) && id === 'desktop-assistant') {
      await setupDesktop(config, notify, type === 'repair');
      if (type === 'repair') return { message: '桌面助手修复完成，本机资料保持不变。' };
      return { message: '桌面助手已准备好，可以启动。' };
    }
    if (!['start', 'settings'].includes(type)) throw new Error('不支持的操作。');
    if (id === 'github-radar')
      return showResult(config, id, await startRadar(config, type === 'settings'), browser);
    notify('正在核对桌面助手的程序文件。');
    return launchDesktop(config, type === 'settings', notify);
  }
  function run(input) {
    if (job?.running) throw Object.assign(new Error('请等待当前操作完成。'), { status: 409 });
    if (
      !input ||
      typeof input.type !== 'string' ||
      ![
        'start',
        'stop',
        'settings',
        'install',
        'repair',
        'backup',
        'verify',
        'check',
        'update',
        'folder',
        'restore',
        'window',
      ].includes(input.type) ||
      (['start', 'stop', 'settings', 'install', 'repair', 'backup'].includes(input.type) &&
        (typeof input.id !== 'string' || !Object.hasOwn(config.versions, input.id))) ||
      (input.type === 'repair' && !(input.id === 'desktop-assistant' ?
        onWindows && !config.standalone : config.extra?.[input.id]?.requires?.length))
    ) {
      throw Object.assign(new Error('请使用工具箱中的操作。'), { status: 400 });
    }
    const retry = ['start', 'install', 'settings', 'repair'].includes(input.type)
      ? { type: input.type, id: input.id }
      : ['check', 'update', 'window'].includes(input.type) ? { type: input.type === 'window' ? 'window' : 'check' } : null;
    job = { running: true, message: '正在处理…', nonce: Date.now() };
    const notify = (message, step, total) => {
      job.message = message;
      if (step && total) job.progress = { step, total };
    };
    void action(input, notify).then(
      result => {
        job = { ...job, ...result, running: false };
      },
      error => {
        const message =
          error.code || error instanceof SyntaxError
            ? '本地操作失败，请检查文件权限、磁盘空间和数据完整性。'
            : error.message;
        job = { ...job, message, running: false, failed: true, retry };
      }
    );
    return job.nonce;
  }
  async function preview({ key, password }) {
    if (job?.running) throw new Error('当前正在执行其他操作。');
    const result = await previewBackup(config.output, key, password);
    return { ...result, canApply: await closed(config, result.id) };
  }
  return { state, run, job: () => job && { ...job }, usage, preview };
}
