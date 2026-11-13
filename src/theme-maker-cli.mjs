import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ThemeStore, normalizeThemeImage, THEME_RESOURCE_POLICY } from './themes.mjs';
import { useApplicationRuntime, parseArgs } from '../theme_maker/tools/lib/common.mjs';
import { buildTheme } from '../theme_maker/tools/build-theme.mjs';
import { validateTheme } from '../theme_maker/tools/validate-theme.mjs';
import { exportThemeMaker } from './theme-maker-kit.mjs';

const require=createRequire(import.meta.url),project=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export async function themeMakerInfo(){
  const compatibility=JSON.parse(await readFile(join(project,'theme_maker','compatibility.json'),'utf8'));
  const pkg=JSON.parse(await readFile(join(project,'package.json'),'utf8'));
  const canvas=require('@napi-rs/canvas');
  await canvas.loadImage(canvas.createCanvas(2,2).toBuffer('image/png'));require('adm-zip');
  const files=[];
  for(const record of compatibility.runtime.files){
    const file=resolve(project,record.path);
    if(!file.startsWith(project+'\\')&&!file.startsWith(project+'/'))throw new Error('主题兼容清单路径无效');
    files.push({path:record.path,sha256:createHash('sha256').update(await readFile(file)).digest('hex')});
  }
  return {passed:true,commandApiVersion:1,themeFormatVersion:1,authoringVersion:compatibility.authoringVersion,toolkitVersion:compatibility.toolkitVersion,application:pkg.name,applicationVersion:pkg.version,runtimeFingerprint:createHash('sha256').update(JSON.stringify(files)).digest('hex'),resourcePolicy:THEME_RESOURCE_POLICY,nativeImageLibrary:true,visualAcceptance:false};
}
export async function runThemeMakerCommand(argv,{source,command}){
  const [action,...rest]=argv;
  if(!action||action==='--help'||action==='-h')return {usage:'App --theme-maker info | build <source.json> <output.zip> [--report <report.json>] | validate <theme.zip> [--report <report.json>] | export <destination directory>',commandApiVersion:1};
  const args=parseArgs(rest,'主题工具命令参数无效');
  if(args.help)return runThemeMakerCommand(['--help'],{source,command});
  if(args.options.app||args.options.standalone)throw new Error('App 内置命令无需 --app 或 --standalone');
  if(action==='info'){
    if(args.positional.length||args.options.report)throw new Error('info 不接受其他参数');
    return themeMakerInfo();
  }
  if(action==='export'){
    if(args.positional.length!==1||args.options.report)throw new Error('用法：App --theme-maker export <destination directory>');
    return exportThemeMaker({source,destination:args.positional[0],command});
  }
  if(!['build','validate'].includes(action))throw new Error('未知主题工具命令：'+action);
  const info=await themeMakerInfo();
  useApplicationRuntime({ThemeStore,normalizeThemeImage,resourcePolicy:THEME_RESOURCE_POLICY,canvas:require('@napi-rs/canvas'),AdmZip:require('adm-zip'),compatibility:info});
  let result;
  if(action==='build'){
    if(args.positional.length!==2)throw new Error('用法：App --theme-maker build <source.json> <output.zip> [--report <report.json>]');
    result=await buildTheme(...args.positional,args.options.report);
  }else{
    if(args.positional.length!==1)throw new Error('用法：App --theme-maker validate <theme.zip> [--report <report.json>]');
    result=await validateTheme(args.positional[0],args.options.report);
  }
  return {...result,application:info};
}
