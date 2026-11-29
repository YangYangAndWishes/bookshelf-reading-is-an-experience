import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ThemeStore} from '../src/themes.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),electron=createRequire(import.meta.url)('electron');
const root=await mkdtemp(join(project,'.smoke-theme-applied-ui-')),profile=join(root,'profile'),actors=[];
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
const result={};
const restart=async()=>{await actor.call('quit');await actor.exit;actor=launch();await actor.wait('ready');};
try {
  actor=launch();await actor.wait('ready');
  const evidence=join(project,'.smoke-artifacts');await mkdir(evidence,{recursive:true});
  result.packageHelp=await js(`(async()=>{
    const {THEME_RESOURCE_POLICY: policy}=await import('./js/theme-resource-limits.mjs');
    const entry=document.getElementById('btn-theme-package-help');
    entry.closest('details').open=true;entry.click();
    const dialog=document.getElementById('theme-package-help-overlay');
    const sharedLimits=[policy.maxImageBytes, policy.archive.maxBytes].every(n=>dialog.textContent.includes(String(n/1048576)+' MiB'));
    const slotReuse=dialog.textContent.includes('循环复用同类样式')&&dialog.textContent.includes('循环复用 X 类样式');
    return {visible:!dialog.classList.contains('hidden'),sharedLimits,slotReuse};
  })()`);
  assert.deepEqual(result.packageHelp,{visible:true,sharedLimits:true,slotReuse:true});
  await actor.call('capture',{width:1280,file:join(evidence,'pm1118-theme-package-help.png')});
  await click('theme-package-help-close');
  await js("window.__bookshelfDev.themeEditor.open('background')");
  const hd = await js("Array.from(document.getElementById('theme-list').options).find(option => option.text === '简洁HD')?.value");
  assert.ok(hd, 'the preinstalled HD theme must be selectable without importing a ZIP');
  await select(hd);
  await click('theme-use');
  result.bundledTheme = await js(`(async () => {
    const {theme} = await window.bookshelf.themeState('shelf');
    const image = new Image();
    image.src = theme.crossLayer.X03.image;
    await image.decode();
    return {name: theme.name, imageWidth: image.naturalWidth};
  })()`);
  assert.equal(result.bundledTheme.name, '简洁HD');
  assert.ok(result.bundledTheme.imageWidth > 0);
  await click('theme-close');
  const theme=await js(`(async()=>{
    const api=window.bookshelf,dev=window.__bookshelfDev;
    let shelf=await api.restore();while(shelf.layers.length<4)shelf=await api.createLayer('测试层');
    const t=await api.themeSave({name:'TH1113 regression',background:{color:'#123456'},spines:{B01:{placeholderTitle:'绑定书名'}},crossLayer:{X01:{span:2,color:'transparent',backgroundCount:2,backgroundLayers:[1],backgroundSpines:{'1:0':{styleId:'B01',spineText:'主题局部'}}}}},true);
    await api.themePreferences({activeId:t.id});await dev.themeEditor.reload();
    dev.applyShelf(await api.setScene({items:[{id:'follow',styleId:'X01',span:2,width:200,x:0,layerId:shelf.layers[0].id},{id:'override',styleId:'X01',span:2,spanOverride:true,width:150,x:1000,layerId:shelf.layers[0].id}]}));
    return t;
  })()`);
  await js(`window.__bookshelfDev.themeEditor.open('background')`);
  assert.match(await js("document.getElementById('theme-notice').textContent"),/应用会保存当前草稿/);
  await js(`(()=>{const c=document.querySelector('#theme-fields input[type=color]');c.value='#abcdef';c.dispatchEvent(new Event('input'));})()`);
  await click('theme-save');
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.background.color'),'#123456');
  await js(`document.querySelector('#theme-tabs [data-section=spines]').click()`);await click('show-spine-images');
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.background.color'),'#123456');
  await click('theme-copy');assert.equal(await js('window.__bookshelfDev.getTheme().theme.background.color'),'#123456');
  await js(`(async()=>{const api=window.bookshelf,s=await api.themeState();await api.themeForeground(s.theme.foreground,${JSON.stringify(theme.id)},true);await window.__bookshelfDev.themeEditor.reload();})()`);
  assert.equal((await js('window.bookshelf.themeState()')).theme.background.color,'#123456');
  assert.equal((await js(`window.bookshelf.themeView(${JSON.stringify(theme.id)})`)).background.color,'#abcdef');
  result.foregroundDoesNotApplyDraft=true;
  await select(theme.id);
  await js(`document.querySelector('#theme-tabs [data-section=decorations]').click();document.querySelector('#theme-grid [data-slot=X01]').click();const span=document.querySelector('input[aria-label="跨层层数"]');span.value='3';span.dispatchEvent(new Event('input'));span.dispatchEvent(new Event('change'));`);
  await click('theme-save');await click('theme-save');
  assert.equal((await js(`window.bookshelf.themeView(${JSON.stringify(theme.id)})`)).crossLayer.X01.span,3);
  await restart();assert.equal(await js('window.__bookshelfDev.getTheme().theme.background.color'),'#123456');
  assert.equal((await js('window.bookshelf.restore()')).scene.items[0].span,2);
  await js(`window.__bookshelfDev.themeEditor.open('decorations')`);
  await actor.call('arm',{mode:'fail',at:1});await click('theme-use');
  assert.match(await js(`document.getElementById('theme-error').textContent`),/Controlled/);
  assert.equal((await js('window.bookshelf.restore()')).scene.items[0].span,2);
  assert.equal((await js('window.bookshelf.themeState()')).theme.background.color,'#123456');
  await click('theme-use');assert.equal(await js(`document.getElementById('theme-error').textContent`),'');
  let scene=(await js('window.bookshelf.restore()')).scene;
  assert.equal(scene.items.find(x=>x.id==='follow').span,2);assert.equal(scene.items.find(x=>x.id==='override').span,2);
  assert.equal(await js('window.__bookshelfDev.getTheme().theme.background.color'),'#abcdef');
  result.savedRestartApplied=true;result.overridePreserved=true;result.failedWriteRollback=true;
  await click('theme-close');
  // Interrupted commit must restore the already-saved edit, applied snapshot and scene together.
  await js(`(async()=>{const api=window.bookshelf,t=await api.themeView(${JSON.stringify(theme.id)});t.crossLayer.X01.span=4;t.crossLayer.X01.backgroundLayers=[1,4];await api.themeSave(t);await window.__bookshelfDev.themeEditor.open('decorations');})()`);
  await actor.call('arm',{mode:'crash',at:2,themeSnapshot:true});
  await click('theme-use').catch(()=>{});assert.equal(await bounded(actor.exit,'applying saved theme'),93);
  actor=launch();await actor.wait('ready');
  assert.equal((await js('window.bookshelf.themeState()')).theme.crossLayer.X01.span,3);
  assert.equal((await js(`window.bookshelf.themeView(${JSON.stringify(theme.id)})`)).crossLayer.X01.span,4);
  assert.equal((await js('window.bookshelf.restore()')).scene.items.find(x=>x.id==='follow').span,2);
  result.interruptedCommitRecovery=true;
  // A fourth-layer neighbour is unaffected by a new four-layer default.
  await js(`(async()=>{const api=window.bookshelf,s=await api.restore();s.scene.items.push({id:'blocker',styleId:'D00',span:1,width:100,x:0,layerId:s.layers[3].id});window.__bookshelfDev.applyShelf(await api.setScene(s.scene));await window.__bookshelfDev.themeEditor.open('decorations');})()`);
  await click('theme-use');assert.equal(await js(`document.getElementById('theme-error').textContent`),'');
  assert.equal((await js('window.bookshelf.themeState()')).theme.crossLayer.X01.span,4);
  assert.equal((await js('window.bookshelf.restore()')).scene.items.find(x=>x.id==='follow').span,2);
  result.existingSpanIndependent=true;
  await click('theme-close');
  await js(`(async()=>{const api=window.bookshelf,s=await api.restore();s.scene.items=s.scene.items.filter(x=>x.id!=='blocker');window.__bookshelfDev.applyShelf(await api.setScene(s.scene));await window.__bookshelfDev.themeEditor.open('decorations');})()`);
  // The same default also leaves an instance near the last row alone.
  await click('theme-close');
  await js(`(async()=>{const api=window.bookshelf,s=await api.restore();s.scene.items.find(x=>x.id==='follow').layerId=s.layers[1].id;window.__bookshelfDev.applyShelf(await api.setScene(s.scene));const t=await api.themeView(${JSON.stringify(theme.id)});t.crossLayer.X01.span=4;await api.themeSave(t);await window.__bookshelfDev.themeEditor.open('decorations');})()`);
  await click('theme-use');assert.equal(await js(`document.getElementById('theme-error').textContent`),'');
  assert.equal((await js('window.bookshelf.themeState()')).theme.crossLayer.X01.span,4);
  assert.equal((await js(`window.bookshelf.themeView(${JSON.stringify(theme.id)})`)).crossLayer.X01.span,4);
  assert.equal((await js('window.bookshelf.restore()')).scene.items.find(x=>x.id==='follow').span,2);
  result.lastRowInstancePreserved=true;
  await click('theme-close');
  await js(`(async()=>{const api=window.bookshelf,t=await api.themeView(${JSON.stringify(theme.id)});t.crossLayer.X01.span=3;t.crossLayer.X01.backgroundLayers=[1];await api.themeSave(t);await window.__bookshelfDev.themeEditor.reload();})()`);
  result.defaultTitle=await js(`(async()=>{
    const $=id=>document.getElementById(id),sel='#shelves [data-placeholder-owner="follow"][data-placeholder-key="1:0"]';
    document.querySelector(sel).click();if($('placeholder-default-title').checked)throw Error('local title missing');
    $('placeholder-default-title').click();if($('spine-text-input').value!=='绑定书名')throw Error('wrong preview');
    $('btn-settings-save').click();for(let i=0;i<150&&!$('settings-overlay').classList.contains('hidden');i++)await new Promise(r=>setTimeout(r,20));
    if(!document.querySelector(sel).textContent.includes('绑定书名'))throw Error('wrong saved title');
    document.querySelector(sel).click();if(!$('placeholder-default-title').checked)throw Error('default choice lost');
    $('btn-settings-cancel').click();return true;
  })()`);
  await restart();
  assert.equal((await js('window.bookshelf.restore()')).scene.items.find(x=>x.id==='follow').backgroundSpines['1:0'].useDefaultTitle,true);
  assert.equal(await js(`document.querySelector('#shelves [data-placeholder-owner="follow"][data-placeholder-key="1:0"]').textContent.includes('绑定书名')`),true);
  assert.equal(await js(`document.querySelector('#shelves [data-placeholder-owner="override"][data-placeholder-key="1:0"]').textContent.includes('主题局部')`),true);
  result.manualAfterDefault=await js(`(async()=>{
    const {mountRenderTitles}=await import('./js/decoration-edit.mjs');
    const host=document.createElement('div');let resource={backgroundCount:1,backgroundLayers:[1],backgroundSpines:{'1:0':{styleId:'B01',useDefaultTitle:true}}};
    const control=mountRenderTitles(host,{spines:{B01:{placeholderTitle:'默认'}}},()=>({resource,width:200,span:1}),value=>{resource.backgroundSpines=value;});
    control.input.value='"手动改名"';control.commit();
    if(resource.backgroundSpines['1:0'].useDefaultTitle!==false||resource.backgroundSpines['1:0'].spineText!=='手动改名')throw Error('bulk title cannot override default choice');return true;
  })()`);
  await js(`window.__bookshelfDev.themeEditor.open('spines')`);
  result.spacing={};
  for(const width of [1280,375]){
    await actor.call('capture',{width,file:join(evidence,`theme-spacing-${width}.png`)});
    const gap=await js(`document.getElementById('theme-tabs').getBoundingClientRect().top-document.querySelector('.theme-name').getBoundingClientRect().bottom`);
    assert.ok(gap>=12,`gap ${gap}`);result.spacing[width]=gap;
  }
  await writeFile(join(evidence,'theme-applied-ui.json'),JSON.stringify(result,null,2));console.log('THEME_APPLIED_UI_OK',JSON.stringify(result));
}finally{
  for(const a of actors){if(!a.closed){try{await a.call('quit');}catch{}await bounded(a.exit,'exit').catch(()=>a.child.kill());}}
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-theme-applied-ui-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
