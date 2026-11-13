// Run with Electron, passing a theme ZIP. All state stays inside an isolated workspace.
import {app,BrowserWindow,ipcMain,protocol} from 'electron';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import {ThemeStore} from '../src/themes.mjs';

const root=fileURLToPath(new URL('..',import.meta.url)),qa=join(root,'.smoke-artifacts','theme-profile');
mkdirSync(qa,{recursive:true});
app.setPath('userData',join(qa,'electron-user-data'));app.on('window-all-closed',()=>{});
protocol.registerSchemesAsPrivileged([{scheme:'themeasset',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
app.whenReady().then(async()=>{
  let win;
  try {
    const zipPath=resolve(process.argv[2]),zip=new AdmZip(await readFile(zipPath)),config=JSON.parse(zip.readAsText('theme.json'));
    const storeRoot=await mkdtemp(join(qa,'isolated-')),store=new ThemeStore(storeRoot,{assetURLs:true});
    await mkdir(store.directory(config.id));
    for(const entry of zip.getEntries()) {
      assert.ok(entry.entryName==='theme.json'||/^[a-f0-9]{64}\.(png|ttf|otf|woff2)$/.test(entry.entryName));
      await writeFile(join(store.directory(config.id),entry.entryName),entry.getData());
    }
    await writeFile(join(storeRoot,'preferences.json'),JSON.stringify({activeId:config.id,showForeground:false}));
    const report={theme:config.name,zip:zipPath,storeRoot,measurements:[],errors:[]};
    for(let i=0;i<3;i++) {
      const start=performance.now(),state=await store.state();
      report.measurements.push({operation:i?'warm-state':'first-state',ms:performance.now()-start,payloadBytes:Buffer.byteLength(JSON.stringify(state))});
    }
    const legacy=new ThemeStore(storeRoot),start=performance.now(),legacyState=await legacy.state();
    report.measurements.push({operation:'base64-state-comparison',ms:performance.now()-start,payloadBytes:Buffer.byteLength(JSON.stringify(legacyState))});
    protocol.handle('themeasset',async request=>{
      try {const ref=store.parseAssetURL(request.url);return new Response(await store.loadAsset(ref.id,ref.file,ref.cross),{headers:{'Content-Type':ref.file.endsWith('.png')?'image/png':`font/${ref.file.split('.').at(-1)}`,'Cache-Control':'public, max-age=31536000, immutable','Access-Control-Allow-Origin':'*'}});}
      catch{return new Response(null,{status:404});}
    });
    const layers=Array.from({length:3},(_,i)=>({id:`layer-${i}`,name:`测试层 ${i+1}`,group:`g${i}`,style:{align:'center'}}));
    const books=Array.from({length:24},(_,i)=>({id:`fixture-${i}`,path:`fixture-${i}`,title:`主题清晰度 ${i+1}`,fileName:`测试 ${i+1}.txt`,type:'txt',spineRealWidth:65,spineHeight:353,pageCount:300,styleId:`B${String(i+1).padStart(2,'0')}`,styleSelection:'manual',spineMode:'color',layer:layers[Math.floor(i/8)].id,group:`g${Math.floor(i/8)}`}));
    const fixture={books,layers,folders:[],scene:{version:2,initialized:true,items:[]},metrics:{shelfWidth:1408,gap:3}};
    let settings={zoomIndex:2};
    for(const [name,fn]of Object.entries({'themes:state':()=>store.state(),'themes:view':(_,id)=>store.view(id),'themes:save':(_,t,c)=>store.save(t,c),'themes:preferences':(_,p)=>store.setPreferences(p),'books:restore':()=>fixture,'books:pendingNew':()=>[],'settings:get':()=>settings,'settings:set':(_,s)=>(settings=s)}))ipcMain.handle(name,fn);
    win=new BrowserWindow({width:1440,height:900,show:false,webPreferences:{preload:join(root,'src/preload.cjs'),contextIsolation:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false}});
    win.webContents.on('console-message',(_e,level,message)=>{if(level>=3&&!message.includes('Autofill'))report.errors.push(message);});
    await win.loadFile(join(root,'renderer/index.html'));
    const js=code=>win.webContents.executeJavaScript(code);
    for(let i=0;i<150;i++){if(await js('!!window.__bookshelfDev?.getTheme().theme.id'))break;await new Promise(r=>setTimeout(r,50));}
    report.editor=await js(`(async()=>{
      const $=id=>document.getElementById(id),dev=window.__bookshelfDev;
      const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const shelf=$('shelves').firstElementChild;let start=performance.now();await dev.themeEditor.open('spines');await frame();
      const openMs=performance.now()-start,slots=[...$('theme-grid').children],spine=$('theme-preview').querySelector('.theme-sample-spine'),selections=[];
      for(let i=1;i<11;i++){start=performance.now();slots[i].click();await frame();selections.push(performance.now()-start);}
      const stableThumbnails=slots.every((el,i)=>$('theme-grid').children[i]===el),stableSpinePreview=$('theme-preview').querySelector('.theme-sample-spine')===spine;
      document.querySelector('[data-section="decorations"]').click();
      const details=$('theme-fields').querySelector('details');details.open=true;await frame();
      const stage=$('theme-fields').querySelector('.artwork-stage'),image=stage.querySelector('image'),preview=$('theme-preview').querySelector('image');
      const input=$('theme-fields').querySelector('[aria-label="图片水平位置 %"]');start=performance.now();
      for(let i=1;i<=60;i++){input.value=String(i);input.dispatchEvent(new Event('input'));}await frame();
      return {openMs,selectionMeanMs:selections.reduce((n,x)=>n+x,0)/selections.length,selectionMaxMs:Math.max(...selections),sixtyEditsMs:performance.now()-start,stableThumbnails,stableSpinePreview,stableEditingImage:stage.querySelector('image')===image,stablePreviewImage:$('theme-preview').querySelector('image')===preview,openPreservedShelf:$('shelves').firstElementChild===shelf};
    })()`);
    assert.ok(report.editor.stableThumbnails&&report.editor.stableSpinePreview&&report.editor.stableEditingImage&&report.editor.stablePreviewImage&&report.editor.openPreservedShelf);
    assert.equal(report.errors.length,0);
    report.passed=true;await writeFile(join(qa,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
    win.destroy();app.exit(0);
  } catch(error){console.error(error);if(win&&!win.isDestroyed())win.destroy();app.exit(1);}
});
