// Test-only session preload. Production windows never register this script.
const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('ipcTest', {
  invoke:(channel,...args)=>ipcRenderer.invoke(channel,...args),
});
