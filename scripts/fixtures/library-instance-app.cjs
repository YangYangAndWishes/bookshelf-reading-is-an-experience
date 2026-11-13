// Test-only launcher: use the real production entry with an isolated userData
// directory. Control messages and IO observation never ship in the App.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {syncBuiltinESMExports}=require('node:module');
const [project,profile,delay]=process.argv.slice(2);
const report=value=>process.send(value);
app.setAppPath(project);app.setPath('userData',profile);
const page=pathToFileURL(path.join(project,'renderer/index.html')).href;
let releaseStartup,releaseSave,holdSave=false,libraryIO=0,focusCalls=0;
const isLibrary=file=>{
  if(typeof file!=='string')return false;
  const rel=path.relative(profile,file);
  return rel&&!path.isAbsolute(rel)&&!rel.startsWith('..')&&/^(bookshelf-|themes[\\/]|spine[\\/]|reader[\\/])/.test(rel);
};
for(const name of ['readFile','readdir','mkdir','open','rename','rm']) {
  const original=fs.promises[name];
  fs.promises[name]=async function(...args){
    if(isLibrary(args[0])||isLibrary(args[1])){libraryIO++;report({event:'library-io',name});}
    if(name==='rename'&&holdSave&&path.basename(String(args[1]))==='bookshelf-settings.json') {
      holdSave=false;await new Promise(resolve=>{releaseSave=resolve;report({event:'save-blocked'});});
    }
    return original.apply(this,args);
  };
}
syncBuiltinESMExports();
const loadFile=BrowserWindow.prototype.loadFile,focus=BrowserWindow.prototype.focus;
BrowserWindow.prototype.focus=function(...args){focusCalls++;return focus.apply(this,args);};
BrowserWindow.prototype.loadFile=function(file,...args){
  if(delay==='delay'&&path.resolve(file)===path.join(project,'renderer/index.html')&&!releaseStartup) {
    return new Promise((resolve,reject)=>{releaseStartup=()=>loadFile.call(this,file,...args).then(resolve,reject);report({event:'startup-blocked'});});
  }
  return loadFile.call(this,file,...args);
};
const main=()=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL()===page)||BrowserWindow.getAllWindows().find(win=>['书架','书架 Plus'].includes(win.getTitle()));
app.on('browser-window-created',(_event,win)=>{
  report({event:'window-created'});
  win.webContents.on('did-finish-load',async()=>{
    if(win.webContents.getURL()!==page)return;
    try{await win.webContents.executeJavaScript(`(async()=>{
      const started=performance.now();
      while(!window.__bookshelfDev?.startupReady){
        if(performance.now()-started>10000)throw Error('Instance fixture: development startup bridge was not installed');
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      await window.__bookshelfDev.startupReady;
    })()`);report({event:'ready'});}catch(error){report({event:'fixture-error',error:error.message});}
  });
});
app.on('second-instance',()=>report({event:'second-instance'}));
app.on('before-quit',()=>report({event:'quitting'}));
process.on('message',async command=>{
  let id;
  try {
    id=command.id;const win=main();let value;
    if(command.kind==='release-startup'){releaseStartup();value=true;}
    else if(command.kind==='release-save'){releaseSave();value=true;}
    else if(command.kind==='hold-save'){holdSave=true;value=true;}
    else if(command.kind==='hold-next-paint') {
      const contents=win.webContents,capture=contents.capturePage.bind(contents);let held=true;
      contents.capturePage=(...args)=>{
        if(!held)return capture(...args);held=false;
        return new Promise((_resolve,reject)=>{
          contents.once('destroyed',()=>reject(Error('Controlled owner closed during frame handoff')));
          report({event:'paint-blocked'});
        });
      };
      value=true;
    }
    else if(command.kind==='quit'){app.quit();value=true;}
    else if(command.kind==='minimize'){win.minimize();value=true;}
    else if(command.kind==='close-main'){report({event:'close-main-start',windows:BrowserWindow.getAllWindows().map(item=>({id:item.id,title:item.getTitle(),visible:item.isVisible()}))});win.close();value=true;}
    else if(command.kind==='state')value={visible:win?.isVisible(),minimized:win?.isMinimized(),focused:win?.isFocused(),bounds:win?.getBounds(),windowId:win?.id,focusCalls,libraryIO,edgeVisuals:BrowserWindow.getAllWindows().filter(item=>item.getTitle()==='书架侧边预览').length};
    else if(command.kind==='aux-state') {
      const reader=win.contentView.children.find(view=>view.webContents?.getURL().includes('/modules/bookshelf/renderer/index.html'))?.webContents;
      const editor=BrowserWindow.getAllWindows().find(item=>item.webContents.getURL().includes('/bookspine-maker/out/renderer/'));
      value={readerId:reader?.id,readerReady:reader?await reader.executeJavaScript('window.__mountedReaderReady'):false,editorId:editor?.webContents.id,editorLoading:editor?.webContents.isLoading(),editorDraft:editor&&!editor.webContents.isLoading()?await editor.webContents.executeJavaScript('window.__f04DraftMarker'):null};
    }
    else if(command.kind==='js-editor') {
      const editor=BrowserWindow.getAllWindows().find(item=>item.webContents.getURL().includes('/bookspine-maker/out/renderer/'));
      value=await editor.webContents.executeJavaScript(command.source);
    }
    else if(command.kind==='js')value=await win.webContents.executeJavaScript(command.source);
    else throw Error('Unknown fixture command');
    report({event:'response',id,value});
  }catch(error){report({event:'response',id,error:error.stack||error.message});}
});
import(pathToFileURL(path.join(project,'src/main.mjs')).href).catch(error=>{report({event:'fixture-error',error:error.stack});app.exit(1);});
