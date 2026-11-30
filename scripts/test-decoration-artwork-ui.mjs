import {verifyDecorationLayers} from './decoration-layer-ui-regressions.mjs';
import {verifyDecorationStackUI} from './decoration-stack-ui-regressions.mjs';
import {verifyCoreFrames} from './decoration-core-ui-regressions.mjs';
import {checkOrdinaryFirstEdit} from './ordinary-first-edit-ui.mjs';
import {verifyDecorationFrames,verifyReopenedDecorationFrames} from './decoration-frame-ui-regressions.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const project = fileURLToPath(new URL('..', import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const artifacts = join(project, '.smoke-artifacts');
await mkdir(artifacts, { recursive: true });
const work = await mkdtemp(join(artifacts, 'decoration-artwork-'));
const profile = join(work, 'profile');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function launch(profileDir=profile,fixtureEnv=env) {
  const child = spawn(electron, [join(project, 'scripts/fixtures/library-transaction-app.cjs'), project, profileDir], {
    cwd: project, env:fixtureEnv, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const requests = new Map();
  let id = 0;
  const send = (kind, fields) => {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      requests.set(requestId, { resolve, reject });
      child.send({ id: requestId, kind, ...fields }, error => { if (error) reject(error); });
    });
  };
  let started, failed;
  const ready = new Promise((resolve, reject) => { started = resolve; failed = reject; });
  child.on('message', message => {
    if (message.event === 'ready') started();
    if (message.event === 'fixture-error') failed(Error(message.error));
    if (message.event === 'response') {
      const request = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) request?.reject(Error(message.error));
      else request?.resolve(message.value);
    }
  });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => {
      failed(Error('Exited before startup: ' + code));
      for (const request of requests.values()) request.reject(Error('Fixture exited: ' + code));
      resolve(code);
    });
  });
  return { child, ready, exit, send };
}

let actor;
const js = source => actor.send('js', { source });
async function waitFor(condition) {
  for (let i = 0; i < 200; i++) {
    if (await js(condition)) return;
    await pause(25);
  }
  throw Error('UI condition timed out: ' + condition);
}
const open = () => js(`(()=>{
  const item=document.querySelector('#shelves [data-object-id="pixel-sample"]');
  item.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:150}));
  [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
})()`);
const field = (label, value) => js(`(()=>{
  const field=document.querySelector('#decoration-edit-overlay [aria-label="${label}"]');
  field.value=${JSON.stringify(String(value))};
  field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input'));
})()`);
const button = target => js(`document.querySelector('#decoration-edit-overlay ${target}').click()`);
const editState = extra => waitFor(`!!document.querySelector('.artwork-shelf-content > .scene-art') &&
  !!document.querySelector('.decoration-live-preview [data-object-id="pixel-sample"]') && (${extra})`);
