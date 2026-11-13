import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-inbox-native-')),profile=join(root,'profile'),actors=[];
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
const js=source=>actor.call('js',{source}),editor=source=>actor.call('editor-js',{source});
async function readyEditor(){for(let i=0;i<100;i++){try{if(await editor('!!window.bsm'))return;}catch{}await new Promise(r=>setTimeout(r,30));}throw Error('Editor not ready');}
const open=async id=>{assert.equal((await js(`window.bookshelf.openSpineMaker(${JSON.stringify(id)})`)).ok,true);await readyEditor();};
const reserve=()=>editor('window.bsm.beginShelfUpload()');
const upload=(data,uploadId,name='test')=>editor(`window.bsm.uploadToShelf(${JSON.stringify({dataUrl:data,uploadId,name,format:'png'})})`);
const drain=()=>js('window.bookshelf.consumeSpineInbox()');
const listen=()=>js(`window.__uploads=[];window.bookshelf.onSpineUploaded(x=>window.__uploads.push(x));true`);
const events=()=>js('window.__uploads');
const image=id=>js(`(async()=>{const b=(await window.bookshelf.restore()).books.find(b=>b.id===${JSON.stringify(id)});if(!b?.spineDataUrl)return null;const r=await fetch(b.spineDataUrl),bytes=new Uint8Array(await r.arrayBuffer());return Array.from(bytes);})()`);
const bytes=data=>[...Buffer.from(data.split(',')[1],'base64')];
const jobs=()=>readdir(join(profile,'spine-inbox','jobs'));
try{
  const dir=join(root,'books');await mkdir(dir);const a=join(dir,'A.txt'),b=join(dir,'B.txt');
  await writeFile(a,'Alpha '.repeat(300));await writeFile(b,'Beta '.repeat(300));
  const {createCanvas}=await import('@napi-rs/canvas'),canvas=createCanvas(2,2),ctx=canvas.getContext('2d');
  const png=color=>{ctx.fillStyle=color;ctx.fillRect(0,0,2,2);return canvas.toDataURL();};
  const red=png('#ff0000'),green=png('#00ff00'),blue=png('#0000ff');
  actor=launch();await actor.wait('ready');await js(`window.bookshelf.addFiles(${JSON.stringify([a,b])})`);await listen();
  await open(a);const ra=await reserve();assert.equal(ra.ok,true);
  await open(b);const rb=await reserve();assert.equal(rb.ok,true);
  const second=await upload(green,rb.uploadId,'aaa');assert.equal(second.bookId,b);
  await drain();assert.equal(await image(a),null);assert.equal(await image(b),null);
  const first=await upload(red,ra.uploadId,'zzz');assert.equal(first.bookId,a);
  await Promise.all([drain(),drain(),drain()]);
  assert.deepEqual((await events()).map(v=>v.bookId),[a,b]);assert.deepEqual(await image(a),bytes(red));assert.deepEqual(await image(b),bytes(green));
  assert.deepEqual(await jobs(),[]);
  // Two later requests to the same book, deliberately published in reverse.
  const r1=await reserve(),r2=await reserve();await upload(red,r2.uploadId,'aaa');await upload(blue,r1.uploadId,'zzz');await drain();
  assert.deepEqual(await image(b),bytes(red));assert.deepEqual((await events()).slice(-2).map(v=>v.taskId),[r1.uploadId,r2.uploadId]);
  // An old raw image cannot be assigned by passing a target to consume.
  const legacy=join(profile,'spine-inbox','old.png');await writeFile(legacy,Buffer.from(green.split(',')[1],'base64'));
  await js(`window.bookshelf.consumeSpineInbox(${JSON.stringify(a)})`);assert.deepEqual(await image(a),bytes(red));assert.deepEqual(await readFile(legacy),Buffer.from(green.split(',')[1],'base64'));
  // Failed task stays available, does not poison later work or overwrite it later.
  await actor.call('arm',{mode:'fail',at:1});const failed=await upload(green);assert.equal(failed.ok,true);await drain();
  assert.deepEqual(await image(b),bytes(red));const failedNames=(await jobs()).filter(n=>n.endsWith('.failed'));assert.equal(failedNames.length,1);
  assert.deepEqual(await readFile(join(profile,'spine-inbox/jobs',failedNames[0],'image.png')),Buffer.from(green.split(',')[1],'base64'));
  await upload(blue);await drain();assert.deepEqual(await image(b),bytes(blue));await drain();assert.deepEqual(await image(b),bytes(blue));
  // Removing the target cannot redirect an already reserved upload.
  await open(a);const removed=await reserve();await js(`window.bookshelf.removeItems({files:[${JSON.stringify(a)}]})`);
  await open(b);await upload(red,removed.uploadId);await drain();assert.equal((await jobs()).filter(n=>n.endsWith('.failed')).length,2);assert.deepEqual(await image(b),bytes(blue));
  // Editor closing does not lose an accepted, fully published upload.
  const accepted=await upload(green);assert.equal(accepted.bookId,b);await actor.call('editor-close');await drain();assert.deepEqual(await image(b),bytes(green));
  // Exit after first business replacement: no receipt yet, task retries on restart.
  await open(b);await actor.call('arm',{mode:'crash',at:1});await upload(red);const crashing=drain().catch(()=>{});
  assert.equal(await bounded(actor.exit,'precommit crash'),93);await crashing;
  assert.equal((await jobs()).filter(n=>n.endsWith('.ready')).length,1);
  actor=launch();await actor.wait('ready');await listen();await drain();assert.deepEqual(await image(b),bytes(red));assert.equal((await jobs()).filter(n=>n.endsWith('.ready')).length,0);
  // Committed receipt survives partial cleanup; a newer queued task still wins.
  await open(b);const older=await reserve(),newer=await reserve();await upload(blue,newer.uploadId);await upload(green,older.uploadId);
  await actor.call('inbox-cleanup-crash');const cleanupCrash=drain().catch(()=>{});assert.equal(await bounded(actor.exit,'postcommit cleanup crash'),94);await cleanupCrash;
  const readyBefore=await jobs();assert.equal(readyBefore.filter(n=>n.endsWith('.ready')).length,2);
  actor=launch();await actor.wait('ready');await listen();await drain();assert.deepEqual(await image(b),bytes(blue));assert.equal((await jobs()).filter(n=>n.endsWith('.ready')).length,0);
  assert.equal((await jobs()).filter(n=>n.endsWith('.failed')).length,2);
  assert.equal((await readdir(join(profile,'spine'))).filter(n=>n.endsWith('.receipt.json')).length,0);
  // Exercise the actual composition upload button, including its early reservation.
  await open(b);await editor(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.includes('书脊绘制')).click();})()`);
  await editor(`(()=>{[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.includes('上传到书架')).click();})()`);
  for(let i=0;i<150;i++){await drain();if((await events()).length>=2)break;await new Promise(r=>setTimeout(r,30));}
  assert.ok((await events()).length>=2);assert.equal((await events()).at(-1).bookId,b);assert.ok((await image(b)).length>bytes(blue).length);
  assert.deepEqual(await readFile(legacy),Buffer.from(green.split(',')[1],'base64'));
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'quit'),0);
  console.log('SPINE_INBOX_UI_OK '+JSON.stringify({fixedTargets:true,ordered:true,noDoubleConsume:true,legacyPreserved:true,failurePreserved:true,deletedTarget:true,editorClose:true,crashBeforeCommit:true,crashDuringCleanup:true,actualButton:true}));
}catch(error){for(const a of actors)console.error(a.output);throw error;}
finally{
  for(const a of actors)if(!a.closed){a.child.kill();await a.exit.catch(()=>{});}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-inbox-native-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
