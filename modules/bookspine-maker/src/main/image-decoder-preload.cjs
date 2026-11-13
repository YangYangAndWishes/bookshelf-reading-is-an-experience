'use strict';
const {ipcRenderer,nativeImage}=require('electron');
ipcRenderer.once('bsm:decode',(_event,{buffer,file,channel})=>{
  try {
    const image=file?nativeImage.createFromPath(file):nativeImage.createFromBuffer(Buffer.from(buffer));
    const size=image.getSize();let thumb='';
    if(size.width>0&&size.height>0) {
      const scale=320/Math.max(size.width,size.height);
      const resized=scale<1?image.resize({width:Math.max(1,Math.round(size.width*scale)),height:Math.max(1,Math.round(size.height*scale)),quality:'good'}):image;
      thumb='data:image/jpeg;base64,'+resized.toJPEG(78).toString('base64');
    }
    ipcRenderer.send(channel,{ok:true,value:{size,thumb}});
  } catch(error) {ipcRenderer.send(channel,{ok:false,error:String(error.message||error)});}
});
