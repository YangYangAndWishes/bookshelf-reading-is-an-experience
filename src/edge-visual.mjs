import {BrowserWindow,ipcMain} from 'electron';
import {fileURLToPath} from 'node:url';
import {isWindowFrame} from './ipc-permissions.mjs';

export function createEdgeVisual(onConfirm){
  let active;
  const pageURL = new URL('../renderer/edge-visual.html', import.meta.url).href;
  const source=event=>active&&isWindowFrame(event,active.window,pageURL)?active:null;
  ipcMain.handle('edge-visual:state',event=>{
    const current=source(event);if(!current)throw Error('侧边预览已关闭');return current.payload;
  });
  ipcMain.handle('edge-visual:ready',event=>{
    const current=source(event);if(!current)return false;
    current.window.showInactive();current.resolve(true);return true;
  });
  ipcMain.on('edge-visual:confirm',event=>{
    const current=source(event);if(current?.payload.kind==='peek')onConfirm();
  });
  const close=()=>{
    const current=active;active=null;
    if(current){current.resolve(false);if(!current.window.isDestroyed())current.window.destroy();}
  };
  return {
    close,get window(){return active?.window||null},get current(){return active},
    async open(payload,bounds){
      close();
      const window=new BrowserWindow({x:bounds.x,y:bounds.y,width:bounds.width,height:Math.min(bounds.height,200),
        frame:false,transparent:true,backgroundColor:'#00000000',hasShadow:false,show:false,
        resizable:false,movable:false,minimizable:false,maximizable:false,fullscreenable:false,
        skipTaskbar:true,focusable:false,
        webPreferences:{preload:fileURLToPath(new URL('./edge-visual-preload.cjs',import.meta.url)),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false},
      });
      window.setMenu(null);window.setAlwaysOnTop(true,'screen-saver');window.setIgnoreMouseEvents(payload.kind!=='peek');window.setBounds(bounds);
      let resolve;const ready=new Promise(r=>resolve=r);
      const current={window,payload,resolve};active=current;
      window.once('closed',()=>{resolve(false);if(active===current)active=null;});
      window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      window.webContents.on('will-navigate',event=>event.preventDefault());
      try{
        await window.loadFile(fileURLToPath(new URL('../renderer/edge-visual.html',import.meta.url)));
        if(!await ready||active!==current)return null;
        return current;
      }catch(error){const interrupted=window.isDestroyed()||active!==current;if(active===current)close();if(!interrupted)throw error;return null;}
    },
    async play(current,to,duration=340){
      if(!current||current!==active||current.window.isDestroyed())return false;
      try{return await current.window.webContents.executeJavaScript(`window.edgeVisualSlide(${JSON.stringify(to)},${duration})`)}catch{return false;}
    },
  };
}
