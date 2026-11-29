import {sceneForStorage} from '../renderer/js/scene-model.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ThemeStore} from '../src/themes.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-theme-cleanup-ui-')),profile=join(root,'profile'),actors=[];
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
const clickSlot=async id=>{await js(`document.querySelector('[data-slot="'+${JSON.stringify(id)}+'"]').click();true`);await idle();};
try {
  actor=launch();await actor.wait('ready');
  const seeded=await js(`(async()=>{const api=window.bookshelf,c=document.createElement('canvas');c.width=80;c.height=240;c.getContext('2d').fillRect(0,0,80,240);let shelf=await api.restore();while(shelf.layers.length<3)shelf=await api.createLayer('Cleanup test');const t=await api.themeSave({name:'Cleanup and reset',decorations:{D01:{image:c.toDataURL()}},crossLayer:{X01:{image:c.toDataURL(),span:2},X02:{image:c.toDataURL(),span:2}},foreground:[{image:c.toDataURL(),width:10}]},true);await api.themePreferences({activeId:t.id});await api.setScene({items:[{id:'retired',styleId:'X01',layerId:shelf.layers[0].id,x:0,width:100,span:2},{id:'personal',styleId:'X02',layerId:shelf.layers[0].id,x:400,width:100,span:2}]});return t;})()`);
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'seed exit'),0);
  const store=new ThemeStore(join(profile,'themes')),id=seeded.id;
  const files=[join(store.directory(id),'theme.json'),store.backupPath(id),store.appliedPath(id),store.appliedBackupPath(id)];
  for(const file of files){const t=JSON.parse(await readFile(file,'utf8'));t.crossLayer.X01={visual:'pothos',span:2};t.decorations.D01={visual:'chair-cat'};t.foreground.push({visual:'chair-cat',width:26});await writeFile(file,JSON.stringify(t));}
  actor=launch();await actor.wait('ready');
  assert.deepEqual((await js('window.bookshelf.restore()')).scene.items.map(x=>x.id),['personal']);
  for(const file of files){const bytes=await readFile(file,'utf8');assert(!bytes.includes('chair-cat'));assert(!bytes.includes('pothos'));}
  assert.equal((await js('window.bookshelf.themeState()')).theme.foreground.length,1);
  await js('window.__bookshelfDev.themeEditor.open("crossLayer")');await clickSlot('X02');
  const outcome=await js(`(async()=>{
    const api=window.bookshelf,$=id=>document.getElementById(id),assert=(v,m)=>{if(!v)throw Error(m);};
    const idle=async()=>{for(let i=0;i<200&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));assert(!$('theme-error').textContent,$('theme-error').textContent);};
    const buttons=()=>[...document.querySelectorAll('.theme-resource-actions button')];
    assert(buttons().map(b=>b.textContent).join('|')==='导入...|移除|恢复默认','Resource action row');
    assert(!document.querySelector('[aria-label="示例"]'),'Example dropdown remains');
    const before=await api.themeView($('theme-list').value),applied=JSON.stringify((await api.themeState()).theme);
    const importImage=async()=>{const c=document.createElement('canvas');c.width=40;c.height=160;const ctx=c.getContext('2d');ctx.fillStyle='#dd4422';ctx.fillRect(0,0,40,160);const blob=await new Promise(r=>c.toBlob(r));const input=$('theme-upload'),click=input.click;input.click=()=>{};buttons()[0].click();input.click=click;const dt=new DataTransfer();dt.items.add(new File([blob],'new.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'));await idle();};
    await importImage();const slot=()=>document.querySelector('[data-slot="X02"]');
    assert(!slot().style.backgroundImage.includes(before.crossLayer.X02.image),'Import did not change draft');
    buttons()[2].click();assert(slot().style.backgroundImage.includes(before.crossLayer.X02.image),'Restore did not load saved resource');
    buttons()[1].click();assert(slot().style.backgroundImage==='none','Remove failed');buttons()[2].click();assert(slot().style.backgroundImage.includes(before.crossLayer.X02.image),'Restore after remove failed');
    assert(JSON.stringify((await api.themeState()).theme)===applied,'Reset applied draft silently');
    await importImage();$('theme-save').click();await idle();const saved=await api.themeView(before.id);assert(saved.crossLayer.X02.image!==before.crossLayer.X02.image,'New save did not become baseline');
    buttons()[1].click();buttons()[2].click();assert(slot().style.backgroundImage.includes(saved.crossLayer.X02.image),'Reset used stale baseline after save');
    await window.__bookshelfDev.themeEditor.open('foreground');assert(!document.querySelector('[aria-label="添加前景示例"]'),'Foreground example dropdown remains');
    [...document.querySelectorAll('.theme-foreground-actions button')].find(b=>b.textContent==='清空前景').click();assert(!document.querySelector('.theme-foreground-row'),'Clear foreground failed');
    [...document.querySelectorAll('.theme-foreground-actions button')].find(b=>b.textContent==='恢复默认').click();assert(document.querySelectorAll('.theme-foreground-row').length===1,'Saved foreground restore failed');
    const simple=await api.themeView('simple');assert(!simple.foreground.length&&Object.values(simple.decorations).every(x=>x.enabled===false)&&Object.values(simple.crossLayer).every(x=>x.enabled===false),'Simple contains decorations');
    return {defaultSpinesOnly:true,noExampleDropdown:true,import:true,restoreAfterImport:true,restoreAfterRemove:true,savedBaselineRefresh:true,noImplicitApply:true,foregroundRestore:true};
  })()`);
  const artifacts=join(project,'.smoke-artifacts');await mkdir(artifacts,{recursive:true});
  const evidence=await mkdtemp(join(artifacts,'theme-cleanup-'));
  await actor.call('capture',{file:join(evidence,'foreground-actions.png'),width:1280});
  await js('window.__bookshelfDev.themeEditor.open("crossLayer")');await clickSlot('X02');await actor.call('capture',{file:join(evidence,'decoration-actions.png'),width:1280});
  await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'verify exit'),0);
  actor=launch();await actor.wait('ready');assert.deepEqual((await js('window.bookshelf.restore()')).scene.items.map(x=>x.id),['personal']);
  // Fresh user resources have never contained a retired visual. Keep both
  // placement types, including their geometry, across simple-theme restarts.
  const own=await js(`(async()=>{const api=window.bookshelf,s=await api.restore(),c=document.createElement('canvas');c.width=80;c.height=240;c.getContext('2d').fillRect(0,0,80,240);const image=c.toDataURL();const t=await api.themeSave({name:'Own images',decorations:{D01:{image}},crossLayer:{X01:{image,span:2}}},true);await api.themePreferences({activeId:t.id});await api.createDecoration(s.layers[0].id,{styleId:'D01',title:'Own decoration'});await api.setScene({items:[{id:'own-cross',styleId:'X01',layerId:s.layers[1].id,x:700,width:100,span:2}]});return t.id;})()`);
  const layout=()=>js(`(async()=>{const s=await window.bookshelf.restore();return {decorations:s.books.filter(b=>b.decoration),scene:s.scene};})()`);
  const expected=await layout();assert.equal(expected.decorations.length,1);assert.equal(expected.scene.items.length,1);
  const restart=async()=>{await actor.call('quit').catch(()=>{});assert.equal(await bounded(actor.exit,'layout restart'),0);actor=launch();await actor.wait('ready');};
  await restart();assert.deepEqual(await layout(),expected);
  const savedPlacement=value=>({scene:sceneForStorage(value.scene),decorations:value.decorations.map(({decorationBounds,...book})=>book)});
  await js("window.bookshelf.themePreferences({activeId:'simple'})");
  await restart();assert.deepEqual(savedPlacement(await layout()),savedPlacement(expected));
  await restart();assert.deepEqual(savedPlacement(await layout()),savedPlacement(expected));
  await js(`window.bookshelf.themePreferences({activeId:${JSON.stringify(own)}})`);
  await js('window.__bookshelfDev.themeEditor.reload()');
  assert.deepEqual(await layout(),expected);
  assert(await js(`(async()=>!!document.querySelector('[data-object-id="own-cross"] image')&&!!(await window.bookshelf.themeState()).theme.decorations.D01.image)()`));
  await restart();assert.deepEqual(await layout(),expected);
  console.log('THEME_CLEANUP_UI_OK',JSON.stringify({...outcome,legacyCleanup:true,personalImagesPreserved:true,realRestart:true,simpleRestartPreservesUserLayout:true,artifacts:evidence}));
}catch(error){for(const item of actors)console.error(item.output);throw error;}
finally {
  for(const item of actors)if(!item.closed){item.child.kill();await bounded(item.exit,'cleanup').catch(()=>{});}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-theme-cleanup-ui-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
