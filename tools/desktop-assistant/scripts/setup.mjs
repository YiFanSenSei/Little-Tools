import { spawnSync, spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, readdir, copyFile, lstat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { dependencyFingerprint, verifyInstalledVersions } from './validate-dependencies.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = path.join(root, '.runtime');
const base = path.join(runtime, 'upstream');
export const appDir = path.join(runtime, 'app');
const overlay = path.join(root, 'overlay');
const patch = path.join(root, 'patches/desktop-assistant.patch');
const preparedStamp = path.join(runtime, 'prepared.json');
const dependencyStamp = path.join(runtime, 'dependencies.txt');
const buildStamp = path.join(runtime, 'built.json');
const sha = data => createHash('sha256').update(data).digest('hex');

// IPC carries only enumerated milestones. Keep npm output and local paths in the terminal.
const steps = ['source', 'upstream', 'patch', 'art', 'packages', 'npm', 'runtime', 'build', 'verify'];
function milestone(step) {
  if (!steps.includes(step)) throw new Error('Unknown preparation phase');
  if (process.connected && process.send) process.send({ step }, () => {});
  else console.log('[' + (steps.indexOf(step) + 1) + '/' + steps.length + '] ' + step);
}

function capture(command, args, cwd = root, env = process.env) {
  const r = spawnSync(command, args, { cwd, env, windowsHide: true, maxBuffer: 16 * 1024 ** 2 });
  if (r.error || r.status !== 0) throw new Error(`${command} failed: ${r.error?.message || r.stderr?.toString() || r.status}`);
  return r.stdout;
}

export async function run(command, args, { cwd = appDir, env = process.env } = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
  });
}

export function npm(args, { cwd = appDir, env = process.env } = {}) {
  const cli = process.env.npm_execpath;
  if (cli) return run(process.execPath, [cli, ...args], { cwd, env });
  if (process.platform === 'win32') return run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...args], { cwd, env });
  return run('npm', args, { cwd, env });
}

async function sourceFiles(dir, prefix = '') {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = prefix + entry.name, full = path.join(dir, entry.name);
    if ((await lstat(full)).isSymbolicLink()) throw new Error('Source symlinks are not allowed');
    if (entry.isDirectory()) result.push(...await sourceFiles(full, name + '/'));
    else result.push(name);
  }
  return result.sort();
}

function localFile(directory, name) {
  if (!name || path.isAbsolute(name) || name.includes('\\') || name.split('/').some(part => !part || part === '..' || part === '.')) {
    throw new Error('Unsafe source path');
  }
  return path.join(directory, name);
}

// Only derived files are tracked here. Never walk user data or dependencies.
export async function fingerprintFiles(directory, names) {
  if (!Array.isArray(names) || !names.length) throw new Error('Empty file manifest');
  const hash = createHash('sha256');
  for (const name of [...new Set(names)].sort()) {
    const file = localFile(directory, name);
    if (!(await lstat(file)).isFile()) throw new Error('Expected a regular file');
    hash.update(name).update('\0').update(sha(await readFile(file)));
  }
  return hash.digest('hex');
}

