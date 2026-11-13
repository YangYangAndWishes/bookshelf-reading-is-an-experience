import {prepareThemeFont} from './theme-font.mjs';

const bitmaps=new WeakMap();
export function releaseFirstFrame(images=[]) {
  for(const image of images){bitmaps.get(image)?.close();bitmaps.delete(image);}
}

async function loadFirstFrameImage(image,url) {
  // Image.decode() can wait for hidden-window rendering ticks. Decode a bitmap
  // independently, retaining its full-resolution pixels until the first paint.
  await new Promise((resolve,reject)=>{
    image.onload=resolve;image.onerror=()=>reject(new Error('无法加载首屏图片'));
    image.src=url;
  }).finally(()=>{image.onload=null;image.onerror=null;});
  bitmaps.set(image,await createImageBitmap(image));
}

// Decode only the current frame and on-screen resources, not every theme slot
// or animation frame. Keep decoded images alive until the first frame is ready.
export async function prepareFirstFrame(theme) {
  const urls=new Set(),themeImages=new Set();
  function visit(value){
    if(!value||typeof value!=='object')return;
    if(typeof value.image==='string')themeImages.add(value.image);
    for(const child of Object.values(value))if(typeof child==='object')visit(child);
  }
  visit(theme);
  if(theme.background?.image)urls.add(theme.background.image);
  for(const el of document.querySelectorAll('#shelves [style],#shelves img,#shelves image,#theme-foreground image')) {
    const rect=el.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.right<=0||rect.left>=innerWidth||rect.bottom<=66||rect.top>=innerHeight)continue;
    const src=el.currentSrc||el.getAttribute('src')||el.getAttribute('href');
    if(src)urls.add(src);
    for(const match of (el.style.backgroundImage||'').matchAll(/url\(["']?(.*?)["']?\)/g))if(match[1])urls.add(match[1]);
  }
  const retained=[],failures=[];
  const pending=[...urls];
  const results=await Promise.allSettled([
    prepareThemeFont(theme),
    ...Array.from({length:Math.min(6,pending.length)},async()=>{
      while(pending.length){
        const url=pending.shift(),image=new Image();retained.push(image);
        try{await loadFirstFrameImage(image,url)}catch{if(themeImages.has(url))failures.push(url)}
      }
    }),
  ]);
  await document.fonts.ready;
  const rejected=results.find(result=>result.status==='rejected');
  if(rejected||failures.length){
    releaseFirstFrame(retained);
    if(rejected)throw rejected.reason;
    throw new Error(`主题首屏图片无法加载（${failures.length} 项）`);
  }
  return retained;
}
