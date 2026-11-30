const {app,BrowserWindow,dialog,ipcMain,net}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path');
const {syncBuiltinESMExports}=require('node:module');
const {pathToFileURL}=require('node:url');
const [project,profile]=process.argv.slice(2);
// Window fixtures use painted frames for readiness, including while another window covers them.
for(const flag of ['disable-background-timer-throttling','disable-backgrounding-occluded-windows','disable-renderer-backgrounding'])app.commandLine.appendSwitch(flag);
app.setAppPath(project);app.setPath('userData',profile);
const report=value=>process.connected&&process.send(value);
const main=()=>BrowserWindow.getAllWindows().find(win=>win.webContents.getURL()===pathToFileURL(path.join(project,'renderer/index.html')).href);
let armed,count=0,release,selected,inboxCleanupCrash=false;
const freshMetrics=()=>({reads:[],directories:[],journalBytes:0,wire:[],assets:[],recoveryMs:null});
let metrics=freshMetrics(),recoveryStart;
if(process.env.BOOKSHELF_PERF_TEST==='1'){
  const read=fs.readFile,list=fs.readdir,open=fs.open;
  fs.readFile=async(...args)=>{const value=await read(...args);const file=String(args[0]);if(file.startsWith(profile))metrics.reads.push({file:path.relative(profile,file),bytes:Buffer.byteLength(value)});if(file.endsWith(path.join('.bookshelf-transaction','manifest.json'))&&JSON.parse(String(value)).state==='prepared'&&!recoveryStart)recoveryStart=performance.now();return value;};
  fs.readdir=async(...args)=>{metrics.directories.push(String(args[0]));return list(...args);};
  fs.open=async(...args)=>{const handle=await open(...args);if(String(args[0]).includes('.bookshelf-transaction')){const write=handle.writeFile.bind(handle);handle.writeFile=async(value,...rest)=>{metrics.journalBytes+=Buffer.byteLength(value);return write(value,...rest);};}return handle;};
  const handle=ipcMain.handle.bind(ipcMain),fetch=net.fetch.bind(net);
  ipcMain.handle=(channel,fn)=>handle(channel,async(...args)=>{const value=await fn(...args);if(value?.shelfWire||value?.books&&value?.layers)metrics.wire.push({channel,bytes:Buffer.byteLength(JSON.stringify(value))});return value;});
  net.fetch=(url,...args)=>{if(String(url).includes('/spine/'))metrics.assets.push(String(url));return fetch(url,...args);};
}
const choose=dialog.showOpenDialog.bind(dialog);
dialog.showOpenDialog=async(...args)=>selected===undefined?choose(...args):{canceled:selected===null,filePaths:selected?[selected]:[]};
const business=file=>{const relative=path.relative(profile,String(file)).replaceAll('\\','/');if(armed?.themeSnapshot&&/^themes\/\.applied\/theme-[a-f0-9-]{36}\.json$/.test(relative))return true;return /^(bookshelf-(shelf|folders|settings)\.json|bookshelf-layers\/[^/]+\.json|spine\/[^/]+\.(png|jpg|jpeg|gif|webp)|themes\/(?:theme-[a-f0-9-]{36}\/theme\.json|\.recovery\/(?:theme|damaged)-[a-f0-9-]{36}\.json))$/.test(relative);};
async function before(file) {
  if(!armed||!business(file))return;
  count++;report({event:'step',file:path.relative(profile,String(file)),count});
  if(count!==armed.at)return;
  const mode=armed.mode;if(mode!=='crash')armed=null;
  if(mode==='fail')throw Object.assign(Error('Controlled business save failure'),{code:'EIO'});
  if(mode==='pause')await new Promise(resolve=>{release=resolve;report({event:'paused'});});
}
const rename=fs.rename,remove=fs.rm;
fs.rename=async(source,target)=>{await before(target);await rename(source,target);if(armed?.mode==='crash'&&business(target)&&count===armed.at)process.exit(93);};
fs.rm=async(file,options)=>{await before(file);const result=await remove(file,options);if(inboxCleanupCrash&&/spine-inbox[\\/]jobs[\\/].+\.ready[\\/]image\.png$/.test(String(file)))process.exit(94);if(recoveryStart&&String(file).endsWith('.bookshelf-transaction')){metrics.recoveryMs=performance.now()-recoveryStart;recoveryStart=null;}return result;};
syncBuiltinESMExports();
app.on('browser-window-created',(_event,win)=>win.webContents.on('did-finish-load',async()=>{
  if(win!==main())return;
  try{await win.webContents.executeJavaScript(`(async()=>{
    const started=performance.now();
    while(!window.__bookshelfDev?.startupReady){
      if(performance.now()-started>10000)throw Error('Transaction fixture: development startup bridge was not installed');
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    await window.__bookshelfDev.startupReady;
  })()`);report({event:'ready'});}catch(error){report({event:'fixture-error',error:error.message});}
}));
process.on('message',async message=>{
  try {
    let value;
    if(message.kind==='arm'){armed={mode:message.mode,at:message.at,themeSnapshot:message.themeSnapshot===true};count=0;value=true;}
    else if(message.kind==='inbox-cleanup-crash'){inboxCleanupCrash=true;value=true;}
    else if(message.kind==='editor-js'){const editor=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().replaceAll('\\','/').includes('/bookspine-maker/out/renderer/index.html'));if(!editor)throw Error('Editor not mounted');value=await editor.webContents.executeJavaScript(message.source);}
    else if(message.kind==='editor-close'){const editor=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().replaceAll('\\','/').includes('/bookspine-maker/out/renderer/index.html'));editor?.close();value=true;}
    else if(message.kind==='metrics-reset'){metrics=freshMetrics();value=true;}
    else if(message.kind==='metrics'){value={...metrics,memory:process.memoryUsage(),nativeMemory:await process.getProcessMemoryInfo(),processes:app.getAppMetrics().map(({type,memory})=>({type,memory}))};}
    else if(message.kind==='release'){release?.();release=null;value=true;}
    else if(message.kind==='js')value=await main().webContents.executeJavaScript(message.source);
    else if(message.kind==='minimum-content-height'){
      const win=main(),[width,height]=win.getContentSize();
      if(height<message.height)win.setContentSize(width,message.height);
      value=win.getContentSize();
    }
    else if(message.kind==='capture'){
      if(message.width){main().setMinimumSize(0,0);main().setContentSize(message.width,900);}
      await main().webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await fs.writeFile(message.file,(await main().webContents.capturePage()).toPNG());value=true;
    }
    else if(message.kind==='choose'){selected=message.file;value=true;}
    else if(message.kind==='input'){main().webContents.sendInputEvent(message.input);value=true;}
    else if(message.kind==='keyboard-focus'){
      // Exercise Chromium's :focus-visible in a nonactivating test window.
      const debuggerApi=main().webContents.debugger;
      if(message.enabled)debuggerApi.attach();
      await debuggerApi.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:message.enabled});
      if(!message.enabled)debuggerApi.detach();
      value=true;
    }
    else if(message.kind==='reader-js'){const guest=main().contentView.children.find(view=>view.webContents?.getURL().replaceAll('\\','/').includes('/modules/bookshelf/renderer/index.html'));if(!guest)throw Error('Reader not mounted');value=await guest.webContents.executeJavaScript(message.source);}
    else if(message.kind==='reader-mounted')value=main().contentView.children.some(view=>view.webContents?.getURL().replaceAll('\\','/').includes('/modules/bookshelf/renderer/index.html'));
    else if(message.kind==='quit'){app.quit();value=true;}
    else throw Error('Unknown test command');
    report({event:'response',id:message.id,value});
  }catch(error){report({event:'response',id:message.id,error:error.stack||error.message});}
});
import(pathToFileURL(path.join(project,'src/main.mjs')).href).catch(error=>{report({event:'fixture-error',error:error.stack});app.exit(1);});
