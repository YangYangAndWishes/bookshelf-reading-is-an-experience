import { app, BrowserWindow, ipcMain } from 'electron';
import { fileURLToPath } from 'node:url';
import { previewShelf } from './preview-layout.mjs';
import {holdWindowForStartup,capturePresentedFrame} from './window-startup.mjs';
import {isWindowFrame} from './ipc-permissions.mjs';

export function registerThemePreview({parent,snapshot,settings,preferences,measureScene,measureSpineDecorations}) {
  const previews=new Map();
  const pageURL = new URL('../renderer/index.html', import.meta.url).href;
  const stateFor=event=>{
    const state=previews.get(event.sender.id);
    if(!state || !isWindowFrame(event,state.window,pageURL))throw new Error('预览窗口已关闭或来源无效');
    return state;
  };
  ipcMain.on('themes:previewDevelopment',event=>{
    let development=false;
    if(!app.isPackaged){try{stateFor(event);development=true;}catch{}}
    event.returnValue=development;
  });
  ipcMain.handle('themes:previewState',event=>stateFor(event).snapshot);
  ipcMain.handle('themes:previewClose',event=>{stateFor(event).window.close();return true;});
  ipcMain.handle('themes:previewReady',async event=>{const {startup}=stateFor(event);await capturePresentedFrame(event.sender);startup.prepared();return startup.ready;});
  ipcMain.handle('themes:preview',async(event,{theme,layout,zoom}={})=>{
    const owner=parent();
    if(!isWindowFrame(event,owner,pageURL))throw new Error('无法打开主题预览');
    const existing=[...previews.values()][0];
    if(existing){existing.window.focus();return true;}
    if(!theme || typeof theme.name!=='string')throw new Error('主题无效');
    const current=snapshot();
    const scene=await measureScene(layout||current.scene,current.layers,theme);
    await measureSpineDecorations(current.books,theme);
    const shelf=previewShelf(current,scene,{measured:true});
    const prefs={...await preferences(),activeId:theme.id};
    const savedSettings=await settings();
    savedSettings.scaleUnified=true;
    const [width,height]=owner.getSize();
    const child=new BrowserWindow({
      parent:owner,modal:true,width,height,show:false,autoHideMenuBar:true,
      backgroundColor:theme.background?.color||'#f4f1e9',title:`主题预览 · ${theme.name}`,
      webPreferences:{preload:fileURLToPath(new URL('./theme-preview-preload.cjs',import.meta.url)),contextIsolation:true,nodeIntegration:false,sandbox:true},
    });
    child.setMenu(null);
    const id=child.webContents.id;
    const startup=holdWindowForStartup(child);
    previews.set(id,{window:child,startup,snapshot:{shelf,settings:savedSettings,state:{theme,preferences:prefs,list:[{id:theme.id,name:theme.name,builtin:theme.builtin}]}}});
    child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    child.webContents.on('will-navigate',event=>event.preventDefault());
    child.webContents.on('page-title-updated',event=>event.preventDefault());
    child.once('closed',()=>{previews.delete(id);if(!owner.isDestroyed())owner.focus();});
    try {
      await Promise.all([child.loadFile(fileURLToPath(new URL('../renderer/index.html',import.meta.url))),startup.ready]);
      if(!child.isDestroyed())child.focus();
      return true;
    }catch(error){if(!child.isDestroyed())child.destroy();throw error;}
  });
}
