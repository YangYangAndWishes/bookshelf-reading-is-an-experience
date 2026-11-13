import * as fs from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const readyPattern=new RegExp(`^(\\d{16})-(${uuid})\\.ready$`);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const types={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp'};

// Reservations bind trusted host targets before image preparation. Only a
// complete, synced directory renamed to .ready is visible to the consumer.
export function createSpineInbox(directory,{io=fs,now=Date.now}={}){
  const root=resolve(directory),jobs=join(root,'jobs'),tickets=new Map();
  let initialized,order=0,draining;
  const initialize=()=>initialized??=(async()=>{
    await io.mkdir(jobs,{recursive:true});
    for(const name of await io.readdir(jobs)){const m=readyPattern.exec(name);if(m)order=Math.max(order,Number(m[1]));}
  })();
  function child(name){
    const file=resolve(jobs,name),rel=relative(jobs,file);
    if(!rel||isAbsolute(rel)||rel.startsWith('..')||rel.includes('/')||rel.includes('\\'))throw Error('收件任务路径无效');
    return file;
  }
  async function synced(file,bytes){const handle=await io.open(file,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
  async function reserve(bookId,owner){
    if(typeof bookId!=='string'||!bookId)throw Error('请先从目标书打开书脊编辑器');
    await initialize();const id=randomUUID();order=Math.max(now(),order+1);
    tickets.set(id,{id,order,bookId,owner,status:'reserved'});return id;
  }
  function cancel(id,owner){const task=tickets.get(id);if(task?.owner===owner&&task.status==='reserved')tickets.delete(id);}
  function release(owner){for(const [id,task]of tickets)cancel(id,owner);}
  async function publish(id,owner,bytes,mime){
    const task=tickets.get(id);if(!task||task.owner!==owner||task.status!=='reserved')throw Error('上传任务已失效，请重试');
    const ext=types[mime];if(!ext)throw Error('书架不支持此图片格式');
    task.status='writing';
    const name=`${String(task.order).padStart(16,'0')}-${id}.ready`,staging=child(`.pending-${id}`);
    const record={version:1,id,order:task.order,bookId:task.bookId,image:`image.${ext}`,mime,sha256:digest(bytes)};
    try{
      await io.mkdir(staging);await synced(join(staging,record.image),bytes);
      await synced(join(staging,'task.json'),JSON.stringify(record));
      await io.rename(staging,child(name));
      return {ok:true,taskId:id,bookId:task.bookId,filePath:join(child(name),record.image)};
    }finally{tickets.delete(id);} // incomplete directories stay recoverable
  }
  async function read(name){
    const match=readyPattern.exec(name);if(!match)throw Error('收件任务名称无效');
    const dir=child(name),info=await io.lstat(dir);
    if(!info.isDirectory()||info.isSymbolicLink()||resolve(await io.realpath(dir))!==dir)throw Error('收件任务目录无效');
    for(const file of ['task.json']){const s=await io.lstat(join(dir,file));if(!s.isFile()||s.isSymbolicLink())throw Error('收件任务描述无效');}
    const task=JSON.parse(await io.readFile(join(dir,'task.json'),'utf8'));
    if(task.version!==1||task.id!==match[2]||task.order!==Number(match[1])||typeof task.bookId!=='string'||!task.bookId||!types[task.mime]||task.image!==`image.${types[task.mime]}`||!/^[a-f0-9]{64}$/.test(task.sha256))throw Error('收件任务内容无效');
    const file=join(dir,task.image),stat=await io.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('收件图片无效');
    const bytes=await io.readFile(file);if(digest(bytes)!==task.sha256)throw Error('收件图片不完整');
    return {...task,name,bytes};
  }
  async function cleanup(task){
    if(!readyPattern.test(task.name))throw Error('收件任务名称无效');
    // Remove only these two known files, never recursively traverse a job.
    const dir=child(task.name);
    const stat=await io.lstat(dir);
    if(!stat.isDirectory()||stat.isSymbolicLink()||resolve(await io.realpath(dir))!==dir)throw Error('收件任务目录无效');
    await io.rm(join(dir,task.image),{force:true});await io.rm(join(dir,'task.json'),{force:true});await io.rmdir(dir);
  }
  async function retain(name){if(!readyPattern.test(name))throw Error('收件任务名称无效');await io.rename(child(name),child(name.replace(/\.ready$/,'.failed')));}
  function drain(consume,onError){
    if(draining)return draining;
    draining=(async()=>{
      await initialize();
      let barrier=Infinity;for(const task of tickets.values())barrier=Math.min(barrier,task.order);
      const names=(await io.readdir(jobs)).filter(name=>readyPattern.test(name)&&Number(name.slice(0,16))<barrier).sort();
      for(const name of names){
        try{await consume(name,()=>read(name));}
        catch(error){if(error.recoveryRequired)throw error;await retain(name);await onError(error,name);}
      }
    })().finally(()=>{draining=null;});return draining;
  }
  return {reserve,cancel,release,publish,read,cleanup,drain,root,jobs};
}

export function uploadReceipt(task){return JSON.stringify({version:1,id:task.id,bookId:task.bookId,sha256:task.sha256,name:task.name,image:task.image});}
