import assert from 'node:assert/strict';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';

// Install small drivers for the normal controls in an isolated Electron window.
function installChecks(){
  const api=window.bookshelf,dev=window.__bookshelfDev,q=(s,host=document)=>host.querySelector(s);
  const editor=()=>q('#decoration-edit-overlay');
  const obj=(id,host=document)=>q('[data-object-id="'+id+'"]',host);
  const wait=async(f,label='')=>{
    for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,20));}
    throw Error(label+' '+f+' '+(editor()?.querySelector('.decoration-preview-error')?.textContent||''));
  };
  const row=i=>document.querySelectorAll('#shelves > .shelf')[i];
  const rect=el=>el.getBoundingClientRect();
  const center=el=>{const r=rect(el);return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};};
  const bring=async el=>{el.scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));};
  const scale=()=>rect(q('#shelf-frame')).width/1440;
  const logical=(el,x)=>(x-center(q('.shelf-books',el)).x)/scale()+704;
  const point=(i,x)=>{const books=q('.shelf-books',row(i));return {x:Math.round(center(books).x+(x-704)*scale()),y:Math.round(rect(books).bottom-90*scale())};};
  const item=(id,x,width,span=1,layer=0,coreLayers=[])=>({id,x,width,styleId:'D01',span,layerId:row(layer).dataset.layerId,
    height:span===1?396:840,anchorHeight:396,artwork:{frameWidth:width,syncRange:false},coreLayers,backgroundLayers:[]});
  const set=async items=>dev.applyShelf(await api.setScene({items}));
  const menu=(p,label)=>{
    const target=document.elementFromPoint(p.x,p.y);
    target.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,clientX:p.x,clientY:p.y}));
    const buttons=[...document.querySelectorAll('#cursor-menu button')];
    if(label){const b=buttons.find(b=>b.textContent===label);if(!b||b.disabled)throw Error('Unavailable '+label+' on '+target.className);b.click();}
    return Object.fromEntries(buttons.map(b=>[b.textContent,!b.disabled]));
  };
  const order=(host=q('#shelves'))=>[...host.querySelectorAll(':scope > .scene-cross-object,.spine-decoration')]
    .sort((a,b)=>Number(a.style.zIndex)-Number(b.style.zIndex)).map(el=>el.dataset.objectId||el.dataset.spineId);
  const flags=()=>({plate:!!q('.shelf-plate-input'),cover:!q('#cover-overlay').classList.contains('hidden'),settings:!q('#settings-overlay').classList.contains('hidden')});
  const positioned=async(x,control)=>{
    const number=q('[aria-label="书架水平位置"]',editor()),range=q('[aria-label="书架水平位置滑块"]',editor());
    const field=control==='number'?number:range;field.value=x;field.dispatchEvent(new Event('input'));
    await wait(()=>Number(q('.decoration-preview-selected',editor())?.dataset.previewX)===x&&!q('.decoration-live-preview',editor()).hasAttribute('aria-busy'));
    return [Number(number.value),Number(range.value),q('.decoration-preview-error',editor()).hidden];
  };
  const open=async p=>{menu(p,'编辑模式');await wait(()=>editor()?.querySelector('.decoration-preview-selected'));};
  const save=async error=>{
    q('[data-action=save]',editor()).click();
    await wait(()=>error?editor()?.querySelector('[role=status]').textContent.includes(error):!editor());
  };
  const cancel=async()=>{
    q('[data-action=cancel]',editor()).click();
    if(!q('#confirm-overlay').classList.contains('hidden'))q('#btn-confirm-ok').click();
    await wait(()=>!editor());
  };
  window.stackTest={q,obj,row,point,center,bring,item,set,menu,order,wait,open,save,cancel,positioned,flags,logical,
    async seed(file){
      dev.applyShelf(await api.addFiles([file]));
      while(dev.getLayers().length<4)dev.applyShelf(await api.createLayer('层级验证'));
      const canvas=document.createElement('canvas');canvas.width=160;canvas.height=840;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#00e828';
      for(let x=0;x<160;x+=20)ctx.fillRect(x,0,10,840);
      const t=await api.themeSave({name:'层级验证',plaque:{color:'#ff00ff'},decorations:{D01:{image:canvas.toDataURL(),enabled:true},D02:{color:'#729761',enabled:true}}},true);
      await api.themePreferences({activeId:t.id});await dev.themeEditor.reload();
      await set([item('A',200,120,2),item('B',430,120),item('C',295,160)]);
      await bring(row(0));
    },
    async shortcut(change){
      await bring(row(3));menu(point(3,1250),'添加装饰物');
      const select=()=>q('#theme-placement select');
      await wait(()=>!q('#theme-overlay').classList.contains('theme-busy')&&select());
      if(select().value!==row(3).dataset.layerId||!q('#theme-grid [data-slot="D02"]'))throw Error('Shortcut did not select the fourth shelf and decoration page');
      if(change){
        q('#theme-grid [data-slot="D02"]').click();select().value=row(1).dataset.layerId;select().dispatchEvent(new Event('change'));
        q('#theme-placement button').click();
      }else q('#theme-close').click();
      await wait(()=>q('#theme-overlay').classList.contains('hidden'));
    },
    async plaque(){
      await bring(row(0));const plate=q('.shelf-plate',row(0)),p=center(plate);
      const x=Math.round(logical(row(0),p.x)-80);
      await set([item('plaque',x,160,2,0,[2])]);
      await bring(q('.shelf-plate',row(0)));return center(q('.shelf-plate',row(0)));
    },
    plateBounds(preview){
      const host=preview?q('.decoration-preview-canvas'):q('#shelves');
      const bounds=rect(q('.shelf-plate',host));
      return {x:bounds.left,y:bounds.top,w:bounds.width,h:bounds.height,viewportWidth:innerWidth};
    },
    async underBook(){
      const book=dev.getBooks().find(b=>!b.decoration),i=dev.getLayers().findIndex(l=>l.id===book.layer);
      const spine=()=>q('#shelves .spine[data-spine-id="'+CSS.escape(book.id)+'"]');
      await set([]);await bring(spine());
      const x=Math.round(logical(row(i),center(spine()).x));
      const upper=item('upper',x-55,110,1,i);
      upper.image=document.createElement('canvas').toDataURL();
      await set([item('lower',x-60,120,1,i),upper]);
      await bring(spine());return {p:center(spine()),i,x};
    },
  };
}

