// Read-only diagnosis: the real startup flow runs against a disposable data copy.
// All variants change only the generated diagnostic copy, never production files.
import {readFile,writeFile,mkdir,readdir,cp,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';

const root=fileURLToPath(new URL('..',import.meta.url));
const variant=process.argv[2]||'current';
if(!['current','simple','current-unthrottled','current-bitmap','current-warm'].includes(variant))throw Error('Unknown diagnostic variant');
const source=join(process.env.APPDATA,'bookshelf');
const artifacts=join(root,'.smoke-artifacts');await mkdir(artifacts,{recursive:true});
const work=await mkdtemp(join(artifacts,'startup-profile-')),data=join(work,'data');
const removeWorkPath=async target=>{
  const rel=relative(work,resolve(target));if(!rel||isAbsolute(rel)||rel==='..'||rel.startsWith('..\\')||rel.startsWith('../'))throw Error('Refusing cleanup outside the diagnostic workspace');
  await rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:200});
};
await mkdir(data);await mkdir(join(data,'themes'));
for(const name of ['bookshelf-folders.json','bookshelf-shelf.json','bookshelf-settings.json','bookshelf-layers','spine']){
  try{await cp(join(source,name),join(data,name),{recursive:true})}catch(error){if(error.code!=='ENOENT')throw error}
}
await mkdir(join(data,'reader'));
try{await cp(join(source,'reader/feature.json'),join(data,'reader/feature.json'))}catch(error){if(error.code!=='ENOENT')throw error}
const prefs=JSON.parse(await readFile(join(source,'themes/preferences.json'),'utf8'));
for(const entry of await readdir(join(source,'themes'),{withFileTypes:true})){
  if(!entry.isDirectory()||!/^theme-[a-f0-9-]{36}$/.test(entry.name))continue;
  const dir=join(data,'themes',entry.name);await mkdir(dir);
  if(entry.name===prefs.activeId)await cp(join(source,'themes',entry.name),dir,{recursive:true});
  else await cp(join(source,'themes',entry.name,'theme.json'),join(dir,'theme.json'));
}
await writeFile(join(data,'themes/preferences.json'),JSON.stringify({...prefs,...(variant==='simple'?{activeId:'simple'}:{})}));
if(prefs.activeId!=='simple')await removeWorkPath(join(data,'themes',prefs.activeId,'.cache'));
if(variant==='current-warm'){
  const {ThemeStore}=await import('../src/themes.mjs');
  await new ThemeStore(join(data,'themes'),{assetURLs:true}).view(prefs.activeId);
}
const absoluteImports=(text,file)=>text.replace(/from (['"])(\.{1,2}\/[^'"]+)\1/g,(_,quote,specifier)=>`from ${quote}${pathToFileURL(resolve(dirname(file),specifier)).href}${quote}`);
const mainFile=join(root,'src/main.mjs'),appFile=join(root,'renderer/js/app.js');
let assets=absoluteImports(await readFile(join(root,'renderer/js/startup-assets.mjs'),'utf8'),join(root,'renderer/js/startup-assets.mjs'));
assets=assets.replace('const pending=[...urls];',`const pending=[...urls];window.__startupAssetDetails={count:pending.length,images:[]};`);
if(assets.includes('await image.decode()')){
  assets=assets.replace('image.src=url;',`image.src=url;const started=performance.now(),detail={url:url.startsWith('data:')?'file-spine/data-url':url,started};window.__startupAssetDetails.images.push(detail);image.onload=()=>{detail.loadMs=performance.now()-started};`);
  assets=assets.replace('await image.decode()',`await image.decode();detail.decodeMs=performance.now()-started;detail.width=image.naturalWidth;detail.height=image.naturalHeight`);
}else{
  assets=assets.replace('bitmaps.set(image,await createImageBitmap(image));',`const started=performance.now();bitmaps.set(image,await createImageBitmap(image));window.__startupAssetDetails.images.push({url:url.startsWith('data:')?'file-spine/data-url':url,decodeMs:performance.now()-started,width:image.naturalWidth,height:image.naturalHeight});`);
}
if(variant==='current-bitmap')assets=assets.replace('await image.decode()',`await new Promise((resolve,reject)=>{if(image.complete&&image.naturalWidth)return resolve();image.addEventListener('load',resolve,{once:true});image.addEventListener('error',reject,{once:true})});const bitmap=await createImageBitmap(image);bitmap.close()`);
await writeFile(join(work,'startup-assets.mjs'),assets);
let renderer=absoluteImports(await readFile(appFile,'utf8'),appFile).replace(pathToFileURL(join(root,'renderer/js/startup-assets.mjs')).href,pathToFileURL(join(work,'startup-assets.mjs')).href);
renderer=`
const __timings=[];window.__startupTimings=__timings;
const __longTasks=[];window.__startupLongTasks=__longTasks;
new PerformanceObserver(list=>{for(const e of list.getEntries())__longTasks.push({start:e.startTime,duration:e.duration})}).observe({type:'longtask',buffered:true});
const __measure=(name,fn)=>{const start=performance.now();try{return fn()}finally{__timings.push({name,start,ms:performance.now()-start})}};
const __measureAsync=async(name,fn)=>{const start=performance.now();try{return await fn()}finally{__timings.push({name,start,ms:performance.now()-start})}};
__timings.push({name:'app-module-start',start:performance.now(),ms:0});
`+renderer;
renderer=renderer.replace('const startupReady=initialize().catch',`const __paintShelf=paintShelf;paintShelf=(...args)=>__measure('paintShelf',()=>__paintShelf(...args));
  const __renderShelf=renderShelf;renderShelf=(...args)=>__measure('renderShelf',()=>__renderShelf(...args));
  const startupReady=__measureAsync('initialize',()=>initialize()).catch`);
renderer=renderer.replace('api.themeState(),api.getSettings(),api.restore(),api.readerState&&!previewMode?api.readerState():null,',
  `__measureAsync('IPC/theme',()=>api.themeState()),__measureAsync('IPC/settings',()=>api.getSettings()),__measureAsync('IPC/shelf',()=>api.restore()),api.readerState&&!previewMode?__measureAsync('IPC/reader',()=>api.readerState()):null,`);
renderer=renderer.replaceAll('await themeEditor.reload(state)','await __measureAsync(\'themeEditor.reload\',()=>themeEditor.reload(state))');
renderer=renderer.replaceAll('await prepareFirstFrame(activeTheme)',"await __measureAsync('prepareFirstFrame',()=>prepareFirstFrame(activeTheme))");
await writeFile(join(work,'renderer.mjs'),renderer);
let html=await readFile(join(root,'renderer/index.html'),'utf8');
html=html.replace(/(src|href)="(\.\/[^\"]+)"/g,(_,attribute,path)=>`${attribute}="${pathToFileURL(resolve(root,'renderer',path)).href}"`);
html=html.replace(pathToFileURL(appFile).href,pathToFileURL(join(work,'renderer.mjs')).href);
await writeFile(join(work,'index.html'),html);

let main=absoluteImports((await readFile(mainFile,'utf8')).replaceAll('\r\n','\n'),mainFile);
if(variant==='current-unthrottled')main=main.replace("backgroundThrottling: !isSmokeRun || process.argv.includes('--startup-only') || process.argv.includes('--edge-only')",'backgroundThrottling:false');
main=main.replace('const __dirname = dirname(fileURLToPath(import.meta.url));',`const __dirname=${JSON.stringify(join(root,'src'))};`);
main=main.replace('let themeStore;',`
const __profileStart=process.uptime()*1000,__rows=[{name:'main-imports-complete',start:__profileStart,ms:0}];
const __profile=async(name,fn)=>{const start=process.uptime()*1000;try{return await fn()}finally{__rows.push({name,start,ms:process.uptime()*1000-start})}};
app.setPath('userData',${JSON.stringify(data)});app.setPath('sessionData',${JSON.stringify(join(work,'session'))});
app.getAppPath=()=>${JSON.stringify(root)};
let __finished=false;
async function __finish(reason){
  if(__finished)return;__finished=true;
  let renderer=null,cpu=null;
  try{renderer=await Promise.race([mainWindow.webContents.executeJavaScript('({timings:window.__startupTimings,assets:window.__startupAssetDetails,longTasks:window.__startupLongTasks,navigation:performance.getEntriesByType("navigation").map(e=>e.toJSON()),resources:performance.getEntriesByType("resource").map(e=>({name:e.name,duration:e.duration,start:e.startTime,bytes:e.decodedBodySize})),elements:document.querySelectorAll("*").length,theme:window.__bookshelfDev?.getTheme().theme.name})'),new Promise(resolve=>setTimeout(()=>resolve({timedOut:true}),1500))])}catch(error){renderer={error:error.message}}
  try{cpu=(await mainWindow.webContents.debugger.sendCommand('Profiler.stop')).profile}catch{}
  const report={variant:${JSON.stringify(variant)},reason,elapsed:process.uptime()*1000,main:__rows,renderer};
  await writeFile(${JSON.stringify(join(work,'report.json'))},JSON.stringify(report,null,2));
  if(cpu)await writeFile(${JSON.stringify(join(work,'renderer.cpuprofile'))},JSON.stringify(cpu));
  if(mainWindow?.isVisible())await writeFile(${JSON.stringify(join(work,'first-screen.png'))},(await mainWindow.webContents.capturePage()).toPNG());
  const aggregate={};for(const row of __rows){const group=aggregate[row.name]||={count:0,ms:0,max:0};group.count++;group.ms+=row.ms;group.max=Math.max(group.max,row.ms)}
  console.log('STARTUP_PROFILE',JSON.stringify({variant:report.variant,elapsed:report.elapsed,main:report.main.filter(row=>!row.name.startsWith('theme/')),aggregate,renderer:renderer&&{timings:renderer.timings,assetCount:renderer.assets?.count,longTasks:renderer.longTasks,elements:renderer.elements,theme:renderer.theme}}));
  await flushFileWrites();app.exit(reason==='timeout'?1:0);
}
setTimeout(()=>__finish('timeout'),45000);
let themeStore;`);
main=main.replace('const window=mainWindow;',`const window=mainWindow;
  __rows.push({name:'window-created',start:process.uptime()*1000,ms:0});
  window.webContents.debugger.attach('1.3');
  window.webContents.debugger.sendCommand('Profiler.enable').then(()=>window.webContents.debugger.sendCommand('Profiler.start')).catch(()=>{});
  for(const name of ['dom-ready','did-finish-load'])window.webContents.once(name,()=>__rows.push({name,start:process.uptime()*1000,ms:0}));
  window.once('ready-to-show',()=>__rows.push({name:'native-ready',start:process.uptime()*1000,ms:0}));
  window.once('show',()=>{__rows.push({name:'window-shown',start:process.uptime()*1000,ms:0});setTimeout(()=>__finish('shown'),4500)});`);
main=main.replace("window.loadFile(join(__dirname, '..', 'renderer', 'index.html'))",`window.loadFile(${JSON.stringify(join(work,'index.html'))})`);
main=main.replace('const layerFiles = await loadLayers();',"const layerFiles=await __profile('read-layer-files',()=>loadLayers());");
main=main.replace('for (const l of layers) await saveLayer(l);',"await __profile('rewrite-all-layer-files',async()=>{for(const l of layers)await saveLayer(l)});");
main=main.replace('if(isThemeMakerCli){\n  (async()=>{',`
for(const name of ['state','view','loadAsset']){
  const original=ThemeStore.prototype[name];ThemeStore.prototype[name]=function(...args){return __profile('theme/'+name+(name==='loadAsset'&&args[2]?'/cross':''),()=>original.apply(this,args))};
}
const __originalRestore=restoreShelf;restoreShelf=(...args)=>__profile('restoreShelf',()=>__originalRestore(...args));
const __originalSync=syncAllFolders;syncAllFolders=(...args)=>__profile('syncAllFolders',()=>__originalSync(...args));
const __originalFlow=reflowAll;reflowAll=(...args)=>__profile('reflowAll',()=>__originalFlow(...args));
const __originalPersist=persistShelf;persistShelf=(...args)=>__profile('persistShelf',()=>__originalPersist(...args));
const __originalBackfill=backfillPageCounts;backfillPageCounts=(...args)=>__profile('backfillPageCounts',()=>__originalBackfill(...args));
const __originalSpines=resolveBookSpines;resolveBookSpines=(...args)=>__profile('resolveBookSpines',()=>__originalSpines(...args));
if(isThemeMakerCli){
  (async()=>{`);
await writeFile(join(work,'main.mjs'),main);
const electron=createRequire(import.meta.url)('electron'),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
console.log('PROFILE_DIRECTORY',work);
const child=spawn(electron,[join(work,'main.mjs')],{cwd:root,env,windowsHide:true,stdio:'inherit'});
const timer=setTimeout(()=>child.kill(),55000);
try{process.exitCode=await new Promise((resolve,reject)=>{child.once('close',code=>resolve(code??1));child.once('error',reject)})}
finally{clearTimeout(timer);await removeWorkPath(data);await removeWorkPath(join(work,'session'))}
