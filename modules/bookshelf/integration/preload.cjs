const {contextBridge,ipcRenderer}=require('electron');
// The original bookcase is not a second library UI. Only its original reading
// overlays are presented; keeping the view visible lets PDF rendering advance.
window.addEventListener('DOMContentLoaded',()=>{for(const el of document.querySelectorAll('#main,.topbar'))el.style.visibility='hidden';});
const invoke=(command,...args)=>ipcRenderer.invoke('reader:invoke',command,args);
const api={
  restore:()=>invoke('snapshot'),openBook:id=>invoke('book',id),getPdfFile:id=>invoke('pdf',id),closeBook:async()=>true,
  getSettings:()=>invoke('settings'),setSettings:settings=>invoke('settings:set',settings),
  setAnnotations:(id,patch)=>invoke('annotations',id,patch),captureArea:rect=>invoke('capture',rect),
  excerptsState:()=>invoke('excerpts:state'),excerptsCreate:name=>invoke('excerpts:create',name),excerptsSelect:path=>invoke('excerpts:select',path),
  excerptsAppendText:text=>invoke('excerpts:append',text),excerptsSaveImage:(image,ext)=>invoke('excerpts:image',image,ext),
  getNewFiles:async()=>[],onBooksUpdated:()=>{},onToast:callback=>ipcRenderer.on('ui:toast',(_event,text)=>callback(text)),onSpineUploaded:()=>{},
  mountState:()=>invoke('mount'),leaveReader:kind=>invoke('leave',kind),
};
for(const name of ['selectFolder','selectFiles','scan','addFiles','addNewFiles','syncFolders','reorder','setSpineHeight','setSpineStyle','removeItems','removeSpines','moveSpines','createDecoration','createLayer','updateLayer','deleteLayer','openSpineMaker','probeSpineMaker','consumeSpineInbox','hideToSide'])api[name]=async()=>{throw new Error('请返回书架后进行此操作');};
contextBridge.exposeInMainWorld('bookshelf',api);