const width = value => `Math.abs(parseFloat(document.querySelector('.decoration-live-preview [data-object-id="pixel-sample"]').style.width)-${value})<.1`;
const mirror = right => `!!document.querySelector('.decoration-live-preview [data-object-id="pixel-sample"] image').hasAttribute('transform')===${right}`;
const result = {};
async function capture(name, editor, placedId='pixel-sample') {
  const file = join(work, name + '.png');
  await actor.send('capture', { file });
  const coordinates = await js(`(()=>{
    const wrap=rect=>({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom});
    const rowRegion=(host,art)=>{
      const obj=art.parentElement, r=obj.getBoundingClientRect(), bounds=host.getBoundingClientRect();
      const top=parseFloat(obj.style.getPropertyValue('--scene-top-clip'));
      const bottom=parseFloat(obj.style.getPropertyValue('--scene-bottom-clip'));
      const scale=r.width/parseFloat(obj.style.width);
      return {scale,top:Math.max(bounds.top,r.top+top*scale),bottom:Math.min(bounds.bottom,r.bottom-bottom*scale),
        boardEnd:r.bottom-bottom*scale,left:r.left,right:r.right,image:wrap(art.querySelector('image').getBoundingClientRect())};
    };
    if (${editor==='slot'}) {
      const view=document.querySelector('#theme-preview :is(.theme-single-preview,.theme-cross-preview)');
      const art=view.querySelector('.theme-preview-object > svg');
      const board=[...view.querySelectorAll('.theme-preview-board')].at(-1);
      const slot=rowRegion(view,art);
      slot.scale=board.getBoundingClientRect().height/22;
      slot.logicalWidth=(slot.right-slot.left)/slot.scale;
      return {vw:innerWidth,slot};
    }
    if (!${!!editor}) return {vw:innerWidth,shelf:rowRegion(document.querySelector('#bookshelf'),document.querySelector(${JSON.stringify(`#shelves [data-object-id="${placedId}"] > svg`)}))};
    const left=document.querySelector('.artwork-shelf-region'),r=left.getBoundingClientRect();
    const live=document.querySelector('.decoration-live-preview'),right=live.querySelector('[data-object-id="pixel-sample"] > svg');
    return {vw:innerWidth,left:{...wrap(r),boardEnd:r.bottom,scale:r.width/parseFloat(left.firstElementChild.style.width),image:wrap(left.querySelector('image').getBoundingClientRect())},right:rowRegion(live,right)};
  })()`);
  const image = await loadImage(await readFile(file));
  const canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const dpr = canvas.width / coordinates.vw;
  for (const side of editor==='slot' ? ['slot'] : editor ? ['left', 'right'] : ['shelf']) {
    const rect = coordinates[side], colors = { red: [], blue: [], green: [], magenta: [] };
    for (let y = Math.max(0, Math.ceil(rect.top*dpr)); y < Math.min(canvas.height, Math.floor(rect.bottom*dpr)); y++) {
      for (let x = Math.max(0, Math.ceil(rect.left*dpr)); x < Math.min(canvas.width, Math.floor(rect.right*dpr)); x++) {
        const i = 4*(y*canvas.width+x), r=pixels[i], g=pixels[i+1], b=pixels[i+2];
        if (r>220 && g<35 && b<35) colors.red.push([x,y]);
        if (b>220 && g<35 && r<35) colors.blue.push([x,y]);
        if (g>220 && r<35 && b<35) colors.green.push([x,y]);
        if (r>220 && b>220 && g<35) colors.magenta.push([x,y]);
      }
    }
    rect.colors = {};
    for (const [color, coord] of Object.entries(colors)) {
      if (!coord.length) { rect.colors[color] = { count: 0 }; continue; }
      rect.colors[color] = {
        count: coord.length,
        x: coord.reduce((sum, [x]) => sum + x/dpr, 0)/coord.length,
        top: Math.min(...coord.map(([,y])=>y/dpr)),
        bottom: Math.max(...coord.map(([,y])=>y/dpr)),
      };
    }
  }
  return result[name] = coordinates;
}
const bounds = (record, sides) => {
  for (const side of sides) {
    assert(record[side].colors.red.count>4, side+' lost top marker');
    assert(record[side].colors.blue.count>4, side+' lost bottom marker');
  }
};
async function decodeArtwork(selector) {
  const node = `document.querySelector(${JSON.stringify(selector)})`;
  await waitFor(`!!${node}`);
  await js(`${node}.decode()`);
}
async function captureSlot(name) {
  // Insertion precedes themeasset decoding. A failed decode must fail the test.
  await decodeArtwork('#theme-preview .theme-preview-object svg image');
  await js(`(() => {
    const image = document.querySelector('#theme-preview .theme-preview-object svg image');
    image.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
    // A tall sticky preview can stay pinned while the editor column scrolls.
    // At the end of that column it moves again; center the image from there.
    const workspace = image.closest('.theme-workspace');
    const view = workspace.getBoundingClientRect();
    const rect = image.getBoundingClientRect();
    if (getComputedStyle(workspace).overflowY === 'auto' &&
        (rect.top < view.top || rect.bottom > view.bottom)) {
      workspace.scrollTop = workspace.scrollHeight;
      const end = image.getBoundingClientRect();
      workspace.scrollTop += (end.top + end.bottom - view.top - view.bottom) / 2;
    }
  })()`);
  const first = await capture(name, 'slot');
  try {
    bounds(first, ['slot']);
  } catch (error) {
    const dir = join(work, 'slot-failure');
    await mkdir(dir, {recursive:true});
    await copyFile(join(work, name+'.png'), join(dir, 'first.png'));
    await writeFile(join(dir, 'first.json'), JSON.stringify({name, ...first}, null, 2));
    // A later frame is diagnostic evidence only. Always fail the original assertion.
    try {
      await pause(500);
      const later = await capture(name+'-later', 'slot');
      await copyFile(join(work, name+'-later.png'), join(dir, 'later.png'));
      const layout = await js(`(() => {
        const art = document.querySelector('#theme-preview .theme-preview-object svg image');
        const viewport = {width:innerWidth, height:innerHeight, dpr:devicePixelRatio};
        const ancestors = [];
        for(let node=art; node; node=node.parentElement){
          const css=getComputedStyle(node);
          ancestors.push({tag:node.tagName,id:node.id,rect:node.getBoundingClientRect().toJSON(),
            overflow:css.overflow,clip:css.clipPath,opacity:css.opacity,scrollTop:node.scrollTop});
        }
        return {viewport, ancestors};
      })()`);
      await writeFile(join(dir, 'later.json'), JSON.stringify({name, ...later, layout}, null, 2));
    } catch (diagnosisError) {
      console.error('Additional slot evidence unavailable:', diagnosisError.message);
    }
    throw error;
  }
  return first;
}
async function verifyThemeSlots() {
  // Keep both ends of the 150% two-row sample in one native frame. The
  // original Windows CI viewport (681 CSS px high) already meets this size.
  await actor.send('minimum-content-height', {height:680});
  await js(`(async()=>{
    const api=window.bookshelf,dev=window.__bookshelfDev;
    dev.applyShelf(await api.setScene({items:[]}));
    const c=document.createElement('canvas');c.width=c.height=200;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#ff0000';ctx.fillRect(75,0,50,12);
    ctx.fillStyle='#0000ff';ctx.fillRect(75,188,50,12);
    const image=c.toDataURL();
    const theme=await api.themeSave({name:'主题样式边界验证',shelf:{color:'#777777',widthScale:.7},
      decorations:{D01:{image,defaultSize:.5,defaultX:30}},
      crossLayer:{X01:{image,span:2,defaultSize:.5,defaultX:65,artwork:{left:10,y:6}}}},true);
    await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
    document.getElementById('bookshelf').scrollTop=0;
  })()`);
  const comparison={};
  for (const [section, styleId, span, left] of [['decorations','D01',1,0],['crossLayer','X01',2,10]]) {
    await js(`window.__bookshelfDev.themeEditor.open(${JSON.stringify(section)})`);
    const object='#theme-preview .theme-preview-object > svg';
    await waitFor(`!!document.querySelector('${object} image')`);
    assert.equal(await js(`document.querySelector('${object}').closest('[data-style-id]').dataset.styleId`),styleId);
    // Cross-layer import already trims transparent horizontal margins.
    const expected=(await js(`document.querySelector('${object}').viewBox.baseVal.width`))/1.5;
    await captureSlot(styleId+'-preview100');
    await js(`(()=>{
      const editor=document.querySelector('#theme-fields details');
      editor.open=true;
      const input=editor.querySelector('[aria-label="图片等比缩放 %"]');
      input.value='150';input.dispatchEvent(new Event('input'));
    })()`);
    await waitFor(`Math.abs(document.querySelector('${object}').viewBox.baseVal.width-${expected})<.1`);
    const preview=await captureSlot(styleId+'-preview150');
    await js(`document.querySelector('#theme-placement button').click()`);
    // Use the persisted descriptor to identify the same instance on the shelf.
    await waitFor(`document.getElementById('theme-overlay').classList.contains('hidden')`);
    const items=await js('(async()=>(await window.bookshelf.restore()).scene.items)()');
    const placed=items.find(item=>item.styleId===styleId);
    assert.equal(placed.span,span);
    assert.equal(placed.artwork.scale,1.5);
    assert.equal(placed.artwork.left,left);
    assert.equal(placed.artwork.y,left?6:0);
    const defaults=await js('(async()=>(await window.bookshelf.themeState()).theme)()');
    const slot=(styleId.startsWith('D')?defaults.decorations:defaults.crossLayer)[styleId];
    assert.equal(placed.x,Math.round((1408-(slot.artwork?.frameWidth??placed.width))*slot.defaultX/100));
    assert(Math.abs(placed.width-preview.slot.logicalWidth)<1.5,JSON.stringify({placed:placed.width,preview:preview.slot.logicalWidth}));
    await decodeArtwork(`#shelves [data-object-id="${placed.id}"] > svg image`);
    const shelf=await capture(styleId+'-placed150',false,placed.id);
    bounds(shelf,['shelf']);
    const distances=[preview.slot,shelf.shelf].map(r=>({
      red:(r.boardEnd-r.colors.red.top)/r.scale,
      blue:(r.boardEnd-r.colors.blue.bottom)/r.scale,
      redPixels:r.colors.red.count,
      bluePixels:r.colors.blue.count,
    }));
    assert(Math.abs(distances[0].red-distances[1].red)<8,JSON.stringify(distances));
    assert(Math.abs(distances[0].blue-distances[1].blue)<8,JSON.stringify(distances));
    comparison[styleId]={span,placedWidth:placed.width,previewWidth:preview.slot.logicalWidth,distances};
  }
  return comparison;
}

