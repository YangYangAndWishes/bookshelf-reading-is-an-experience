import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {buildPdf} from './fixtures/sample-pdf.mjs';

const palette=[[32,166,72],[161,47,174],[43,114,202],[208,105,43]];
export async function makeTurnBooks(dir){
  const pdf=join(dir,'mixed-spread.pdf'),txt=join(dir,'flowing-spread.txt');
  const pages=Array.from({length:13},(_,i)=>{
    const width=i%2?440:235,height=i%2?240:390;
    const color=palette[i%4].map(v=>(v/255).toFixed(5)).join(' ');
    return {width,height,content:`${color} rg 0 0 ${width} ${height} re f`};
  });
  await writeFile(pdf,buildPdf({title:'Mixed spread',author:'Fixture',publisher:'Fixture',pages}));
  await writeFile(txt,Array.from({length:1800},(_,i)=>`第${i+1}段 双页翻阅和字号排版校验。`).join('\n'));
  return [pdf,txt];
}

// Record painted extents, not just the centre colour: a temporarily oversized
// PDF also has the right colour in the centre.
function frameSignature(image){
  const {width,height}=image.getSize(),data=image.toBitmap();
  const boxes=palette.map(()=>[width,height,-1,-1]);
  for(let y=0;y<height;y+=4)for(let x=0;x<width;x+=4){
    const i=(y*width+x)*4;
    for(let k=0;k<palette.length;k++){
      const [r,g,b]=palette[k];
      if(Math.abs(data[i]-b)>2||Math.abs(data[i+1]-g)>2||Math.abs(data[i+2]-r)>2)continue;
      const box=boxes[k];box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);break;
    }
  }
  return JSON.stringify(boxes.map(b=>b[2]<0?null:b));
}

async function verifyWheelHandoff(contents,wait){
  const run=source=>contents.executeJavaScript(source);
  // Keep the same downward swipe alive around both reverse and forward detents.
  const inputs=[[-12,0],[-3,0],[120,1],[-2,0],[-120,-1],[-1,0]];
  await run('window.__bookshelfDev.jumpTo(3)');
  const point=await run(`(()=>{
    const rect=document.getElementById('page-stage').getBoundingClientRect();
    window.handoffSamples=[];
    document.addEventListener('wheel',function record(event){
      const spread=document.getElementById('page-indicator').textContent.split(' / ')[0];
      window.handoffSamples.push({at:event.timeStamp,ticks:event.wheelDeltaY,spread});
      if(window.handoffSamples.length===${inputs.length})document.removeEventListener('wheel',record);
    });
    return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};
  })()`);
  const samples=[];
  for(const [deltaY,wheelTicksY] of inputs){
    contents.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY,wheelTicksY,hasPreciseScrollingDeltas:wheelTicksY===0});
    samples.push(await wait(()=>run('window.handoffSamples['+samples.length+']'),'native wheel handoff'));
  }
  assert.deepEqual(samples.map(s=>s.ticks),[0,0,120,0,-120,0]);
  assert.ok(samples.slice(1).every((s,i)=>s.at-samples[i].at<200),'Inputs must land within the smooth-scroll interval');
  assert.deepEqual(samples.map(s=>s.spread),[5,5,3,3,5,5].map(page=>`第 ${page}–${page+1} 页`));
  return samples;
}

