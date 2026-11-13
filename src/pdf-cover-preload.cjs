const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('pdfCoverProcess',{
  start:render=>ipcRenderer.once('pdf-cover:run',async(_event,{bytes,channel})=>{
    try{ipcRenderer.send(channel,{ok:true,value:await render(bytes)});}
    catch(error){ipcRenderer.send(channel,{ok:false,error:String(error.message||error)});}
  }),
});