async function readStamp(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function invalidate(file) {
  try { await unlink(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function matchesStamp(directory, stamp, digest, required) {
  if (stamp?.digest !== digest || !Array.isArray(stamp.files) || !stamp.hash ||
      !required.every(name => stamp.files.includes(name))) return false;
  try { return stamp.hash === await fingerprintFiles(directory, stamp.files); }
  catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) throw error;
    return false;
  }
}

async function recordFiles(file, digest, files) {
  const hash = await fingerprintFiles(appDir, files);
  await writeFile(file, JSON.stringify({ digest, files, hash }));
}

export function windowsProxy(value) {
  const parts = value.split(';').map(item => item.trim()).filter(Boolean);
  const find = protocol => parts.find(item => item.toLowerCase().startsWith(protocol + '='))?.split('=').slice(1).join('=').trim();
  const target = find('https') || find('http') || (parts.length === 1 && !parts[0].includes('=') ? parts[0] : '');
  if (!target) return null;
  const url = new URL(target.includes('://') ? target : 'http://' + target);
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  return url.href;
}

async function networkEnv() {
  const env = { ...process.env };
  // The system proxy is read only when a download is actually needed.
  if (process.platform === 'win32' && !env.HTTPS_PROXY && !env.https_proxy) {
    try {
      const command = "$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';if($p.ProxyEnable -eq 1){[Console]::Write($p.ProxyServer)}";
      const proxy = windowsProxy(capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]).toString().trim());
      if (proxy) {
        env.HTTPS_PROXY = proxy;
        if (!env.HTTP_PROXY && !env.http_proxy) env.HTTP_PROXY = proxy;
      }
    } catch { /* Direct networking remains available. */ }
  }
  const proxy = env.https_proxy || env.HTTPS_PROXY;
  if (proxy) {
    const index = Number(env.GIT_CONFIG_COUNT || 0);
    if (Number.isSafeInteger(index) && index >= 0) {
      env.GIT_CONFIG_COUNT = String(index + 1);
      env['GIT_CONFIG_KEY_' + index] = 'http.proxy';
      env['GIT_CONFIG_VALUE_' + index] = proxy;
    }
    env.ELECTRON_GET_USE_PROXY = 'true';
    env.GLOBAL_AGENT_HTTPS_PROXY = proxy;
    env.GLOBAL_AGENT_HTTP_PROXY = env.http_proxy || env.HTTP_PROXY || proxy;
  }
  return env;
}

async function assemble(upstream, files, digest, getEnv) {
  milestone('upstream');
  console.log('Assembling Desktop Assistant from the pinned upstream and reviewed overlay...');
  if (!existsSync(path.join(base, '.git'))) {
    await mkdir(base, { recursive: true });
    capture('git', ['init', base]);
  }
  try { capture('git', ['cat-file', '-e', upstream.commit + '^{commit}'], base); }
  catch {
    await run('git', ['fetch', '--depth=1', upstream.repository, upstream.commit], { cwd: base, env: await getEnv() });
  }

  milestone('patch');
  const names = capture('git', ['ls-tree', '-rz', '--name-only', upstream.commit], base).toString().split('\0').filter(Boolean);
  await mkdir(appDir, { recursive: true });
  await invalidate(preparedStamp);
  await invalidate(buildStamp);
  for (const name of names) {
    const destination = localFile(appDir, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, capture('git', ['show', upstream.commit + ':' + name], base));
  }
  if (!existsSync(path.join(appDir, '.git'))) capture('git', ['init', appDir]);
  capture('git', ['apply', '--unidiff-zero', patch], appDir);
  for (const name of files) {
    const destination = localFile(appDir, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(overlay, name), destination);
  }

  milestone('art');
  const classicName = 'src/assets/whale-girl.png';
  const classic = path.join(appDir, classicName);
  const verified = async () => sha(await readFile(classic)) === upstream.classicAsset.sha256;
  if (!await verified().catch(() => false)) {
    await run(process.platform === 'win32' ? 'curl.exe' : 'curl',
      ['--fail', '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '90',
        '--silent', '--show-error', '--output', classic, upstream.classicAsset.url], { env: await getEnv() });
    if (!await verified()) throw new Error('Classic image checksum mismatch');
  }
  const generated = [classicName];
  if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'scripts/build-icon.ps1')]);
    generated.push('build-resources/desktop-assistant.ico');
  }
  await recordFiles(preparedStamp, digest, [...new Set([...names, ...files, ...generated])]);
}

// Read the old raw lock stamp before reassembling, so the first upgrade can
// reuse a verified installation even when only the application version changed.
async function previousDependencies() {
  try {
    const previous = await readFile(dependencyStamp, 'utf8');
    const bytes = await readFile(path.join(appDir, 'package-lock.json'));
    return previous === sha(bytes) ? dependencyFingerprint(JSON.parse(bytes)) : previous;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function ensureDependencies(directory, lock, previous, install) {
  const fingerprint = dependencyFingerprint(lock);
  if (previous === fingerprint) {
    try {
      await verifyInstalledVersions(directory, lock);
      return fingerprint;
    } catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) throw error;
      console.warn('Local dependencies are incomplete. Repairing with npm ci...');
    }
  }
  await install();
  await verifyInstalledVersions(directory, lock);
  return fingerprint;
}

