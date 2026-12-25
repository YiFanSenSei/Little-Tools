import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import path from 'node:path';

const execute=promisify(execFile);
export const project='https://github.com/YiFanSenSei/Little-Tools';
const recognized=/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)YiFanSenSei\/Little-Tools(?:\.git)?\/?$/i;
const revision=/^[0-9a-f]{40,64}$/;

async function command(root,args) {
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'};
  const {stdout}=await execute('git',args,{cwd:root,env,timeout:60000,windowsHide:true,maxBuffer:2*1024**2});
  return stdout.trim();
}

export async function repoStatus(root,git=command) {
  if(!existsSync(path.join(root,'.git')))return {mode:'archive',message:'源码包安装。请下载新版并解压到新目录，保留原数据。'};
  try{
    const run=(...args)=>git(root,args);
    const [branch,remote,head,dirty]=await Promise.all([run('branch','--show-current'),
      run('remote','get-url','origin'),run('rev-parse','HEAD'),run('status','--porcelain','--untracked-files=normal')]);
    if(!recognized.test(remote)||branch!=='main'||!revision.test(head))return {mode:'custom',message:'当前分支或远程仓库由你自行维护，请在 Git 中更新。'};
    if(dirty)return {mode:'dirty',message:'检测到未提交改动，已停用一键更新。请保留本地修改。',head:head.slice(0,9)};
    return {mode:'clean',head:head.slice(0,9),message:'工作区干净，可以检查更新。'};
  }catch{return {mode:'unavailable',message:'无法核对本地 Git 状态，请检查 Git 和仓库访问权限。'};}
}

export async function checkUpdate(root,git=command) {
  const status=await repoStatus(root,git);
  if(status.mode!=='clean') return status;
  const run=(...args)=>git(root,args);
  try {
    await run('fetch','--no-tags','--no-recurse-submodules','origin','refs/heads/main');
    const target=await run('rev-parse','FETCH_HEAD');
    const head=await run('rev-parse','HEAD');
    if(!revision.test(target)||!revision.test(head))throw new Error();
    if(target===head)return {...status,message:'已经是最新版本。'};
    try {await run('merge-base','--is-ancestor',head,target);}
    catch {return {...status,mode:'diverged',message:'本地包含远程没有的提交，已停止自动更新。'};}
    return {...status,target,base:head,message:'可更新到 '+target.slice(0,9)+'。请先备份数据并退出正在运行的工具。'};
  }catch{throw new Error('无法检查远程版本，请检查 GitHub 连接和本机 Git 配置。');}
}

export async function applyUpdate(root,checked,git=command) {
  const status=await repoStatus(root,git);
  if(status.mode!=='clean'||!revision.test(checked?.target)||!revision.test(checked?.base))throw new Error('请先在干净的 main 分支上检查更新。');
  const run=(...args)=>git(root,args);
  if(checked.base!==await run('rev-parse','HEAD')||checked.target!==await run('rev-parse','FETCH_HEAD'))throw new Error('仓库已变化，请重新检查更新。');
  try{
    await run('merge-base','--is-ancestor',checked.base,checked.target);
    await run('merge','--ff-only','--no-overwrite-ignore',checked.target);
    if(await run('rev-parse','HEAD')!==checked.target)throw new Error();
    return {mode:'updated',head:checked.target.slice(0,9),message:'源码更新完成。请重启工具箱，桌面助手下次启动时会检查并重建。'};
  }catch{throw new Error('无法安全快进，请检查本地改动并手动处理。');}
}
