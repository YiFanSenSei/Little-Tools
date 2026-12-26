// A release contains only the exact audited source snapshot and the three validated packs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFile, lstat, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const archives = ['desktop-pet-gpt.zip', 'desktop-pet-claude.zip', 'desktop-pet-gemini.zip'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function ordinaryFile(dir, name) {
  const file = path.join(dir, name);
  if (!(await lstat(file)).isFile()) throw Error('Expected a regular file: ' + name);
  return readFile(file);
}

function checkedNames(text, expected) {
  const remaining = new Set(expected);
  const hashes = new Map();
  for (const line of text.trimEnd().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})  ([a-zA-Z0-9.-]+\.zip)$/.exec(line);
    if (!match || !remaining.delete(match[2])) throw Error('Unexpected checksum record');
    hashes.set(match[2], match[1]);
  }
  if (remaining.size) throw Error('Incomplete checksum list');
  return hashes;
}

export async function collect(output, sourceDigest) {
  if (!/^[a-f0-9]{64}$/.test(sourceDigest)) throw Error('Missing audited source digest');
  const name = 'Little-Tools-source-' + sourceDigest.slice(0, 12) + '.zip';
  const roles = path.join(output, 'roles');
  for (const dir of [output, roles]) {
    if (!(await lstat(dir)).isDirectory()) throw Error('A release folder was redirected');
  }
  const source = checkedNames(String(await ordinaryFile(output, name + '.sha256')), [name]);
  if (source.get(name) !== sourceDigest) throw Error('Source checksum does not match the audit');
  const packs = checkedNames(String(await ordinaryFile(roles, 'SHA256SUMS.txt')), archives);
  const bundle = new Map();
  const sums = [];
  for (const file of [name, ...archives]) {
    const bytes = await ordinaryFile(file === name ? output : roles, file);
    const hash = digest(bytes);
    if (hash !== (source.get(file) ?? packs.get(file))) throw Error('Checksum failed: ' + file);
    bundle.set(file, bytes);
    sums.push(hash + '  ' + file);
  }
  const dir = await mkdtemp(path.join(output, 'bundle-'));
  bundle.set('SHA256SUMS.txt', Buffer.from(sums.join('\n') + '\n'));
  for (const [filename, bytes] of bundle) {
    await writeFile(path.join(dir, filename), bytes, { flag: 'wx' });
  }
  return dir;
}

async function main() {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF !== 'refs/tags/v' + version)
    throw Error('Only a tag matching the collection version can publish a release');
  const audit = execFileSync(process.execPath, ['scripts/audit-repository.mjs', '--release'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  process.stdout.write(audit);
  const hash = /^SHA-256: ([a-f0-9]{64})$/m.exec(audit)?.[1];
  if (!hash) throw Error('No audited source archive');
  execFileSync(process.execPath, ['scripts/role-packs/build.mjs'], {
    cwd: root,
    windowsHide: true,
    stdio: 'inherit',
  });
  const dir = await collect(path.join(root, 'release'), hash);
  const relative = 'release/' + path.basename(dir);
  console.log('Verified bundle: ' + relative);
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, 'directory=' + relative + '\n');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
