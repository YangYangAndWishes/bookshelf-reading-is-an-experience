import { readFile, readdir, mkdir, copyFile, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { constants } from 'node:fs';

const inside=(root,path)=>{const rel=relative(root,path);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+(process.platform==='win32'?'\\':'/')));};
export async function toolkitFiles(source){
  source=resolve(source);
  const manifest=JSON.parse(await readFile(join(source,'distribution.json'),'utf8'));
  if(manifest.version!==1||!Array.isArray(manifest.entries))throw new Error('主题制作工具包分发清单无效');
  const files=new Set();
  async function visit(path){
    if(!inside(source,path)||path===source)throw new Error('主题工具包路径超出目录');
    const {lstat}=await import('node:fs/promises'),entry=await lstat(path);
    if(entry.isSymbolicLink())throw new Error('主题制作工具包中不允许符号链接');
    if(entry.isDirectory())for(const child of await readdir(path))await visit(join(path,child));
    else if(entry.isFile())files.add(relative(source,path));
    else throw new Error('主题制作工具包包含不支持的文件');
  }
  for(const entry of manifest.entries){if(typeof entry!=='string')throw new Error('主题工具包文件列表无效');await visit(resolve(source,entry));}
  return [...files].sort();
}

export async function exportThemeMaker({source,destination,command}){
  source=resolve(source);destination=resolve(destination);
  let files;
  try{files=await toolkitFiles(source);}catch(error){throw new Error(`无法读取主题制作工具包，请检查 ${source}：${error.message}`);}
  await mkdir(destination,{recursive:true});
  let target;
  for(let suffix=1;!target;suffix++){
    const path=join(destination,suffix===1?'theme_maker':`theme_maker-${suffix}`);
    try{await mkdir(path);target=path;}catch(error){if(error.code!=='EEXIST')throw error;}
  }
  try{
    for(const file of files){const out=join(target,file);await mkdir(dirname(out),{recursive:true});await copyFile(join(source,file),out,constants.COPYFILE_EXCL);}
    if(!command||typeof command.executable!=='string'||!Array.isArray(command.args))throw new Error('App 启动信息无效');
    const {writeFile}=await import('node:fs/promises');
    await writeFile(join(target,'app-command.json'),JSON.stringify({...command,commandApiVersion:1},null,2)+'\n',{flag:'wx'});
    return {passed:true,directory:target,files:files.length+1};
  }catch(error){
    if(target!==destination&&inside(destination,target))await rm(target,{recursive:true,force:true});
    throw error;
  }
}
