import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const fixture=fileURLToPath(new URL('./fixtures/library-instance-app.cjs',import.meta.url));
const root=await mkdtemp(join(project,'.smoke-library-instance-')),actors=[];
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const bounded=(promise,label,ms=25000)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Instance test timed out: '+label)),ms);
  promise.then(resolve,reject).finally(()=>clearTimeout(timer));
});
function launch(profile,delay=false,args) {
  const child=spawn(electron,args||[fixture,project,profile,delay?'delay':''],{env,cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  const events=[],waiters=[],responses=new Map();let seq=0,errors='',output='',closed=false,status;
  child.stderr.on('data',chunk=>{errors+=chunk;});
  child.stdout.on('data',chunk=>{output+=chunk;});
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{closed=true;status={code,signal};resolve(status);});});
  child.on('message',data=>{
    events.push(data);
    if(data.event==='response'){
      const response=responses.get(data.id);responses.delete(data.id);
      if(response)data.error?response.reject(Error(data.error)):response.resolve(data.value);
    }
    for(const pending of [...waiters])if(pending.predicate(data)){waiters.splice(waiters.indexOf(pending),1);pending.resolve(data);}
  });
  const actor={child,events,exit,get closed(){return closed},get status(){return status},get errors(){return errors},get output(){return output},
    wait:(event)=>bounded(new Promise(resolve=>{
      const predicate=data=>data.event===event,existing=events.find(predicate);
      if(existing)resolve(existing);else waiters.push({predicate,resolve});
    }),event),
    call(kind,fields={}){const id=++seq;return bounded(new Promise((resolve,reject)=>{responses.set(id,{resolve,reject});child.send({id,kind,...fields},error=>{if(error)reject(error);});}),kind);},
  };actors.push(actor);return actor;
}
async function poll(check,label){
  const started=Date.now();while(Date.now()-started<20000){const value=await check();if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Instance state timed out: '+label);
}
async function fingerprint(profile) {
  const result={};
  for(const name of await readdir(profile)) {
    if(!/^bookshelf-.*\.json$/.test(name))continue;
    const file=join(profile,name),bytes=await readFile(file),info=await stat(file);
    result[name]={sha256:createHash('sha256').update(bytes).digest('hex'),mtime:info.mtimeMs};
  }
  return result;
}
try {
  const profile=join(root,'library'),other=join(root,'other-library'),books=join(root,'books');
  await Promise.all([mkdir(profile),mkdir(other),mkdir(books)]);await writeFile(join(books,'retained.txt'),'Single instance integration fixture.');
  const primary=launch(profile,true);await primary.wait('startup-blocked');
  const early=launch(profile);assert.deepEqual(await bounded(early.exit,'early secondary exits'),{code:0,signal:null});
  assert.equal(early.events.some(event=>event.event==='library-io'||event.event==='window-created'),false,'secondary touched the library or opened a window');
  assert.equal((await primary.call('state')).visible,false,'second launch revealed an unprepared first frame');
  await primary.call('release-startup');await primary.wait('ready');
  await poll(async()=>{const state=await primary.call('state');return state.visible&&state.focusCalls>=2;},'queued activation');
  const id=(await primary.call('state')).windowId;
  // Let the real startup synchronization settle before comparing saved files.
  await primary.call('js',{source:'window.bookshelf.syncFolders()'});
  await primary.call('js',{source:`window.__bookshelfDev.scanPath(${JSON.stringify(books)})`});
  const snapshot=await primary.call('js',{source:'window.bookshelf.restore()'});assert.equal(snapshot.books.length,1);
  await primary.call('js',{source:`(async()=>{await window.bookshelf.enableReader(true);await window.bookshelf.openReader(${JSON.stringify(snapshot.books[0].id)});return window.bookshelf.openSpineMaker(${JSON.stringify(snapshot.books[0].id)});})()`});
  await poll(async()=>{const state=await primary.call('aux-state');return state.readerReady&&state.editorId&&!state.editorLoading;},'reader and editor open');
  await primary.call('js-editor',{source:"window.__f04DraftMarker='unsaved editor state';true"});
  const auxiliaries=await primary.call('aux-state');
  const before=await fingerprint(profile);
  await primary.call('minimize');await poll(async()=>(await primary.call('state')).minimized,'minimized');
  const second=launch(profile);assert.equal((await bounded(second.exit,'secondary exits')).code,0);
  await poll(async()=>{const value=await primary.call('state');return value.visible&&!value.minimized&&value.windowId===id;},'restore existing window');
  assert.deepEqual(await fingerprint(profile),before,'secondary launch changed library files');
  assert.equal(second.events.some(event=>event.event==='library-io'||event.event==='window-created'),false);
  assert.deepEqual(await primary.call('aux-state'),auxiliaries,'secondary closed/reloaded the reader or editor');
  const bounds=(await primary.call('state')).bounds;
  await primary.call('js',{source:"window.bookshelf.hideToSide('left');true"});
  await poll(async()=>!(await primary.call('state')).visible,'side hidden');
  const hidden=launch(profile);assert.equal((await bounded(hidden.exit,'side-hidden secondary exits')).code,0);
  await poll(async()=>(await primary.call('state')).visible,'side hidden restored');
  await poll(async()=>(await primary.call('state')).edgeVisuals===0,'side reveal handoff completed');
  assert.deepEqual((await primary.call('state')).bounds,bounds);
  const afterHide=await primary.call('js',{source:'window.bookshelf.edgeState()'});assert.equal(afterHide.mode,'revealed');
  assert.deepEqual(await primary.call('aux-state'),auxiliaries,'side restore replaced the reader/editor session');
  await primary.call('js',{source:"window.bookshelf.hideToSide('left');true"});
  await poll(async()=>(await primary.call('state')).visible===false,'second side hide');
  await primary.call('hold-next-paint');
  const midHandoff=launch(profile);assert.equal((await bounded(midHandoff.exit,'secondary during controlled handoff')).code,0);
  await primary.wait('paint-blocked');
  await primary.call('close-main');assert.equal(primary.closed,false,'editor should keep the owning process alive');
  await Promise.race([primary.call('state'),primary.exit.then(status=>{throw Error('Primary exited while its editor remained open: '+JSON.stringify(status));})]);
  const reopen=launch(profile);assert.equal((await bounded(reopen.exit,'secondary reopens main window')).code,0);
  await poll(async()=>{const state=await primary.call('state');return state.visible&&state.windowId!==id;},'main window recreated');
  assert.equal((await primary.call('aux-state')).editorDraft,auxiliaries.editorDraft);
  assert.equal((await primary.call('js',{source:'window.bookshelf.restore()'})).books.length,1);
  const independent=launch(other);await independent.wait('ready');assert.equal(independent.closed,false,'different library was incorrectly blocked');
  const command=launch(profile,false,[project,'--theme-maker','info']);assert.equal((await bounded(command.exit,'CLI independent')).code,0,command.errors);

  // Pending atomic saves must finish while the owner STILL holds the lock.
  await primary.call('hold-save');
  const saved=primary.call('js',{source:"window.bookshelf.setSettings({f04Saved:'retained through quit'})"});saved.catch(()=>{});
  await primary.wait('save-blocked');await primary.call('quit');
  const duringQuit=launch(profile);assert.equal((await bounded(duringQuit.exit,'secondary during flush')).code,0);
  assert.equal(duringQuit.events.some(event=>event.event==='library-io'||event.event==='window-created'),false);
  await primary.call('release-save');
  // Quit may destroy the renderer before its save acknowledgement reaches the
  // fixture. The authoritative assertion is the completed on-disk value below.
  await saved.catch(()=>{});assert.equal((await bounded(primary.exit,'primary flush exits')).code,0,primary.errors);
  assert.equal(JSON.parse(await readFile(join(profile,'bookshelf-settings.json'),'utf8')).f04Saved,'retained through quit');
  const restarted=launch(profile);await restarted.wait('ready');
  assert.equal((await restarted.call('js',{source:'window.bookshelf.restore()'})).books.length,1);
  restarted.child.kill();await bounded(restarted.exit,'simulated process crash');
  const recovered=launch(profile);await recovered.wait('ready');
  assert.equal((await recovered.call('js',{source:'window.bookshelf.restore()'})).books.length,1);
  await recovered.call('quit');await independent.call('quit');
  assert.equal((await bounded(recovered.exit,'recovered exits')).code,0);assert.equal((await bounded(independent.exit,'other exits')).code,0);
  assert.ok(primary.events.some(event=>event.event==='library-io'),'IO observation was inactive');
  console.log('LIBRARY_INSTANCE_UI_OK',JSON.stringify({queuedStartupActivation:true,noUnpreparedReveal:true,secondaryNoLibraryIO:true,secondaryNoWindow:true,minimizedRestored:true,sideHiddenRestored:true,windowIdentityPreserved:true,readerPreserved:true,editorDraftPreserved:true,closeDuringHandoffSafe:true,closedMainRecreated:true,libraryFilesUnchanged:true,differentProfilesIndependent:true,themeCliIndependent:true,lockHeldDuringFlush:true,pendingSavePersisted:true,restartOwnsLock:true,crashReleasesLock:true,booksPreserved:true}));
}catch(error){for(const actor of actors){if(actor.errors)console.error(actor.errors);console.error(JSON.stringify({pid:actor.child.pid,closed:actor.closed,status:actor.status,events:actor.events.filter(event=>event.event!=='library-io').slice(-12),output:actor.output.slice(-2000)}));}throw error;}
finally {
  for(const actor of actors)if(!actor.closed)actor.child.kill();
  await Promise.allSettled(actors.map(actor=>actor.exit));
  const rel=relative(resolve(project),resolve(root));assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-library-instance-'));
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