export async function prepare({ install = true, repair = false } = {}) {
  milestone('source');
  const upstream = JSON.parse(await readFile(path.join(root, 'upstream.json'), 'utf8'));
  if (!/^[a-f0-9]{40}$/.test(upstream.commit)) throw new Error('Invalid upstream revision');
  const files = await sourceFiles(overlay);
  const digest = sha(JSON.stringify(upstream) + sha(await readFile(patch)) + await fingerprintFiles(overlay, files));
  await mkdir(runtime, { recursive: true });
  let network;
  const getEnv = () => network ??= networkEnv();
  const previous = install && !repair ? await previousDependencies() : null;
  const required = ['package.json', 'package-lock.json', 'src/assets/whale-girl.png', 'electron/main.ts', 'electron/preload.ts', ...files];
  if (repair || !await matchesStamp(appDir, await readStamp(preparedStamp), digest, required)) {
    await assemble(upstream, files, digest, getEnv);
  }
  if (install) {
    milestone('packages');
    const lock = JSON.parse(await readFile(path.join(appDir, 'package-lock.json'), 'utf8'));
    const fingerprint = await ensureDependencies(appDir, lock, previous, async () => {
      await invalidate(dependencyStamp);
      await invalidate(buildStamp);
      const env = await getEnv();
      milestone('npm');
      await npm(['ci', '--prefer-offline', '--fetch-retries=2', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund'], { env });
      // Current Electron releases install the native binary on first use.
      // Download it explicitly and keep the checksums from the pinned npm package.
      milestone('runtime');
      const installEnv = { ...env };
      for (const key of Object.keys(installEnv)) {
        if (/^(?:npm_config_)?electron_use_remote_checksums$/i.test(key)) delete installEnv[key];
      }
      if (installEnv.HTTPS_PROXY || installEnv.https_proxy) installEnv.NODE_USE_ENV_PROXY = '1';
      const installRuntime = () => run(process.execPath, ['node_modules/electron/install.js'], { cwd: appDir, env: installEnv });
      try { await installRuntime(); }
      catch (error) {
        if (installEnv.ELECTRON_MIRROR || installEnv.LITTLE_TOOLS_NO_MIRROR === '1') throw error;
        console.warn('Electron download failed. Trying the public npmmirror binary mirror with the pinned checksum.');
        installEnv.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
        await installRuntime();
      }
    });
    if (await readFile(dependencyStamp, 'utf8').catch(() => '') !== fingerprint) {
      await writeFile(dependencyStamp, fingerprint);
    }
  }
  return { appDir, digest, env: process.env };
}

// A successful Vite exit alone cannot guarantee the lazy tools are usable.
// Hashes vary by platform and build, so check stable entry names and media types.
export function completeRenderer(files) {
  if (!Array.isArray(files)) return false;
  const names = new Set(files);
  const present = pattern => [...names].some(file => typeof file === 'string' && pattern.test(file));
  return [
    /^dist\/assets\/index-[\w-]+\.js$/,
    /^dist\/assets\/App-[\w-]+\.js$/,
    /^dist\/assets\/Pet-[\w-]+\.js$/,
    /^dist\/assets\/matte-worker-[\w-]+\.js$/,
    /^dist\/assets\/media-worker-[\w-]+\.js$/,
    /^dist\/assets\/ffmpeg-core-[\w-]+\.wasm$/,
  ].every(present);
}

export async function ready(options) {
  const state = await prepare(options);
  milestone('build');
  const required = ['dist/index.html', 'dist-electron/main.js', 'dist-electron/preload.js',
    'dist/offline-language/translator-worker.js', 'dist/offline-language/bergamot-translator-worker.js',
    'dist/offline-language/bergamot-translator-worker.wasm'];
  const stamp = await readStamp(buildStamp);
  if (!completeRenderer(stamp?.files) || !await matchesStamp(appDir, stamp, state.digest, required)) {
    await invalidate(buildStamp);
    await npm(['run', 'build'], { env: state.env });
    milestone('verify');
    const assets = await sourceFiles(path.join(appDir, 'dist/assets'), 'dist/assets/');
    if (!completeRenderer(assets)) throw new Error('The renderer or offline media build is incomplete.');
    await recordFiles(buildStamp, state.digest, [...required, ...assets]);
  } else milestone('verify');
  return state;
}