async function verifySnapUI(actor,js,root){
  const input=(type,point,button='left')=>actor.send('input',{input:{type,...point,button,clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']}});
  const key=keyCode=>actor.send('input',{input:{type:'keyDown',keyCode}});
  const setup=()=>js(`await t.set([t.item("moving",420,100,2,0,[1,2]),t.item("upper-stop",200,100,1,0,[1]),t.item("lower-stop",200,100,1,1,[1])]);await t.bring(t.row(0));return t.q("#shelf-frame").getBoundingClientRect().width/1440`);
  for(const [grip,finish] of [[4,'save'],[94,'cancel']]){
    const scale=await setup(),p=await js('return t.point(0,'+(420+grip)+')');
    await input('mouseDown',p);
    const light=await js('const el=t.obj("moving");return [getComputedStyle(el).outlineStyle,!!t.q(".decoration-drop-frame")]');
    assert.deepEqual(light,['none',false]);
    await input('mouseMove',{...p,x:p.x-2});assert.equal(await js('return !!t.q(".decoration-drop-frame")'),false);
    const dest={...p,x:p.x+Math.round((306-420)*scale)};
    await input('mouseMove',dest);
    await js('await t.wait(()=>document.querySelectorAll(".decoration-snap-edge").length===2,"two aligned core layers")');
    const guides=await js(`const frame=t.q(".decoration-drop-frame").getBoundingClientRect(),stop=t.obj("upper-stop").getBoundingClientRect();
      const lines=[...document.querySelectorAll(".decoration-snap-edge")].map(n=>n.getBoundingClientRect());
      const zoom=t.q("#shelf-frame").getBoundingClientRect().width/1440;
      return {x:t.logical(t.row(0),frame.left),edges:lines.map(r=>(r.x+r.width/2-stop.right)/zoom),ys:lines.map(r=>r.y)}`);
    assert.ok(Math.abs(guides.x-303)<2);assert.ok(guides.edges.every(v=>Math.abs(v)<1));assert.notEqual(guides.ys[0],guides.ys[1]);
    if(finish==='cancel')await key('Escape');
    await input('mouseUp',dest);
    await js('await t.wait(()=>!t.q(".decoration-drop-frame,.decoration-snap-edge")&&window.__bookshelfDev.getScene().items[0].x==='+ (finish==='save'?303:420)+')');
  }
  await js('await t.set([t.item("zero",200,100)]);await t.bring(t.row(0))');
  const p=await js('return t.point(0,237)');
  await input('mouseDown',p);await input('mouseMove',{...p,x:p.x+2});await input('mouseUp',{...p,x:p.x+2});
  assert.ok(await js('return !t.q(".decoration-drop-frame,.decoration-snap-edge")&&getComputedStyle(t.obj("zero")).outlineStyle==="none"'));
  await actor.send('keyboard-focus',{enabled:true});
  try{
    // Compare the actual pixels of a clear frame with the pointer already over
    // it, so an ordinary hover change is not mistaken for a mouse-focus ring.
    const rect=await js('await t.set([{...t.item("zero",200,100),styleId:"D00"}]);await t.bring(t.row(0));const b=t.obj("zero").getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,viewport:innerWidth}');
    await actor.send('input',{input:{type:'mouseMove',...p}});
    const pixels=async label=>{
      const file=join(root,'pointer-'+label+'.png');await actor.send('capture',{file});
      const image=await loadImage(file),ctx=createCanvas(image.width,image.height).getContext('2d');ctx.drawImage(image,0,0);
      const z=image.width/rect.viewport;
      return Buffer.from(ctx.getImageData(Math.floor(rect.x*z)-2,Math.floor(rect.y*z)-2,Math.ceil(rect.w*z)+4,Math.ceil(rect.h*z)+4).data);
    };
    const baseline=await pixels('before');await input('mouseDown',p);
    assert.ok((await pixels('held')).equals(baseline),'Painted mouse-down outline');
    await input('mouseMove',{...p,x:p.x+2});await input('mouseUp',{...p,x:p.x+2});
    assert.ok((await pixels('released')).equals(baseline),'Painted residual click outline');
    const ordinary=await js(`const api=window.bookshelf,dev=window.__bookshelfDev;
      dev.applyShelf(await api.createDecoration(t.row(0).dataset.layerId,{styleId:'D00',pages:300,height:180,title:'单击范围验证'}));
      const node=[...document.querySelectorAll('#shelves .spine-decoration')].find(el=>el.title.includes('装饰物'));
      await t.bring(node);return {p:t.center(node),id:node.dataset.spineId};`);
    await input('mouseDown',ordinary.p);await input('mouseMove',{...ordinary.p,x:ordinary.p.x+2});
    assert.ok(await js('const node=document.querySelector("#shelves .spine-decoration");return !t.q(".decoration-drop-frame")&&getComputedStyle(node).outlineStyle==="none"&&getComputedStyle(node).boxShadow==="none"'));
    await input('mouseUp',{...ordinary.p,x:ordinary.p.x+2});
    await js('if(t.flags().settings)t.q("button[data-close=settings]").click();window.__bookshelfDev.applyShelf(await window.bookshelf.removeSpines(['+JSON.stringify(ordinary.id)+']))');
    await js('await t.set([{...t.item("animated",200,100,1,0,[1]),interaction:"bounce",useBuiltinInteraction:true}]);await t.bring(t.row(0))');
    await input('mouseDown',p);await input('mouseMove',{...p,x:p.x+2});await input('mouseUp',{...p,x:p.x+2});
    await js('await t.wait(()=>t.obj("animated").querySelector("svg").dataset.playing==="true","animation click");if(t.q(".decoration-drop-frame")||getComputedStyle(t.obj("animated")).outlineStyle!=="none")throw Error("Animated click outline");await t.set([t.item("zero",200,100)])');
    await js('const obj=t.obj("zero");const before=document.createElement("button");obj.before(before);before.focus()');
    await key('Tab');await actor.send('input',{input:{type:'keyUp',keyCode:'Tab'}});
    await js('await t.wait(()=>document.activeElement===t.obj("zero")&&getComputedStyle(t.obj("zero")).outlineStyle!=="none","keyboard focus ring")');
  }finally{await actor.send('keyboard-focus',{enabled:false});}
  return {grips:[4,94],alignedRows:2,stored:303,cancelled:420,keyboardFocus:true,clickPixelsEqual:true,animationClick:true};
}

async function verifyHeldDrag(actor,js,dir){
  const send=input=>actor.send('input',{input});
  const mouse=(type,p,button,modifiers)=>send({type,...p,button,clickCount:1,modifiers});
  const key=async(keyCode,modifiers=[])=>{
    await send({type:'keyDown',keyCode,modifiers});await send({type:'keyUp',keyCode,modifiers});
  };
  const disk=async()=>JSON.parse(await readFile(join(dir,'bookshelf-shelf.json'),'utf8')).scene.items;
  const writes=async()=>(await actor.send('metrics')).wire.filter(m=>m.channel==='scene:set').length;
  const held=['leftButtonDown'];
  const results=[];
  for(const core of [false,true]){
    for(const end of ['release','releaseWithRightHeld','escape','redraw','lostCapture']){
      const commit=end==='release'||end==='releaseWithRightHeld';
      const p=await js(`await t.set([t.item("gesture",200,180,1,0,${core?'[1]':'[]'})]);await t.bring(t.row(0));return t.point(0,250)`);
      const q={x:p.x+25,y:p.y};
      if(end==='lostCapture')await js('t.obj("gesture").addEventListener("gotpointercapture",e=>{t.capturedPointer=e.pointerId},{once:true})');
      await actor.send('metrics-reset');
      await mouse('mouseDown',p,'left',held);await send({type:'mouseMove',...q,modifiers:held});
      await js('await t.wait(()=>t.obj("gesture").classList.contains("scene-dragging")&&t.q(".decoration-drop-frame"))');
      assert.equal(await js('return !!t.q(".shelf-insert-guide")'),core);
      await mouse('mouseDown',q,'right',[...held,'rightButtonDown']);await mouse('mouseUp',q,'right',held);
      await key('Delete',held);await key('Backspace',held);
      await js('await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      assert.ok(await js('return t.obj("gesture")?.classList.contains("scene-dragging")&&!!t.q(".decoration-drop-frame")&&t.q("#cursor-menu").classList.contains("hidden")'));
      assert.deepEqual((await disk()).map(v=>[v.id,v.x]),[['gesture',200]]);assert.equal(await writes(),0);
      if(end==='escape')await key('Escape',held);
      if(end==='redraw')await js('await window.__bookshelfDev.refreshShelf()');
      if(end==='lostCapture')await js('const object=t.obj("gesture");if(!object.hasPointerCapture(t.capturedPointer))throw Error("missing pointer capture");object.releasePointerCapture(t.capturedPointer)');
      if(end==='lostCapture')await send({type:'mouseMove',...q,modifiers:held});
      if(!commit)await js('await t.wait(()=>!t.q(".scene-dragging,.decoration-drop-frame,.shelf-insert-guide"))');
      if(end==='releaseWithRightHeld')await mouse('mouseDown',q,'right',[...held,'rightButtonDown']);
      await mouse('mouseUp',q,'left',end==='releaseWithRightHeld'?['rightButtonDown']:[]);
      await js('await t.wait(()=>!t.q(".scene-dragging,.decoration-drop-frame,.shelf-insert-guide"))');
      if(commit)await js('await t.wait(()=>window.__bookshelfDev.getScene().items[0]?.x>200)');
      if(end==='releaseWithRightHeld')await mouse('mouseUp',q,'right',[]);
      const items=await disk();assert.equal(items.length,1);assert.equal(items[0].id,'gesture');
      const moves=await writes();assert.equal(moves,commit?1:0);
      if(commit)assert.ok(items[0].x>200);else assert.equal(items[0].x,200);
      assert.ok(await js('return t.q("#cursor-menu").classList.contains("hidden")'),'Unexpected menu after '+end);
      results.push({core,end,x:items[0].x,moves});
    }
    const p=await js('return t.point(0,250)');
    await mouse('mouseDown',p,'right',['rightButtonDown']);await mouse('mouseUp',p,'right',[]);
    await js('await t.wait(()=>!t.q("#cursor-menu").classList.contains("hidden")&&t.q("#cursor-menu").textContent.includes("删除装饰物"))');
    await js('t.q("#cursor-menu").classList.add("hidden")');
    await mouse('mouseDown',p,'left',held);await mouse('mouseUp',p,'left',[]);
    await key(core?'Backspace':'Delete');
    await js('await t.wait(()=>!t.obj("gesture"))');assert.deepEqual(await disk(),[]);
  }
  return results;
}

export async function verifyDecorationStackUI({launch,root}){
  const dir=join(root,'stack-profile'),file=join(root,'层级目标.txt');
  await writeFile(file,'书架交互验证。'.repeat(250));
  let actor;
  const js=code=>actor.send('js',{source:'(async()=>{const t=window.stackTest;'+code+'})()'});
  const start=async(profile=dir)=>{actor=launch(profile);await actor.ready;await actor.send('js',{source:'('+installChecks+')()'});};
  const quit=async()=>{await actor.send('quit');assert.equal(await actor.exit,0);};
  const state=()=>js('return window.bookshelf.restore()');
  const input=(type,p)=>actor.send('input',{input:{type,...p,...(type==='mouseMove'?{}:{button:'left',clickCount:1}),...(type==='mouseUp'?{}:{modifiers:['leftButtonDown']})}});
  const click=async p=>{await input('mouseDown',p);await input('mouseUp',p);};
  const checkDrag=async(p,end,id,via=[])=>{
    await input('mouseDown',p);
    for(const point of via)await input('mouseMove',point);
    await input('mouseMove',end);
    await js('await t.wait(()=>t.obj('+JSON.stringify(id)+').classList.contains("scene-dragging")&&t.q(".decoration-drop-frame"))');
    const visible=await js('const z=el=>Number(getComputedStyle(el).zIndex);return [...document.querySelectorAll(".decoration-drop-frame,.shelf-insert-guide")].every(el=>z(el)>z(t.obj('+JSON.stringify(id)+'))&&z(el)>z(t.q(".shelf-plate")))');
    assert.ok(visible,'Drop guides must stay above the artwork and the plaque');
    await input('mouseUp',end);
  };
  const geometry=s=>s.scene.items.map(({paintOrder,...rest})=>rest);
  await start();await js('await t.seed('+JSON.stringify(file)+')');
  const original=await state();
  assert.deepEqual(await js('return t.order()'),['A','B','C']);
  await assert.rejects(js('return window.bookshelf.reorderDecoration("A",1,"B")'),/层级已变化/);
  await actor.send('arm',{mode:'fail',at:1});
  await assert.rejects(js('return window.bookshelf.reorderDecoration("A",1,"C")'),/Controlled business save failure/);
  assert.deepEqual(await state(),original);
  await js('t.menu(t.point(0,240),"上移一层");await t.wait(()=>t.order().join()==="B,C,A")');
  await js('await t.open(t.point(0,307));if(t.q(".decoration-preview-selected").dataset.objectId!=="A"||t.order(t.q(".decoration-preview-canvas")).join()!=="B,C,A")throw Error("editor stack");await t.cancel()');
  await js('t.menu(t.point(0,240),"下移一层");await t.wait(()=>t.order().join()==="B,A,C");t.menu(t.point(0,240),"上移一层");await t.wait(()=>t.order().join()==="B,C,A")');
  let changed=await state();assert.deepEqual(geometry(changed),geometry(original));assert.deepEqual(changed.books,original.books);
  await quit();await start();assert.deepEqual(await js('return t.order()'),['B','C','A']);
  const enabled=await js('await t.bring(t.row(0));return t.menu(t.point(0,307))');
  assert.equal(enabled['上移一层'],false);assert.equal(enabled['下移一层'],true);
  // Close the context menu before real native mouse input.
  await js('t.q("#cursor-menu").classList.add("hidden")');
  const p=await js('return t.point(0,307)');
  await checkDrag(p,{x:p.x+60,y:p.y},'A');await js('await t.wait(()=>window.__bookshelfDev.getScene().items[0].x!==200)');
  changed=await state();assert.equal(changed.scene.items.find(d=>d.id==='C').x,295);
  // A descriptor-backed D00 and a scene object share the same persisted order.
  const ordinary=await js(`
    await t.set([]);
    const api=window.bookshelf,dev=window.__bookshelfDev;
    dev.applyShelf(await api.createDecoration(t.row(0).dataset.layerId,{styleId:'D00',pages:300,height:180,title:'普通层级'}));
    const book=dev.getBooks().find(b=>b.title==='普通层级'),i=dev.getLayers().findIndex(l=>l.id===book.layer);
    await t.set([t.item('veil',book.flowX,book.spineRealWidth,1,i)]);await t.bring(t.row(i));
    t.menu(t.point(i,book.flowX+book.spineRealWidth/2),'下移一层');
    await t.wait(()=>t.order().at(-1)==='veil');return book.id;
  `);
  await quit();await start();assert.deepEqual(await js('return t.order()'),[ordinary,'veil']);
  await js('window.__bookshelfDev.applyShelf(await window.bookshelf.removeSpines(['+JSON.stringify(ordinary)+']));await t.bring(t.row(0))');
  await js('await t.set([t.item("A",200,100,1,0,[1]),t.item("B",450,100,1,0,[1])]);await t.open(t.point(0,250))');
  const imageBefore=(await state()).scene.items[0].artwork;
  const max=await js('return Number(t.q("[aria-label=书架水平位置滑块]").max)');assert.equal(max,1308);
  for(const control of ['slider','number']){
    for(const [x,valid] of [[0,true],[max,true],[450,false],[600,true]]){
      assert.deepEqual(await js('return t.positioned('+x+',"'+control+'")'),[x,x,valid]);
      if(!valid)await js('await t.save("重叠")');
    }
  }
  await js('await t.cancel()');assert.equal((await state()).scene.items[0].x,200);
  await js('await t.open(t.point(0,250));await t.positioned(600,"slider");await t.save()');
  await quit();await start();const slid=(await state()).scene.items[0];assert.equal(slid.x,600);assert.equal(slid.artwork.frameWidth,100);
  assert.deepEqual(slid.artwork,imageBefore);
  const isolated=await js('await t.bring(t.row(0));return t.menu(t.point(0,650))');
  assert.equal(isolated['上移一层'],false);assert.equal(isolated['下移一层'],false);
  await js('t.q("#cursor-menu").classList.add("hidden")');

  const plaque=await js('return t.plaque()');
  async function platePixels(preview){
    const r=await js('return t.plateBounds('+preview+')');
    const path=join(root,preview?'plate-preview.png':'plate-main.png');
    await actor.send('capture',{file:path});
    const img=await loadImage(path),canvas=createCanvas(img.width,img.height),ctx=canvas.getContext('2d');
    const scale=img.width/r.viewportWidth;
    ctx.drawImage(img,0,0);const pixels=ctx.getImageData(Math.ceil(r.x*scale)+1,Math.ceil(r.y*scale)+1,Math.max(1,Math.floor(r.w*scale)-2),Math.max(1,Math.floor(r.h*scale)-2)).data;
    let green=0,magenta=0;
    for(let i=0;i<pixels.length;i+=4){if(pixels[i]<70&&pixels[i+1]>155&&pixels[i+2]<110)green++;if(pixels[i]>160&&pixels[i+1]<90&&pixels[i+2]>160)magenta++;}
    assert.ok(green&&magenta,'Missing artwork or transparent plaque pixels '+JSON.stringify({preview,r,green,magenta}));return {green,magenta};
  }
  const mainPixels=await platePixels(false);
  await js('await t.open('+JSON.stringify(plaque)+')');const previewPixels=await platePixels(true);await js('await t.cancel()');
  await click(plaque);await js('await t.wait(()=>t.flags().plate);t.q(".shelf-plate-input").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));await t.wait(()=>!t.flags().plate)');
  const beforePlateDrag=(await state()).scene.items[0].x;
  await checkDrag(plaque,{x:plaque.x+40,y:plaque.y},'plaque');
  await js('await t.wait(()=>window.__bookshelfDev.getScene().items[0].x!== '+beforePlateDrag+')');
  assert.deepEqual(await js('return t.flags()'),{plate:false,cover:false,settings:false});
  await js('await t.plaque();const item=window.__bookshelfDev.getScene().items[0];await t.set([{...item,coreLayers:[1,2]}])');
  await click(plaque);assert.equal(await js('return t.flags().plate'),false);
  await checkDrag(plaque,{x:plaque.x+32,y:plaque.y},'plaque');
  await js('await t.wait(()=>window.__bookshelfDev.getScene().items[0].x!== '+beforePlateDrag+')');
  const under=await js('return t.underBook()');await click(under.p);
  await js('await t.wait(()=>t.flags().cover);t.q("button[data-close=cover]").click()');
  const coverX=(await state()).scene.items.find(v=>v.id==='upper').x;
  const narrow=await js('return t.point('+under.i+','+(coverX+1)+')');
  const bookPlate=await js('return t.center(t.q(".shelf-plate",t.row('+under.i+')))');
  await checkDrag(narrow,under.p,'upper',[bookPlate]);
  await js('await t.wait(()=>window.__bookshelfDev.getScene().items.find(i=>i.id==="upper").x!== '+coverX+')');
  assert.deepEqual(await js('return t.flags()'),{plate:false,cover:false,settings:false});
  const fake=await js(`
    const fake={...t.item('fake',380,180,1,0,[1]),styleId:'D00',backgroundLayers:[1],backgroundCount:3};
    await t.set([fake,t.item('veil1',380,180),t.item('veil2',380,180)]);
    const spine=t.q('.decorative-spine',t.obj('fake'));await t.bring(spine);return t.center(spine);
  `);
  await click(fake);await js('await t.wait(()=>t.flags().settings);t.q("button[data-close=settings]").click()');
  await js('await t.set([t.item("core",380,180,1,0,[1]),t.item("veil1",380,180),t.item("veil2",380,180)]);await t.bring(t.row(0))');
  await js(`
    await window.__bookshelfDev.themeEditor.open('decorations');
    t.q('.theme-placed-row[data-placed-id="veil2"] .theme-placed-edit').click();
    await t.wait(()=>t.q('.decoration-preview-selected')?.dataset.objectId==='veil2');
    await t.cancel();t.q('#theme-close').click();await t.wait(()=>t.q('#theme-overlay').classList.contains('hidden'));
  `);
  const core=await js('return t.point(0,450)');await checkDrag(core,{x:core.x+45,y:core.y},'core');
  await js('await t.wait(()=>window.__bookshelfDev.getScene().items[0].x!==380)');
  const beforeShortcut=await state();await js('await t.shortcut(false)');assert.deepEqual(await state(),beforeShortcut);
  await js('await t.shortcut(true)');const placed=await state();
  assert.equal(placed.scene.items.length,beforeShortcut.scene.items.length+1);
  assert.equal(placed.scene.items.at(-1).layerId,placed.layers[1].id);
  const heldDrag=await verifyHeldDrag(actor,js,dir);
  const snap=await verifySnapUI(actor,js,root);
  await quit();
  const raw=JSON.parse(await readFile(join(dir,'bookshelf-shelf.json'),'utf8'));
  const base={styleId:'D00',layerId:raw.layers[0],x:300,width:100,span:1,coreLayers:[1],artwork:{frameWidth:100}};
  for(const manualOrder of [false,true]){
    const profile=join(root,manualOrder?'changed-stack-conflict':'old-stack-conflict');
    await mkdir(profile);
    await cp(join(dir,'bookshelf-layers'),join(profile,'bookshelf-layers'),{recursive:true});
    const items=[{...base,id:'late',stackOrder:8},{...base,id:'early',stackOrder:2}];
    if(manualOrder){items[0].paintOrder=0;items[1].paintOrder=1;}
    const shelf={layers:raw.layers,spines:[],scene:{...raw.scene,items}};
    await writeFile(join(profile,'bookshelf-shelf.json'),JSON.stringify(shelf));
    await start(profile);assert.deepEqual((await state()).scene.items.map(item=>item.id),['early']);await quit();
  }
  return {order:['B','C','A'],stackRestart:true,mixedOrdinaryRestart:true,legacyWinner:'early',
    bookLayoutPreserved:true,sliderMax:max,sliderRestart:slid.x,mainPixels,previewPixels,heldDrag,snap,
    plaqueClickAndDrag:true,coreOverPlaque:true,bookPlaceholderAndCore:true,coveredListEdit:true,shortcutFrom:4,placedOn:2};
}