async function verifyMixedFootprints() {
  const folder=join(work,'footprint-books');
  await mkdir(folder);
  await writeFile(join(folder,'Edge check.txt'),'A book for measuring both sides of a decoration.');
  await actor.send('choose',{file:folder});
  return js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const wait=async(test)=>{for(let i=0;i<160;i++){const value=test();if(value)return value;await new Promise(r=>setTimeout(r,30));}throw Error('Condition timed out: '+test);};
    const settleScroll=()=>new Promise(r=>setTimeout(r,30));
    const equal=(a,b,label)=>{if(Math.abs(a-b)>.04)throw Error(label+': '+a+' vs '+b);};
    const sprite=(left,width)=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=100;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#e33';ctx.fillRect(left,0,width,100);return canvas.toDataURL();
    };
    const base=sprite(10,10),last=sprite(75,10);
    const theme=await api.themeSave({name:'混合占位复测',shelf:{widthScale:.7},decorations:{
      D01:{image:base,backgroundLayers:[],defaultX:40},
      D02:{image:base,backgroundLayers:[],useBuiltinInteraction:false,animation:{frames:[{image:base,duration:600},{image:last,duration:600}]}}
    }},true);
    await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
    const imported=await api.scan(await api.selectFolder());
    const book=imported.books.find(value=>value.fileName==='Edge check.txt');
    if(!book)throw Error('Missing book fixture');
    const ordinaryLayer=(await api.createLayer('书架入口')).layers.at(-1).id;
    const sceneLayer=(await api.createLayer('主题入口')).layers.at(-1).id;
    const animationLayer=(await api.createLayer('动画预览')).layers.at(-1).id;
    dev.applyShelf(await api.setScene({items:[]}));
    dev.openShelfStyleSettings(ordinaryLayer);document.getElementById('btn-add-decoration').click();
    const ordinary=await wait(()=>dev.getBooks().find(value=>value.layer===ordinaryLayer&&value.decoration));
    await dev.themeEditor.open('decorations');
    document.querySelector('#theme-placement select').value=sceneLayer;
    document.querySelector('#theme-placement button').click();
    const scene=await wait(()=>dev.getScene().items.find(value=>value.layerId===sceneLayer&&value.styleId==='D01'));
    const selector=id=>`#shelves .spine[data-spine-id="${CSS.escape(id)}"]`;
    const stage=document.querySelector('.shelf-frame'),unit=()=>stage.getBoundingClientRect().width/1440;
    const painted=node=>{
      const image=node.querySelector('image'),matrix=image.getScreenCTM(),width=image.width.baseVal.value;
      return [.1,.2].map(fraction=>new DOMPoint(width*fraction,0).matrixTransform(matrix).x);
    };
    const request=(type,point)=>new DragEvent(type,{...point,bubbles:true,cancelable:true});
    const samples=[];
    for(const [layerId,decorSelector,entry] of [
      [ordinaryLayer,selector(ordinary.id),'shelf'],
      [sceneLayer,'#shelves [data-object-id="'+scene.id+'"]','theme'],
    ]) {
      const row=document.querySelector(`#shelves > .shelf[data-layer-id="${layerId}"]`);
      row.scrollIntoView({block:'center',behavior:'instant'});await settleScroll();
      const element=document.querySelector(decorSelector),edge=painted(element),s=unit();
      const hit=(entry==='shelf'?element:element.querySelector('.scene-object-hit')).getBoundingClientRect();
      const width=(edge[1]-edge[0])/s;
      equal(hit.width/s,width,'painted width vs hit area');
      equal((hit.left-edge[0])/s,0,'left hit edge');
      const hitAt=x=>document.elementFromPoint(x,hit.top+hit.height/2);
      if(hitAt(hit.left+hit.width/2)?.closest(decorSelector)!==element)throw Error(entry+' painted area did not receive a hit');
      // Transformed hit regions may snap to a screen pixel in Chromium.
      const marginX=hit.left-Math.max(2,4*s);
      const outside=hitAt(marginX);
      if(outside?.closest(decorSelector)===element)throw Error(entry+' transparent margin received a hit: '+JSON.stringify({
        tag:outside.tagName,class:outside.getAttribute('class'),pointer:getComputedStyle(outside).pointerEvents,scale:s,
        x:marginX,left:hit.left,outsideLeft:outside.getBoundingClientRect().left
      }));
      if(entry==='shelf') {
        const point={dataTransfer:new DataTransfer(),clientX:hit.left+hit.width/2,clientY:hit.top+hit.height/2};
        element.dispatchEvent(request('dragstart',point));row.dispatchEvent(request('dragover',point));
        equal(document.querySelector('.shelf-insert-guide').getBoundingClientRect().width/s,4,'shelf decoration drag width');
        element.dispatchEvent(request('dragend',point));
      } else {
        element.setPointerCapture=()=>{};
        const point={pointerId:1,button:0,bubbles:true,clientX:hit.left+hit.width/2,clientY:hit.top+hit.height/2};
        element.dispatchEvent(new PointerEvent('pointerdown',point));
        element.dispatchEvent(new PointerEvent('pointermove',{...point,clientX:point.clientX-30}));
        equal(document.querySelector('.shelf-insert-guide').getBoundingClientRect().width/s,4,'theme decoration drag width');
        element.dispatchEvent(new PointerEvent('pointercancel',point));
      }
      if(entry==='shelf'){
        const node=document.querySelector(decorSelector),b=node.getBoundingClientRect(),dataTransfer=new DataTransfer();
        node.dispatchEvent(request('dragstart',{dataTransfer,clientX:b.left,clientY:b.top+2}));
        const drop={dataTransfer,clientX:b.left+140,clientY:hit.top+hit.height/2};
        row.dispatchEvent(request('dragover',drop));row.dispatchEvent(request('drop',drop));
        await wait(()=>dev.getBooks().find(b=>b.id===ordinary.id)?.flowX!==ordinary.flowX);
      }
      const gaps=[];
      for(const side of [0,1]) {
        const currentRow=document.querySelector(`#shelves > .shelf[data-layer-id="${layerId}"]`);
        currentRow.scrollIntoView({block:'center',behavior:'instant'});await settleScroll();
        const {top,height}=currentRow.getBoundingClientRect();
        const source=document.querySelector(selector(book.id)),dataTransfer=new DataTransfer();
        source.dispatchEvent(request('dragstart',{dataTransfer}));
        const edges=painted(document.querySelector(decorSelector));
        const point={dataTransfer,clientX:edges[side]+(side?4:-4)*unit(),clientY:top+height/2};
        currentRow.dispatchEvent(request('dragover',point));
        const guide=document.querySelector('.scene-drop-guide:not(.invalid)').getBoundingClientRect();
        const previewEdges=painted(document.querySelector(decorSelector));
        if((side?guide.left-previewEdges[1]:previewEdges[0]-guide.right)/unit()<2.9)throw Error('accurate book overlaps decoration');
        currentRow.dispatchEvent(request('drop',point));
        await wait(()=>dev.getBooks().some(value=>value.id===book.id&&value.layer===layerId));
        const placed=document.querySelector(selector(book.id)).getBoundingClientRect();
        const actual=painted(document.querySelector(decorSelector));
        const gap=(side?placed.left-actual[1]:actual[0]-placed.right)/unit();
        equal(gap,3,`${entry} side ${side} final gap`);gaps.push(gap);
        dev.applyShelf(await api.moveSpines([book.id],book.layer));
      }
      samples.push({entry,width,gaps});
    }
    const items=[...dev.getScene().items,
      {id:'frames',styleId:'D02',layerId:animationLayer,x:400,width:100,height:100,anchorHeight:100,span:1,backgroundLayers:[]},
      {id:'stop',styleId:'D00',layerId:animationLayer,x:650,width:30,span:1}];
    dev.applyShelf(await api.setScene({items}));
    const open=()=>{
      document.querySelector('#shelves [data-object-id="frames"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:150}));
      [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
      return document.getElementById('decoration-edit-overlay');
    };
    const editor=open(),preview=()=>editor.querySelector('.decoration-live-preview [data-object-id="frames"]');
    const error=editor.querySelector('.decoration-preview-error'),input=editor.querySelector('[aria-label="书架水平位置"]');
    const x=value=>{input.value=value;input.dispatchEvent(new Event('input'));};
    await wait(preview);
    x(600);await wait(()=>!error.hidden&&preview()?.dataset.previewX==='600');
    const rejectedX=Number(preview().dataset.previewX);
    editor.querySelector('[data-action="save"]').click();await wait(()=>editor.querySelector('[role=status]').textContent.includes('重叠'));
    const retained=(await api.restore()).scene.items;
    if(retained.find(i=>i.id==='frames').x!==400||retained.find(i=>i.id==='stop').x!==650)throw Error('Rejected edit moved a decoration');
    x(562);await wait(()=>error.hidden&&preview()?.dataset.previewX==='562');
    editor.querySelector('[data-action="save"]').click();
    await wait(()=>!editor.isConnected);
    const saved=(await api.restore()).scene.items.find(item=>item.id==='frames');
    if(650-saved.x-saved.parts[0].end<2.999)throw Error('Animated reservation intersects neighbour');
    const reopened=open();
    await wait(()=>reopened.querySelector('.decoration-live-preview [data-object-id="frames"][data-preview-x="562"]'));
    reopened.querySelector('[data-action="cancel"]').click();
    return {ordinaryId:ordinary.id,samples,animation:{rejectedX,savedX:saved.x,savedBounds:saved.parts[0],reopened:true}};
  }} )()`);
}

async function verifyShelfRefill() {
  await actor.send('input',{input:{type:'mouseMove',x:1,y:1}});
  const folder=join(work,'refill-books');
  const samples=[
    {name:'wide',widths:[960,200,200,600,100,80],upper:['A','B'],lower:['D','E','F','C'],margin:122.5,targetMargin:209.5},
    {name:'fits',widths:[960,200,200,160,100,80],upper:['A','B','D'],lower:['E','F','C'],margin:41,targetMargin:511},
  ];
  for(const {name} of samples) {
    const directory=join(folder,name);
    await mkdir(directory,{recursive:true});
    await Promise.all(['A','B','C','D','E','F'].map(letter=>writeFile(join(directory,`${letter}.txt`),`Book ${letter} for the shelf refill test.`)));
  }
  await actor.send('choose',{file:folder});
  return js(`(${async function(samples){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
    dev.applyShelf(await api.scan(await api.selectFolder()));
    const result=[];
    for(const sample of samples) {
      const entries=dev.getBooks().filter(book=>book.id.split(/[\\/]/).at(-2)===sample.name).sort((a,b)=>a.fileName.localeCompare(b.fileName));
      if(entries.length!==6)throw Error('Expected six books in '+sample.name);
      for(const [i,book] of entries.entries()) {
        dev.applyShelf(await api.setSpineStyle(book.id,{pages:pagesFromWidth(sample.widths[i]),mode:'color'}));
      }
      const [upper,lower]=dev.getLayers().filter(layer=>layer.group===entries[0].group);
      if(sample.name==='fits')for(const layer of [upper,lower])dev.applyShelf(await api.updateLayer(layer.id,{style:{align:'left'}}));
      const row=id=>document.querySelector(`#shelves > .shelf[data-layer-id="${id}"] .shelf-books`);
      const spine=id=>document.querySelector(`#shelves .spine[data-spine-id="${CSS.escape(id)}"]`);
      row(lower.id).scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>setTimeout(r,30));
      const scale=Number(document.getElementById('shelf-frame').dataset.displayScale);
      const bounds=row(lower.id).getBoundingClientRect();
      const point={bubbles:true,cancelable:true,dataTransfer:new DataTransfer(),
        clientX:bounds.left+bounds.width/2+(1395-704)*scale,clientY:bounds.top+bounds.height/2};
      const drag=type=>new DragEvent(type,point);
      const origin=id=>{const box=row(id).getBoundingClientRect();return box.left+box.width/2-704*scale;};
      const expectNear=(a,b,label)=>{if(Math.abs(a-b)>.08)throw Error(label+': '+a+' vs '+b);};
      const x=(element,layer)=> (element.getBoundingClientRect().left-origin(layer))/scale;
      const rightMargin=(element,layer)=>1408-(element.getBoundingClientRect().right-origin(layer))/scale;
      const id=letter=>entries[letter.charCodeAt(0)-65].id;
      const moving=spine(id('C'));
      moving.dispatchEvent(drag('dragstart'));row(lower.id).dispatchEvent(drag('dragover'));
      const guide=document.querySelector('.scene-drop-guide:not(.invalid)');
      if(!guide)throw Error('No valid guide for '+sample.name);
      const expectedDropX=x(guide,lower.id);
      const targetFirst=id(sample.lower[0]);
      expectNear(x(spine(id('A')),upper.id),0,'source preview margin');
      expectNear(x(spine(targetFirst),lower.id),0,'target preview left margin');
      
      for(const letter of sample.upper.slice(2)) {
        const bottom=spine(id(letter)).getBoundingClientRect().bottom;
        expectNear((row(upper.id).getBoundingClientRect().bottom-bottom)/scale,24,'backfill preview height');
      }
      row(lower.id).dispatchEvent(drag('drop'));moving.dispatchEvent(drag('dragend'));
      for(let i=0;i<150&&dev.getBooks().find(book=>book.id===id('C'))?.layer!==lower.id;i++)await new Promise(r=>setTimeout(r,20));
      const saved=(await api.restore()).books.filter(book=>entries.some(entry=>entry.id===book.id));
      const order=layer=>saved.filter(book=>book.layer===layer).map(book=>book.fileName[0]);
      if(order(upper.id).join()!==sample.upper.join()||order(lower.id).join()!==sample.lower.join())throw Error(sample.name+' wrong order');
      expectNear(saved.find(b=>b.id===id('C')).flowX,expectedDropX,'saved target and preview');
      expectNear(x(spine(id('A')),upper.id),sample.margin,'final left margin');
      expectNear(x(spine(targetFirst),lower.id),sample.targetMargin,'target final left margin');
      if(sample.name==='wide') {
        expectNear(rightMargin(spine(id('B')),upper.id),sample.margin,'source final right margin');
        expectNear(rightMargin(spine(id('C')),lower.id),sample.targetMargin,'target final right margin');
      }
      if(saved.some(book=>book.placement?.kind!==(book.id===id('C')?'slot':undefined)))throw Error('Automatic books were pinned');
      result.push({name:sample.name,upper:sample.upper,lower:sample.lower,margin:sample.margin,targetMargin:sample.targetMargin,
        books:saved.map(book=>[book.id,book.layer,book.flowX,book.placement?.kind??null])});
    }
    return result;
  }})(${JSON.stringify(samples)})`);
}

async function verifyFullTarget(){
  const folder=join(work,'full-target');
  const widths=[960,395,44,...Array(20).fill(62),61,40,900,407];
  for(const name of ['middle','end']){
    const dir=join(folder,name);await mkdir(dir,{recursive:true});
    await Promise.all(widths.map((_,i)=>writeFile(join(dir,String(i).padStart(2,'0')+'.txt'),'Full target test')));
  }
  await actor.send('choose',{file:folder});
  return js(`(${async function(widths){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
    dev.applyShelf(await api.scan(await api.selectFolder()));
    const results=[];
    for(const name of ['middle','end']){
      const books=dev.getBooks().filter(b=>b.id.replaceAll(String.fromCharCode(92),'/').includes('/full-target/'+name+'/')).sort((a,b)=>a.fileName.localeCompare(b.fileName));
      for(const [i,b] of books.entries())dev.applyShelf(await api.setSpineStyle(b.id,{pages:pagesFromWidth(widths[i]),mode:'color'}));
      const [source,target,next]=dev.getLayers().filter(l=>l.group===books[0].group);
      const row=l=>document.querySelector('#shelves .shelf[data-layer-id="'+l.id+'"]');
      const spine=id=>document.querySelector('#shelves .spine[data-spine-id="'+CSS.escape(id)+'"]');
      const book=books[2],dt=new DataTransfer(),node=spine(book.id);
      row(target).scrollIntoView({block:'center',behavior:'instant'});
      const bounds=row(target).getBoundingClientRect(),scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      const here={clientX:bounds.left+bounds.width/2+((name==='end'?1407:700)-704)*scale,clientY:bounds.top+bounds.height/2,bubbles:true,cancelable:true,dataTransfer:dt};
      node.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));
      row(target).dispatchEvent(new DragEvent('dragover',here));
      const guide=document.querySelector('.scene-drop-guide:not(.invalid)'),marker=document.querySelector('.shelf-insert-guide');
      const expected=name==='end'?next:target;
      if(!guide||!marker||Math.abs(marker.getBoundingClientRect().bottom-row(target).getBoundingClientRect().bottom)>45*scale||
        Math.abs(guide.getBoundingClientRect().bottom-row(expected).getBoundingClientRect().bottom)>45*scale)throw Error(name+' full-row preview mismatch');
      row(target).dispatchEvent(new DragEvent('drop',here));node.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));
      for(let n=0;n<150&&dev.getBooks().find(b=>b.id===book.id)?.layer===source.id;n++)await new Promise(r=>setTimeout(r,20));
      const saved=(await api.restore()).books.filter(b=>b.group===target.group);
      if(saved.find(b=>b.id===book.id).layer!==expected.id||saved.find(b=>b.id===books[24].id).layer!==(name==='end'?target.id:next.id))throw Error(name+' full-row commit mismatch');
      results.push(saved.map(b=>[b.id,b.layer,b.flowX]));
    }
    return results;
  }})(${JSON.stringify(widths)})`);
}

async function verifyCenteredVase(){
  const dir=join(work,'vase-and-books');
  await mkdir(dir,{recursive:true});
  await Promise.all(['A','B'].map(name=>writeFile(join(dir,name+'.txt'),'Test book')));
  await actor.send('choose',{file:dir});
  return js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    dev.applyShelf(await api.scan(await api.selectFolder()));
    const books=dev.getBooks().filter(b=>b.id.includes('vase-and-books')).sort((a,b)=>a.fileName.localeCompare(b.fileName));
    const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
    for(const b of books)dev.applyShelf(await api.setSpineStyle(b.id,{mode:'color',pages:pagesFromWidth(100)}));
    const layerId=books[0].layer,id='centering-vase';
    const shelf=await api.restore();
    dev.applyShelf(await api.setScene({items:[...shelf.scene.items,{id,styleId:'D00',width:100,x:600,layerId,span:1}]}));
    const row=()=>document.querySelector('#shelves > .shelf[data-layer-id="'+layerId+'"]');
    row().scrollIntoView({block:'center',behavior:'instant'});
    const box=row().getBoundingClientRect(),scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const origin=box.left+box.width/2-704*scale;
    const vase=()=>document.querySelector('#shelves [data-object-id="'+id+'"]');
    const x=()=>(vase().getBoundingClientRect().left-origin)/scale;
    const spine=()=>document.querySelector('#shelves [data-spine-id="'+CSS.escape(books[1].id)+'"]');
    const dt=new DataTransfer(),send=type=>row().dispatchEvent(new DragEvent(type,{clientX:origin+710*scale,clientY:box.top+box.height/2,dataTransfer:dt,bubbles:true,cancelable:true}));
    const start=()=>spine().dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true}));
    start();send('dragover');send('drop');
    for(let n=0;n<150&&dev.getBooks().find(b=>b.id===books[1].id)?.flowX!==703;n++)await new Promise(r=>setTimeout(r,20));
    const visual=x();start();const accurate=x();
    spine().dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));
    if(Math.abs(visual-600)>.08||Math.abs(accurate-600)>.08||Math.abs(x()-600)>.08)throw Error('Vase visual/accurate/cancel mismatch '+[visual,accurate,x()]);
    return {id,layerId,visual,accurate};
  }})()`);
}

