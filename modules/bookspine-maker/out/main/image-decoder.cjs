'use strict';
const {BrowserWindow,ipcMain,app}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const active=new Set();

// Keep Electron's original nativeImage decoder/thumbnail quality and all its
// supported formats, but run it in a disposable, hidden renderer process.
async function decodeEntryImage(data,ext,owner,{timeoutMs=5*60*1000}={}) {
  if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('解析超时设置无效');
  let directory,win,deadline;
  try {
    let file;
    if(ext==='ico') {
      directory=await fs.mkdtemp(path.join(app.getPath('userData'),'.bsm-icon-'));
      file=path.join(directory,'image.ico');await fs.writeFile(file,data.buffer,{flag:'wx'});
    }
    if(owner.isDestroyed())throw Error('图片编辑器已关闭');
    win=new BrowserWindow({show:false,title:'Bookshelf image parser',webPreferences:{preload:path.join(__dirname,'image-decoder-preload.cjs'),sandbox:false,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    active.add(win);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',event=>event.preventDefault());
    return await new Promise((resolve,reject)=>{
      const channel='bsm:decoded:'+randomUUID();let value,failure,received=false;
      const cancel=()=>{failure||=Object.assign(Error('图片编辑器已关闭'),{code:'PARSE_CANCELLED'});if(!win.isDestroyed())win.destroy();};
      const reply=(event,result)=>{
        if(event.sender!==win.webContents||event.senderFrame!==event.sender.mainFrame)return;
        if(result?.ok){value=result.value;received=true;}else failure=Error(result?.error||'图片解析失败');
        win.destroy();
      };
      ipcMain.on(channel,reply);owner.once('closed',cancel);
      win.once('closed',()=>{
        clearTimeout(deadline);
        ipcMain.removeListener(channel,reply);owner.removeListener('closed',cancel);
        if(received&&!failure)resolve(value);else reject(failure||Error('图片解析进程异常退出，源文件未修改'));
      });
      win.webContents.once('render-process-gone',()=>{failure||=Error('图片解析进程异常退出，源文件未修改');win.destroy();});
      win.webContents.once('preload-error',(_event,_path,error)=>{failure||=error;win.destroy();});
      deadline=setTimeout(()=>{
        failure=Object.assign(Error('图片解析进程超时，已终止本次处理，源文件未修改'),{code:'PARSE_TIMEOUT'});
        const contents=win.webContents,pid=contents.getOSProcessId();
        if(pid>0&&(owner.isDestroyed()||pid!==owner.webContents.getOSProcessId()))contents.forcefullyCrashRenderer();
        if(!win.isDestroyed())win.destroy();
      },timeoutMs);
      win.webContents.once('dom-ready',()=>win.webContents.send('bsm:decode',{buffer:ext==='ico'?null:data.buffer,file,channel}));
      win.loadURL('about:blank').catch(error=>{failure||=error;if(!win.isDestroyed())win.destroy();});
    });
  } catch(error) {
    if(error.code!=='PARSE_CANCELLED'&&!owner.isDestroyed())owner.webContents.send('bsm:parse-error','图片解析失败：'+error.message);
    throw error;
  } finally {
    clearTimeout(deadline);
    active.delete(win);if(win&&!win.isDestroyed())win.destroy();
    if(directory) {await fs.rm(path.join(directory,'image.ico'),{force:true});await fs.rmdir(directory);}
  }
}
app.on('before-quit',()=>{for(const win of active)if(!win.isDestroyed())win.destroy();});
module.exports={decodeEntryImage};
