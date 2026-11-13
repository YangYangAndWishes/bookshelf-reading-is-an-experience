// Read-only real-document probe; every artifact and Chromium profile is isolated.
import {app,BrowserWindow,ipcMain,protocol,net} from 'electron';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url)),artifacts=join(root,'.smoke-artifacts/pdf-encoding');
mkdirSync(artifacts,{recursive:true});const work=mkdtempSync(join(artifacts,'browser-'));
app.setPath('userData',join(work,'profile'));app.on('window-all-closed',()=>{});
protocol.registerSchemesAsPrivileged([{scheme:'pdfres',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
const books={insects:'D:/课外书/Elsevier版昆虫百科 1295页.pdf',lower:'D:/课外书/罗素 西方哲学史下卷中文版.pdf',upper:'D:/课外书/西方哲学史（上卷）-f146.pdf'};
ipcMain.handle('pdf-probe:read',(_event,id)=>{if(!Object.hasOwn(books,id))throw Error('Unknown fixture');return readFile(books[id]);});
let win,pump;const timer=setTimeout(()=>{console.error('PDF probe timeout');app.exit(1);},180000);
app.whenReady().then(async()=>{
  const messages=[];
  try{
    protocol.handle('pdfres',async request=>{
      const url=new URL(request.url),rel=decodeURIComponent(url.pathname).replace(/^\/+/,''),base=join(root,'node_modules/pdfjs-dist');
      if(!/^(cmaps|standard_fonts)\/[\w.-]+$/.test(rel))return new Response('forbidden',{status:403});
      const response=await net.fetch(pathToFileURL(join(base,rel)).href),headers=new Headers(response.headers);headers.set('Access-Control-Allow-Origin','null');
      return new Response(response.body,{status:response.status,headers});
    });
    const preload=join(work,'preload.cjs');
    await writeFile(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('pdfProbe',{read:id=>ipcRenderer.invoke('pdf-probe:read',id)});");
    const html=join(work,'probe.html'),bundle=process.argv[2]||'modules/bookshelf/renderer/pdf/pdf-lib.js';
    await writeFile(html,`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: pdfres:; script-src 'self'; style-src 'self' 'unsafe-inline';"><script src="${pathToFileURL(join(root,bundle)).href}"></script>`);
    win=new BrowserWindow({width:1400,height:1000,show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:true,offscreen:true,backgroundThrottling:false}});
    win.webContents.on('console-message',(...args)=>{const event=args[0];messages.push({level:event?.level??args[1],message:event?.message??args[2]});});
    await win.loadFile(html);pump=setInterval(()=>win?.webContents.capturePage().catch(()=>{}),50);
    const report={bundle,work,documents:[],messages};
    for(const [id,pages]of [['insects',[2,20,24,25,27,100]],['lower',[1,2,20,100]],['upper',[2,3,20,100]]]){
      await win.webContents.executeJavaScript(`(async()=>{window.__probeBytes=await window.pdfProbe.read(${JSON.stringify(id)});return true;})()`);
      const record={id,pages:[]};
      for(const page of pages){
        const result=await win.webContents.executeJavaScript(`(async()=>{
          const engine=window.__pdfRender,id=${JSON.stringify(id)},page=${page};
          const rendered=await engine.renderPage(id,window.__probeBytes,page,1.2);
          const text=await engine.renderTextLayer(id,window.__probeBytes,page,1.2);
          return {rendered,text,fonts:[...document.fonts].map(font=>({family:font.family,status:font.status}))};
        })()`);
        await writeFile(join(work,id+'-'+page+'.png'),Buffer.from(result.rendered.dataUrl.split(',')[1],'base64'));
        record.pages.push({page,legacy:result.text.legacy,hasImages:result.rendered.hasImages,width:result.rendered.width,height:result.rendered.height,text:result.text.items.map(it=>it.str).join(' ').slice(0,600),fonts:result.fonts});
      }
      report.documents.push(record);await win.webContents.executeJavaScript(`window.__pdfRender.closeDoc(${JSON.stringify(id)})`);
    }
    await writeFile(join(work,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({work,documents:report.documents.map(({id,pages})=>({id,pages:pages.map(({page,legacy})=>({page,legacy}))})),messages}));
    clearTimeout(timer);clearInterval(pump);win.destroy();app.exit(0);
  }catch(error){console.error(error);await writeFile(join(work,'failure.json'),JSON.stringify({error:String(error.stack),messages},null,2));clearTimeout(timer);clearInterval(pump);win?.destroy();app.exit(1);}
});
