import {AsyncLocalStorage} from 'node:async_hooks';
import {readFile as diskReadFile,readdir as diskReaddir,stat as diskStat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute} from 'node:path';

export const fileTransactionScope=new AsyncLocalStorage();
export function libraryRelative(root,file) {
  const rel=relative(resolve(root),resolve(file)).replaceAll('\\','/');
  if(isAbsolute(rel)||rel.startsWith('../'))return null;
  return /^(?:\.smoke-store\/)?(?:bookshelf-(?:folders|shelf|settings)\.json|bookshelf-layers\/[^/]+\.json)$/.test(rel)||/^spine\/[^/]+$/.test(rel)||/^themes\/(?:preferences\.json|\.applied\/theme-[a-f0-9-]{36}\.json|\.recovery\/(?:theme|damaged|applied-theme)-[a-f0-9-]{36}\.json|theme-[a-f0-9-]{36}\/(?:theme\.json|[a-f0-9]{64}\.(?:png|ttf|otf|woff2)))$/.test(rel)?rel:null;
}
export function inLibraryTransaction(file) {
  const scope=fileTransactionScope.getStore();return !!(scope&&scope.active!==false&&libraryRelative(scope.root,file));
}
export function hasStagedFile(file) {
  const scope=fileTransactionScope.getStore();return !!(scope&&scope.active!==false&&scope.files.has(resolve(file)));
}
export function stageFileWrite(file,bytes,options={}) {
  const scope=fileTransactionScope.getStore();
  if(!scope||scope.active===false||!libraryRelative(scope.root,file))return false;
  scope.files.set(resolve(file),{bytes:Buffer.from(bytes),options});return true;
}
export async function readTransactional(file,options) {
  const scope=fileTransactionScope.getStore();
  const entry=scope?.active===false?null:scope?.files.get(resolve(file));
  if(!entry)return diskReadFile(file,options);
  if(entry.bytes===null)throw Object.assign(Error('File removed in transaction'),{code:'ENOENT'});
  const encoding=typeof options==='string'?options:options?.encoding;
  return encoding?entry.bytes.toString(encoding):Buffer.from(entry.bytes);
}
export async function readdirTransactional(directory,options) {
  const scope=fileTransactionScope.getStore();
  if(!scope||scope.active===false)return diskReaddir(directory,options);
  let entries;try{entries=await diskReaddir(directory,options);}catch(error){if(error.code!=='ENOENT')throw error;entries=[];}
  const typed=!!options?.withFileTypes,names=new Map(entries.map(entry=>[typed?entry.name:entry,entry]));
  const removedThemes=new Set();
  for(const [file,entry]of scope.files) {
    const rel=relative(resolve(directory),file).replaceAll('\\','/');
    if(!rel||isAbsolute(rel)||rel.startsWith('../'))continue;
    const [name,...rest]=rel.split('/');
    if(/^theme-[a-f0-9-]{36}$/.test(name)&&rest.length===1&&rest[0]==='theme.json'&&entry.bytes===null)removedThemes.add(name);
    if(!rest.length&&entry.bytes===null){names.delete(name);continue;}
    if(entry.bytes!==null&&!names.has(name))names.set(name,typed?{name,isFile:()=>!rest.length,isDirectory:()=>!!rest.length,isSymbolicLink:()=>false}:name);
  }
  for(const name of removedThemes)names.delete(name);
  return [...names.values()];
}
export async function statTransactional(file) {
  const scope=fileTransactionScope.getStore(),entry=scope?.active===false?null:scope?.files.get(resolve(file));
  if(!entry)return diskStat(file);
  if(entry.bytes===null)throw Object.assign(Error('File removed in transaction'),{code:'ENOENT'});
  entry.revision ||= createHash('sha256').update(entry.bytes).digest('hex');
  return {size:entry.bytes.length,revision:entry.revision,isFile:()=>true};
}
export function stageFileRemoval(file) {
  const scope=fileTransactionScope.getStore();
  if(!scope||scope.active===false||!libraryRelative(scope.root,file))return false;
  scope.files.set(resolve(file),{bytes:null,options:{}});return true;
}
export function afterLibraryCommit(action) {
  const scope=fileTransactionScope.getStore();
  if(scope&&scope.active!==false){scope.effects.push(action);return;}
  return action();
}
export function afterLibraryRollback(action) {
  const scope=fileTransactionScope.getStore();if(scope&&scope.active!==false)scope.rollbacks.push(action);
}
