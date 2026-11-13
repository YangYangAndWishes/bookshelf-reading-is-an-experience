// Test the production branch in native Electron, with an isolated profile.
// This is not a substitute for running a signed installer on each platform.
const {app,BrowserWindow,ipcMain}=require('electron');
const {mkdtempSync,mkdirSync,writeFileSync,existsSync}=require('node:fs');
const path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'../..');
mkdirSync(path.join(root,'.smoke-artifacts'),{recursive:true});
const work=mkdtempSync(path.join(root,'.smoke-artifacts/production-'));
app.setAppPath(root);app.setPath('userData',path.join(work,'profile'));
Object.defineProperty(app,'isPackaged',{value:true});
// Host integration locates the embedded editor under resourcesPath.
Object.defineProperty(process,'resourcesPath',{value:path.join(root,'modules')});
process.argv.push('--smoke','--smoke-ui');
const marker=path.join(work,'selftest-executed');
const selftest=path.join(work,'unexpected-selftest.cjs');
writeFileSync(selftest,`require('node:fs').writeFileSync(${JSON.stringify(marker)},'unexpected');module.exports.run=()=>99;`);
process.env.BSM_SELFTEST=selftest;
const handlers=new Set(),handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(name,fn)=>{handlers.add(name);return handle(name,fn);};
const timer=setTimeout(()=>{console.error('Production boundary timed out');app.exit(1);},45000);
let checked=false;
app.on('browser-window-created',(_event,win)=>win.webContents.once('did-finish-load',async()=>{
  if(checked||win.webContents.getURL()!==pathToFileURL(path.join(root,'renderer/index.html')).href)return;
  checked=true;
  try{
    assert.equal(app.getPath('userData'),path.join(work,'profile'),'Smoke flags must not switch production profile');
    const state=await win.webContents.executeJavaScript(`({development:window.bookshelf.development,dev:typeof window.__bookshelfDev,consume:typeof window.bookshelf.consumeSpineInbox,examples:typeof window.bookshelf.installSceneExamples,body:!!document.querySelector('#shelves')})`);
    assert.deepEqual(state,{development:false,dev:'undefined',consume:'undefined',examples:'undefined',body:true});
    assert.equal(handlers.has('spine-maker:consume'),false);
    assert.equal(handlers.has('scene:examples'),false);
    const book=path.join(work,'book.txt');writeFileSync(book,'Test book\n\nChapter one.');
    await win.webContents.executeJavaScript(`window.bookshelf.addFiles(${JSON.stringify([book])})`);
    const opened=await win.webContents.executeJavaScript(`window.bookshelf.openSpineMaker(${JSON.stringify(book)})`);assert.equal(opened.ok,true,opened.error);
    const editor=BrowserWindow.getAllWindows().find(item=>item!==win&&item.webContents.getURL().includes('bookspine-maker'))||BrowserWindow.getAllWindows().find(item=>item!==win);
    assert.ok(editor);if(editor.webContents.isLoading())await new Promise(resolve=>editor.webContents.once('did-finish-load',resolve));
    assert.equal(await editor.webContents.executeJavaScript('typeof window.bsm.uploadToShelf'),'function');
    assert.equal(existsSync(marker),false,'Packaged editor must ignore BSM_SELFTEST');
    editor.close();
    await win.webContents.executeJavaScript(`(async()=>{const {theme}=await window.bookshelf.themeState();return window.bookshelf.openThemePreview({theme});})()`);
    const preview=BrowserWindow.getAllWindows().find(item=>item!==win&&item.getParentWindow()===win);assert.ok(preview);
    assert.deepEqual(await preview.webContents.executeJavaScript(`({development:window.bookshelf.development,dev:typeof window.__bookshelfDev})`),{development:false,dev:'undefined'});
    console.log('PRODUCTION_BOUNDARY_OK '+JSON.stringify({...state,previewDisabled:true}));clearTimeout(timer);app.exit(0);
  }catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
}));
import(pathToFileURL(path.join(root,'src/main.mjs')).href).catch(error=>{console.error(error);app.exit(1);});
