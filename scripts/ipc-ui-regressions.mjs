import assert from 'node:assert/strict';
import {BrowserWindow,dialog,session,shell,nativeImage} from 'electron';
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {EventEmitter,once} from 'node:events';
const require=createRequire(import.meta.url);
const maker=require('../modules/bookspine-maker/out/main/embed.js');
const {createCanvas}=require('@napi-rs/canvas');
const PNG=nativeImage.createFromBitmap(Buffer.from([0,0,0,255]),{width:1,height:1}).toDataURL();

export async function runIpcUiRegressions(host,root) {
  const originalInbox=process.env.BSM_SHELF_INBOX;
  process.env.BSM_SHELF_INBOX=join(root,'spine-inbox');
  const fixture=join(root,'ipc-fixtures');await mkdir(fixture,{recursive:true});
  const bytes=Buffer.from(PNG.split(',')[1],'base64');
  const input=join(fixture,'input.png'),unselected=join(fixture,'unselected.png'),text=join(fixture,'sentinel.txt');
  await Promise.all([writeFile(input,bytes),writeFile(unselected,bytes),writeFile(text,'UNCHANGED')]);
  const preload=fileURLToPath(new URL('./ipc-test-preload.cjs',import.meta.url));
  const testPreloadId=session.defaultSession.registerPreloadScript({type:'frame',filePath:preload});
  const originals={open:dialog.showOpenDialog,save:dialog.showSaveDialog,trash:shell.trashItem,show:shell.showItemInFolder,launch:shell.openPath};
  let openPaths=[],savePath=null,shellCalls=[];
  const shellEvents=new EventEmitter();
  dialog.showOpenDialog=async()=>openPaths.length?{canceled:false,filePaths:openPaths}:{canceled:true,filePaths:[]};
  dialog.showSaveDialog=async()=>savePath?{canceled:false,filePath:savePath}:{canceled:true};
  shell.trashItem=async file=>{shellCalls.push(['trash',file]);};
  shell.showItemInFolder=file=>{shellCalls.push(['show',file]);shellEvents.emit('show',file);};
  shell.openPath=async file=>{shellCalls.push(['open',file]);return '';};
  const windows=[];
  const invoke=(win,channel,...args)=>win.webContents.executeJavaScript(`window.ipcTest.invoke(${[channel,...args].map(value=>JSON.stringify(value)).join(',')})`);
  const call=(win,method,...args)=>win.webContents.executeJavaScript(`window.bsm[${JSON.stringify(method)}](${args.map(value=>JSON.stringify(value)).join(',')})`);
  async function editor() {
    maker.registerSpineMakerIpc();const win=maker.createSpineMakerWindow();windows.push(win);
    await new Promise((accept,reject)=>{win.webContents.once('did-finish-load',accept);win.webContents.once('did-fail-load',(_e,_code,description)=>reject(Error(description)));});
    // Let the renderer's initial restore/persist effect finish before exercising
    // bridge calls directly, which intentionally do not update React's library.
    await new Promise(resolve=>setTimeout(resolve,500));
    return win;
  }
  async function importNativeFile(win,file) {
    await win.webContents.executeJavaScript(`{if(!document.getElementById('ipc-drop-file')){const input=document.createElement('input');input.type='file';input.id='ipc-drop-file';document.body.append(input);}}`);
    win.webContents.debugger.attach('1.3');
    try {
      const {root:document}=await win.webContents.debugger.sendCommand('DOM.getDocument');
      const {nodeId}=await win.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:document.nodeId,selector:'#ipc-drop-file'});
      await win.webContents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]});
    } finally {win.webContents.debugger.detach();}
    return win.webContents.executeJavaScript(`(async()=>{const file=document.getElementById('ipc-drop-file').files[0];const path=window.bsm.getPathForFile(file);return window.bsm.importPaths([path]);})()`);
  }
  try {
    await new Promise(resolve=>{host.webContents.once('did-finish-load',resolve);host.reload();});
    const first=await editor();
    assert.equal(first.webContents.getLastWebPreferences().sandbox,true);
    assert.equal(typeof await call(first,'appInfo'),'object');
    await assert.rejects(invoke(host,'fs:readImage',input),/无权/);
    for(const channel of ['shelf:beginUpload','shelf:cancelUpload','shelf:uploadSpine'])await assert.rejects(invoke(host,channel,{dataUrl:PNG}),/无权/);
    await assert.rejects(invoke(first,'themes:state'),/无权/);
    await assert.rejects(invoke(first,'themes:inspect','simple'),/无权/);
    await assert.rejects(invoke(first,'themes:apply',{id:'simple'}),/无权/);
    await assert.rejects(invoke(first,'themes:foreground',[],'simple'),/无权/);
    await assert.rejects(invoke(first,'book:chooseMarkdownCover',input),/无权/);
    await assert.rejects(invoke(first,'books:restore'),/无权/);
    await assert.rejects(invoke(first,'books:cancelParsing','foreign-task'),/无权/);
    await assert.rejects(invoke(first,'pdf:renderCover',input),/无权/);
    assert.equal((await call(first,'readImage',unselected)).ok,false);
    await assert.rejects(call(first,'importPaths',[unselected]),/拖放/);
    // Reproduce the review's raw-IPC path: neither a path claim nor knowledge
    // of the public document context may mint input authority.
    await assert.rejects(invoke(first,'library:authorizeDrop',unselected),/来源凭证/);
    const {id:context,expires}=await invoke(first,'library:dropContext');
    await assert.rejects(invoke(first,'library:authorizeDrop',unselected,{context,nonce:'ab'.repeat(16),expires,mac:'00'.repeat(32)}),/来源凭证/);
    await assert.rejects(call(first,'importPaths',[unselected]),/拖放/);
    assert.equal((await call(first,'readImage',unselected)).ok,false);
    assert.equal((await call(first,'trash',[unselected])).ok,false);
    assert.equal(await first.webContents.executeJavaScript('typeof process'), 'undefined');
    assert.equal(await first.webContents.executeJavaScript('typeof window.bsm.authorizeDrop'), 'undefined');
    await assert.rejects(call(first,'persistLibrary',[unselected]),/未经授权/);
    assert.equal((await call(first,'writeImage',text,PNG)).error.includes('格式'),true);
    assert.equal((await call(first,'writeImage',unselected,PNG)).error.includes('授权'),true);
    assert.equal((await call(first,'trash',[unselected])).ok,false);assert.equal(shellCalls.length,0);

    openPaths=[input];const imported=await call(first,'importFiles');assert.equal(imported.entries.length,1,JSON.stringify({imported,read:await call(first,'readImage',input)}));
    assert.equal((await call(first,'readImage',input)).dataUrl,PNG);
    assert.equal((await call(first,'refreshEntry',input)).width,1);
    await call(first,'persistLibrary',[input]);
    assert.equal((await call(first,'restoreLibrary')).length,1);
    openPaths=[fixture];assert.equal((await call(first,'importFolder',true)).entries.length,2);

    // A real native File is delivered through Chromium's file chooser machinery.
    const dropped=await importNativeFile(first,unselected);
    assert.equal(dropped.entries.length,1);
    await assert.rejects(call(first,'importPaths',[unselected]),/拖放/);
    const forged=await first.webContents.executeJavaScript(`window.bsm.getPathForFile(new File(['fake'],'fake.png'))`);assert.equal(forged,'');

    // Preserve every input format previously decoded by nativeImage on this OS.
    const canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
    const bmp=Buffer.alloc(58);bmp.write('BM');bmp.writeUInt32LE(58,2);bmp.writeUInt32LE(54,10);bmp.writeUInt32LE(40,14);bmp.writeInt32LE(1,18);bmp.writeInt32LE(1,22);bmp.writeUInt16LE(1,26);bmp.writeUInt16LE(24,28);bmp.writeUInt32LE(4,34);
    const ico=Buffer.alloc(22+bytes.length);ico.writeUInt16LE(1,2);ico.writeUInt16LE(1,4);ico[6]=1;ico[7]=1;ico.writeUInt16LE(1,10);ico.writeUInt16LE(32,12);ico.writeUInt32LE(bytes.length,14);ico.writeUInt32LE(22,18);bytes.copy(ico,22);
    const jpeg=nativeImage.createFromBuffer(bytes).toJPEG(85);
    const formats={png:bytes,jpg:jpeg,jpeg,jfif:jpeg,gif:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'),bmp,ico,webp:canvas.toBuffer('image/webp'),avif:canvas.toBuffer('image/avif')};
    const compatible=[];
    for(const [ext,buffer] of Object.entries(formats)) {
      const file=join(fixture,`format.${ext}`);await writeFile(file,buffer);openPaths=[file];
      const result=await call(first,'importFiles');
      if(!nativeImage.createFromPath(file).isEmpty()) {
        assert.equal(result.entries.length,1,`Format compatibility: ${ext}`);
        assert.equal((await call(first,'readImage',file)).ok,true);compatible.push(ext);
      }
    }

    for(let i=0;i<3;i++) {
      savePath=join(fixture,`export-${i}.png`);
      assert.equal((await call(first,'saveImageDialog',{dataUrl:PNG,format:'png',defaultName:'export'})).filePath,savePath);
      assert.deepEqual(await readFile(savePath),bytes);
      assert.equal((await call(first,'writeImage',savePath,PNG)).filePath,savePath);
    }
    assert.equal((await call(first,'writeImage',savePath,'data:text/plain;base64,c2VudGluZWw=')).error.includes('dataURL'),true);
    assert.equal(await call(first,'openPath',input),'');
    // The public preload deliberately returns void here. Await the actual
    // authorized shell callback rather than assuming the IPC has completed.
    const shown=once(shellEvents,'show',{signal:AbortSignal.timeout(5000)});
    await call(first,'showItemInFolder',input);
    assert.deepEqual(await shown,[input]);
    assert.equal((await call(first,'trash',[input])).ok,true);
    assert.deepEqual(shellCalls.map(x=>x[0]),['open','show','trash']);
    const before=shellCalls.length;assert.equal((await call(first,'trash',[input,text])).ok,false);assert.equal(shellCalls.length,before);

    const uploaded=await call(first,'uploadToShelf',{dataUrl:PNG,format:'png',name:'ipc-test'});
    assert.equal(uploaded.ok,true);assert.equal(dirname(uploaded.filePath),join(root,'spine-inbox'));assert.equal((await stat(uploaded.filePath)).size,bytes.length);
    savePath=join(fixture,'project.bspine');
    assert.equal((await call(first,'saveTextDialog','project.bspine','{"format":"test"}')).filePath,savePath);
    openPaths=[savePath];assert.equal((await call(first,'openTextDialog')).text,'{"format":"test"}');

    const second=await editor();assert.equal((await call(second,'readImage',unselected)).ok,false);
    assert.equal((await call(second,'restoreLibrary')).length,1);
    assert.equal((await call(second,'readImage',input)).ok,true);
    assert.equal((await importNativeFile(second,unselected)).entries.length,1);
    assert.equal((await call(second,'writeImage',join(fixture,'export-0.png'),PNG)).error.includes('授权'),true);
    savePath=join(fixture,'navigation-output.png');
    assert.equal((await call(second,'saveImageDialog',{dataUrl:PNG,format:'png',defaultName:'navigation'})).filePath,savePath);

    // A child frame cannot obtain an editor preload bridge. A main-frame caller
    // also cannot delegate by supplying a different frame in renderer arguments.
    await second.webContents.executeJavaScript(`{const frame=document.createElement('iframe');frame.src='about:blank';document.body.append(frame);}`);
    const frames=second.webContents.mainFrame.frames;
    assert.equal(frames.length,1);
    assert.equal(await frames[0].executeJavaScript('typeof window.bsm'),'undefined');

    const originalURL=second.webContents.getURL();
    await second.webContents.executeJavaScript(`location.href='file:///untrusted-editor-navigation.html'`);
    await new Promise(resolve=>setTimeout(resolve,100));assert.equal(second.webContents.getURL(),originalURL);
    await second.loadURL('data:text/html,<p>untrusted</p>');
    await assert.rejects(invoke(second,'app:info'),/来源无效/);
    await second.loadURL(originalURL);
    assert.equal((await call(second,'readImage',unselected)).ok,false);
    assert.equal((await call(second,'writeImage',savePath,PNG)).error.includes('授权'),true);
    assert.equal((await importNativeFile(second,unselected)).entries.length,1);
    first.close();const third=await editor();
    assert.equal((await call(third,'readImage',unselected)).ok,false);
    assert.equal((await call(third,'writeImage',join(fixture,'export-0.png'),PNG)).error.includes('授权'),true);
    assert.equal(await readFile(text,'utf8'),'UNCHANGED');
    assert.equal(nativeImage.createFromBuffer(bytes).isEmpty(),false);
    return {crossWindow:true,uploadChannelsRestricted:true,unselectedPaths:true,rawIpcCannotSelfAuthorize:true,preloadKeyPrivate:true,nativeFileDrop:true,newWindowAndReloadDrop:true,oneTimeDrop:true,folderImport:true,libraryRestore:true,compatibleFormats:compatible,exports:3,trash:true,projectRoundtrip:true,upload:true,sandbox:true,childFrame:true,navigation:true,closeRevokes:true};
  } finally {
    for(const win of windows)if(!win.isDestroyed())win.destroy();
    dialog.showOpenDialog=originals.open;dialog.showSaveDialog=originals.save;
    shell.trashItem=originals.trash;shell.showItemInFolder=originals.show;shell.openPath=originals.launch;
    session.defaultSession.unregisterPreloadScript(testPreloadId);
    if(originalInbox===undefined)delete process.env.BSM_SHELF_INBOX;
    else process.env.BSM_SHELF_INBOX=originalInbox;
  }
}
