import { readFile, stat, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const readJSON=async file=>JSON.parse(await readFile(file,'utf8'));
async function available(path){try{await access(path);return true;}catch{return false;}}
async function commandFor(path){
  path=resolve(path);
  if((await stat(path)).isDirectory()){
    const pkg=await readJSON(join(path,'package.json'));
    if(pkg.name!=='bookshelf')throw new Error('指定目录不是 Bookshelf 应用源码目录');
    return {executable:createRequire(join(path,'package.json'))('electron'),args:[path]};
  }
  return {executable:path,args:[]};
}
async function locate(explicit){
  if(explicit||process.env.BOOKSHELF_APP)return commandFor(explicit||process.env.BOOKSHELF_APP);
  const locator=join(root,'app-command.json');
  if(await available(locator)){
    const value=await readJSON(locator);
    if(typeof value.executable==='string'&&Array.isArray(value.args)&&value.args.every(arg=>typeof arg==='string')&&await available(value.executable))return value;
  }
  const nearby=process.platform==='darwin'?join(root,'../../MacOS/Bookshelf'):join(root,'../../Bookshelf.exe');
  if(await available(nearby))return commandFor(nearby);
  const project=resolve(root,'..');
  if(await available(join(project,'src','main.mjs')))return commandFor(project);
  throw new Error('未找到配套 App。请从 App 的“文件 → 使用AI制作主题包”重新导出，或使用 --app 指定 App 可执行文件。');
}
async function invoke(command,args){
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve,reject)=>{
    const child=spawn(command.executable,[...command.args,'--theme-maker',...args],{env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
    let output='',error='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);
    child.once('error',reject);child.once('close',code=>{
      if(code!==0){reject(new Error(error.trim()||output.trim()||`App 命令失败（${code}）`));return;}
      try{resolve(JSON.parse(output.trim()));}catch{reject(new Error('App 未返回有效的主题工具结果：'+output.slice(0,300)));}
    });
  });
}
export async function runApplication(action,args=[],options={}){
  const command=await locate(options.app),expected=await readJSON(join(root,'compatibility.json'));
  const info=await invoke(command,['info']);
  if(info.commandApiVersion!==expected.commandApiVersion||info.themeFormatVersion!==expected.themeFormatVersion||info.authoringVersion!==expected.authoringVersion||info.toolkitVersion!==expected.toolkitVersion)throw new Error('工具包与 App 制作工具版本、命令接口或主题格式不兼容，请从当前 App 重新导出工具包。');
  const fingerprint=createHash('sha256').update(JSON.stringify(expected.runtime.files)).digest('hex');
  if(info.runtimeFingerprint!==fingerprint)throw new Error('工具包与当前 App 的主题实现不匹配，请从当前 App 重新导出工具包。');
  const result=action==='info'?info:await invoke(command,[action,...args,...(options.report?['--report',resolve(options.report)]:[])]);
  console.log(JSON.stringify(result,null,2));return result;
}