export async function verifyReaderTurns({win,js,guest,leave,wait,ids}){
  const open=async id=>{await js('window.bookshelf.openReader('+JSON.stringify(id)+')');return guest();};
  const pdf=await open(ids[0]),read=source=>pdf.executeJavaScript(source).catch(error=>{throw Error(source.slice(0,100)+': '+error.message)});
  const paint=()=>read('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  async function scrollInside(contents,id){
    const run=source=>contents.executeJavaScript(source);
    const settled=()=>run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await settled();
    const point=await run(`(()=>{const r=document.getElementById('${id}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    contents.sendInputEvent({type:'mouseMove',...point});await settled();
    contents.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY:-120,wheelTicksY:-1});
    await wait(()=>run(`document.getElementById('${id}').scrollTop>0`),'scroll inside '+id);
  }
  await read('Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))).then(()=>true)');
  const signatures=[];
  const before=frameSignature(await pdf.capturePage());
  assert.deepEqual(JSON.parse(before).map(Boolean),[true,true,false,false]);
  pdf.beginFrameSubscription(false,image=>signatures.push(frameSignature(image)));
  let after;
  try{
    await read(`{
      const original=window.__pdfRender.renderTextLayer;
      const gate=new Promise(r=>window.releasePage=r);
      window.__pdfRender.renderTextLayer=async(...args)=>{
        if(args[2]===4){window.halfPending=true;await gate;}return original(...args);
      };
      document.querySelector('#btn-next').click();
    }`);
    await wait(()=>read('window.halfPending'),'unequal PDF page held');
    await paint();
    assert.equal(await read('window.__bookshelfDev.getState().currentPage'),1);
    assert.equal(frameSignature(await pdf.capturePage()),before);
    await read('window.releasePage()');await wait(()=>read('window.__bookshelfDev.getState().currentPage===3'),'complete PDF pair');
    await paint();after=frameSignature(await pdf.capturePage());
  }finally{pdf.endFrameSubscription();}
  assert.deepEqual(JSON.parse(after).map(Boolean),[false,false,true,true]);
  const fits=await read(`[...document.querySelectorAll('.page-stage')].map(stage=>{
    const img=stage.querySelector('img.pdf-page'),cs=getComputedStyle(stage);
    const k=Math.min((stage.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight))/img.naturalWidth,(stage.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom))/img.naturalHeight);
    return [img.clientWidth,img.clientHeight,Math.round(k*img.naturalWidth),Math.round(k*img.naturalHeight)];
  })`);
  for(const [w,h,expectedW,expectedH] of fits)assert.deepEqual([w,h],[expectedW,expectedH]);
  assert.ok(signatures.includes(after),'No published compositor frame captured');
  for(const signature of signatures)assert.ok(signature===before||signature===after,'Partial or incorrectly sized PDF frame: '+signature);
  const wheel=async(delta,mode=1,selector='#page-stage')=>read(`document.querySelector('${selector}').dispatchEvent(new WheelEvent('wheel',{deltaY:${delta},deltaMode:${mode},bubbles:true,cancelable:true}))`);
  const at=page=>wait(()=>read('window.__bookshelfDev.getState().currentPage==='+page),'spread '+page);
  await read('document.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');await at(5);
  await read(`{
    const original=window.__pdfRender.renderPage,pending=new Promise(r=>window.finishOlder=r);
    window.__pdfRender.renderPage=async(...args)=>{if(args[2]===7||args[2]===8)await pending;return original(...args)};true;
  }`);
  for(let i=0;i<3;i++)await wheel(3);await at(11);
  await read('window.finishOlder()');await paint();await at(11);
  await read('window.__bookshelfDev.jumpTo(5)');
  await read(`for(const n of [3,3,3,-3])document.querySelector('#page-stage-2').dispatchEvent(new WheelEvent('wheel',{deltaY:n,deltaMode:1,bubbles:true,cancelable:true}))`);
  await at(9);await wheel(3,1,'#page-fan');await at(11);await wheel(3);await at(13);await wheel(3);await at(13);
  assert.equal(await read('document.querySelector("#page-stage-2 .muted").textContent'),'本页无内容');
  await read('window.__bookshelfDev.jumpTo(11)');await read('document.querySelector("#pdf-actual-checkbox").click()');
  await wait(()=>read('!document.querySelector("#actual-overlay").classList.contains("hidden")'),'actual size');
  await wait(()=>read('(()=>{const el=document.querySelector("#actual-pages");return el.scrollHeight>el.clientHeight+10&&[...el.querySelectorAll("img")].every(i=>i.complete&&i.style.width)})()'),'scrollable actual pages');
  await scrollInside(pdf,'actual-pages');await at(11);
  await read('document.querySelector("#btn-actual-close").click()');
  await read('window.__bookshelfDev.jumpTo(1)');await wheel(-3);await at(1);
  // Send discrete native wheel events through Chromium as well as DOM line events.
  const point=await read('(()=>{const r=document.querySelector("#page-stage").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  for(let i=0;i<3;i++){pdf.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY:-120,wheelTicksY:-1,hasPreciseScrollingDeltas:false});await paint();}
  await at(7);
  await read('window.wheelSamples=[];document.addEventListener("wheel",e=>window.wheelSamples.push([e.deltaMode,e.deltaY,e.wheelDeltaY]),{capture:true})');
  for(const delta of [120,37,31,22,12,5,1]){
    pdf.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY:-delta,hasPreciseScrollingDeltas:true});await paint();
  }
  const wheelSamples=await read('window.wheelSamples');
  await paint();assert.equal(await read('window.__bookshelfDev.getState().currentPage'),9,'one precise swipe '+JSON.stringify(wheelSamples));
  await new Promise(r=>setTimeout(r,240));
  for(const delta of [4,17,9,2])await wheel(delta,0);
  await at(11);
  await leave();
  const text=await open(ids[1]),flow=source=>text.executeJavaScript(source);
  const wheelHandoff=await verifyWheelHandoff(text,wait);
  await flow('window.__bookshelfDev.setEpubFontIndex(4)');
  const bounds=win.getBounds();
  try{
    const oldWidth=await flow('innerWidth');
    win.setBounds({...bounds,width:bounds.width-100});
    await wait(()=>flow('innerWidth!=='+oldWidth),'resized text viewport');
    await wait(()=>flow('window.__bookshelfDev.getState().totalPages>=13'),'text repagination');
    await flow(`(async()=>{
      await window.__bookshelfDev.jumpTo(5);const stages=[...document.querySelectorAll('.page-stage')];
      const observed=[],sample=()=>stages.map(s=>{const p=s.querySelector('.epub-page');return [p?.textContent.slice(0,40),p?.clientWidth,p?.clientHeight];});
      const old=JSON.stringify(sample());let active=true;
      const frame=()=>{observed.push(JSON.stringify(sample()));if(active)requestAnimationFrame(frame);};frame();
      for(const n of [3,3,3,-3])stages[0].dispatchEvent(new WheelEvent('wheel',{deltaY:n,deltaMode:1,bubbles:true,cancelable:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));active=false;
      const final=JSON.stringify(sample());
      if(window.__bookshelfDev.getState().currentPage!==9||old===final||observed.some(v=>v!==old&&v!==final))throw Error('Text spread changed in stages');
      document.querySelector('#btn-prev').click();
      if(window.__bookshelfDev.getState().currentPage!==7)throw Error('Text previous button');
    })()`);
    const waitVisible=id=>wait(()=>flow(`document.getElementById('${id}').getClientRects().length>0`),'visible '+id);
    const checkOverlay=async id=>{
      await waitVisible(id);
      assert.equal(await flow(`document.getElementById('${id}').dispatchEvent(new WheelEvent('wheel',{deltaY:3,deltaMode:1,bubbles:true,cancelable:true}))`),true);
      assert.equal(await flow('window.__bookshelfDev.getState().currentPage'),7);
    };
    const excerptDir=await flow('window.bookshelf.excerptsState().then(state=>state.dir)');
    await Promise.all(Array.from({length:35},(_,i)=>writeFile(join(excerptDir,'wheel-'+i+'.md'),'# '+i,{flag:'wx'})));
    await flow('document.getElementById("btn-excerpt").click()');
    await checkOverlay('excerpt-list');
    await scrollInside(text,'excerpt-list');
    assert.equal(await flow('window.__bookshelfDev.getState().currentPage'),7);
    await flow('document.querySelector("button[data-close=excerpt]").click()');
    await flow('document.getElementById("reading-pane").dispatchEvent(new MouseEvent("contextmenu",{clientX:150,clientY:240,bubbles:true,cancelable:true}))');
    await checkOverlay('cursor-menu');
    await flow('document.body.dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');
    await flow('document.getElementById("anno-color-chip").click()');
    await checkOverlay('anno-color-overlay');
    await flow('document.querySelector("button[data-close=anno-color]").click()');
    await flow('document.getElementById("page-stage").dispatchEvent(new WheelEvent("wheel",{deltaY:3,deltaMode:1,bubbles:true,cancelable:true}))');
    assert.equal(await flow('window.__bookshelfDev.getState().currentPage'),9);
  }finally{win.setBounds(bounds);await leave();}
  console.log('READER_TURNS_OK',JSON.stringify({frames:signatures.length,before:JSON.parse(before),after:JSON.parse(after),fits,rapid:[11,9],oddLast:13,wheelSamples,wheelHandoff}));
}
