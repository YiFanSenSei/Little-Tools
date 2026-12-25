import { lstat, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { audit, root } from './privacy-check.mjs';
import { zip } from './zip.mjs';
const {files,issues,entries}=await audit({collect:true});
if(issues.length) { console.error('Release blocked. Run npm run privacy:check and resolve the findings.'); process.exitCode=1; }
else {
  const {version}=JSON.parse(entries.find(entry=>entry.name==='package.json').data);
  if(!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version))throw new Error('Invalid version');
  const output=path.join(root,'release',`github-radar-${version}-${Date.now()}`);
  await mkdir(path.dirname(output),{recursive:true});
  if ((await lstat(path.dirname(output))).isSymbolicLink()) throw new Error('Unexpected release directory');
  // Never reuse an old output folder, which might contain unreviewed files.
  await mkdir(output);
  const contents=[];
  for(const {name,data} of entries){
    const target=path.join(output,'github-radar',name);
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,data);
    contents.push({name:`github-radar/${name}`,data});
  }
  const archive=`github-radar-${version}.zip`;
  const bytes=zip(contents);
  await writeFile(path.join(output,archive),bytes);
  await writeFile(path.join(output,'SHA256SUMS'),`${createHash('sha256').update(bytes).digest('hex')}  ${archive}\n`);
  console.log(`Clean source and ZIP created: ${path.relative(root,output)}\n${files.length} allowlisted files; no Git history, runtime data, .env or screenshots.`);
}
