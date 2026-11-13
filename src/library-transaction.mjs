import {join,resolve,dirname} from 'node:path';
import {readFile,mkdir,rm,rmdir} from 'node:fs/promises';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import {writeAtomic} from './atomic-file.mjs';
import {fileTransactionScope,libraryRelative} from './file-transaction-context.mjs';

const journalName='.bookshelf-transaction';
const recoveryTasks=new Map();
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function absentOrRead(file) {
  try{return await readFile(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}
}
function validManifest(manifest,root) {
  if(manifest?.version!==1||!['prepared','committed'].includes(manifest.state)||!Array.isArray(manifest.files))throw Error('书库事务记录损坏，已保留原文件');
  const paths=new Set();
  for(const entry of manifest.files) {
    if(typeof entry.path!=='string'||libraryRelative(root,join(root,entry.path))!==entry.path||typeof entry.existed!=='boolean'||typeof entry.removed!=='boolean'||paths.has(entry.path))throw Error('书库事务路径无效，已停止恢复');
    if(entry.existed&&!/^[a-f0-9]{64}$/.test(entry.beforeHash))throw Error('书库事务备份摘要无效，已停止恢复');
    paths.add(entry.path);
  }
}
async function undo(root,dir,manifest,io) {
  // Load and validate all backups before changing any target during recovery.
  const backups=await Promise.all(manifest.files.map((entry,i)=>entry.existed?io.read(join(dir,`${i}.before`)):null));
  backups.forEach((bytes,i)=>{if(bytes!==null&&digest(bytes)!==manifest.files[i].beforeHash)throw Error('书库事务备份校验失败，已保留原文件');});
  for(let i=0;i<manifest.files.length;i++) {
    const target=join(root,manifest.files[i].path),bytes=backups[i];
    if(bytes===null)await io.remove(target,{force:true});else await io.write(target,bytes);
  }
  // A new theme directory can have been created by the interrupted file
  // replacements. Remove it only when empty; never recursively remove assets.
  const themeDirs=new Set(manifest.files.filter(entry=>!entry.existed&&entry.path.startsWith('themes/theme-')).map(entry=>dirname(join(root,entry.path))));
  for(const directory of themeDirs)try{await rmdir(directory);}catch(error){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))throw error;}
}
const disk={read:readFile,write:writeAtomic,remove:rm,mkdir};
async function finishCommitted(root,manifest,io) {
  for(const entry of manifest.files)if(entry.removed&&/^themes\/theme-[a-f0-9-]{36}\/theme\.json$/.test(entry.path))await io.remove(dirname(join(root,entry.path)),{recursive:true,force:true});
}
export async function recoverLibraryTransaction(root,{io=disk}={}) {
  root=resolve(root);const dir=join(root,journalName),raw=await absentOrRead(join(dir,'manifest.json'));
  if(raw===null) {
    // No target is touched before the manifest is durable. Abandoned preparation
    // files can be removed; never guess through a malformed manifest.
    await io.remove(dir,{recursive:true,force:true});return;
  }
  let manifest;try{manifest=JSON.parse(raw);}catch{throw Error('书库事务记录无法读取，已保留以便恢复');}
  validManifest(manifest,root);
  if(manifest.state==='prepared')await undo(root,dir,manifest,io);
  else await finishCommitted(root,manifest,io);
  await io.remove(dir,{recursive:true,force:true});
}
export function ensureLibraryRecovered(root) {
  root=resolve(root);
  if(!recoveryTasks.has(root))recoveryTasks.set(root,recoverLibraryTransaction(root));
  return recoveryTasks.get(root);
}
export async function commitLibraryFiles(root,files,{io=disk}={}) {
  if(!files.size)return;
  const dir=join(root,journalName),manifest={version:1,state:'prepared',files:[]};
  let prepared=false,committed=false;
  try {
    await io.mkdir(dir,{recursive:true});
    let index=0;
    for(const [file,entry]of files) {
      const path=libraryRelative(root,file);if(!path)throw Error('书库事务包含无效路径');
      const before=await absentOrRead(file);
      if(before!==null&&entry.options.validateExisting)entry.options.validateExisting(before.toString('utf8'));
      if(before!==null)await io.write(join(dir,`${index}.before`),before);
      if(entry.bytes!==null)await io.write(join(dir,`${index}.after`),entry.bytes);
      manifest.files.push({path,existed:before!==null,removed:entry.bytes===null,...(before!==null?{beforeHash:digest(before)}:{})});index++;
    }
    await io.write(join(dir,'manifest.json'),JSON.stringify(manifest));prepared=true;
    index=0;
    for(const [file,entry]of files) {
      if(entry.bytes===null)await io.remove(file,{force:true});
      else await io.write(file,await io.read(join(dir,`${index}.after`)));
      index++;
    }
    await io.write(join(dir,'manifest.json'),JSON.stringify({...manifest,state:'committed'}));committed=true;
  }catch(error) {
    // An atomic writer can report a late cleanup error after replacing the
    // decision file. A durable committed decision is authoritative.
    if(prepared)try{
      const decision=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
      if(decision.state==='committed'&&JSON.stringify(decision.files)===JSON.stringify(manifest.files)){committed=true;return;}
    }catch{/* No committed decision: use the prepared journal to undo. */}
    if(prepared) {
      try{await undo(root,dir,manifest,io);}
      catch(recoveryError){throw Object.assign(new AggregateError([error,recoveryError],'保存失败，自动回退未完成；已保留事务记录，重启后将继续恢复'),{recoveryRequired:true});}
    }
    await io.remove(dir,{recursive:true,force:true}).catch(()=>{});throw error;
  }finally {
    // Cleanup is not a failed business operation once the commit decision is
    // durable. Startup can safely finish removing a committed journal.
    if(committed)try{await finishCommitted(root,manifest,io);await io.remove(dir,{recursive:true,force:true});}catch{recoveryTasks.delete(resolve(root));}
  }
}

export function createLibraryTransactions({root,capture,install,onEffectError=console.error,commit=commitLibraryFiles,recover=ensureLibraryRecovered}) {
  const scope=new AsyncLocalStorage();let tail=Promise.resolve(),blocked,committedState;
  function run(action) {
    if(scope.getStore()?.active)return action();
    const task=tail.then(async()=>{
      if(blocked)throw blocked;
      const directory=root();await recover(directory);
      const original=capture(),draft=structuredClone(original),files=new Map(),effects=[],rollbacks=[],token={active:true},fileScope={root:directory,files,effects,rollbacks,active:true};
      committedState=original;
      install(draft);
      try {
        let result;
        try{result=await scope.run(token,()=>fileTransactionScope.run(fileScope,action));}
        finally{token.active=false;fileScope.active=false;}
        await commit(directory,files);
        committedState=undefined;
        for(const effect of effects)try{await effect();}catch(error){onEffectError(error);}
        return result;
      }catch(error){install(original);committedState=undefined;for(const rollback of rollbacks)try{await rollback();}catch(cleanupError){onEffectError(cleanupError);}if(error.recoveryRequired)blocked=error;throw error;}
    });
    tail=task.catch(()=>{});return task;
  }
  return {run,read(action){
    if(scope.getStore()?.active)return action();
    const task=tail.then(async()=>{if(blocked)throw blocked;await recover(root());return action();});tail=task.catch(()=>{});return task;
  },get state(){return !scope.getStore()?.active&&committedState||capture();},get tail(){return tail;}};
}
