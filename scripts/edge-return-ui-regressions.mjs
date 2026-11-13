import assert from 'node:assert/strict';

export async function runEdgeReturnUiRegressions(win,edge){
  const js=code=>win.webContents.executeJavaScript(code);
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async predicate=>{for(let i=0;i<150;i++){if(await predicate())return;await pause(20)}throw Error('Edge return state timed out')};
  const buttonsVisible=()=>js(`!document.getElementById('edge-return-actions').hidden && document.getElementById('btn-edge-restore').getClientRects().length>0 && document.getElementById('btn-edge-hide').getClientRects().length>0`);
  const before=win.getBounds();
  const clickHide=async()=>{
    js("document.getElementById('btn-edge-hide').click();true").catch(()=>{});
    await wait(()=>edge.state().mode==='hidden'&&!edge.busy());edge.stopWatch();
  };
  try{
    assert.equal(await buttonsVisible(),false,'Edge controls visible in normal mode');
    await edge.hide('left');edge.stopWatch();await edge.reveal();
    await wait(buttonsVisible);await pause(200);
    assert.deepEqual(await js("[...document.querySelectorAll('#edge-return-actions button')].map(button=>button.textContent)"),['还原','隐藏']);
    assert.deepEqual(await js('window.bookshelf.edgeState()'),{mode:'revealed',side:'left'});
    assert.deepEqual(win.getBounds(),before);
    await clickHide();assert.equal(edge.state().side,'left');assert.equal(win.isVisible(),false);
    assert.deepEqual(win.getBounds(),before);

    // Repeated reveal retains the choice after a renderer reload.
    await edge.reveal();await wait(buttonsVisible);await pause(200);
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Edge reload timed out')),10000);
      win.webContents.once('did-finish-load',()=>{clearTimeout(timer);resolve()});win.webContents.reload();
    });
    await wait(buttonsVisible);assert.equal(edge.state().side,'left');
    const normalBounds=win.getBounds();
    await js("document.getElementById('btn-edge-restore').click();true");
    await wait(()=>edge.state().mode==='normal');await pause(450);
    assert.equal(await buttonsVisible(),false);assert.equal(win.isVisible(),true);
    assert.deepEqual(win.getBounds(),normalBounds);assert.equal(edge.hasBar(),false);assert.equal(edge.isWatching(),false);

    // Returning to normal does not disable future use. Tray reveal has the same controls.
    const originalCapture=win.webContents.capturePage;let captures=0,captured=false;
    win.webContents.capturePage=async function(...args){
      if(++captures===1)throw Error('UnknownVizError');
      const image=await originalCapture.apply(this,args);captured=!image.isEmpty();return image;
    };
    try{await edge.hide('right')}finally{win.webContents.capturePage=originalCapture}
    assert.ok(captures>=2&&captured,'Transient capture failure bypassed the edge animation');
    assert.ok(edge.hasFrame(),'Edge hide did not retain a usable window frame');
    edge.stopWatch();await edge.trayToggle();await wait(buttonsVisible);await pause(200);
    assert.equal(edge.state().side,'right');
    await clickHide();assert.equal(edge.state().side,'right');
    await edge.reveal();await wait(buttonsVisible);await pause(200);
    await js("document.getElementById('btn-edge-restore').click();true");await wait(()=>edge.state().mode==='normal');

    // Hiding while the slide is still in progress must not store off-screen bounds.
    await edge.hide('bottom');edge.stopWatch();edge.reveal();await wait(buttonsVisible);
    await clickHide();assert.equal(edge.state().side,'bottom');assert.deepEqual(win.getBounds(),before);
    await edge.reveal();await wait(buttonsVisible);await pause(200);
    edge.cancel();await wait(async()=>!(await buttonsVisible()));
    return {buttonOrder:true,hideToSameSide:true,restorePreservesBounds:true,restoreExitsHiddenMode:true,reload:true,trayReveal:true,repeatedUse:true,quickHide:true,transientCaptureRecovery:true};
  }finally{
    if(edge.state().mode==='hidden'||edge.busy())await edge.reveal();
    await pause(200);edge.cancel();edge.stopWatch();
  }
}
