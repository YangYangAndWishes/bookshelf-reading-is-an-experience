"use strict";
const electron = require("electron");
// Only this isolated preload receives the per-window signing key. The main
// process requires an attestation of a native File, not a claimed path string.
const dropGrants = new Map();
const inputKeyHex = process.argv.filter(value=>value.startsWith('--bsm-input-key=')).at(-1)?.slice('--bsm-input-key='.length);
let signingKey;
const hex=bytes=>Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
async function authorizeNativeFile(path) {
  if(!/^[a-f0-9]{64}$/.test(inputKeyHex))throw Error('拖放授权不可用');
  signingKey ||= globalThis.crypto.subtle.importKey('raw',Uint8Array.from(inputKeyHex.match(/../g),value=>parseInt(value,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  // Use the main process's deadline; renderer clocks may differ by a few ms.
  const {id:context,expires}=await electron.ipcRenderer.invoke('library:dropContext');
  const nonce=hex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const payload=JSON.stringify(['bsm-drop-v1',context,path,nonce,expires]);
  const mac=hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC',await signingKey,new TextEncoder().encode(payload))));
  return electron.ipcRenderer.invoke('library:authorizeDrop',path,{context,nonce,expires,mac});
}
const api = {
  importFiles: () => electron.ipcRenderer.invoke("library:importFiles"),
  importFolder: (recursive) => electron.ipcRenderer.invoke("library:importFolder", recursive),
  importPaths: async (paths, recursive = true) => {
    await Promise.all(paths.map(p => dropGrants.get(p)));
    for (const p of paths) dropGrants.delete(p);
    return electron.ipcRenderer.invoke("library:importPaths", paths, recursive);
  },
  restoreLibrary: () => electron.ipcRenderer.invoke("library:restore"),
  persistLibrary: (paths) => electron.ipcRenderer.invoke("library:persist", paths),
  readImage: (filePath) => electron.ipcRenderer.invoke("fs:readImage", filePath),
  refreshEntry: (filePath) => electron.ipcRenderer.invoke("fs:refreshEntry", filePath),
  exists: (filePath) => electron.ipcRenderer.invoke("fs:exists", filePath),
  saveImageDialog: (req) => electron.ipcRenderer.invoke("dialog:saveImage", req),
  writeImage: (filePath, dataUrl) => electron.ipcRenderer.invoke("fs:writeImage", filePath, dataUrl),
  uniquePath: (dir, base, ext) => electron.ipcRenderer.invoke("fs:uniquePath", dir, base, ext),
  defaultOutputDir: (sourcePath) => electron.ipcRenderer.invoke("fs:defaultOutputDir", sourcePath),
  showItemInFolder: (p) => {
    void electron.ipcRenderer.invoke("shell:showItemInFolder", p);
  },
  openPath: (p) => electron.ipcRenderer.invoke("shell:openPath", p),
  trash: (paths) => electron.ipcRenderer.invoke("shell:trash", paths),
  appInfo: () => electron.ipcRenderer.invoke("app:info"),
  saveTextDialog: (defaultName, text) => electron.ipcRenderer.invoke("dialog:saveText", defaultName, text),
  openTextDialog: () => electron.ipcRenderer.invoke("dialog:openText"),
  beginShelfUpload: () => electron.ipcRenderer.invoke("shelf:beginUpload"),
  cancelShelfUpload: (id) => electron.ipcRenderer.invoke("shelf:cancelUpload", id),
  uploadToShelf: (req) => electron.ipcRenderer.invoke("shelf:uploadSpine", req),
  getPathForFile: (file) => {
    try {
      const path = electron.webUtils.getPathForFile(file);
      if (path) {
        const grant = authorizeNativeFile(path);
        dropGrants.set(path, grant);
        grant.catch(() => {});
      }
      return path;
    } catch {
      return "";
    }
  },
  onMenu: (cb) => {
    const handler = (_e, action) => cb(action);
    electron.ipcRenderer.on("menu:action", handler);
    return () => {
      electron.ipcRenderer.removeListener("menu:action", handler);
    };
  }
};
electron.contextBridge.exposeInMainWorld("bsm", api);
electron.ipcRenderer.on('bsm:parse-error',(_event,message)=>{
  let notice=document.getElementById('bsm-parse-notice');
  if(!notice){notice=document.createElement('div');notice.id='bsm-parse-notice';notice.setAttribute('role','status');notice.style.cssText='position:fixed;right:20px;bottom:20px;z-index:2147483647;max-width:420px;padding:12px 16px;background:#333;color:#fff;border-radius:6px;font:14px sans-serif;white-space:pre-wrap';document.body.append(notice);}
  notice.textContent=message;notice.hidden=false;clearTimeout(notice._timer);notice._timer=setTimeout(()=>notice.hidden=true,6000);
});
