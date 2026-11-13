import {BrowserWindow,ipcMain} from 'electron';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {captureWindowFrame} from './window-startup.mjs';
import {PROCESS_TIMEOUT_MS,validateProcessTimeout,processTimeoutError,terminateRenderer} from './process-deadline.mjs';

// Use exactly the existing PDF engine, page and scale. The hidden renderer is
// disposable so a bad page cannot kill or synchronously block the shelf UI.
export async function renderPdfCover(file,owner,{timeoutMs=PROCESS_TIMEOUT_MS}={}) {
  validateProcessTimeout(timeoutMs);
  const win=new BrowserWindow({show:false,width:800,height:600,webPreferences:{preload:fileURLToPath(new URL('./pdf-cover-preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const channel='pdf-cover:'+randomUUID();let complete=false,timer,deadline;
  const reading=new AbortController();
  win.webContents.on('console-message',({message})=>console.warn('[pdf cover]',message));
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  try {
    return await new Promise((resolve,reject)=>{
      let value,failure,received=false;
      const close=()=>{if(!win.isDestroyed())win.destroy();};
      const cancel=()=>{failure=Object.assign(Error('书架窗口已关闭'),{code:'PARSE_CANCELLED'});reading.abort();close();};
      const reply=(event,result)=>{
        if(event.sender!==win.webContents||event.senderFrame!==event.sender.mainFrame)return;
        if(result?.ok){received=true;value=result.value;}else failure=Error(result?.error||'PDF 封面解析失败');
        close();
      };
      ipcMain.on(channel,reply);owner.once('closed',cancel);
      win.once('closed',()=>{
        complete=true;clearTimeout(timer);clearTimeout(deadline);reading.abort();ipcMain.removeListener(channel,reply);owner.removeListener('closed',cancel);
        if(received&&!failure)resolve(value);else reject(failure||Error('PDF 封面解析进程异常退出，源文件未修改'));
      });
      win.webContents.once('render-process-gone',()=>{failure||=Error('PDF 封面解析进程异常退出，源文件未修改');close();});
      win.webContents.once('preload-error',(_event,_path,error)=>{failure||=error;close();});
      deadline=setTimeout(()=>{
        failure=processTimeoutError('PDF 封面解析');reading.abort();
        terminateRenderer(win.webContents,owner.webContents);close();
      },timeoutMs);
      // PDF.js display rendering schedules animation frames. Capturing the
      // hidden view makes those frames available without showing a window.
      const paint=async()=>{
        if(complete||win.isDestroyed())return;
        try{await captureWindowFrame(win.webContents);}catch(error){if(!complete){failure||=error;close();}}
        if(!complete)timer=setTimeout(paint,16);
      };
      (async()=>{
        try {
          const bytes=await readFile(file,{signal:reading.signal});
          if(complete)return;
          if(owner.isDestroyed()){cancel();return;}
          await win.loadFile(fileURLToPath(new URL('../renderer/pdf/cover-process.html',import.meta.url)));
          if(complete)return;
          win.webContents.send('pdf-cover:run',{bytes,channel});paint();
        }catch(error){failure||=error;close();}
      })();
    });
  }finally{complete=true;clearTimeout(timer);clearTimeout(deadline);reading.abort();if(!win.isDestroyed())win.destroy();}
}
