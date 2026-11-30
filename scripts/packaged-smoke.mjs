import {pdfWithJpx} from './fixtures/pdf-codecs/fixture.mjs';
// External CDP driver for the real packaged executable. No test code/bridge is
// added to the product; the normal public UI API runs against a fresh profile.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdir,mkdtemp,writeFile,readFile,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function runPackagedSmoke(executable){
  const artifacts=join(root,'.smoke-artifacts');await mkdir(artifacts,{recursive:true});
  const work=await mkdtemp(join(artifacts,'packaged-')),profile=join(work,'profile');
  const port=await new Promise(resolve=>{const server=createServer();server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});});
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.BSM_SELFTEST;
  const child=spawn(executable,[`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1'],{cwd:work,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',socket,ended=false;const pending=new Map();let sequence=0;
  const exited=new Promise((accept,reject)=>{child.once('error',reject);child.once('close',code=>{ended=true;accept(code);});});
  for(const stream of [child.stdout,child.stderr])stream.on('data',bytes=>output+=bytes);
  const timer=setTimeout(()=>child.kill(),90000);
  try{
    let target;
    for(let i=0;i<300&&!ended;i++){
      try{target=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item=>item.url.endsWith('/renderer/index.html')&&!item.url.includes('/modules/'));if(target)break;}catch{}
      await pause(100);
    }
    assert.ok(target,'Packaged main window did not start: '+output);
    const connect=async target=>{
      const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((accept,reject)=>{ws.addEventListener('open',accept,{once:true});ws.addEventListener('error',reject,{once:true});});
      ws.addEventListener('message',event=>{const data=JSON.parse(event.data),wait=pending.get(data.id);if(wait){pending.delete(data.id);data.error?wait.reject(Error(JSON.stringify(data.error))):wait.resolve(data.result);}});return ws;
    };
    socket=await connect(target);
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('Packaged command timed out: '+method));},45000);pending.set(id,{resolve:value=>{clearTimeout(timeout);resolve(value);},reject:error=>{clearTimeout(timeout);reject(error);}});socket.send(JSON.stringify({id,method,params}));});
    const js=async expression=>{const value=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(value.exceptionDetails)throw Error(JSON.stringify(value.exceptionDetails));return value.result.value;};
    for(let i=0;i<150;i++){if(await js('!!window.bookshelf && !!document.getElementById("shelves")'))break;await pause(100);}
    assert.deepEqual(await js('({dev:window.bookshelf.development,bridge:typeof window.__bookshelfDev})'),{dev:false,bridge:'undefined'});
    await js('window.bookshelf.startupReady()');
    const samples=['The Signal and the Noise.pdf','The Alchemist.epub','Sample Notes.txt','Sample Markdown Book.md','Sample Mobi Book.mobi'];
    const paths=[];for(const name of samples){const file=join(work,name);await copyFile(join(root,'samples/bookshelf',name),file);paths.push(file);}
    await js(`window.bookshelf.addFiles(${JSON.stringify(paths)})`);
    assert.equal(await js('document.title'),'书架');
    const shelf=await js('window.bookshelf.restore()');
    for(const file of paths){const book=shelf.books.find(book=>book.id===file);assert.ok(book,'Packaged parser failed: '+file);assert.ok(book.pageCount>0,'Packaged page count missing: '+file);}
    assert.equal(shelf.books.find(book=>book.id===paths[0]).pageCount,5);
    // Rendering a PDF cover exercises packaged PDF resources and the cover process.
    const cover=await js(`window.bookshelf.renderPdfCover(${JSON.stringify(paths[0])})`);assert.ok(cover?.dataUrl?.startsWith('data:image/')&&cover.width>0&&cover.height>0,'Packaged PDF cover failed: '+JSON.stringify(cover).slice(0,120));
    const jpxPath=join(work,'lossless-jpx.pdf'),jpxBytes=pdfWithJpx(await readFile(join(root,'scripts/fixtures/pdf-codecs/gradient.jp2')));await writeFile(jpxPath,jpxBytes);
    await js(`window.bookshelf.addFiles(${JSON.stringify([jpxPath])})`);
    const jpxCover=await js(`window.bookshelf.renderPdfCover(${JSON.stringify(jpxPath)})`);
    assert.ok(jpxCover?.dataUrl?.startsWith('data:image/')&&jpxCover.width>0,'Packaged rebuilt JPEG2000 codec failed');
    const jpxCoverHasPixels=await js(`(async()=>{
      const image=new Image();image.src=${JSON.stringify(jpxCover.dataUrl)};await image.decode();
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      const context=canvas.getContext('2d');context.drawImage(image,0,0);
      const pixels=context.getImageData(0,0,canvas.width,canvas.height).data,colors=new Set();
      for(let i=0;i<pixels.length;i+=4)colors.add(pixels[i]+','+pixels[i+1]+','+pixels[i+2]);
      return colors.size>100;
    })()`);
    assert.ok(jpxCoverHasPixels,'Packaged JPEG2000 cover is blank or lost image content');
    const theme=await js(`(async()=>{const c=document.createElement('canvas');c.width=20;c.height=30;c.getContext('2d').fillRect(0,0,20,30);return window.bookshelf.themeSave({name:'Packaged image smoke',background:{image:c.toDataURL()}},true);})()`);
    assert.ok(theme.id,'Packaged native image call failed');
    await js(`window.bookshelf.themePreferences({activeId:${JSON.stringify(theme.id)}})`);
    const spineAlias='<b>书脊自定文字</b> & 📚';
    await js(`window.bookshelf.setSpineStyle(${JSON.stringify(paths[0])},{mode:'color',spineText:${JSON.stringify(spineAlias)},showExtension:false})`);
    await js(`window.bookshelf.setSpineStyle(${JSON.stringify(paths[2])},{mode:'color',pages:432,spineText:'分卷名称',showExtension:false,volumes:{enabled:true,count:2,items:[{w:30},{w:30}]}})`);
    await send('Page.reload');
    let rendered=false;
    for(let i=0;i<200;i++){try{rendered=await js('document.querySelectorAll("#shelves .spine").length===6');if(rendered)break;}catch{}await pause(100);}
    assert.ok(rendered,'Packaged persisted shelf did not render after reload');
    await js('window.bookshelf.startupReady()');
    await send('Emulation.setDeviceMetricsOverride',{width:1084,height:701,deviceScaleFactor:1,mobile:false});
    const spineTextUi=await js(`(async()=>{
      const $=id=>document.getElementById(id),api=window.bookshelf,id=${JSON.stringify(paths[0])},alias=${JSON.stringify(spineAlias)};
      const wait=async check=>{for(let i=0;i<150;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw Error('Spine label UI timed out');};
      const spine=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===id);
      const label=spine.querySelector('.spine-title');
      if(label.textContent!==alias||label.children.length||spine.querySelector('.type-tag'))throw Error('Packaged label persistence or literal rendering failed');
      const split=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===${JSON.stringify(paths[2])});
      if(split.querySelectorAll('.sub-spine .spine-title').length!==2||[...split.querySelectorAll('.spine-title')].some(el=>el.textContent!=='分卷名称')||split.querySelector('.type-tag'))throw Error('Split spine labels differ');
      const ordinary=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===${JSON.stringify(paths[1])});
      if(!ordinary.querySelector('.type-tag')||ordinary.querySelector('.spine-title').textContent!==${JSON.stringify(shelf.books.find(b=>b.id===paths[1]).title)})throw Error('New imports lost filename or default extension');
      spine.click();await wait(()=>!$('cover-overlay').classList.contains('hidden'));
      $('btn-settings').click();
      const input=$('spine-text-input'),extension=$('spine-show-extension');
      for(const id of ['spine-text-input','spine-show-extension','btn-settings-save']){
        const r=$(id).getBoundingClientRect();
        if(r.width<=0||r.height<=0||r.left<0||r.right>innerWidth||r.top<0||r.bottom>innerHeight)throw Error('Spine settings control is outside small viewport: '+id);
      }
      if(input.value!==alias||extension.checked)throw Error('Packaged settings did not load saved text');
      input.value='新版书脊文字';input.dispatchEvent(new Event('input'));extension.click();
      if($('spine-preview').querySelector('.spine-title').textContent!==input.value||!$('spine-preview').querySelector('.type-tag'))throw Error('Packaged label live preview failed');
      $('btn-settings-save').click();await wait(()=>$('settings-overlay').classList.contains('hidden'));
      $('btn-settings').click();
      if(input.value!=='新版书脊文字'||!extension.checked)throw Error('Packaged settings save failed');
      input.value='取消';input.dispatchEvent(new Event('input'));extension.click();$('btn-settings-cancel').click();$('btn-settings').click();
      if(input.value!=='新版书脊文字'||!extension.checked)throw Error('Packaged cancel changed saved text');
      $('btn-settings-cancel').click();document.querySelector('#cover-overlay .overlay-close').click();
      const saved=(await api.restore()).books.find(book=>book.id===id);
      if(saved.path!==id||saved.fileName!==${JSON.stringify(samples[0])}||saved.title!==${JSON.stringify(shelf.books.find(b=>b.id===paths[0]).title)}||saved.spineText!=='新版书脊文字'||saved.showExtension!==true)throw Error('Packaged edit changed file metadata');
      return true;
    })()`);
    await send('Emulation.clearDeviceMetricsOverride');
    const shelfShot=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(work,'shelf.png'),Buffer.from(shelfShot.data,'base64'));
    await js('window.bookshelf.enableReader(true)');assert.equal(await js('document.title'),'书架 Plus');await js(`window.bookshelf.openReader(${JSON.stringify(paths[0])},0)`);
    const mainSocket=socket;
    const reader=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item=>item.url.includes('/modules/bookshelf/renderer/index.html'));
    assert.ok(reader,'Packaged reader target missing');socket=await connect(reader);
    let readerRendered=false;
    for(let i=0;i<150;i++){readerRendered=await js(`window.__mountedReaderReady===true && [...document.querySelectorAll('img.pdf-page')].some(img=>img.closest('.pdf-page-wrap')?.dataset.pdfPage==='1'&&img.complete&&img.naturalWidth>0&&img.naturalHeight>0)`);if(readerRendered)break;await pause(100);}
    assert.ok(readerRendered,'Packaged PDF reader did not finish rendering page 1');
    const readerLosslessJpx=await js(`(async()=>{
      const id='packaged-lossless-jpx';
      try{
        const result=await window.__pdfRender.renderPage(id,new Uint8Array(${JSON.stringify([...jpxBytes])}),1,1);
        if(result.width!==16||result.height!==16)return false;
        const image=new Image();image.src=result.dataUrl;await image.decode();
        const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;
        const context=canvas.getContext('2d');context.drawImage(image,0,0);
        const pixels=context.getImageData(0,0,16,16).data;
        for(let y=0;y<16;y++)for(let x=0;x<16;x++){
          const i=(y*16+x)*4;
          if(pixels[i]!==16*x||pixels[i+1]!==16*y||pixels[i+2]!==8*(x+y)||pixels[i+3]!==255)return false;
        }
        return true;
      }finally{await window.__pdfRender.closeDoc(id);}
    })()`);
    assert.ok(readerLosslessJpx,'Packaged reader JPEG2000 pixels differ from the lossless fixture');
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await js('Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))');
    const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(work,'packaged.png'),Buffer.from(shot.data,'base64'));
    socket.close();socket=mainSocket;
    await js('window.bookshelf.enableReader(false)');assert.equal(await js('document.title'),'书架');
    // The editor now ships from the same module that owns its source. Exercise
    // its actual external resource package and CommonJS entry after packaging.
    const openedEditor=await js(`window.bookshelf.openSpineMaker(${JSON.stringify(paths[0])})`);
    assert.equal(openedEditor.ok,true,openedEditor.error);
    let editor;
    for(let i=0;i<100;i++){
      editor=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item=>item.url.includes('/bookspine-maker/out/renderer/index.html'));
      if(editor)break;await pause(100);
    }
    assert.ok(editor,'Packaged editor target missing');socket=await connect(editor);
    let editorRendered=false;
    for(let i=0;i<100;i++){
      editorRendered=await js(`typeof window.bsm?.uploadToShelf==='function' && !!document.getElementById('root')?.textContent.includes('图库')`);
      if(editorRendered)break;await pause(100);
    }
    assert.ok(editorRendered,'Packaged editor UI or preload failed');
    const editorShot=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(work,'editor.png'),Buffer.from(editorShot.data,'base64'));
    await js('window.close();true').catch(()=>{});socket.close();socket=mainSocket;
    assert.equal(await js('document.title'),'书架','Closing the editor must preserve the host');
    if(process.platform==='darwin'){
      // Closing the last window leaves a Mac app running. Request a normal Quit
      // from this test process only, so its pending library writes can finish.
      execFileSync('/usr/bin/osascript',['-l','JavaScript','-e',
        `ObjC.import('AppKit'); if (!$.NSRunningApplication.runningApplicationWithProcessIdentifier(${child.pid}).terminate) throw Error('Quit request refused')`
      ],{timeout:10000});
    }else{
      await js('window.close();true').catch(()=>{});
    }
    for(let i=0;i<100&&!ended;i++)await pause(100);
    if(!ended){await send('Browser.close').catch(()=>{});for(let i=0;i<30&&!ended;i++)await pause(100);}
    assert.ok(ended,'Packaged application did not exit cleanly');assert.equal(await exited,0);
    const saved=JSON.parse(await readFile(join(profile,'bookshelf-shelf.json'),'utf8'));
    assert.equal(saved.spines.find(book=>book.id===paths[0]).spineText,'新版书脊文字');
    assert.equal(saved.spines.find(book=>book.id===paths[0]).showExtension,true);
    assert.ok(JSON.stringify(saved).includes(paths[0].replaceAll('\\','\\\\')),'Packaged profile did not preserve imported book');
    const report={passed:true,executable,profile,work,formats:samples,books:shelf.books.length,pdfPages:5,pdfCover:true,losslessJpxCover:true,readerLosslessJpx,branding:true,spineTextUi,spineTextPersisted:true,nativeImage:true,persistedShelfRendered:true,readerRendered:true,editorRendered,productionBridgeAbsent:true,cleanExit:true};
    await writeFile(join(work,'report.json'),JSON.stringify(report,null,2)+'\n');console.log('PACKAGED_SMOKE_OK '+JSON.stringify(report));return report;
  }finally{clearTimeout(timer);socket?.close();if(!ended){child.kill();await exited;}await writeFile(join(work,'process.log'),output);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await runPackagedSmoke(resolve(process.argv[2]));
