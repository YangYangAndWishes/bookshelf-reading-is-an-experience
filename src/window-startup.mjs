// A compositor surface can be replaced while a window frame is being prepared
// on newer Chromium versions. Retry that transient failure without showing an
// unprepared window or treating a failed capture as a completed first paint.
export async function captureWindowFrame(contents,...args) {
  for (let attempt=0;;attempt++) {
    try { return await contents.capturePage(...args); }
    catch(error) {
      if (contents.isDestroyed() || attempt>=3 || !/^(UnknownVizError|VizSentEmptyBitmap|EmbeddingTokenChanged|Frame Gone)$/.test(error.message)) throw error;
      await new Promise(resolve=>setTimeout(resolve,50*(attempt+1)));
    }
  }
}

// Decoding resources does not mean Chromium has submitted their paint yet.
// Drive real frames while a native window is hidden/occluded, then capture
// after the renderer crossed two animation frames. Never reveal the window
// just because capturePage returned a valid but older background-only image.
export async function capturePresentedFrame(contents) {
  let presented=false,failure;
  const ready=contents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    .then(()=>{presented=true},error=>{failure=error});
  for(let attempt=0;attempt<8;attempt++){
    await captureWindowFrame(contents);
    await new Promise(resolve=>setImmediate(resolve));
    if(failure)throw failure;
    if(presented){await ready;return captureWindowFrame(contents);}
  }
  throw Error('窗口尚未完成首屏绘制');
}

// Native first paint alone does not mean the saved theme is ready.
export function holdWindowForStartup(window) {
  let nativeReady=false,prepared=false,shown=false,scheduled=false,resolveReady;
  const ready=new Promise(resolve=>{resolveReady=resolve});
  const show=()=>{
    if(shown||scheduled||!nativeReady||!prepared||window.isDestroyed())return;
    scheduled=true;
    // Leave the first-paint/IPC callback before changing native visibility.
    setImmediate(()=>{
      if(window.isDestroyed())return;
      shown=true;window.showInactive();window.focus();
      resolveReady(true);
    });
  };
  window.once('ready-to-show',()=>{nativeReady=true;show()});
  window.once('closed',()=>resolveReady(false));
  return {ready,get shown(){return shown},prepared(){prepared=true;show()}};
}
