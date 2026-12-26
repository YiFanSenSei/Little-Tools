import path from 'node:path';
import { createConnection } from 'node:net';
import { existsSync } from 'node:fs';
import { realpath, lstat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  configFor,
  isReady,
  install,
  openWindow,
  nativeRuntime,
  detach,
  usage,
  win,
  windows,
  sampler,
} from '../../../shared/local.mjs';
import { probe } from '../../../shared/server.mjs';
import { registerBackup, within } from './backup.mjs';

export async function utilities(root, registry, used) {
  const ports = new Set(used),
    ids = new Set(),
    result = {};
  for (const entry of registry) {
    if (ids.has(entry.id) || typeof entry.name !== 'string') throw Error('工具编号必须唯一。');
    ids.add(entry.id);
    if (entry.runtime !== 'utility') continue;
    const dir = path.resolve(root, entry.path);
    try {
      if (
        !within(root, dir) ||
        (await lstat(dir)).isSymbolicLink() ||
        !within(await realpath(root), await realpath(dir))
      )
        throw Error();
      const info = await configFor(dir);
      if (info.id !== entry.id) throw Error();
      if (ports.has(info.port)) {
        result[entry.id] = {
          id: entry.id,
          name: entry.name,
          port: info.port,
          issue: '端口 ' + info.port + ' 与其他工具冲突，请修改本工具 .env 内的 PORT 后重启工具箱。',
        };
        continue;
      }
      if (info.backup?.length) registerBackup(info.id, info.backup);
      ports.add(info.port);
      result[entry.id] = info;
    } catch {
      result[entry.id] = {
        id: entry.id,
        name: entry.name,
        issue: '请检查工具目录、依赖清单与 .env 中的端口，修复后重启工具箱。',
      };
    }
  }
  return result;
}
export const dataFor = (config, id) =>
  id === 'github-radar'
    ? config.radarData
    : id === 'desktop-assistant'
      ? config.deskData
      : config.extra?.[id]?.data;
