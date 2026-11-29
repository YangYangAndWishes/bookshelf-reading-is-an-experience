import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyLastRowDecoration} from './decoration-last-row-ui-regressions.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-business-')),profile=join(root,'profile'),actors=[];
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const bounded=(promise,label,ms=30000)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Business test timed out: '+label)),ms);promise.then(resolve,reject).finally(()=>clearTimeout(timer));});
function launch(profileDir=profile) {
  const child=spawn(electron,[fileURLToPath(new URL('./fixtures/library-transaction-app.cjs',import.meta.url)),project,profileDir],{cwd:project,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  const events=[],requests=new Map(),waiters=[];let sequence=0,output='',closed=false;
  child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{closed=true;resolve(code);for(const req of requests.values())req.reject(Error('Fixture exited '+code));requests.clear();});});
  child.on('message',event=>{events.push(event);if(event.event==='response'){const req=requests.get(event.id);requests.delete(event.id);if(req)event.error?req.reject(Error(event.error)):req.resolve(event.value);}for(const waiter of [...waiters])if(waiter.event===event.event){waiters.splice(waiters.indexOf(waiter),1);waiter.resolve(event);}});
  const actor={child,exit,events,get output(){return output;},get closed(){return closed;},
    call(kind,fields={}){const id=++sequence;return bounded(new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});child.send({id,kind,...fields},error=>{if(error)reject(error);});}),kind);},
    wait(event){return bounded(new Promise(resolve=>{const old=events.find(item=>item.event===event);if(old)resolve(old);else waiters.push({event,resolve});}),event);},
  };actors.push(actor);return actor;
}
const snapshot=async directory=>{
  const result={};
  async function walk(dir) {
    let entries;try{entries=await readdir(dir,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
    for(const entry of entries){const file=join(dir,entry.name);if(entry.isDirectory())await walk(file);else result[relative(directory,file)]=(await readFile(file)).toString('base64');}
  }
  for(const name of ['bookshelf-shelf.json','bookshelf-folders.json'])try{result[name]=(await readFile(join(directory,name))).toString('base64');}catch(error){if(error.code!=='ENOENT')throw error;}
  await walk(join(directory,'bookshelf-layers'));await walk(join(directory,'spine'));return result;
};
let actor;
const js=source=>actor.call('js',{source});
// Compare image bytes as before, now fetched through the real resource URL.
// Cache-busting revisions may change across a rollback/restart; pixels may not.
const view=()=>js(`(async()=>{
  const shelf=await window.bookshelf.restore(),images=new Map();
  const image=url=>{
    if(!url?.startsWith('spineasset:'))return Promise.resolve(url);
    if(!images.has(url))images.set(url,(async()=>{const response=await fetch(url);if(!response.ok)throw Error('Spine image unavailable '+response.status);const blob=await response.blob();return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});})());
    return images.get(url);
  };
  for(const book of shelf.books){book.spineDataUrl=await image(book.spineDataUrl);if(book.volumeDataUrls)book.volumeDataUrls=await Promise.all(book.volumeDataUrls.map(image));}
  return shelf;
})()`);
const fail=async(source,at)=>{await actor.call('arm',{mode:'fail',at});await assert.rejects(js(source),/Controlled business save failure/);};
try {
  console.log('LAST_ROW_DECORATION_OK',JSON.stringify(await verifyLastRowDecoration({launch,root,snapshot})));
  const books=join(root,'books');await mkdir(books);const file=join(books,'Concurrent.txt');await writeFile(file,'并发导入验证。'.repeat(300));
  actor=launch();await actor.wait('ready');await view();
  const id=JSON.stringify(file);
  await js(`Promise.all([window.bookshelf.addFiles([${id}]),window.bookshelf.addFiles([${id}])])`);
  const added=await view();assert.equal(added.books.filter(book=>book.id===file).length,1);
  const layer=added.books[0].layer;
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const oldStyle={mode:'image',imageDataUrl:image,pages:300,height:353};
  await js(`window.bookshelf.setSpineStyle(${id},${JSON.stringify(oldStyle)})`);
  const style={...oldStyle,height:219,volumes:{enabled:true,count:2,items:[{w:30},{w:30}]},volumeImages:[{dataUrl:image},{dataUrl:image}]};
  const styleCall=`window.bookshelf.setSpineStyle(${id},${JSON.stringify(style)})`;
  for(const at of [1,2,3,4]) {
    const before=await view(),disk=await snapshot(profile);
    await fail(styleCall,at);assert.deepEqual(await view(),before);assert.deepEqual(await snapshot(profile),disk);
  }
  // A queued successful operation must apply after the failed draft rolls back.
  await js(`(async()=>{window.__transactionImageURL=(await window.bookshelf.restore()).books.find(b=>b.id===${id}).spineDataUrl;})()`);
  await actor.call('arm',{mode:'pause',at:1});
  const paused=js(styleCall);await actor.wait('paused');
  await js(`window.__imageDuringSaveDone=false;window.__imageDuringSave=fetch(window.__transactionImageURL).then(r=>{if(!r.ok)throw Error('image fetch failed');return r.arrayBuffer();}).then(b=>{window.__imageDuringSaveDone=true;return b.byteLength;});true`);
  const later=js(`window.bookshelf.setSpineHeight(${id},287)`);
  await new Promise(resolve=>setTimeout(resolve,50));assert.equal(await js('window.__imageDuringSaveDone'),false);
  await actor.call('release');await paused;await later;assert.ok(await js('window.__imageDuringSave'));assert.equal((await view()).books[0].spineHeight,287);
  for(const at of [1,2]) {
    const before=await view(),disk=await snapshot(profile);
    await fail(`window.bookshelf.removeItems({files:[${id}]})`,at);assert.deepEqual(await view(),before);assert.deepEqual(await snapshot(profile),disk);
  }
  for(const at of [1,2]) {
    const before=await view(),disk=await snapshot(profile);
    await fail(`window.bookshelf.deleteLayer(${JSON.stringify(layer)})`,at);assert.deepEqual(await view(),before);assert.deepEqual(await snapshot(profile),disk);
  }
  // Force native process exit after replacing a real image, before JSON commit.
  const beforeCrash=await view(),diskBeforeCrash=await snapshot(profile);
  await actor.call('arm',{mode:'crash',at:1});
  const crashing=js(styleCall).catch(()=>{});assert.equal(await bounded(actor.exit,'controlled crash'),93);await crashing;
  actor=launch();await actor.wait('ready');const recovered=await view();
  assert.deepEqual(recovered,beforeCrash);assert.deepEqual(await snapshot(profile),diskBeforeCrash);
  await js(`window.bookshelf.setSpineHeight(${id},301)`);assert.equal((await view()).books[0].spineHeight,301);
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'normal exit'),0);
  actor=launch();await actor.wait('ready');assert.equal((await view()).books[0].spineHeight,301);
  // F06 uses the real save/restore IPC and disk, including the former 12/13 boundary.
  const {createCanvas}=await import('@napi-rs/canvas'),canvas=createCanvas(2,2);
  canvas.getContext('2d').fillStyle='#ff0000';canvas.getContext('2d').fillRect(0,0,2,2);
  const replacement=canvas.toDataURL(),indices=[0,11,12,198];
  const many={mode:'color',pages:99999,volumes:{enabled:true,count:199,items:Array.from({length:199},()=>({w:1}))},volumeImages:Array.from({length:199},()=>({dataUrl:image}))};
  const saveMany=value=>`window.bookshelf.setSpineStyle(${id},${JSON.stringify(value)})`;
  await js(saveMany(many));
  const originalMany=await view(),manyDisk=await snapshot(profile);
  for(const index of indices){const item=originalMany.books[0].volumes.items[index];assert.match(item.imageFile,new RegExp('-vol'+(index+1)+'\\.png$'));assert.equal((await readFile(join(profile,'spine',item.imageFile))).toString('base64'),image.split(',')[1]);}
  const next={...many,volumeImages:many.volumeImages.map(()=>({dataUrl:replacement}))};
  const invalid=structuredClone(next);invalid.volumeImages[12]={dataUrl:'invalid'};
  await actor.call('arm',{mode:'fail',at:1});
  await assert.rejects(js(saveMany(invalid)),/书脊图片格式无效/);
  // The first business-write failure is still armed: preflight wrote nothing.
  await assert.rejects(js(saveMany(next)),/Controlled business save failure/);
  for(const at of [12,13,199,200]){
    await fail(saveMany(next),at);assert.deepEqual(await view(),originalMany);assert.deepEqual(await snapshot(profile),manyDisk);
  }
  const overflow={...next,volumeImages:[...next.volumeImages,{dataUrl:replacement}]};
  await assert.rejects(js(saveMany(overflow)),/分卷序号无效/);
  const fewer={...next,volumes:{enabled:true,count:13,items:many.volumes.items.slice(0,13)},volumeImages:next.volumeImages.slice(0,14)};
  await assert.rejects(js(saveMany(fewer)),/分卷序号无效/);
  assert.deepEqual(await view(),originalMany);assert.deepEqual(await snapshot(profile),manyDisk);
  await js(saveMany(next));
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'volume restart'),0);
  actor=launch();await actor.wait('ready');const reopened=(await view()).books[0];
  assert.equal(reopened.volumes.items.length,199);
  for(const index of indices){const item=reopened.volumes.items[index];assert.equal((await readFile(join(profile,'spine',item.imageFile))).toString('base64'),replacement.split(',')[1]);const bytes=await js(`fetch(${JSON.stringify(reopened.volumeDataUrls[index])}).then(r=>r.arrayBuffer()).then(b=>Array.from(new Uint8Array(b)))`);assert.equal(Buffer.from(bytes).toString('base64'),replacement.split(',')[1]);}
  console.log('LIBRARY_TRANSACTION_UI_OK',JSON.stringify({concurrentImport:true,imageAndVolumeFailures:4,removeFailures:2,deleteLayerFailures:2,queuedUpdate:true,realCrashRollback:true,restartPersistence:true,volumeImages:199,volumeBoundaries:[1,12,13,199],volumeReplacementFailures:[1,12,13,199,200],batchPreflight:true,volumeRestart:true}));
}catch(error){for(const item of actors)console.error(item.output);throw error;}
finally {
  for(const item of actors)if(!item.closed){item.child.kill();await bounded(item.exit,'cleanup').catch(()=>{});}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-business-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
