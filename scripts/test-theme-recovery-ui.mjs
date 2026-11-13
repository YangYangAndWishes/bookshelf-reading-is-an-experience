import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ThemeStore} from '../src/themes.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-theme-recovery-ui-')),profile=join(root,'profile'),actors=[];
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
const idle=()=>js(`(async()=>{for(let i=0;i<400;i++){if(!document.getElementById('theme-overlay').classList.contains('theme-busy'))return;await new Promise(r=>setTimeout(r,20));}throw Error('Theme editor stayed busy');})()`);
const click=async id=>{await js(`document.getElementById(${JSON.stringify(id)}).click();true`);await idle();};
const select=async id=>{await js(`document.getElementById('theme-list').value=${JSON.stringify(id)};document.getElementById('theme-list').dispatchEvent(new Event('change'));true`);await idle();};
try {
  const store=new ThemeStore(join(profile,'themes'));
  const active=await store.save({name:'Current recovery'},true),other=await store.save({name:'Healthy manager'},true);
  await store.setPreferences({activeId:active.id});
  const config=join(profile,'themes',active.id,'theme.json'),valid=await readFile(config);await writeFile(config,'{ active damaged');
  actor=launch();await actor.wait('ready');
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),'simple');
  assert.equal((await js('window.bookshelf.themeState()')).requestedActiveId,active.id);
  await js('window.bookshelf.themeShelfView({jumpScroll:true})');
  assert.equal((await js('window.bookshelf.themeState()')).theme.shelf.jumpScroll,true);
  await js('window.__bookshelfDev.themeEditor.open()');
  const panel=await js(`({selected:document.getElementById('theme-list').value,hidden:document.getElementById('theme-recovery').hidden,restoreDisabled:document.getElementById('theme-recover').disabled,detail:document.getElementById('theme-recovery-detail').textContent,saveDisabled:document.getElementById('theme-save').disabled})`);
  assert.equal(panel.selected,active.id);assert.equal(panel.hidden,false);assert.equal(panel.restoreDisabled,false);assert.equal(panel.saveDisabled,true);assert.ok(panel.detail.includes(config));
  await select(other.id);assert.equal(await js("document.getElementById('theme-recovery').hidden"),true);
  await click('theme-create');assert.equal(await js("document.getElementById('theme-save').disabled"),false);
  await select(active.id);await actor.call('arm',{mode:'fail',at:2});await click('theme-recover');
  assert.match(await js("document.getElementById('theme-error').textContent"),/Controlled business save failure/);
  assert.equal(await readFile(config,'utf8'),'{ active damaged');
  await click('theme-recover');assert.deepEqual(await readFile(config),valid);
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),active.id);
  assert.equal(await js("document.getElementById('theme-recovery').hidden"),true);
  assert.ok((await readdir(join(profile,'themes','.recovery'))).some(file=>file.startsWith('damaged-')));
  const broken=join(profile,'themes',other.id,'theme.json'),otherValid=await readFile(broken),missing=JSON.parse(otherValid);
  missing.spines.B01={asset:'f'.repeat(64)+'.png'};const missingBytes=JSON.stringify(missing);await writeFile(broken,missingBytes);
  await js('window.__bookshelfDev.themeEditor.open()');await select(other.id);
  assert.equal(await js("document.getElementById('theme-recover').disabled"),false);
  assert.match(await js("document.getElementById('theme-list').selectedOptions[0].textContent"),/配置损坏/);
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),active.id);
  await click('theme-recover');assert.deepEqual(await readFile(broken),otherValid);
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),active.id);
  const kept=await Promise.all((await readdir(join(profile,'themes','.recovery'))).filter(f=>f.startsWith('damaged-')).map(f=>readFile(join(profile,'themes','.recovery',f),'utf8')));
  assert.ok(kept.includes(missingBytes));
  await writeFile(broken,'{ no backup');await rm(store.backupPath(other.id));
  await js('window.__bookshelfDev.themeEditor.open()');await select(other.id);
  assert.equal(await js("document.getElementById('theme-recover').disabled"),true);
  await click('theme-delete');assert.equal(await readFile(broken,'utf8'),'{ no backup');await click('theme-delete');
  assert.ok(!(await js('window.bookshelf.themeState()')).list.some(theme=>theme.id===other.id));
  const archives=(await readdir(join(profile,'themes','.recovery'))).filter(file=>file.startsWith('damaged-'));
  const originals=await Promise.all(archives.map(file=>readFile(join(profile,'themes','.recovery',file),'utf8')));
  assert.ok(originals.includes('{ no backup'));assert.ok(originals.includes('{ active damaged'));
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'first exit'),0);
  actor=launch();await actor.wait('ready');assert.equal(await js('window.__bookshelfDev.getTheme().theme.id'),active.id);
  assert.equal((await js('window.bookshelf.themeState()')).list.some(theme=>theme.id===other.id),false);
  // A saved draft must not become the applied revision during snapshot recovery.
  for(const isActive of [true,false]){
    const candidate=await js(`window.bookshelf.themeSave({name:'Snapshot recovery ${isActive}',background:{color:'#123456'}},true)`);
    const id=candidate.id;
    if(isActive)await js(`window.bookshelf.themePreferences({activeId:${JSON.stringify(id)}})`);
    const expectedActive=isActive?id:((await js('window.bookshelf.themeState()')).theme.id);
    await js(`(async()=>{const t=await window.bookshelf.themeView(${JSON.stringify(id)});t.background.color='#abcdef';await window.bookshelf.themeSave(t);})()`);
    const snapshot=store.appliedPath(id),applied=await readFile(snapshot),saved=await readFile(join(store.directory(id),'theme.json'));
    await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'before snapshot corruption'),0);
    await writeFile(snapshot,'{ broken applied snapshot');
    actor=launch();await actor.wait('ready');
    assert.equal((await js('window.bookshelf.themeState()')).theme.id,isActive?'simple':expectedActive);
    await js('window.__bookshelfDev.themeEditor.open()');await select(id);
    assert.equal(await js("document.getElementById('theme-recover').disabled"),false);
    assert.ok((await js("document.getElementById('theme-recovery-detail').textContent")).includes(snapshot));
    await click('theme-recover');
    assert.equal(await js("document.getElementById('theme-recovery').hidden"),true);
    assert.deepEqual(await readFile(snapshot),applied);assert.deepEqual(await readFile(join(store.directory(id),'theme.json')),saved);
    assert.equal((await js('window.bookshelf.themeState()')).theme.id,expectedActive);
    assert.equal((await js(`window.bookshelf.themeView(${JSON.stringify(id)})`)).background.color,'#abcdef');
    await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'after snapshot recovery'),0);
    actor=launch();await actor.wait('ready');
    const after=await js('window.bookshelf.themeState()');assert.equal(after.theme.id,expectedActive);
    if(isActive)assert.equal(after.theme.background.color,'#123456');
    assert.equal(after.list.find(item=>item.id===id).damaged,undefined);
  }
  console.log('THEME_RECOVERY_UI_OK',JSON.stringify({startupFallback:true,selectionRetained:true,locate:true,healthyManagement:true,restoreFailureRollback:true,restore:true,inactiveResourceRecovery:true,activeThemeUnchanged:true,noBackupDisabled:true,deleteConfirmation:true,originalsPreserved:true,restart:true,activeAppliedRecovery:true,inactiveAppliedRecovery:true,savedDraftPreserved:true,appliedRecoveryRestart:true}));
}catch(error){for(const item of actors)console.error(item.output);throw error;}
finally {
  for(const item of actors)if(!item.closed){item.child.kill();await bounded(item.exit,'cleanup').catch(()=>{});}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-theme-recovery-ui-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