export async function utilityState(tool) {
  if (tool.issue) return { ...tool, supported: false, plugin: true, installed: false, status: 'unavailable' };
  const [info, installed] = await Promise.all([probe(tool), isReady(tool).catch(() => false)]);
  return {
    id: tool.id,
    name: tool.name,
    version: tool.version,
    port: tool.port,
    description: tool.description,
    icon: tool.icon,
    supported: true,
    plugin: true,
    installed,
    repairable: !!tool.requires?.length,
    status: info.status,
    stats: info.stats,
    canStop: info.managed,
    backup: !!tool.backup?.length,
  };
}
export async function runUtility(tool, type, notify, { allowInstall = true } = {}) {
  if (tool.issue) throw Error(tool.issue);
  let current = await probe(tool);
  if (type === 'stop') {
    if (current.status !== 'running' || !current.managed) throw Error('只能停止由工具箱启动的服务。');
    if (current.busy) throw Error('请先等待操作完成或关闭传输会话。');
    const result = await fetch(tool.url + 'api/stop', {
      method: 'POST',
      headers: { 'X-Local-Key': current.token },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (!result.ok) throw Error('停止失败，请刷新重试。');
    await result.json();
    for (let i = 0; i < 12; i++) {
      await delay(100);
      if (await listenerClosed(tool.port)) return { message: tool.name + '已停止。' };
    }
    throw Error('已请求退出，端口状态尚未确认，请稍后刷新。');
  }
  if (!['install', 'start', 'repair'].includes(type)) throw Error('不支持该操作。');
  if (current.status === 'busy') throw Error('本机端口被其他服务占用，请调整该工具 .env 内的 PORT。');
  if (current.status === 'running' && current.version !== tool.version)
    throw Error('旧版仍在运行，请先退出再启动。');
  const repair = type === 'repair';
  if (repair && (!tool.requires?.length || !allowInstall)) throw Error('此工具没有可修复的独立依赖。');
  if (repair && (current.status !== 'ready' || !await listenerClosed(tool.port)))
    throw Error('请先停止该工具再修复，其他工具可继续使用。');
  if (allowInstall) notify('正在检查 ' + tool.name + ' 的运行环境。', 1, 4);
  if (current.status === 'ready' && (repair || !(await isReady(tool).catch(() => false)))) {
    if (!allowInstall) throw Error('依赖尚未准备好，请重新打开工具。');
    notify('正在按锁定版本安装 ' + tool.name + ' 的本地依赖。', 2, 4);
    await install(tool.dir);
    notify('正在核对 ' + tool.name + ' 的安装结果。', 3, 4);
    if (!(await isReady(tool))) throw Error('未找到需要的依赖，请检查安装结果。');
  }
  if (repair) return { message: tool.name + ' 已修复，本机资料保持不变。' };
  if (type === 'install') return { message: tool.name + ' 已就绪。' };
  notify('正在启动 ' + tool.name + '。', 4, 4);
  if (current.status !== 'running') {
    await detach(process.execPath, [path.join(tool.dir, 'server.mjs'), '--toolbox'], tool.dir);
    for (let i = 0; i < 50; i++) {
      await delay(180);
      current = await probe(tool);
      if (current.status === 'running') break;
    }
    if (current.status !== 'running') throw Error('工具未正常启动，请检查端口与运行环境。');
  }
  return { url: tool.url, message: tool.name + ' 已启动。' };
}
export async function showResult(config, id, result, browser) {
  if (!result.url) return result;
  if (!browser && nativeRuntime()) {
    const mode = await openWindow(id, result.url);
    return { message: result.message + (mode === 'native' ? ' 已打开独立窗口。' : ' 已打开浏览器。') };
  }
  return result;
}
export async function desktopUsage(config) {
  if (!win) return null;
  try {
    const packed = config.packed;
    const value = await windows(
      String.raw`
      $code=@(Get-Process -Name '桌面助手','electron' -ErrorAction SilentlyContinue | Where-Object {
        try { $_.Path -eq $env:LT_PACKED -or $_.Path -eq $env:LT_DESKTOP -or $_.ProcessName -eq '桌面助手' } catch { $false }
      })
      $ram=0L;$ms=0L
      foreach($p in $code){$ram+=$p.WorkingSet64;$ms+=[long]$p.TotalProcessorTime.TotalMilliseconds}
      [Console]::Write("$ram,$ms")
    `,
      { LT_PACKED: packed, LT_DESKTOP: config.runtime, LT_STANDALONE: config.standalone ? '1' : '0' },
      6000
    );
    const [rss, elapsed] = value.split(',').map(Number);
    return Number.isFinite(elapsed) ? { rss, elapsed } : null;
  } catch {
    return null;
  }
}
export function monitoring(config) {
  let prev,
    lastDisk = 0,
    cache = {},
    pending;
  const own = sampler();
  async function collect() {
    const at = Date.now();
    const extra = Object.values(config.extra || {}).filter(t => !t.issue);
    const disk = at - lastDisk > 60000;
    const ids = ['github-radar', 'desktop-assistant', ...extra.map(t => t.id)].filter(
      id => !config.issues?.[id]
    );
    const [desk, plugin, radar, folders] = await Promise.all([
      config.issues?.['desktop-assistant'] ? null : desktopUsage(config),
      Promise.all(extra.map(probe)),
      config.issues?.['github-radar']
        ? null
        : fetch('http://127.0.0.1:' + config.port + '/api/health', {
            signal: AbortSignal.timeout(2000),
            redirect: 'error',
          })
            .then(r => r.json())
            .catch(() => null),
      disk ? Promise.all(ids.map(id => usage(dataFor(config, id)))) : null,
    ]);
    if (folders) {
      cache = Object.fromEntries(ids.map((id, i) => [id, folders[i].bytes]));
      lastDisk = at;
    }
    const stats = { toolbox: own() };
    if (desk?.rss) {
      const cpu =
        prev && at > prev.at && desk.elapsed >= prev.elapsed
          ? Math.round((1000 * (desk.elapsed - prev.elapsed)) / (at - prev.at)) / 10
          : null;
      stats['desktop-assistant'] = { cpu, rss: desk.rss };
      prev = { ...desk, at };
    } else prev = null;
    if (radar?.stats && radar.installation === config.installation) stats['github-radar'] = radar.stats;
    extra.forEach((tool, i) => {
      if (plugin[i].stats) stats[tool.id] = plugin[i].stats;
    });
    return { stats, disk: cache, at };
  }
  return () =>
    (pending ??= collect().finally(() => {
      pending = null;
    }));
}
// Do not consult the HTTP keep-alive pool after a service has just quit.
// Only an explicit refusal on a fresh localhost connection confirms closure.
export function listenerClosed(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.resolve(false);
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = value => {
      socket.destroy();
      resolve(value);
    };
    socket.once('connect', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
    socket.setTimeout(1800, () => finish(false));
  });
}
export async function closed(config, id) {
  if (config.issues?.[id]) return false;
  if (id === 'desktop-assistant') {
    const info = await desktopUsage(config);
    return win && !!info && !info.rss;
  }
  if (id === 'github-radar') {
    if (existsSync(path.join(config.radarData, 'scan.lock'))) return false;
    return listenerClosed(config.port);
  }
  const tool = config.extra[id];
  return !!tool && !tool.issue && listenerClosed(tool.port);
}
