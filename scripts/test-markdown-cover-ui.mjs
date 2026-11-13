import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {measureSpineWidth} from './spine-width-measurement.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-md-cover-ui-')),profile=join(root,'profile'),actors=[];
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const bounded=(promise,label,ms=30000)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Business test timed out: '+label)),ms);promise.then(resolve,reject).finally(()=>clearTimeout(timer));});
function launch() {
  const child=spawn(electron,[fileURLToPath(new URL('./fixtures/library-transaction-app.cjs',import.meta.url)),project,profile],{cwd:project,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  const events=[],requests=new Map(),waiters=[];let sequence=0,output='',closed=false;
  child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{closed=true;resolve(code);for(const req of requests.values())req.reject(Error('Fixture exited '+code));requests.clear();});});
  child.on('message',event=>{events.push(event);if(event.event==='response'){const req=requests.get(event.id);requests.delete(event.id);if(req)event.error?req.reject(Error(event.error)):req.resolve(event.value);}for(const waiter of [...waiters])if(waiter.event===event.event){waiters.splice(waiters.indexOf(waiter),1);waiter.resolve(event);}});
  const actor={child,exit,events,get output(){return output;},get closed(){return closed;},
    call(kind,fields={}){const id=++sequence;return bounded(new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});child.send({id,kind,...fields},error=>{if(error)reject(error);});}),kind);},
    wait(event){return bounded(new Promise(resolve=>{const old=events.find(item=>item.event===event);if(old)resolve(old);else waiters.push({event,resolve});}),event);},
  };actors.push(actor);return actor;
}
let actor;
const js=source=>actor.call('js',{source});
const settle=()=>js(`(async()=>{for(let i=0;i<400;i++){if(!document.getElementById('btn-md-cover').disabled)return;await new Promise(r=>setTimeout(r,20));}throw Error('Cover selection not settled');})()`);
try {
  const dir=join(root,'books');await mkdir(dir);
  const file=join(dir,'Document.md'),id=JSON.stringify(file),outside=join(root,'outside.png');
  const canvas=createCanvas(3,4);canvas.getContext('2d').fillRect(0,0,3,4);const pixels=canvas.toBuffer('image/png'),expected=canvas.toDataURL();await writeFile(outside,pixels);
  await writeFile(file,'---\ncover: ../outside.png\n---\n# Book\nReadable Markdown.');
  actor=launch();await actor.wait('ready');
  await js(`(async()=>window.__bookshelfDev.applyShelf(await window.bookshelf.addFiles([${id}])))()`);
  assert.equal((await js(`window.bookshelf.getCover(${id})`)).coverDataUrl,null);
  await js(`window.__bookshelfDev.openCover(window.__bookshelfDev.getBooks().find(b=>b.id===${id}))`);
  assert.equal(await js("document.getElementById('btn-md-cover').hidden"),false);
  await actor.call('choose',{file:null});assert.equal(await js(`window.bookshelf.chooseMarkdownCover(${id},${JSON.stringify(outside)})`),null);
  for(const at of [1,2]){
    await actor.call('choose',{file:outside});await actor.call('arm',{mode:'fail',at});
    await assert.rejects(js(`window.bookshelf.chooseMarkdownCover(${id})`),/Controlled business save failure/);
    assert.equal((await js(`window.bookshelf.getCover(${id})`)).coverDataUrl,null);
    assert.ok(!(await js('window.bookshelf.restore()')).books[0].mdCoverFile);
  }
  await actor.call('choose',{file:outside});await js("document.getElementById('btn-md-cover').click();true");await settle();
  assert.equal((await js(`window.bookshelf.getCover(${id})`)).coverDataUrl,expected);
  const book=(await js('window.bookshelf.restore()')).books[0];assert.match(book.mdCoverFile,/-cover\.png$/);
  assert.deepEqual(await readFile(join(profile,'spine',book.mdCoverFile)),pixels);
  await rm(outside);await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'quit'),0);
  actor=launch();await actor.wait('ready');assert.equal((await js(`window.bookshelf.getCover(${id})`)).coverDataUrl,expected);
  await js(`window.bookshelf.enableReader(true)`);await js(`window.bookshelf.openReader(${id})`);
  const mounted=await actor.call('reader-js',{source:`window.bookshelf.openBook(${id})`});assert.equal(mounted.coverDataUrl,expected);assert.match(mounted.flows[0].text,/Readable Markdown/);
  await actor.call('reader-js',{source:"setTimeout(()=>document.getElementById('btn-back-cover').click(),0);true"});
  for(let i=0;i<200&&await actor.call('reader-mounted');i++)await new Promise(r=>setTimeout(r,20));assert.equal(await actor.call('reader-mounted'),false);
  await js(`(async()=>{document.querySelector('#cover-overlay [data-close="cover"]').click();window.__bookshelfDev.applyShelf(await window.bookshelf.setSpineStyle(${id},{mode:'color',pages:3016,height:353}));return true;})()`);
  // V07-1: record real native hover and keep a negative control for actual shrink.
  await js(`window.__measureSpine=${measureSpineWidth.toString()};window.__probeSpine=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===${id});window.__probeSpine.scrollIntoView({block:'center'});true`);
  await actor.call('input',{input:{type:'mouseMove',x:2,y:2}});
  await js('new Promise(r=>setTimeout(r,250))');
  const before=await js('({...window.__measureSpine(window.__probeSpine),visualHeight:window.__probeSpine.getBoundingClientRect().height})');
  const point=await js('(()=>{const b=window.__probeSpine.getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()');
  await actor.call('input',{input:{type:'mouseMove',...point}});await js('new Promise(r=>setTimeout(r,250))');
  const hover=await js('window.__measureSpine(window.__probeSpine)');
  assert.equal(hover.hovered,true);assert.ok(Math.abs(hover.width-before.width)<.1);
  // Rotation's bounding-box growth scales with the rendered shelf. A fixed
  // five-pixel threshold rejects correct behavior on smaller CI displays.
  const expectedVisual=await js(`(()=>{const m=new DOMMatrix(${JSON.stringify(hover.transform)});return Math.abs(m.a)*${before.visualWidth}+Math.abs(m.c)*${before.visualHeight};})()`);
  assert.ok(expectedVisual>before.visualWidth,'Hover must visibly rotate the spine');
  assert.ok(Math.abs(hover.visualWidth-expectedVisual)<1,JSON.stringify({before,hover,expectedVisual}));
  const shrunk=await js('(()=>{const el=window.__probeSpine,original=el.style.width;el.style.width=(parseFloat(getComputedStyle(el).width)*.8)+"px";const result=window.__measureSpine(el);el.style.width=original;return result;})()');
  assert.ok(before.width-shrunk.width>before.width*.15);
  console.log('SPINE_WIDTH_HOVER_PROBE',JSON.stringify({before,hover,shrunk}));
  console.log('MARKDOWN_COVER_UI_OK',JSON.stringify({automaticOutsideBlocked:true,cancel:true,noRendererPathGrant:true,saveFailures:2,chosenExternal:true,sourceBytesPreserved:true,restart:true,reader:true,hoverMeasurement:true,shrinkStillDetected:true}));
}catch(error){for(const item of actors)console.error(item.output);throw error;}
finally {
  for(const item of actors)if(!item.closed){item.child.kill();await bounded(item.exit,'cleanup').catch(()=>{});}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-md-cover-ui-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
