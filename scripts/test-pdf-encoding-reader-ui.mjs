// Real-library PDFs are read only; annotations/settings stay in a test profile.
import {app,BrowserWindow,ipcMain,protocol,net} from 'electron';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {writeAtomic} from '../src/atomic-file.mjs';

const root=fileURLToPath(new URL('..',import.meta.url)),artifacts=join(root,'.smoke-artifacts/pdf-encoding');
const runtimeRoot=process.argv[2]?resolve(process.argv[2]):root;
mkdirSync(artifacts,{recursive:true});const work=mkdtempSync(join(artifacts,'reader-ui-'));
app.setPath('userData',join(work,'profile'));app.on('window-all-closed',()=>{});
protocol.registerSchemesAsPrivileged([{scheme:'pdfres',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
const books=new Map([
  ['insects','D:/课外书/Elsevier版昆虫百科 1295页.pdf',1295],
  ['lower','D:/课外书/罗素 西方哲学史下卷中文版.pdf',453],
  ['upper','D:/课外书/西方哲学史（上卷）-f146.pdf',673],
].map(([id,path,pageCount])=>[id,{id,path,type:'pdf',meta:{pageCount},descriptor:{id,path,type:'pdf',title:path.split('/').at(-1),fileName:path.split('/').at(-1),pageCount,layer:'test-layer',group:'test-group'}}]));
let owner,reader,pump;const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timer=setTimeout(()=>{console.error('PDF reader verification timed out');app.exit(1);},120000);
app.whenReady().then(async()=>{
  try{
    const {createReader}=await import(pathToFileURL(join(runtimeRoot,'modules/bookshelf/integration/reader-module.mjs')).href);
    protocol.handle('pdfres',async request=>{
      const rel=decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/,''),base=join(runtimeRoot,'node_modules/pdfjs-dist');
      if(!/^(cmaps|standard_fonts)\/[\w.-]+$/.test(rel))return new Response('forbidden',{status:403});
      const response=await net.fetch(pathToFileURL(join(base,rel)).href),headers=new Headers(response.headers);headers.set('Access-Control-Allow-Origin','null');
      return new Response(response.body,{status:response.status,headers});
    });
    const html=join(work,'owner.html');await writeFile(html,'<!doctype html><meta charset="utf-8"><title>Isolated PDF test</title>');
    owner=new BrowserWindow({width:1800,height:1200,show:false,webPreferences:{offscreen:true,backgroundThrottling:false}});await owner.loadFile(html);
    reader=await createReader({root:join(runtimeRoot,'modules/bookshelf'),dataDirectory:join(work,'reader-data'),parent:()=>owner,getBook:id=>books.get(id),writeAtomic,onLeave:()=>{},parseText:()=>{throw Error('PDF test must not invoke a text-book parser');},backgroundThrottling:false});
    ipcMain.handle('reader:invoke',(event,command,args)=>reader.invoke(event,command,args));
    pump=setInterval(()=>{for(const view of owner.contentView.children)view.webContents?.capturePage().catch(()=>{});},50);
    const report={passed:true,work,runtimeRoot,electron:process.versions.electron,cases:[]};
    for(const [id,pages]of [['insects',[24,25,27]],['lower',[2,20,100]],['upper',[2,20,100]]]){
      await reader.open(id);const guest=owner.contentView.children[0].webContents;
      for(const page of pages){
        await guest.executeJavaScript(`document.getElementById('page-stage').replaceChildren();document.getElementById('page-stage-2').replaceChildren();window.__bookshelfDev.jumpTo(${page});true`);
        let state;
        for(let i=0;i<400;i++){
          state=await guest.executeJavaScript(`(()=>{const wraps=[...document.querySelectorAll('#page-stage .pdf-page-wrap,#page-stage-2 .pdf-page-wrap')];return {ready:wraps.length===2&&wraps.every(w=>[...w.querySelectorAll('img')].every(image=>image.complete&&image.naturalWidth>0)),textMode:wraps.map(w=>w.classList.contains('pdf-page-textmode')),imagePages:wraps.filter(w=>w.querySelector('img.pdf-page')).length,text:wraps.map(w=>w.textContent).join(' '),page:window.__bookshelfDev.getState().currentPage};})()`);
          if(state.ready)break;await pause(25);
        }
        assert.equal(state.ready,true,'Reader did not finish rendering');
        assert.equal(state.page,page%2===0?page-1:page);
        if(id==='insects'){
          assert.deepEqual(state.textMode,[false,false],'English pages must keep original PDF image rendering');
          assert.equal(state.imagePages,2);assert.ok(/[A-Za-z]{4}/.test(state.text));
        }else{
          assert.deepEqual(state.textMode,[true,true],'Chinese legacy repair must remain active');
          assert.ok((state.text.match(/[\u4e00-\u9fff]/g)||[]).length>30,'Chinese text was not recovered');
          assert.match(state.text,page===2?/哲学/:/教|文|人|一/);
        }
        // DOM readiness precedes the hidden compositor's next presentation;
        // let the original layout/overlay animation settle before visual QA.
        await pause(300);
        await guest.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await writeFile(join(work,id+'-'+page+'.png'),(await guest.capturePage()).toPNG());
        report.cases.push({id,page,spreadPage:state.page,textMode:state.textMode,imagePages:state.imagePages,text:state.text.slice(0,120)});
      }
      await reader.unmount();
    }
    await writeFile(join(work,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));clearTimeout(timer);clearInterval(pump);owner.destroy();app.exit(0);
  }catch(error){console.error(error.stack);clearTimeout(timer);clearInterval(pump);await reader?.unmount().catch(()=>{});owner?.destroy();app.exit(1);}
});
