import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { findings, forbidden, gitFiles, sourceBytes } from '../tools/github-radar/scripts/privacy-check.mjs';
import { zip } from '../tools/github-radar/scripts/zip.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const release = process.argv.includes('--release');
const approved = new Set(), normalized = new Set(), binaryAssets = new Map(), manifests = new Map();
const ids = new Set(), ports = new Set();
const issues = [], entries = [];

async function manifest(name) {
  const data = await sourceBytes(root, name);
  manifests.set(name, data);
  const value = JSON.parse(data);
  if (!Array.isArray(value)) throw new Error(`Expected a list in ${name}`);
  return value;
}

function approve(name) {
  if (forbidden(name)) throw new Error('Unsafe source manifest entry');
  const key = name.normalize('NFC').toLowerCase();
  if (normalized.has(key)) throw new Error('Duplicate source manifest entry');
  normalized.add(key);
  approved.add(name);
}

const registry = await manifest('tools.json');
for (const name of await manifest('repository-files.json')) {
  if (typeof name !== 'string' || /^tools\//i.test(name)) throw new Error('Invalid root source entry');
  approve(name);
}
for (const required of ['repository-files.json', 'tools.json', 'package.json', 'scripts/audit-repository.mjs']) {
  if (!approved.has(required)) throw new Error(`Missing root source: ${required}`);
}

for (const tool of registry) {
  if (typeof tool?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tool.id) ||
      tool.path !== `tools/${tool.id}` || ids.has(tool.id)) throw new Error('Invalid or duplicate tool registration');
  ids.add(tool.id);
  if (tool.defaultPort != null) {
    if (!Number.isInteger(tool.defaultPort) || tool.defaultPort < 1 || tool.defaultPort > 65535 || ports.has(tool.defaultPort)) {
      throw new Error('Invalid or duplicate default port');
    }
    ports.add(tool.defaultPort);
  }
  const files = await manifest(`${tool.path}/release-files.json`);
  if (!files.includes('release-files.json') || !files.includes('package.json')) throw new Error('Incomplete tool source manifest');
  for (const name of files) {
    if (typeof name !== 'string') throw new Error('Invalid tool source entry');
    approve(`${tool.path}/${name}`);
  }
  if (tool.binaryAssets) {
    if (!files.includes(tool.binaryAssets)) throw new Error('Binary asset manifest must be an approved source');
    for (const asset of await manifest(`${tool.path}/${tool.binaryAssets}`)) {
      const full = `${tool.path}/${asset.path}`;
      if (!files.includes(asset.path) || !/\.(png|gif|webm)$/.test(asset.path) || !/^[a-f0-9]{64}$/.test(asset.sha256) ||
          !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || binaryAssets.has(full)) {
        throw new Error('Invalid reviewed binary asset');
      }
      binaryAssets.set(full, asset);
    }
  }
}

for (const name of [...approved].sort()) {
  const bytes = manifests.get(name) ?? await sourceBytes(root, name);
  const binary = binaryAssets.get(name);
  if (binary) {
    if (bytes.length !== binary.bytes || digest(bytes) !== binary.sha256) issues.push(`${name}: changed-or-unreviewed-binary`);
  } else if (bytes.includes(0) || /\.(png|gif|webm)$/i.test(name)) {
    issues.push(`${name}: unexpected-binary`);
  } else {
    issues.push(...findings(bytes.toString('utf8')).map(f => `${name}:${f.line}: ${f.code}`));
  }
  // Archive the exact inspected bytes, including the source manifests.
  if (release) entries.push({ name: 'Little-Tools/' + name, data: bytes });
}

const listed = await gitFiles(root);
if (listed === null) {
  console.log('Source archive detected. Checking allowlisted contents without Git history.');
} else {
  for (const name of listed) if (!approved.has(name)) issues.push(`${name}: unreviewed-or-private-file`);
  for (const name of approved) if (!listed.has(name)) issues.push(`${name}: approved-source-ignored-by-git`);
}

async function saveArchive() {
  const output = path.join(root, 'release');
  await mkdir(output, { recursive: true });
  if ((await lstat(output)).isSymbolicLink()) throw new Error('Unexpected release directory');
  const archive = zip(entries);
  const checksum = digest(archive);
  const name = `Little-Tools-source-${checksum.slice(0, 12)}.zip`;
  async function save(file, bytes) {
    const target = path.join(output, file);
    try { await writeFile(target, bytes, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!(await lstat(target)).isFile() || !(await readFile(target)).equals(bytes)) {
        throw new Error(`Refusing to overwrite a different file: ${file}`);
      }
    }
  }
  await save(name, archive);
  await save(name + '.sha256', Buffer.from(`${checksum}  ${name}\n`));
  console.log(`Source archive: release/${name}\nSHA-256: ${checksum}`);
}

if (issues.length) {
  for (const message of issues) console.error(message);
  process.exitCode = 1;
} else {
  console.log(`Repository privacy check passed: ${approved.size} approved files; ${registry.length} isolated tool(s), no duplicate default ports.`);
  if (release) await saveArchive();
}
