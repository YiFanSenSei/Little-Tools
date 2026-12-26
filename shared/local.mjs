import { createHash } from 'node:crypto';
import { readFile, realpath, lstat, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const win = process.platform === 'win32';
export const profile = path.join(process.env.APPDATA || path.join(homedir(), '.local/share'), 'LittleTools');
export const readJson = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw e;
  }
};
export function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
export async function saveJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const stage = file + '.' + process.pid + '-' + Date.now() + '.tmp';
  try {
    await writeFile(stage, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    await rename(stage, file);
  } finally {
    await rm(stage, { force: true }).catch(() => {});
  }
}
export async function configFor(dir) {
  let env = {};
  try {
    env = parseEnv(await readFile(path.join(dir, '.env'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const id = path.basename(path.resolve(dir));
  const registry = await readJson(path.join(dir, '../../tools.json'));
  const item = registry.find(i => i.id === id && i.path === 'tools/' + id && i.runtime === 'utility');
  if (!item || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw problem('未找到该工具的注册信息。');
  const pkg = await readJson(path.join(dir, 'package.json'));
  const port = Number(env.PORT || item.defaultPort);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
    throw problem('本地端口必须在 1024 至 65535 之间。');
  const directory = await realpath(dir);
  const installation = createHash('sha256').update(directory).digest('hex');
  const data = path.resolve(dir, env.TOOL_DATA_DIR || 'data');
  return {
    ...item,
    port,
    dir: directory,
    data,
    version: pkg.version,
    requires: Object.keys(pkg.dependencies || {}),
    installation,
    url: 'http://127.0.0.1:' + port + '/',
  };
}
export function environment(extra = {}) {
  const config = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      !/^(?:TOOLBOX_|LOCAL_RADAR_|LOCAL_DESKTOP_|RADAR_|CAPTURE_|GITHUB_|GH_|NODE_OPTIONS|PORT$|ELECTRON_RUN_AS_NODE|NPM_TOKEN|AWS_|.*(?:API_KEY|PASSWORD|SECRET|TOKEN)$)/i.test(
        key
      )
    )
      config[key] = value;
  }
  if (process.versions.electron) config.ELECTRON_RUN_AS_NODE = '1';
  return { ...config, ...extra };
}
export async function isReady(tool) {
  if (!tool.requires.length) return true;
  const pkg = await readJson(path.join(tool.dir, 'package.json'));
  return (
    tool.requires.every(name => {
      if (!/^[a-z0-9-]+$/.test(name)) return false;
      try {
        return existsSync(path.join(tool.dir, 'node_modules', name, 'package.json'));
      } catch {
        return false;
      }
    }) &&
    (
      await Promise.all(
        tool.requires.map(async name => {
          const item = await readJson(path.join(tool.dir, 'node_modules', name, 'package.json')).catch(
            () => null
          );
          return item?.version === pkg.dependencies[name];
        })
      )
    ).every(Boolean)
  );
}
export async function install(dir, { electron = false } = {}) {
  const npm =
    process.env.npm_execpath ||
    [
      path.resolve(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
      path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
      '/usr/share/nodejs/npm/bin/npm-cli.js',
    ].find(f => existsSync(f));
  if (!npm || !existsSync(npm)) throw problem('未检测到 npm，请安装完整 Node.js。');
  const cwd = await realpath(dir);
  if (!existsSync(path.join(cwd, 'package-lock.json'))) throw problem('缺少锁定清单，请重新下载完整仓库。');
  const run = promisify(execFile);
  try {
    const env = environment();
    for (const name of Object.keys(env)) {
      if (/^(?:npm_config_)?electron_use_remote_checksums$/i.test(name)) delete env[name];
    }
    if (env.HTTPS_PROXY || env.https_proxy) env.NODE_USE_ENV_PROXY = '1';
    const opts = { cwd, windowsHide: true, env, timeout: 300000, maxBuffer: 4194304 };
    await run(
      process.execPath,
      [npm, 'ci', '--prefer-offline', '--ignore-scripts', '--no-fund', '--no-audit', '--fetch-retries=2'],
      opts
    );
    if (electron) await run(process.execPath, [path.join(cwd, 'node_modules/electron/install.js')], opts);
  } catch (error) {
    const code = String(error.code) + ' ' + String(error.stderr || '').slice(-4096);
    if (/\bENOSPC\b/.test(code)) throw problem('磁盘空间不足，请清理安装盘后重试。');
    if (/\b(?:EACCES|EPERM|EBUSY)\b/.test(code)) throw problem('依赖目录无法写入，请关闭该工具并检查目录权限。');
    if (/\b(?:EINTEGRITY|EUSAGE)\b/.test(code)) throw problem('下载校验失败或锁定清单不一致，请核对合集版本后重试。');
    if (error.killed || /\b(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|ECONNREFUSED)\b/.test(code))
      throw problem('依赖下载超时或连接中断，请检查网络和代理后重试。');
    throw problem('依赖安装失败。请检查 npm 与网络后重试，其他工具不受影响。');
  }
}
export function detach(file, args, cwd, env = environment()) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, windowsHide: true, detached: true, stdio: 'ignore', env });
    child.once('error', () => reject(problem('无法启动，请检查本机运行环境。')));
    child.once('spawn', () => {
      child.unref();
      resolve(child.pid);
    });
  });
}
export function nativeRuntime() {
  if (!win) return null;
  // The assistant has its own lifecycle. Never borrow an executable that its
  // installer might need to replace while other tools are running.
  const exe = path.join(root, 'shared/window/node_modules/electron/dist/electron.exe');
  return existsSync(exe) ? exe : null;
}
export async function openWindow(id, url, { browser = false } = {}) {
  if (!/^[a-z0-9-]+$/.test(id) || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/(?:#settings)?$/.test(url))
    throw problem('无效的本机地址。');
  const binary = !browser && nativeRuntime();
  if (binary) {
    const dir = path.join(root, 'shared/window');
    try {
      const env = environment();
      delete env.ELECTRON_RUN_AS_NODE;
      await detach(binary, [dir, '--lt-id=' + id, '--lt-url=' + url], dir, env);
      return 'native';
    } catch {
      /* use system browser */
    }
  }
  await detach(
    win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
    win ? ['url.dll,FileProtocolHandler', url] : [url],
    root
  );
  return 'browser';
}
export async function usage(dir) {
  let bytes = 0,
    files = 0;
  const { readdir } = await import('node:fs/promises');
  async function walk(folder, depth) {
    if (depth > 5 || files >= 30000) return;
    for (const item of await readdir(folder, { withFileTypes: true })) {
      if (item.isSymbolicLink() || files >= 30000) continue;
      const file = path.join(folder, item.name);
      if (item.isDirectory()) await walk(file, depth + 1);
      if (item.isFile()) {
        files++;
        bytes += (await lstat(file)).size;
      }
    }
  }
  try {
    if (!(await lstat(dir)).isSymbolicLink()) await walk(dir, 0);
  } catch {
    /* No app data yet. */
  }
  return { bytes, files };
}
export function sampler() {
  let last = process.cpuUsage(),
    at = performance.now(),
    cpu = 0;
  return () => {
    const current = process.cpuUsage(),
      now = performance.now();
    if (now - at >= 500) {
      cpu = Math.round((current.user + current.system - last.user - last.system) / (now - at)) / 10;
      at = now;
      last = current;
    }
    return { cpu, rss: process.memoryUsage.rss(), uptime: Math.floor(process.uptime()) };
  };
}
export async function windows(script, variables = {}, timeout = 90000) {
  if (!win || !process.env.SystemRoot) throw problem('此功能需要 Windows。');
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const content =
    "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);" + script;
  try {
    const { stdout } = await promisify(execFile)(
      ps,
      [
        '-Sta',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(content, 'utf16le').toString('base64'),
      ],
      {
        windowsHide: true,
        encoding: 'utf8',
        env: environment(variables),
        timeout,
        maxBuffer: 2 * 1024 * 1024,
      }
    );
    return stdout.trim();
  } catch {
    throw problem('Windows 未完成操作。请检查系统权限，或重试。');
  }
}
export async function pick(kind = 'file') {
  return windows(
    String.raw`
    Add-Type -AssemblyName System.Windows.Forms
    if($env:LT_PICK -eq 'folder'){
      $d=New-Object System.Windows.Forms.FolderBrowserDialog
      $d.Description='选择要处理的文件夹'
      $d.ShowNewFolderButton=$false
      if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.SelectedPath)}
    } else {
      $d=New-Object System.Windows.Forms.OpenFileDialog
      $d.CheckFileExists=$true
      if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.FileName)}
    }
    $d.Dispose()
  `,
    { LT_PICK: kind },
    180000
  );
}
