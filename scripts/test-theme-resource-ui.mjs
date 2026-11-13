// Run with Electron. Only a hidden, isolated test window/profile is created.
import {app,BrowserWindow} from 'electron';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createCanvas,GifEncoder} from '@napi-rs/canvas';
const root=fileURLToPath(new URL('..',import.meta.url)),artifacts=join(root,'.smoke-artifacts');
mkdirSync(artifacts,{recursive:true});const work=mkdtempSync(join(artifacts,'resource-uhd-'));
app.setPath('userData',join(work,'profile'));app.on('window-all-closed',()=>{});
const timer=setTimeout(()=>{console.error('Resource UI test timed out');app.exit(1);},120000);
let window;
app.whenReady().then(async()=>{
try{
  window=new BrowserWindow({show:false,width:1920,height:1080,webPreferences:{contextIsolation:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false}});
  await window.loadFile(join(root,'renderer/index.html'));
  const result=await window.webContents.executeJavaScript(`(${async function(){
    const {readThemeImage}=await import('./js/theme-upload.mjs');
    const {themeImageLimits}=await import('./js/theme-resource-limits.mjs');
    const assert=(ok,message)=>{if(!ok)throw Error(message);};
    const source=async(w,h)=>{
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#856342';ctx.fillRect(0,0,w,h);
      ctx.fillStyle='#eeddbb';ctx.fillRect(w-1,h-1,1,1);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));canvas.width=canvas.height=1;
      return new File([blob],'resource.png',{type:'image/png'});
    };
    const sizes={};
    for(const category of ['background','foreground','spines','decorations','crossLayer','shelf','plaque']){
      const [w,h]=themeImageLimits(category),file=await source(w,h);
      const result=await readThemeImage(file,['foreground','decorations','crossLayer'].includes(category),category);
      assert(result.imageWidth===w&&result.imageHeight===h,category+' was unnecessarily downsampled');
      sizes[category]=[result.imageWidth,result.imageHeight];
    }
    const oversized=await readThemeImage(await source(5000,2812),false,'background');
    assert(oversized.imageWidth===3840&&oversized.imageHeight===2160,'Oversized input did not fit UHD proportionally');
    const frame=document.createElement('div');frame.className='shelf-frame';frame.style.cssText='left:0;top:0;transform:scale(2);--zoom:1';
    const shelves=document.createElement('div');shelves.className='shelves';frame.append(shelves);
    for(let i=0;i<2;i++){const shelf=document.createElement('div');shelf.className='shelf';shelf.innerHTML='<div class="shelf-books"></div><div class="shelf-board"></div><div class="shelf-plate">测试标牌</div>';shelves.append(shelf);}
    document.body.append(frame);
    const rect=shelves.getBoundingClientRect(),board=shelves.querySelector('.shelf-board').getBoundingClientRect(),plate=shelves.querySelector('.shelf-plate').getBoundingClientRect();
    assert(rect.width===2880&&rect.height===1752,'UHD reference disagrees with actual shelf CSS');
    assert(board.height===44&&plate.height===34,'Board/plaque reference disagrees with actual CSS');
    frame.remove();
    return {sizes,shelf:[rect.width,rect.height],boardHeight:board.height,plaqueHeight:plate.height};
  }} )()`);
  const canvas=createCanvas(1920,1080),ctx=canvas.getContext('2d'),encoder=new GifEncoder(1920,1080,{repeat:0});
  for(let i=0;i<14;i++){
    ctx.fillStyle=['#336633','#665533'][i%2];ctx.fillRect(0,0,1920,1080);
    encoder.addFrame(new Uint8Array(ctx.getImageData(0,0,1920,1080).data.buffer),1920,1080,{delay:100});
  }
  const gif=encoder.finish().toString('base64');encoder.dispose();
  const animation=await window.webContents.executeJavaScript(`(${async function(gif){
    const {readThemeImage}=await import('./js/theme-upload.mjs');
    const file=new File([Uint8Array.from(atob(gif),c=>c.charCodeAt(0))],'animation.gif',{type:'image/gif'});
    const result=await readThemeImage(file,true,'foreground');
    if(result.imageWidth!==1920||result.imageHeight!==1080||result.animation.frames.length!==14)throw Error('HD GIF dimensions/frames were reduced');
    return {width:result.imageWidth,height:result.imageHeight,frames:result.animation.frames.length};
  }})(${JSON.stringify(gif)})`);
  assert.equal(animation.frames,14);const report={passed:true,...result,animation};
  await writeFile(join(work,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  clearTimeout(timer);window.destroy();app.exit(0);
}catch(error){console.error(error);clearTimeout(timer);window?.destroy();app.exit(1);}
});