async function verifySameRowDrag(){
  return js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
    const resources={D01:{color:'#777'}};
    const setup=await api.themeSave({name:'装饰拖动测试',shelf:{widthScale:1},decorations:resources},true);
    await api.themePreferences({activeId:setup.id});await dev.themeEditor.reload();
    const sceneLayer=(await api.createLayer('同层场景拖动')).layers.at(-1).id;
    const ordinaryLayer=(await api.createLayer('同层普通拖动')).layers.at(-1).id;
    const library=await api.createDecoration(ordinaryLayer,{pages:pagesFromWidth(100),styleId:'D00'});
    const ordinaryId=library.books.at(-1).id,sceneId='same-row-object';
    dev.applyShelf(await api.setScene({items:[...library.scene.items,{id:sceneId,layerId:sceneLayer,styleId:'D00',width:100,x:100,span:1}]}));
    const {theme}=await api.themeState();
    const currentScale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const widthScale=theme.shelf.widthScale*.7/currentScale;
    const calibrated=await api.themeSave({name:'轻拖坐标测量',shelf:{widthScale},decorations:resources},true);
    await api.themePreferences({activeId:calibrated.id});await dev.themeEditor.reload();
    const records=[];
    for(const [id,layer,scene] of [[sceneId,sceneLayer,true],[ordinaryId,ordinaryLayer,false]]){
      const getRow=()=>document.querySelector('#shelves > .shelf[data-layer-id="'+layer+'"]');
      const selector=scene?'[data-object-id="'+id+'"]':'[data-spine-id="'+CSS.escape(id)+'"]';
      const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      const logical=node=>(node.getBoundingClientRect().left-getRow().getBoundingClientRect().left-getRow().getBoundingClientRect().width/2)/scale+704;
      for(const align of ['left','right','center']){
        dev.applyShelf(await api.updateLayer(layer,{style:{align}}));
        const x=logical(document.querySelector('#shelves '+selector));
        if(Math.abs(x-(scene?100:0))>.08)throw Error(align+' shelf shows object at '+x);
      }
      getRow().scrollIntoView({block:'center',behavior:'instant'});
      const node=document.querySelector('#shelves '+selector),box=node.getBoundingClientRect();
      const startX=Math.round(box.left+7*scale),endX=startX+Math.round(20*scale),y=box.top+box.height/2;
      const base=scene?100:0,expected=base+20;
      if(Math.abs((endX-startX)/scale-20)>.01)throw Error('20-unit fixture scale changed: '+scale);
      const dt=new DataTransfer();
      const send=(target,type,x)=>target.dispatchEvent(scene?
        new PointerEvent(type,{pointerId:1,button:0,bubbles:true,clientX:x,clientY:y}):
        new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      if(scene)node.setPointerCapture=()=>{};
      send(node,scene?'pointerdown':'dragstart',startX);
      send(scene?node:getRow(),scene?'pointermove':'dragover',endX);
      const hint=logical(document.querySelector('.shelf-insert-guide'))+2;
      if(Math.abs(hint-expected)>.08)throw Error('Unexpected same-row preview '+[hint,expected]);
      send(scene?node:getRow(),scene?'pointerup':'drop',endX);
      if(!scene)send(node,'dragend',endX);
      const accurate=()=>scene?dev.getScene().items.find(d=>d.id===id).x:dev.getBooks().find(b=>b.id===id).flowX;
      for(let n=0;n<150&&Math.abs(accurate()-expected)>.08;n++)await new Promise(r=>setTimeout(r,20));
      if(Math.abs(accurate()-expected)>.08)throw Error('Wrong saved same-row coordinate '+accurate());
      records.push({id,layer,scene,base,hint,saved:accurate()});
    }
    // A new layer inherits the global choice on the next launch.
    const inherited=(await api.createLayer('继承向右')).layers.at(-1);
    const shelf=await api.restore();
    dev.applyShelf(await api.setScene({items:[...shelf.scene.items,{id:'inherit-right',layerId:inherited.id,x:100,width:100,span:1,styleId:'D00'}]}));
    const settings=await api.getSettings();
    await api.setSettings({...settings,shelfStyle:{...settings.shelfStyle,align:'right'}});
    return {records,inherited:inherited.id};
  }})()`);
}

async function verifyOutsideDrop(){
  return js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const g=await api.createLayer('出界拖动'),source=g.layers.at(-1);
    const t=await api.createLayer('装饰顺延'),target=t.layers.at(-1);
    const vase={id:'edge-vase',styleId:'D00',width:200,layerId:source.id,span:1,x:300};
    const lamp={id:'edge-lamp',styleId:'D00',width:140,layerId:target.id,span:1,x:1190};
    dev.applyShelf(await api.setScene({items:[...t.scene.items,vase,lamp]}));
    const row=l=>document.querySelector('#shelves > .shelf[data-layer-id="'+l.id+'"]');
    const object=()=>document.querySelector('#shelves [data-object-id="edge-vase"]');
    const wait=async condition=>{for(let i=0;i<150;i++){if(condition())return;await new Promise(r=>setTimeout(r,20));}throw Error('Outside drop did not settle');};
    const state=()=>JSON.stringify([dev.getLayers(),dev.getScene(),dev.getBooks().map(b=>[b.id,b.layer,b.flowX])]);
    const initial=state();
    const drag=(action,origin)=>{
      row(target).scrollIntoView({block:'center',behavior:'instant'});
      const node=object(),box=node.getBoundingClientRect(),scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      node.setPointerCapture=()=>{};
      const send=(type,x,y)=>node.dispatchEvent(new PointerEvent(type,{pointerId:1,button:0,clientX:x,clientY:y,bubbles:true}));
      const startY=box.top+box.height/2;
      const grip=box.left+20*scale;
      const right=row(target).getBoundingClientRect(),destX=right.left+right.width/2+(action==='blocked'?700:200)*scale;
      const y=startY+row(target).getBoundingClientRect().bottom-row(origin).getBoundingClientRect().bottom;
      send('pointerdown',grip,startY);send('pointermove',destX,y);send('pointermove',1,1);
      if(!document.querySelector('#confirm-overlay').classList.contains('hidden'))throw Error('Asked before release');
      send('pointermove',destX,y);
      const hint=document.querySelector('.shelf-insert-guide');
      if(!hint||!document.querySelector('.decoration-drop-frame')||!!document.querySelector('.scene-drop-guide.invalid')!==(action==='blocked'))throw Error('Wrong locked-move preview');
      if(action==='save'||action==='blocked')send('pointerup',destX,y);
      else send('pointerup',1,1);
    };
    drag('cancel',source);await wait(()=>!document.querySelector('#confirm-overlay').classList.contains('hidden'));
    document.querySelector('#btn-confirm-cancel').click();await wait(()=>document.querySelector('#confirm-overlay').classList.contains('hidden'));
    if(state()!==initial||document.querySelector('.drop-preview-row'))throw Error('Cancellation changed layout');
    drag('blocked',source);if(state()!==initial)throw Error('Collision displaced a neighbour');
    drag('save',source);await wait(()=>dev.getScene().items.find(i=>i.id===vase.id)?.layerId===target.id);
    const placed=dev.getScene().items.find(i=>i.id===vase.id),pushed=dev.getScene().items.find(i=>i.id===lamp.id);
    if(placed.x>=lamp.x||pushed.layerId!==target.id||pushed.x!==lamp.x)throw Error('Valid cross-group move shifted a neighbour');
    const node=object(),box=node.getBoundingClientRect();node.setPointerCapture=()=>{};
    const send=(type,x,y)=>node.dispatchEvent(new PointerEvent(type,{pointerId:1,button:0,clientX:x,clientY:y,bubbles:true}));
    send('pointerdown',box.left+2,box.top+5);send('pointermove',1,1);send('pointerup',1,1);
    await wait(()=>!document.querySelector('#confirm-overlay').classList.contains('hidden'));
    document.querySelector('#btn-confirm-ok').click();await wait(()=>!dev.getScene().items.some(i=>i.id===vase.id));
    const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
    const added=await api.createDecoration(source.id,{pages:pagesFromWidth(200),height:140,styleId:'D00'});
    const ordinary=added.books.at(-1);
    dev.applyShelf(await api.setScene({items:added.scene.items.map(d=>d.id===lamp.id?lamp:d)}));
    const shelfDrag=outside=>{
      const src=document.querySelector('#shelves [data-spine-id="'+CSS.escape(ordinary.id)+'"]');
      row(target).scrollIntoView({block:'center',behavior:'instant'});
      const b=src.getBoundingClientRect(),dest=row(target).getBoundingClientRect(),dt=new DataTransfer();
      const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      const dispatch=(node,type,x,y)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      dispatch(src,'dragstart',b.left+20*scale,b.top+5);
      const x=dest.left+dest.width/2+(outside==='blocked'?700:200)*scale,y=dest.top+dest.height/2;
      dispatch(row(target),'dragover',x,y);
      dispatch(document.body,'dragover',1,1);
      dispatch(row(target),'dragover',x,y);
      if(!document.querySelector('.shelf-insert-guide'))throw Error('Ordinary decoration lost its valid preview on return');
      if(!!document.querySelector('.scene-drop-guide.invalid')!==(outside==='blocked'))throw Error('Wrong ordinary collision state');
      const off=outside===true;
      dispatch(off?document.body:row(target),'drop',off?1:x,off?1:y);
      dispatch(src,'dragend',off?1:x,off?1:y);
    };
    const original=state();shelfDrag(true);
    await wait(()=>!document.querySelector('#confirm-overlay').classList.contains('hidden'));
    document.querySelector('#btn-confirm-cancel').click();
    await wait(()=>document.querySelector('#confirm-overlay').classList.contains('hidden'));
    if(state()!==original)throw Error('Ordinary decoration outside cancel lost original layout');
    shelfDrag('blocked');if(state()!==original)throw Error('Invalid ordinary drop changed layout');
    shelfDrag(false);await wait(()=>dev.getBooks().find(b=>b.id===ordinary.id)?.layer===target.id);
    const regular=dev.getBooks().find(b=>b.id===ordinary.id);
    if(regular.flowX>=lamp.x||dev.getScene().items.find(d=>d.id===lamp.id).x!==lamp.x)throw Error('Ordinary decoration shifted a locked neighbour');
    shelfDrag(true);await wait(()=>!document.querySelector('#confirm-overlay').classList.contains('hidden'));
    document.querySelector('#btn-confirm-ok').click();await wait(()=>!dev.getBooks().some(b=>b.id===ordinary.id));
    return {cancelRestored:true,edge:placed.x,spill:pushed.layerId,removed:true,ordinaryEdge:regular.flowX,ordinaryRemoved:true};
  }})()`);
}

