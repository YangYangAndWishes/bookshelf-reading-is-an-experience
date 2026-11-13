import assert from 'node:assert/strict';
import {app,ipcMain,protocol} from 'electron';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createCanvas} from '@napi-rs/canvas';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async predicate=>{for(let i=0;i<400;i++){if(await predicate())return;await pause(10)}throw Error('Startup state timed out')};

export async function runStartupUiRegressions({root,themes,create,getWindow,loaded,scan,snapshot,saveSettings}) {
  const closedListeners=app.listeners('window-all-closed'),keepRunning=()=>{};
  for(const listener of closedListeners)app.removeListener('window-all-closed',listener);
  app.on('window-all-closed',keepRunning);
  const canvas=createCanvas(32,64),ctx=canvas.getContext('2d');ctx.fillStyle='#31546a';ctx.fillRect(0,0,32,64);
  const image=canvas.toDataURL('image/png');
  const fontData='data:font/ttf;base64,'+(await readFile(join(root,'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'))).toString('base64');
  const theme=await themes.save({name:'Startup fixture',background:{image,color:'#172b39'},foreground:[],spines:Object.fromEntries(Array.from({length:36},(_,i)=>['B'+String(i+1).padStart(2,'0'),{image}])),typography:{fontData,family:'serif',color:'#ffffff'}},true);
  await themes.setPreferences({activeId:theme.id});await saveSettings({zoomIndex:1,shelfStyle:{align:'left',platePos:2}});
  await scan(join(root,'samples/bookshelf'));
  let stateGate,assetGate,failState=false,failAssets=false,stateRequested=false,assetRequested=false;
  const installProtocol=()=>{
    protocol.unhandle('themeasset');protocol.handle('themeasset',async request=>{
      assetRequested=true;if(assetGate)await assetGate.promise;
      if(failAssets)return new Response(null,{status:404});
      const ref=themes.parseAssetURL(request.url),bytes=await themes.loadAsset(ref.id,ref.file,ref.cross);
      return new Response(bytes,{headers:{'Content-Type':ref.file.endsWith('.png')?'image/png':'font/ttf','Access-Control-Allow-Origin':'*'}});
    });
  };
  ipcMain.removeHandler('themes:state');ipcMain.handle('themes:state',async()=>{
    stateRequested=true;if(stateGate)await stateGate.promise;
    if(failState)throw Error('Simulated theme read failure');return themes.run(()=>themes.state());
  });
  installProtocol();
  let win;
  try{
    stateGate=deferred();assetGate=deferred();create();win=getWindow();
    const capture=win.webContents.capturePage;let preparedFrame;
    win.webContents.capturePage=async(...args)=>{
      assert.equal(win.isVisible(),false,'Startup capture showed the native window early');
      preparedFrame=await capture.apply(win.webContents,args);
      assert.equal(win.isVisible(),false,'Capturing a prepared frame revealed the native window');return preparedFrame;
    };
    const events=[];
    for(const name of ['show','hide','move','moved','close'])win.on(name,()=>events.push({event:name,bounds:win.getBounds()}));
    const js=code=>win.webContents.executeJavaScript(code);
    await wait(()=>stateRequested);
    assert.equal(win.isVisible(),false,'Native window appeared while saved theme was delayed');
    await wait(()=>js('!!window.__bookshelfDev'));
    assert.deepEqual(await js("({pending:document.documentElement.classList.contains('startup-pending'),shelves:document.getElementById('shelves').childElementCount,foreground:document.getElementById('theme-foreground').childElementCount})"),{pending:true,shelves:0,foreground:0});
    await js(`(()=>{
      const stats=window.startupBitmapStats={created:0,closed:0,decodeCalls:0},create=window.createImageBitmap;
      window.createImageBitmap=async(...args)=>{const bitmap=await create(...args),close=bitmap.close.bind(bitmap);stats.created++;bitmap.close=()=>{stats.closed++;close()};return bitmap};
      Image.prototype.decode=()=>{stats.decodeCalls++;throw Error('Hidden-window decode must not delay startup')};
    })()`);
    const update=structuredClone(snapshot());update.books[0].title='Latest startup sync';
    win.webContents.send('books:updated',update);
    await js('new Promise(resolve=>requestAnimationFrame(resolve))');
    assert.equal(await js("document.getElementById('shelves').childElementCount"),0,'Startup sync painted the default theme');
    stateGate.resolve();await wait(()=>assetRequested);
    assert.equal(win.isVisible(),false,'Native window appeared before image/font decode');
    assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),theme.id);
    assert.equal(await js("document.getElementById('zoom-label').textContent"),'80%');
    assetGate.resolve();await loaded();
    const first=await js('(async()=>{const startup=await window.__bookshelfDev.startupReady;return {startup,pending:document.documentElement.classList.contains("startup-pending"),fonts:[...document.fonts].map(font=>font.status),title:window.__bookshelfDev.getBooks()[0].title}})()');
    assert.equal(win.isVisible(),true,JSON.stringify({events,bounds:win.getBounds(),first}));assert.equal(first.startup.themeId,theme.id);assert.ok(first.startup.images>0);
    assert.equal(first.pending,false);assert.ok(first.fonts.length&&first.fonts.every(status=>status==='loaded'));assert.equal(first.title,'Latest startup sync');
    assert.ok(preparedFrame&&!preparedFrame.isEmpty());
    const pixel=preparedFrame.crop({x:8,y:100,width:1,height:1}).toBitmap();
    assert.deepEqual([pixel[2],pixel[1],pixel[0]],[0x31,0x54,0x6a],'The frame prepared before showing did not contain the saved theme background');
    const bitmaps=await js('window.startupBitmapStats');
    assert.equal(bitmaps.decodeCalls,0);assert.ok(bitmaps.created>0);assert.equal(bitmaps.closed,bitmaps.created,'Startup bitmap pixels were not released after showing the window');
    win.destroy();

    for(const kind of ['configuration','resources']){
      stateGate=null;assetGate=null;failState=kind==='configuration';failAssets=kind==='resources';
      create();win=getWindow();await loaded();
      const state=await win.webContents.executeJavaScript('(async()=>{await window.__bookshelfDev.startupReady;return {id:window.__bookshelfDev.getTheme().theme.id,pending:document.documentElement.classList.contains("startup-pending"),toast:document.getElementById("toast").textContent}})()');
      assert.equal(win.isVisible(),true);assert.equal(state.id,'simple');assert.equal(state.pending,false);assert.match(state.toast,/暂用简洁主题/);
      assert.equal((await themes.preferences()).activeId,theme.id,'Fallback overwrote saved theme selection');win.destroy();
    }
    return {delayedThemeHidden:true,noDefaultShelfPaint:true,preparedThemePixels:true,hiddenNativeFrameCapture:true,bufferedSync:true,savedZoom:true,imageDecode:true,independentBitmapDecode:true,decodedPixelsReleased:true,fontLoad:true,configurationFallback:true,resourceFallback:true,savedSelectionPreserved:true};
  }finally{
    stateGate?.resolve();assetGate?.resolve();
    if(win&&!win.isDestroyed())win.destroy();
    app.removeListener('window-all-closed',keepRunning);
    for(const listener of closedListeners)app.on('window-all-closed',listener);
  }
}
