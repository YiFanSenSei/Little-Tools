import { readFile, lstat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const root = fileURLToPath(new URL('../', import.meta.url));
const privateFolder = /^(?:data|release|node_modules|screenshots|captures|pet-skins|translation-v1|ocr-transient|\.git|\.codex|\.agents|\.aws|\.runtime|dist|dist-electron|build-output)$/i;
const privateName = /^(?:preview\.png|history\.json|favorites\.json|settings\.json|(?:guides|ignored|tracking|reading|evidence|clips|shortcuts|rules|last-plan|vault|pet-bridge|assistant-tools|capture-groups|focus-clock|search-text|metadata-cache|api-limit|latest|degraded|hotkey-config|index(?:\.backup)?)\.jsonl?|schedule-state\.json|windows-task\.json|clipboard-history\.json|pet-config\.json|report-\d+-\d+\.json)$|\.(?:log|pem|key|p12|pfx|zip|tgz|lnk|exe|asar|tmp|part|partial)$/i;

// Check names as both Windows and POSIX paths so a package produced on one
// platform cannot become ambiguous when extracted on the other.
export function forbidden(name) {
  if (typeof name !== 'string' || !name || /[\\:<>"|?*\x00-\x1f]/.test(name) || name.includes('..')) return true;
  const parts = name.split('/');
  return parts.some((part, index) =>
    !part || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) ||
    privateFolder.test(part) || privateName.test(part) ||
    (/^\.env(?:\.|$)/i.test(part) && !(part === '.env.example' && index === parts.length - 1))
  );
}

export function findings(text) {
  const rules = [
    ['credential', /\b(?:gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|sk-[a-zA-Z0-9_-]{20,})\b/],
    ['private-key', /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/],
    ['personal-path', /(?:[a-z]:[\\/]+Users[\\/]+[^\s<>"'`]+|\/(?:home|Users)\/[a-z0-9_.-]+\/)/i],
    ['absolute-windows-path', /\b[a-z]:\\[^\s<>"'`]+/i],
    ['configured-token', /^[ \t]*(?:export\s+)?(?:GITHUB_TOKEN|GH_TOKEN|RADAR_MODEL_KEY|OPENAI_API_KEY)[ \t]*=[ \t]*[^\s#]+/i],
    ['proxy-credentials', /\bhttps?:\/\/[^\s/@:'"`<>]+:[^\s/@'"`<>]+@/i]
  ];
  const lines = text.split(/\r?\n/);
  return rules.flatMap(([code, re]) => lines.flatMap((line, i) => re.test(line) ? [{ code, line: i + 1 }] : []));
}

export async function sourceBytes(directory, name) {
  if (forbidden(name)) throw new Error('unsafe-release-path');
  const parts = name.split('/');
  let current = directory;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error('symbolic-link');
    if (index < parts.length - 1 ? !info.isDirectory() : !info.isFile()) throw new Error('not-a-file');
  }
  return readFile(current);
}

export async function gitFiles(directory) {
  const git = await lstat(path.join(directory, '.git')).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!git) return null;
  // Include tracked files even when an ignore rule was added later.
  const names = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: directory, encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean);
  return new Set(names);
}

export async function gitExtras(directory, approved) {
  const names = await gitFiles(directory);
  return names && [...names].filter(name => !approved.has(name));
}

export async function audit({ git = true, collect = false } = {}) {
  const files = JSON.parse(await sourceBytes(root, 'release-files.json'));
  const issues = [], entries = [];
  if (!Array.isArray(files) || !files.includes('package.json') || !files.includes('release-files.json') ||
      !files.every(name => typeof name === 'string') || new Set(files.map(name => name.toLowerCase())).size !== files.length) {
    throw new Error('Invalid release file list');
  }
  for (const name of files) {
    try {
      const data = await sourceBytes(root, name);
      if (data.includes(0)) throw new Error('unexpected-binary');
      issues.push(...findings(data.toString('utf8')).map(f => ({ file: name, ...f })));
      if (collect) entries.push({ name, data });
    } catch (error) {
      issues.push({ file: name, code: error.code || error.message });
    }
  }
  if (git) {
    for (const name of await gitExtras(root, new Set(files)) || []) {
      issues.push({ file: name, code: forbidden(name) ? 'private-file-in-git' : 'file-not-reviewed' });
    }
  }
  return { files, issues, entries };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { files, issues } = await audit();
  if (issues.length) {
    for (const issue of issues) console.error(`${issue.file}${issue.line ? ':' + issue.line : ''}: ${issue.code}`);
    process.exitCode = 1;
  } else console.log(`Privacy check passed: ${files.length} reviewed source files. Local data, screenshots and credentials are excluded. Manual review is still required.`);
}
