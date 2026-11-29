import assert from 'node:assert/strict';
import {screen} from 'electron';
import {mkdir,writeFile} from 'node:fs/promises';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async predicate=>{for(let i=0;i<250;i++){if(await predicate())return;await pause(20)}throw Error('Edge peek timed out')};

export async function runEdgePeekUiRegressions(win,edge){
  const originalCursor=screen.getCursorScreenPoint,before=win.getBounds();
  const originalCapture=win.webContents.capturePage;let hiddenCaptures=0;
  win.webContents.capturePage=function(...args){
    if(!win.isVisible()){hiddenCaptures++;throw Error('Hidden window capture must not block edge hover')}
    return originalCapture.apply(this,args);
  };
  let point={x:before.x+before.width/2,y:before.y+before.height/2};
  screen.getCursorScreenPoint=()=>point;
  const main=code=>win.webContents.executeJavaScript(code);
  const shelfBefore=await main('window.bookshelf.restore().then(JSON.stringify)');
  const hover=async side=>{
    const {peek,screen:display}=edge.layout(side);
    point=side==='left'?{x:display.x+1,y:peek.y+peek.height/2}:side==='right'?{x:display.x+display.width-1,y:peek.y+peek.height/2}:side==='top'?{x:peek.x+peek.width/2,y:display.y+1}:{x:peek.x+peek.width/2,y:display.y+display.height-1};
    const entering=edge.tick();
    if(side==='left'){
      await wait(async()=>{try{return await edge.visual()?.webContents.executeJavaScript("!!document.getElementById('frame')?.getAnimations().length")}catch{return false}});
      const inspect=()=>edge.visual().webContents.executeJavaScript("(()=>{const frame=document.getElementById('frame'),animation=frame.getAnimations()[0];return {transform:getComputedStyle(frame).transform,opacity:getComputedStyle(frame).opacity,time:animation?.currentTime,duration:animation?.effect.getTiming().duration,frames:animation?.effect.getKeyframes()}})()");
      // A new transparent native window may need several frames before its animation timeline starts.
      await wait(async()=>{const sample=await inspect();return sample.time>0&&sample.time<sample.duration});
      const first=await inspect();await pause(30);const second=await inspect();
      assert.notEqual(first.transform,second.transform,'Preview jumped instead of flying');assert.equal(first.opacity,'1');
      assert.ok(first.duration>=200&&first.duration<=600);assert.ok(first.frames.every(frame=>!Object.hasOwn(frame,'opacity')));
    }
    await entering;await wait(()=>edge.state().mode==='peek'&&!edge.busy());
  };
  const confirm=async()=>{
    const visual=edge.visual();assert.ok(visual);
    const bounds=visual.getContentBounds(),x=Math.round(bounds.width/2),y=Math.round(bounds.height/2);
    visual.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
    visual.webContents.sendInputEvent({type:'mouseUp',x,y,button:'left',clickCount:1});
    await wait(()=>edge.state().mode==='revealed'&&!edge.busy());
    assert.equal(win.isVisible(),true);assert.equal(edge.visual(),null);
  };
  try{
    for(const side of ['left','right','top','bottom']){
      await edge.hide(side);edge.stopWatch();assert.equal(win.isVisible(),false);
      assert.deepEqual(win.getBounds(),before);assert.ok(edge.hasBar());
      const bar=edge.barRect(side),display=screen.getDisplayMatching(before).bounds;
      assert.equal(side==='left'||side==='right'?bar.height:bar.width,side==='left'||side==='right'?display.height:display.width);
      await hover(side);assert.equal(win.isVisible(),false,'Hover expanded the actual App without confirmation');
      assert.equal(edge.hasBar(),false);assert.deepEqual(win.getBounds(),before);
      const visual=edge.visual(),layout=edge.layout(side),actual=visual.getBounds();
      // Windows reports enclosing DIP bounds after rounding the native pixel edges.
      const expectedBounds=process.platform==='win32'
        ?screen.screenToDipRect(visual,screen.dipToScreenRect(visual,layout.peek)):layout.peek;
      assert.deepEqual(actual,expectedBounds);
      const painted=await visual.webContents.executeJavaScript(`(()=>{
        const button=document.getElementById('confirm'),shape=button.querySelector('path'),frame=document.getElementById('frame'),r=frame.getBoundingClientRect(),b=button.getBoundingClientRect();
        return {text:button.textContent.trim(),title:button.getAttribute('title'),background:getComputedStyle(button).backgroundColor,fill:getComputedStyle(shape).fill,rounded:shape.getAttribute('d').includes('Q'),opacity:getComputedStyle(frame).opacity,frame:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},center:{x:b.x+b.width/2,y:b.y+b.height/2},size:{width:innerWidth,height:innerHeight}};
      })()`);
      assert.equal(painted.text,'');assert.equal(painted.title,null);assert.equal(painted.background,'rgba(0, 0, 0, 0)');assert.equal(painted.rounded,true);
      assert.deepEqual(painted.size,{width:layout.peek.width,height:layout.peek.height});
      const vertical=side==='left'||side==='right';
      assert.equal(vertical?painted.size.width:painted.size.height,Math.round((vertical?before.width:before.height)*.1));
      assert.ok(painted.fill.match(/\d+/g).slice(0,3).every(n=>Number(n)>220));assert.equal(painted.opacity,'1');
      assert.ok(Math.abs(painted.center.x-painted.size.width/2)<1&&Math.abs(painted.center.y-painted.size.height/2)<1);
      if(side==='left')assert.ok(Math.abs(painted.frame.right-painted.size.width)<1);
      if(side==='right')assert.ok(Math.abs(painted.frame.left)<1);
      if(side==='top')assert.ok(Math.abs(painted.frame.bottom-painted.size.height)<1);
      if(side==='bottom')assert.ok(Math.abs(painted.frame.top)<1);
      if(side==='left'||side==='top'){
        const artifactRoot=new URL('../.smoke-artifacts/',import.meta.url);
        await mkdir(artifactRoot,{recursive:true});
        await writeFile(new URL(`edge-peek-${side}.png`,artifactRoot),(await visual.webContents.capturePage()).toPNG());
      }
      point={x:display.x+display.width/2,y:display.y+display.height/2};await edge.tick();
      assert.equal(edge.state().mode,'hidden');assert.equal(win.isVisible(),false);assert.ok(edge.hasBar());assert.equal(edge.visual(),null);
      await hover(side);await confirm();assert.deepEqual(win.getBounds(),before);edge.cancel();
    }
    // Exercise the real polling timer with production background throttling,
    // including parts of the full edge bar beyond the old window's extent.
    for(const side of ['left','right','top','bottom']){
      const display=screen.getDisplayMatching(before).bounds;
      point={x:display.x+display.width/2,y:display.y+display.height/2};
      await edge.hide(side);assert.equal(edge.isWatching(),true);
      if(side==='left')await pause(1200);
      const {peek}=edge.layout(side),vertical=side==='left'||side==='right';
      point=vertical?{
        x:side==='left'?display.x+1:display.x+display.width-1,
        y:peek.y>display.y?display.y+1:display.y+display.height-2,
      }:{
        x:peek.x>display.x?display.x+1:display.x+display.width-2,
        y:side==='top'?display.y+1:display.y+display.height-1,
      };
      await wait(()=>edge.state().mode==='peek'&&!edge.busy());
      const shown=edge.visual().getBounds();
      assert.ok(point.x>=shown.x&&point.x<shown.x+shown.width&&point.y>=shown.y&&point.y<shown.y+shown.height,'Triggered preview does not cover its activation point');
      await pause(250);assert.equal(edge.state().mode,'peek','Preview retracted while the pointer remained at the edge');
      assert.equal(win.isVisible(),false);await confirm();assert.deepEqual(win.getBounds(),before);edge.cancel();
    }
    // A maximized App keeps its size and state during preview and confirmation.
    await new Promise(resolve=>{win.once('maximize',resolve);win.maximize()});await pause(180);
    const maximized=win.getBounds();await edge.hide('right');edge.stopWatch();await hover('right');assert.equal(win.isMaximized(),true);
    await confirm();assert.equal(win.isMaximized(),true);assert.deepEqual(win.getBounds(),maximized);edge.cancel();
    await new Promise(resolve=>{win.once('unmaximize',resolve);win.unmaximize()});await pause(180);
    assert.equal(hiddenCaptures,0);
    assert.equal(await main('window.bookshelf.restore().then(JSON.stringify)'),shelfBefore,'Preview changed the shelf');
    return {fourDirections:true,tenPercentStrip:true,oppositeWindowEdge:true,hoverRequiresConfirmation:true,pollDrivenHover:true,fullEdgeTrigger:true,hiddenFrameReused:true,leaveRetracts:true,roundedTriangleOnly:true,lightFill:true,centeredButton:true,nativeTriangleClick:true,positionAnimation:true,noOpacityFade:true,unchangedBounds:true,maximizedPreserved:true,unchangedShelf:true};
  }finally{
    if(edge.state().mode==='hidden'||edge.state().mode==='peek'||edge.busy())await edge.reveal();
    edge.cancel();edge.stopWatch();screen.getCursorScreenPoint=originalCursor;
    if(!win.isDestroyed())win.webContents.capturePage=originalCapture;
    if(win.isMaximized())win.unmaximize();
  }
}