const watchdog = setTimeout(() => {
  console.error('Timed out while checking decoration artwork and restart');
  actor?.child.kill();process.exitCode=1;
}, 90000);
try {
  result.stackInteraction=await verifyDecorationStackUI({root:work,launch:dir=>(actor=launch(dir,{...env,BOOKSHELF_PERF_TEST:'1'}))});
  console.log('DECORATION_STACK_UI_OK',JSON.stringify(result.stackInteraction));
  const firstProfile=join(work,'first-edit-profile');
  actor=launch(firstProfile);await actor.ready;
  const firstEditBooks=join(work,'first-edit-books');await mkdir(firstEditBooks);
  for(const entry of ['空层首件','前有占位'])await writeFile(join(firstEditBooks,entry+'.txt'),'First edit gap measurement.');
  await actor.send('choose',{file:firstEditBooks});
  result.firstEdit=await js(`(${checkOrdinaryFirstEdit})()`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(firstProfile);await actor.ready;
  result.firstEdit=await js(`(${checkOrdinaryFirstEdit})(${JSON.stringify(result.firstEdit)})`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  await writeFile(join(work,'first-edit.json'),JSON.stringify(result.firstEdit,null,2)+'\n');
  console.log('FIRST_EDIT_OK',work);
  actor=launch(); await actor.ready;
  const seed = await js(`(async()=>{
    const api=window.bookshelf,dev=window.__bookshelfDev;
    let shelf=await api.restore();
    while(shelf.layers.length<4)shelf=await api.createLayer('像素测试');
    const c=document.createElement('canvas');c.width=c.height=200;
    const ctx=c.getContext('2d');
    for(const [color,x,y,width,height] of [
      ['#ff0000',75,0,50,10],['#0000ff',75,190,50,10],
      ['#00ff00',76,40,7,95],['#ff00ff',114,40,7,95]
    ]){ctx.fillStyle=color;ctx.fillRect(x,y,width,height);}
    const image=c.toDataURL();
    ctx.fillStyle='#ffffff';ctx.fillRect(100,95,2,2);
    const animation={frames:[{image,duration:600},{image:c.toDataURL(),duration:600}]};
    const t=await api.themeSave({name:'图片边界测试',shelf:{color:'#777777',widthScale:.7},decorations:{D01:{image,animation},D02:{color:'#878787'}}},true);
    await api.themePreferences({activeId:t.id});await dev.themeEditor.reload();
    const items=[{id:'pixel-sample',styleId:'D01',layerId:shelf.layers[0].id,x:500,width:187.5,height:187.5,anchorHeight:176.5,span:1,backgroundLayers:[1],backgroundCount:2},
      {id:'neighbor',styleId:'D02',layerId:shelf.layers[0].id,x:1100,width:120,span:1}];
    dev.applyShelf(await api.setScene({items}));return {layer:shelf.layers[1].id};
  })()`);
  await actor.send('capture', { width: 1280, file:join(work,'shelf100.png') });
  console.log('Checking placed decoration in the editor');
  await open();await editState(width(187.5));
  console.log('Placed preview ready');
  bounds(await capture('editor100',true),['left','right']);
  await field('图片等比缩放 %',150);
  await waitFor(`[...document.querySelectorAll('#decoration-edit-overlay .artwork-shelf-content > svg, .decoration-live-preview [data-object-id="pixel-sample"] > svg')].every(svg=>Math.abs(svg.viewBox.baseVal.width-200/1.5)<.1)`);
  const scaled = await capture('editor150',true);bounds(scaled,['left','right']);
  await button('[data-action="save"]');await waitFor(`!document.getElementById('decoration-edit-overlay')`);
  const saved = await capture('shelf150',false);bounds(saved,['shelf']);
  const distances = [scaled.left,scaled.right,saved.shelf].map(r=>(r.boardEnd-r.colors.red.top)/r.scale);
  assert(Math.max(...distances)-Math.min(...distances)<8,JSON.stringify(distances));
  result.topToBoardBottom = distances;
  assert.equal(await js(`(async()=>(await window.bookshelf.restore()).scene.items.find(i=>i.id==='pixel-sample').width)()`),187.5);

  await open();await editState(width(187.5));
  const titles=()=>js(`[...document.querySelectorAll('.decoration-live-preview [data-object-id="pixel-sample"] .spine-title')].map(e=>[e.textContent,e.getBoundingClientRect().left,getComputedStyle(e).transform])`);
  const originalTitles=await titles();assert.equal(originalTitles.length,2);
  await field('图片等比缩放 %',100);
  await button('[aria-label="水平镜像"]');await editState(mirror(true));
  assert.deepEqual(await titles(),originalTitles);
  const flipped=await capture('mirrored',true);
  for(const side of ['left','right'])assert(flipped[side].colors.green.x>flipped[side].colors.magenta.x,side+' mirror failed');
  await js(`(()=>{
    const stage=document.querySelector('.artwork-stage');
    const r=stage.querySelector('.artwork-image-boundary').getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    const event=(type,dx)=>new PointerEvent(type,{bubbles:true,pointerId:1,button:0,clientX:x+dx,clientY:y});
    const capture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
    stage.dispatchEvent(event('pointerdown',0));stage.dispatchEvent(event('pointermove',6));stage.dispatchEvent(event('pointerup',6));stage.setPointerCapture=capture;
  })()`);
  await waitFor(`Number(document.querySelector('[aria-label="图片水平位置 %"]').value)>0`);
  const dragged=await capture('mirrored-dragged',true);
  assert(dragged.left.colors.magenta.x>flipped.left.colors.magenta.x);
  await field('图片水平位置 %',0);
  await button('[data-mode="crop"]');
  await js(`(()=>{
    const stage=document.querySelector('.artwork-stage'),r=stage.querySelector('.artwork-crop-box').getBoundingClientRect();
    const x=r.right,y=r.top,event=(type,dx)=>new PointerEvent(type,{bubbles:true,pointerId:1,button:0,clientX:x+dx,clientY:y});
    const capture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
    stage.querySelector('[data-corner="ne"]').dispatchEvent(event('pointerdown',0));
    stage.dispatchEvent(event('pointermove',-r.width*.44));stage.dispatchEvent(event('pointerup',-r.width*.44));stage.setPointerCapture=capture;
  })()`);
  await button('[data-mode="move"]');
  await waitFor(`!!document.querySelector('.decoration-live-preview [data-artwork-content][clip-path]')`);
  const cropped=await capture('mirrored-cropped',true);
  for (const side of ['left','right']) {
    assert.equal(cropped[side].colors.green.count,0);
    assert(cropped[side].colors.magenta.count>4);
  }
  await button('[aria-label="水平镜像"]');await editState(mirror(false));
  const restored=await capture('mirror-restored-crop',true);
  assert.equal(restored.left.colors.green.count,0);
  assert(restored.left.colors.magenta.count>4);
  await button('[aria-label="水平镜像"]');await editState(mirror(true));

  await button('[data-action="cancel"]');await waitFor(`!document.getElementById('confirm-overlay').classList.contains('hidden')`);
  await js(`document.getElementById('btn-confirm-ok').click()`);
  await waitFor(`!document.getElementById('decoration-edit-overlay')`);
  const cancelled = await js(`(async()=>(await window.bookshelf.restore()).scene.items.find(i=>i.id==='pixel-sample').artwork)()`);
  assert.equal(cancelled.scale,1.5);assert.equal(cancelled.mirror,undefined);assert.equal(cancelled.left,0);

  await open();await editState(width(187.5));
  await field('图片等比缩放 %',100);
  await field('物体等比大小 %',250);await editState(width(468.75));
  const large=await capture('object250',true);
  for (const side of ['left','right']) {
    assert(large[side].boardEnd<large[side].image.bottom,'fixture did not extend beyond the board');
    assert(large[side].colors.blue.bottom<=large[side].boardEnd,'pixels crossed the board lower edge');
  }
  await field('物体等比大小 %',100);await editState(width(187.5));
  await field('放置书层',seed.layer);
  await button('[aria-label="跨层显示"]');
  await waitFor(`document.querySelectorAll('.artwork-shelf-content > .shelf-board').length===2`);
  const boards=await js(`[...document.querySelectorAll('.artwork-shelf-content > .shelf-board')].map(b=>[parseFloat(b.style.top),parseFloat(b.style.height)])`);
  assert(boards[1][0]>boards[0][0]&&boards.every(b=>Math.abs(b[1]-22)<.1),JSON.stringify(boards));
  result.crossLayerBoards=boards;
  await capture('cross-layer',true);
  await button('[aria-label="水平镜像"]');await editState(mirror(true));
  await button('[data-action="save"]');await waitFor(`!document.getElementById('decoration-edit-overlay')`);
  const droppedSpine=await js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev;
    const shelf=await api.createLayer('重启验证'),layerId=shelf.layers.at(-1).id;
    const populated=await api.createDecoration(layerId,{pages:143,height:300,styleId:'D00'});
    const book=populated.books.at(-1);
    const items=[...populated.scene.items,
      {id:'restart-left',styleId:'D00',layerId,x:0,width:400,span:1},
      {id:'restart-right',styleId:'D00',layerId,x:600,width:808,span:1}];
    dev.applyShelf(await api.setScene({items}));
    const row=document.querySelector(`#shelves > .shelf[data-layer-id="${layerId}"]`);
    row.scrollIntoView({block:'center'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const box=row.querySelector('.shelf-books').getBoundingClientRect(),scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const from=row.querySelector('.spine'),dataTransfer=new DataTransfer();
    const start=dev.getBooks().find(b=>b.id===book.id).flowX;
    const at=x=>({dataTransfer,bubbles:true,cancelable:true,clientX:box.left+box.width/2+(x-704)*scale,clientY:box.top+box.height/2});
    from.dispatchEvent(new DragEvent('dragstart',at(start)));
    const point=at(410);
    row.dispatchEvent(new DragEvent('dragover',point));
    if(!document.querySelector('.shelf-insert-guide')||!document.querySelector('.decoration-drop-frame'))throw Error('Missing decoration frame and insertion line');
    row.dispatchEvent(new DragEvent('drop',point));
    const expected=dev.getBooks().find(item=>item.id===book.id)?.flowX;
    for(let attempt=0;attempt<100;attempt++){
      const placed=dev.getBooks().find(item=>item.id===book.id);
      if(placed?.placement?.kind==='decoration'&&placed.flowX!==expected)return {id:book.id,layerId,x:placed.flowX};
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw Error('Left edge insertion did not commit');
  }} )()`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch();await actor.ready;
  const reopened=await js(`window.bookshelf.restore()`);
  const item=reopened.scene.items.find(i=>i.id==='pixel-sample');
  assert.equal(item.artwork.mirror,true);assert.equal(item.span,2);assert.equal(item.layerId,seed.layer);
  assert.equal(reopened.scene.items.find(i=>i.id==='neighbor').x,1100);
  const restoredSpine=reopened.books.find(book=>book.id===droppedSpine.id);
  assert.deepEqual([restoredSpine.layer,restoredSpine.flowX],[droppedSpine.layerId,droppedSpine.x]);
  const artwork='#shelves [data-object-id="pixel-sample"] > svg';
  const imageNode=`document.querySelector('${artwork} image')`;
  await js(`document.querySelector('${artwork}').scrollIntoView({block:'center',behavior:'instant'})`);
  await waitFor(`!document.hidden && document.querySelector('${artwork}').getBoundingClientRect().top < innerHeight`);
  const transform=await js(`${imageNode}.getAttribute('transform')`);
  const firstFrame=await js(`${imageNode}.getAttribute('href')`);
  assert.match(transform,/scale\(-1 1\)/);
  await js(`document.querySelector('${artwork}').playInteraction()`);
  await waitFor(`${imageNode}.getAttribute('href')!==${JSON.stringify(firstFrame)}`);
  assert.equal(await js(`${imageNode}.getAttribute('transform')`),transform);
  await waitFor(`${imageNode}.getAttribute('href')===${JSON.stringify(firstFrame)}`);
  result.restart={mirror:true,span:2,neighborPreserved:true,animationFramesMirrored:true,placeholderTitlesPreserved:true,dropPreserved:true};
  console.log('Checking theme previews and newly placed decorations');
  result.themeSlots=await verifyThemeSlots();
  console.log('Checking mixed drag footprints and animation collision');
  result.mixedFootprints=await verifyMixedFootprints();
  console.log('Checking source backfill and centered drag previews');
  result.shelfRefill=await verifyShelfRefill();
  result.fullTarget=await verifyFullTarget();
  result.outside=await verifyOutsideDrop();
  result.vase=await verifyCenteredVase();
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch();await actor.ready;
  const mixed=await js('window.bookshelf.restore()');
  assert.equal(mixed.scene.items.find(item=>item.id==='frames').x,562);
  const ordinary=mixed.books.find(book=>book.id===result.mixedFootprints.ordinaryId);
  assert(Math.abs(ordinary.decorationBounds.end-ordinary.decorationBounds.start-6)<.001);
  for(const sample of result.shelfRefill) {
    const ids=new Set(sample.books.map(book=>book[0]));
    const restarted=mixed.books.filter(book=>ids.has(book.id)).map(book=>[book.id,book.layer,book.flowX,book.placement?.kind??null]);
    assert.deepEqual(restarted,sample.books);
  }
  for(const group of result.fullTarget){
    const ids=new Set(group.map(row=>row[0]));
    assert.deepEqual(mixed.books.filter(b=>ids.has(b.id)).map(b=>[b.id,b.layer,b.flowX]),group);
  }
  assert.equal(mixed.scene.items.find(i=>i.id===result.vase.id).x,600);
  const restartedX=await js(`(()=>{const box=document.querySelector('#shelves [data-layer-id="'+${JSON.stringify(result.vase.layerId)}+'"]').getBoundingClientRect();const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;return (document.querySelector('#shelves [data-object-id="centering-vase"]').getBoundingClientRect().left-box.left-box.width/2)/scale+704;})()`);
  assert(Math.abs(restartedX-600)<.08);
  await actor.send('quit');assert.equal(await actor.exit,0);
  const dragProfile=join(work,'same-row-profile');
  actor=launch(dragProfile);await actor.ready;
  result.sameRow=await verifySameRowDrag();
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(dragProfile);await actor.ready;
  const restarted=await js('window.bookshelf.restore()');
  for(const {id,scene,saved} of result.sameRow.records){
    assert.equal(scene?restarted.scene.items.find(d=>d.id===id).x:restarted.books.find(b=>b.id===id).flowX,saved);
  }
  const inherited=await js(`(()=>{const node=document.querySelector('#shelves [data-object-id="inherit-right"]'),box=document.querySelector('#shelves .shelf[data-layer-id="'+${JSON.stringify(result.sameRow.inherited)}+'"]').getBoundingClientRect();const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;return (node.getBoundingClientRect().left-box.left-box.width/2)/scale+704;})()`);
  assert(Math.abs(inherited-100)<.08);result.sameRow.inheritedVisual=inherited;
  result.mixedFootprints.restart=true;
  console.log('Checking frame handles and saved theme defaults at both entries');
  const frameBooks=join(work,'frame-books');await mkdir(frameBooks);
  for(const entry of ['主题','书架'])await writeFile(join(frameBooks,entry+'.txt'),'Bookshelf margin measurement.');
  await actor.send('choose',{file:frameBooks});
  result.frames=await js(`(${verifyDecorationFrames})()`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(dragProfile);await actor.ready;
  result.frames=await js(`(${verifyReopenedDecorationFrames})(${JSON.stringify(result.frames)})`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(dragProfile);await actor.ready;
  const finalShelf=await js('window.bookshelf.restore()');
  for(const sample of result.frames){
    const saved=finalShelf.scene.items.find(i=>i.id===sample.id);
    assert.deepEqual([saved.layerId,saved.x,saved.artwork],[sample.layerId,sample.x,sample.restored]);
  }
  await actor.send('quit');assert.equal(await actor.exit,0);
  const coreProfile=join(work,'core-profile');
  actor=launch(coreProfile);await actor.ready;
  result.coreFrames=await js(`(${verifyCoreFrames})()`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(coreProfile);await actor.ready;
  result.coreRestart=await js(`(${verifyCoreFrames})(${JSON.stringify(result.coreFrames)})`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  const backingProfile=join(work,'background-layer-profile');
  actor=launch(backingProfile);await actor.ready;
  result.layerBackgrounds=await js(`(${verifyDecorationLayers})()`);
  await actor.send('quit');assert.equal(await actor.exit,0);
  actor=launch(backingProfile);await actor.ready;
  result.layerRestart=await js(`(${verifyDecorationLayers})(${JSON.stringify(result.layerBackgrounds)})`);
  await writeFile(join(work,'measure.json'),JSON.stringify(result,null,2)+'\n');
  console.log('DECORATION_ARTWORK_UI_OK',work);
  await actor.send('quit');assert.equal(await actor.exit,0);
} finally {
  clearTimeout(watchdog);
  if(actor?.child.exitCode===null)actor.child.kill();
}
