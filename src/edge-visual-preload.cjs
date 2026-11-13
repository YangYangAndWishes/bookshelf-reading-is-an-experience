const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('edgeVisual',{
  state:()=>ipcRenderer.invoke('edge-visual:state'),
  ready:()=>ipcRenderer.invoke('edge-visual:ready'),
  confirm:()=>ipcRenderer.send('edge-visual:confirm'),
});
