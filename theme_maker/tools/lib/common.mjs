import {readFile,writeFile,mkdir,mkdtemp,rm,access,constants} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
export const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
export const requireHere=createRequire(join(ROOT,'package.json'));
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export const ensure=(ok,message)=>{if(!ok)throw new Error(message)};
export const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export const inside=(root,path)=>{const r=relative(root,path);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('../')&&!r.startsWith('..\\'))};
export const readJSON=async file=>JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
let runtimePromise;
export function useApplicationRuntime(runtime){
  ensure(!runtimePromise,'运行环境已经初始化');
  runtimePromise=Promise.resolve(runtime);
}
export async function loadRuntime(){
  return runtimePromise??=(async()=>{
    ensure(Number(process.versions.node.split('.')[0])>=20,'需要 Node.js 20 或以上。');
    const compatibility=await readJSON(join(ROOT,'compatibility.json'));
    try { await access(join(ROOT,'tools/runtime',compatibility.runtime.entry)); }
    catch { throw Error('--standalone 仅供源码维护者测试；分发工具请调用配套 App，省略 --standalone 或使用 --app 指定 App，无需 npm ci。'); }
    for(const item of compatibility.runtime.files){const file=resolve(ROOT,'tools/runtime',item.path);ensure(inside(join(ROOT,'tools/runtime'),file),'Invalid runtime manifest path');ensure(hash(await readFile(file))===item.sha256,'运行模块与兼容清单不一致：'+item.path+'；请使用同一套工具文件。')}
    let canvas,AdmZip;
    try{canvas=requireHere('@napi-rs/canvas');AdmZip=requireHere('adm-zip')}catch(error){throw Error('缺少构建依赖或本机图像运行库不可用。请在 theme_maker 目录执行 npm ci，然后运行 node tools/check-environment.mjs。原始原因：'+error.message)}
    const {ThemeStore,normalizeThemeImage,THEME_RESOURCE_POLICY}=await import(pathToFileURL(join(ROOT,'tools/runtime',compatibility.runtime.entry)).href);
    return{ThemeStore,normalizeThemeImage,resourcePolicy:THEME_RESOURCE_POLICY,canvas,AdmZip,compatibility};
  })();
}
export async function withWorkspace(fn){
  const base=resolve(process.env.THEME_MAKER_TEMP||tmpdir());await mkdir(base,{recursive:true});const work=await mkdtemp(join(base,'bookshelf-theme-maker-'));
  ensure(inside(base,work)&&work!==base,'Invalid temporary workspace');
  try{return await fn(work)}finally{await rm(work,{recursive:true,force:true})}
}
export async function assertNew(file){try{await access(file,constants.F_OK)}catch(error){if(error.code==='ENOENT')return;throw error}throw Error('输出文件已存在，请使用新文件名：'+file)}
export async function writeNew(file,data){file=resolve(file);await mkdir(dirname(file),{recursive:true});await writeFile(file,data,{flag:'wx'})}
export async function writeReport(file,value){if(file)await writeNew(file,JSON.stringify(value,null,2)+'\n')}
export function parseArgs(args,usage){const positional=[],options={};for(let i=0;i<args.length;i++){if(args[i]==='--help'||args[i]==='-h')return{help:true};if(['--report','--app'].includes(args[i])){const key=args[i].slice(2);ensure(!options[key]&&args[i+1]&&!args[i+1].startsWith('--'),usage);options[key]=resolve(args[++i])}else if(args[i]==='--standalone')options.standalone=true;else{ensure(!args[i].startsWith('--'),'未知参数：'+args[i]+'\n'+usage);positional.push(args[i])}}return{positional,options}}
export function cli(main){main().catch(error=>{console.error('ERROR: '+error.message);process.exitCode=1})}
export function comparable(theme){const copy=structuredClone(theme);delete copy.id;delete copy.name;return copy}
