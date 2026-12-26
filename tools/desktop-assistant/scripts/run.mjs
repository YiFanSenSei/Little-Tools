import {prepare,ready,npm} from './setup.mjs';
const [command,...args]=process.argv.slice(2);
try{
  if(command==='ready'||command==='repair')await ready({repair:command==='repair'});
  else if(command==='setup')await prepare({install:!args.includes('--no-install')});
  else if(command==='interaction'||command==='ocr'){
    const {env}=await ready();
    await npm(['run','check:'+command],{env});
  }
  else if(['start','dev','build','pack','test'].includes(command)){
    const state=command==='start'?await ready():await prepare();
    await npm(['run',command,'--',...args],{env:{...state.env,CSC_IDENTITY_AUTO_DISCOVERY:'false'}});
  }else throw new Error('Unknown Desktop Assistant command');
}catch(error){
  const status=['ENOSPC','ENOENT','EPERM','EACCES','EBUSY'].includes(error.code) ? error.code : 'OTHER';
  if(process.connected && process.send) process.send({fault:status},()=>{});
  console.error(error.message);process.exitCode=1;
}
