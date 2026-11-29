import assert from 'node:assert/strict';
import {dialog,BrowserWindow,app} from 'electron';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {parseProcesses} from '../src/parse-process.mjs';
import {normalizeThemeImage,ThemeStore} from '../src/themes.mjs';
import {renderPdfCover} from '../src/pdf-cover.mjs';
import {createReader} from '../modules/bookshelf/integration/reader-module.mjs';
import {writeAtomic} from '../src/atomic-file.mjs';
import {capturePresentedFrame} from '../src/window-startup.mjs';
import {withProcessDeadline,terminateRenderer} from '../src/process-deadline.mjs';

export async function runParseUiRegressions(win,root,{restore}) {
  const js=source=>win.webContents.executeJavaScript(source),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async(check,label)=>{for(let i=0;i<400;i++){const result=await check();if(result)return result;await sleep(25);}throw Error('Parse UI timed out: '+label);};
  const exited=pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==='ESRCH';}};
  const folder=join(root,'parse-fixtures');await mkdir(folder,{recursive:true});
  const first=join(folder,'01-completed.txt'),blocked=join(folder,'02-blocked.txt'),last=join(folder,'03-pending.txt');
  await Promise.all([writeFile(first,'completed '.repeat(1000)),writeFile(blocked,'controlled synchronous block'),writeFile(last,'pending '.repeat(1000))]);
  const originalWorker=parseProcesses.worker,originalTimeout=parseProcesses.timeoutMs,open=dialog.showOpenDialog;
  parseProcesses.worker=fileURLToPath(new URL('./fixtures/parse-ui-child.mjs',import.meta.url));
  let hostTicks=0;const timer=setInterval(()=>hostTicks++,10);
  try {
    await js('window.__bookshelfDev.startupReady');
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
    await js("document.getElementById('btn-put-folder').click();true");
    await wait(()=>[...parseProcesses.active].some(job=>job.task.file===blocked),'blocked file active');
    const blockedPid=parseProcesses.stats.pids[0];
    assert.equal(await js("!document.getElementById('loading-cancel').classList.contains('hidden')"),true);
    const ticksBefore=hostTicks;await sleep(100);assert.ok(hostTicks>=ticksBefore+3);
    await js("document.getElementById('loading-cancel').click();true");
    await wait(()=>js("document.getElementById('loading').classList.contains('hidden')"),'cancel finishes');
    assert.ok(exited(blockedPid),'cancel must terminate the actual OS process');
    let state=await js('window.bookshelf.restore()');
    assert.ok(state.books.some(book=>book.path===first));assert.ok(!state.books.some(book=>book.path===blocked||book.path===last));
    assert.match(await js("document.getElementById('toast').textContent"),/已取消/);
    const persisted=await readFile(join(root,'.smoke-store','bookshelf-shelf.json'),'utf8');assert.match(persisted,/01-completed/);assert.doesNotMatch(persisted,/02-blocked/);
    await restore();state=await js('window.bookshelf.restore()');assert.ok(state.books.some(book=>book.path===first));

    // New-file confirmation uses the same scope; unfinished selections remain
    // pending and must not silently enter the blacklist on cancellation.
    await js('(async()=>window.__bookshelfDev.applyShelf(await window.bookshelf.syncFolders()))()');
    await wait(()=>js("!document.getElementById('new-files-overlay').classList.contains('hidden')"),'new files offered');
    await js("document.getElementById('btn-newfiles-add').click();true");
    await wait(()=>[...parseProcesses.active].some(job=>job.task.file===blocked),'new-file parser active');
    await js("document.getElementById('loading-cancel').click();true");
    await wait(()=>js("document.getElementById('loading').classList.contains('hidden')"),'new-file cancel finishes');
    const pending=await js('window.bookshelf.getNewFiles()');assert.ok(pending.some(group=>group.files.includes(blocked)&&group.files.includes(last)));

    // Exercise production callers without a timeout option. Shortening only the
    // queue's default keeps this real blocked-process test quick.
    parseProcesses.timeoutMs=1000;
    const before=await readFile(blocked);
    state=await js(`window.bookshelf.addFiles([${JSON.stringify(blocked)}])`);
    assert.ok(state.books.find(book=>book.path===blocked)?.error);
    assert.match(await js("document.getElementById('toast').textContent"),/进程超时/);
    assert.deepEqual(await readFile(blocked),before);
    await assert.rejects(normalizeThemeImage('timeout-fixture','decorations'),{code:'PARSE_TIMEOUT'});
    assert.match(await js("document.getElementById('toast').textContent"),/主题解析失败.*进程超时/);
    const timeoutThemes=new ThemeStore(join(root,'timeout-themes'));
    await assert.rejects(timeoutThemes.import(Buffer.from('timeout-fixture')),{code:'PARSE_TIMEOUT'});
    assert.match(await js("document.getElementById('toast').textContent"),/主题解析失败.*进程超时/);
    assert.equal(parseProcesses.stats.active,0);assert.equal(parseProcesses.stats.queued,0);
    parseProcesses.timeoutMs=originalTimeout;

    const crashed=join(root,'crashed.txt'),bad=join(root,'broken.epub');await writeFile(crashed,'controlled crash');await writeFile(bad,'invalid epub');
    for(const file of [crashed,bad]) {
      state=await js(`window.bookshelf.addFiles([${JSON.stringify(file)}])`);
      assert.ok(state.books.find(book=>book.path===file)?.error);
      assert.match(await js("document.getElementById('toast').textContent"),/解析失败/);
    }
    state=await js(`window.bookshelf.addFiles([${JSON.stringify(last)}])`);assert.ok(state.books.some(book=>book.path===last&&!book.error));
    const mixed=join(root,'mixed-import');await mkdir(mixed);await writeFile(join(mixed,'broken.epub'),'invalid epub');await writeFile(join(mixed,'valid.txt'),'valid book');
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[mixed]});
    await js("document.getElementById('btn-put-folder').click();true");
    await wait(()=>js(`window.bookshelf.restore().then(state=>state.books.some(book=>book.path===${JSON.stringify(join(mixed,'valid.txt'))}))`),'mixed batch processed');
    await wait(()=>js("document.getElementById('loading').classList.contains('hidden')"),'mixed batch UI settled');
    assert.match(await js("document.getElementById('toast').textContent"),/broken\.epub.*解析失败/);
    const require=createRequire(import.meta.url),{decodeEntryImage}=require('../modules/bookspine-maker/out/main/image-decoder.cjs');
    const maker=require('../modules/bookspine-maker/out/main/embed.js');maker.registerSpineMakerIpc();
    const editor=maker.createSpineMakerWindow();await new Promise(resolve=>editor.webContents.once('did-finish-load',resolve));
    const {nativeImage}=require('electron'),bytes=nativeImage.createFromBitmap(Buffer.from([0,0,0,255]),{width:1,height:1}).toPNG();
    const decoded=await decodeEntryImage({buffer:bytes},'png',win);assert.deepEqual(decoded.size,{width:1,height:1});assert.match(decoded.thumb,/^data:image\/jpeg;base64,/);
    // Replace a decoder's IPC handler with a busy loop in that actual renderer.
    // The parent deadline must kill the OS process, notify and allow a retry.
    let timeoutPid;
    const stallChannel=channel=>(_event,contents)=>{
      const send=contents.send.bind(contents);
      contents.send=(name,...args)=>{
        if(name!==channel)return send(name,...args);
        timeoutPid=contents.getOSProcessId();
        void contents.executeJavaScript('while(true){}').catch(()=>{});
      };
    };
    const stallImage=stallChannel('bsm:decode');app.on('web-contents-created',stallImage);
    try{await assert.rejects(decodeEntryImage({buffer:bytes},'png',editor,{timeoutMs:1500}),{code:'PARSE_TIMEOUT'});}
    finally{app.removeListener('web-contents-created',stallImage);}
    assert.ok(timeoutPid>0);await wait(()=>exited(timeoutPid),'image timeout process exit');
    await wait(()=>editor.webContents.executeJavaScript("document.getElementById('bsm-parse-notice')?.textContent.includes('进程超时')"),'editor timeout notification');
    assert.deepEqual(await decodeEntryImage({buffer:bytes},'png',editor),decoded);
    // A forced crash covers a native decoder process loss without risking an
    // OOM experiment in the host. The next image must still decode normally.
    let childPid;
    const crash=(_event,contents)=>contents.once('dom-ready',()=>{
      const child=BrowserWindow.fromWebContents(contents);
      if(child?.getTitle()==='Bookshelf image parser'){childPid=contents.getOSProcessId();contents.forcefullyCrashRenderer();}
    });
    app.on('web-contents-created',crash);
    try{await assert.rejects(decodeEntryImage({buffer:bytes},'png',editor),/解析进程异常退出/);}finally{app.removeListener('web-contents-created',crash);}
    assert.notEqual(childPid,process.pid);assert.notEqual(childPid,editor.webContents.getOSProcessId());
    await wait(()=>editor.webContents.executeJavaScript("document.getElementById('bsm-parse-notice')?.textContent.includes('解析失败')"),'editor failure notification');
    assert.equal((await decodeEntryImage({buffer:bytes},'png',editor)).size.width,1);editor.destroy();
    assert.ok(!BrowserWindow.getAllWindows().some(window=>window.getTitle()==='Bookshelf image parser'));
    const pdf=fileURLToPath(new URL('../samples/bookshelf/The Signal and the Noise.pdf',import.meta.url));
    await js(`window.bookshelf.addFiles([${JSON.stringify(pdf)}])`);
    const original=await js(`(async()=>{const id=${JSON.stringify(pdf)},bytes=await window.bookshelf.getPdfFile(id);const result=await window.__pdfRender.renderPage(id,bytes,1,1.2);return {width:result.width,height:result.height};})()`);
    const rendered=await js(`window.bookshelf.renderPdfCover(${JSON.stringify(pdf)})`);
    assert.equal(rendered.width,original.width);assert.equal(rendered.height,original.height);assert.match(rendered.dataUrl,/^data:image\/png;base64,/);
    const pdfBefore=await readFile(pdf),stallPdf=stallChannel('pdf-cover:run');timeoutPid=null;
    app.on('web-contents-created',stallPdf);
    try{await assert.rejects(renderPdfCover(pdf,win,{timeoutMs:1500}),{code:'PARSE_TIMEOUT'});}
    finally{app.removeListener('web-contents-created',stallPdf);}
    assert.ok(timeoutPid>0);await wait(()=>exited(timeoutPid),'PDF timeout process exit');
    assert.deepEqual(await readFile(pdf),pdfBefore);
    assert.deepEqual(await renderPdfCover(pdf,win),rendered);
    let pdfPid;
    const crashPdf=(_event,contents)=>contents.once('dom-ready',()=>{
      if(contents.getURL().endsWith('/renderer/pdf/cover-process.html')){pdfPid=contents.getOSProcessId();contents.forcefullyCrashRenderer();}
    });
    app.on('web-contents-created',crashPdf);
    try{assert.ok((await js(`window.bookshelf.renderPdfCover(${JSON.stringify(pdf)})`)).error);}finally{app.removeListener('web-contents-created',crashPdf);}
    assert.notEqual(pdfPid,win.webContents.getOSProcessId());assert.notEqual(pdfPid,process.pid);
    assert.match(await js("document.getElementById('toast').textContent"),/封面解析失败/);
    assert.equal((await js(`window.bookshelf.renderPdfCover(${JSON.stringify(pdf)})`)).width,original.width);
    await js(`(async()=>{await window.bookshelf.enableReader(true);await window.bookshelf.openReader(${JSON.stringify(pdf)});})()`);
    const reader=win.contentView.children.find(view=>view.webContents?.getURL().includes('/modules/bookshelf/renderer/index.html'))?.webContents;
    assert.ok(reader);reader.forcefullyCrashRenderer();
    await wait(()=>js("document.getElementById('toast').textContent.includes('阅读器解析进程异常退出')"),'reader crash notification');
    await js('window.bookshelf.enableReader(false)');
    const descriptor=(await js('window.bookshelf.restore()')).books.find(book=>book.path===pdf),notices=[];
    const standaloneReader=await createReader({root:fileURLToPath(new URL('../modules/bookshelf/',import.meta.url)),dataDirectory:join(root,'timeout-reader'),parent:()=>win,getBook:()=>({path:pdf,type:'pdf',descriptor,meta:{pageCount:descriptor.pageCount}}),writeAtomic,onParseFailure:message=>notices.push(message),timeoutMs:1500,withProcessDeadline,terminateRenderer,capturePresentedFrame});
    const stallReader=(_event,contents)=>{
      const execute=contents.executeJavaScript.bind(contents);
      contents.executeJavaScript=(source,...args)=>{
        if(!source.includes('__mountedReaderStage'))return execute(source,...args);
        timeoutPid=contents.getOSProcessId();return execute('while(true){}');
      };
    };
    timeoutPid=null;app.on('web-contents-created',stallReader);
    try{await assert.rejects(standaloneReader.open(pdf),{code:'PARSE_TIMEOUT'});}
    finally{app.removeListener('web-contents-created',stallReader);await standaloneReader.unmount();}
    assert.ok(timeoutPid>0);await wait(()=>exited(timeoutPid),'reader timeout process exit');
    assert.ok(notices.some(message=>message.includes('进程超时')));
    assert.equal(await js('1+1'),2);assert.deepEqual(await readFile(pdf),pdfBefore);
    await js(`(async()=>{await window.bookshelf.enableReader(true);await window.bookshelf.openReader(${JSON.stringify(pdf)});})()`);
    await js('window.bookshelf.enableReader(false)');
    return {hostResponsive:true,cancelButton:true,processTerminated:true,partialImportPersisted:true,restartRestored:true,newFilesStillPending:true,crashNotified:true,invalidArchiveNotified:true,batchFailureNoticePreserved:true,nextBookSucceeded:true,nativeImageIsolated:true,nativeImageCrashRecovered:true,pdfCoverIsolated:true,pdfResolutionPreserved:true,pdfCrashRecovered:true,readerCrashNotified:true,defaultBookTimeout:true,defaultThemeImageTimeout:true,defaultThemeArchiveTimeout:true,imageTimeoutKilledAndNotified:true,pdfTimeoutKilled:true,readerTimeoutKilledAndNotified:true,qualityAndOriginalFilesUnchanged:true,hostTicks};
  }finally{clearInterval(timer);dialog.showOpenDialog=open;await parseProcesses.cancelAll();parseProcesses.worker=originalWorker;parseProcesses.timeoutMs=originalTimeout;}
}
