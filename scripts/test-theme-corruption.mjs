import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,readdir,mkdir,rename} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ThemeStore} from '../src/themes.mjs';
import {createLibraryTransactions,commitLibraryFiles,recoverLibraryTransaction} from '../src/library-transaction.mjs';
import {writeAtomic} from '../src/atomic-file.mjs';
import {libraryRelative} from '../src/file-transaction-context.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import {parseProcesses} from '../src/parse-process.mjs';
import AdmZip from 'adm-zip';
import {spawnSync} from 'node:child_process';
const project=fileURLToPath(new URL('..',import.meta.url));
const fixture=async action=>{
  const root=await mkdtemp(join(project,'.smoke-theme-corruption-'));
  try {await action(root);}finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-theme-corruption-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
};

test('shelf startup checks only the applied theme and returns that state to previews',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  const image=createCanvas(12,18);image.getContext('2d').fillRect(3,0,5,18);
  const active=await store.save({name:'active',crossLayer:{X01:{image:image.toDataURL()}}},true);
  const other=await store.save({name:'other',decorations:{D01:{image:image.toDataURL()}}},true);
  await store.setPreferences({activeId:active.id});
  const restarted=new ThemeStore(store.root,{assetURLs:true}),checked=new Set();
  const check=restarted.checkResources.bind(restarted);
  restarted.checkResources=(theme,id)=>{checked.add(id);return check(theme,id);};
  const state=await restarted.state({shelf:true});
  assert.equal(state.theme.crossLayer.X01.crossSizePending,true);
  assert.deepEqual(checked,new Set([active.id]));checked.clear();
  assert.equal(restarted.currentState(),state);
  assert.equal((await restarted.catalog()).list.length,3);assert.equal(checked.size,0);
  await restarted.inspect(other.id);assert.deepEqual(checked,new Set([other.id]));
}));

test('transactional cross images use staged bytes and publish the derived cache only on commit',t=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  const theme=await store.save({name:'cache transaction'},true);
  const image=createCanvas(80,40);image.getContext('2d').fillRect(22,0,12,40);
  const bytes=image.toBuffer('image/png'),file=createHash('sha256').update(bytes).digest('hex')+'.png';
  const source=join(store.directory(theme.id),file),cache=join(store.directory(theme.id),'.cache','cross-v2-uhd',file+'.bin');
  const tx=createLibraryTransactions({root:()=>root,capture:()=>({}),install:()=>{}});
  const stage=async()=>{
    await writeAtomic(source,bytes);
    const pixels=await store.loadAsset(theme.id,file,true);
    assert.equal(pixels.readUInt32BE(16),14);
    await assert.rejects(readFile(cache),{code:'ENOENT'});
  };
  await assert.rejects(tx.run(async()=>{await stage();throw Error('abort');}),/abort/);
  await assert.rejects(store.loadAsset(theme.id,file,true),{code:'ENOENT'});
  await assert.rejects(readFile(cache),{code:'ENOENT'});
  await tx.run(stage);
  const committed=await readFile(cache);
  const warm=new ThemeStore(store.root,{assetURLs:true});
  const conversions=t.mock.method(parseProcesses,'run');
  assert.deepEqual(await tx.run(()=>warm.loadAsset(theme.id,file,true)),committed.subarray(64));
  assert.equal(conversions.mock.callCount(),0);
  await writeFile(cache,Buffer.from('damaged cache'));
  assert.deepEqual(await tx.run(()=>warm.loadAsset(theme.id,file,true)),committed.subarray(64));
  assert.equal(conversions.mock.callCount(),1);
  assert.deepEqual(await readFile(cache),committed);
}));
test('a ZIP import still validates missing and unreadable images after a catalog-only read',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  const image=createCanvas(16,16);image.getContext('2d').fillRect(1,1,10,10);
  const first=await store.save({name:'Archive',decorations:{D35:{image:image.toDataURL()}}},true);
  const bytes=await store.export(first.id), resource=(await store.read(first.id)).decorations.D35.asset;
  const imported=await store.import(bytes);
  await store.setPreferences({activeId:imported.id});
  const names=(await store.catalog()).list.map(entry=>entry.id).sort();
  for(const broken of ['missing','invalid pixels']){
    const archive=new AdmZip(bytes);
    if(broken==='missing')archive.deleteFile(resource);
    else archive.updateFile(resource,Buffer.from('invalid PNG'));
    await assert.rejects(store.import(archive.toBuffer()),/资源不完整|图片|image|decode|format/i);
  }
  assert.deepEqual((await store.catalog()).list.map(entry=>entry.id).sort(),names);
  assert.equal((await new ThemeStore(store.root).state({shelf:true})).theme.id,imported.id);
}));
test('applying a theme clears only non-core per-book settings; a failed apply retains the draft and prior snapshot',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'));
  const initial={span:3,coreLayers:[1,3],backgroundLayers:[1,3],backgroundCount:4,backgroundSpines:{'1:0':{spineText:'first'},'3:0':{spineText:'third'}}};
  const theme=await store.save({name:'Layers',decorations:{D01:initial},crossLayer:{X01:initial}},true);
  await store.setPreferences({activeId:theme.id});
  theme.decorations.D01.coreLayers=[1];theme.crossLayer.X01.noOccupation=true;
  await store.save(theme);
  const tx=createLibraryTransactions({root:()=>root,capture:()=>({}),install:()=>{}});
  await assert.rejects(tx.run(async()=>{await store.setPreferences({activeId:theme.id});throw Error('reject layout');}),/reject layout/);
  assert.deepEqual((await store.applied(theme.id)).decorations.D01.coreLayers,[1,3]);
  assert.equal((await store.read(theme.id)).decorations.D01.backgroundSpines['3:0'].spineText,'third');
  await tx.run(()=>store.setPreferences({activeId:theme.id}));
  const fresh=new ThemeStore(store.root);
  for(const config of [await fresh.read(theme.id),await fresh.applied(theme.id)]){
    assert.deepEqual(config.decorations.D01.backgroundLayers,[1]);assert.equal(config.decorations.D01.backgroundCount,4);
    assert.deepEqual(config.decorations.D01.backgroundSpines,{'1:0':{spineText:'first'}});
    assert.deepEqual(config.crossLayer.X01.backgroundLayers,[]);assert.deepEqual(config.crossLayer.X01.backgroundSpines,{});
    assert.deepEqual(config.crossLayer.X01.coreLayers,[1,3]);
  }
}));
test('inactive resource damage reports the usable historical backup, but backup I/O alone is not damage',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),a=await store.save({name:'A'},true),b=await store.save({name:'B'},true);
  await store.setPreferences({activeId:a.id});
  const file=join(root,'themes',b.id,'theme.json'),original=await readFile(file),broken=JSON.parse(original);broken.spines.B01.asset='f'.repeat(64)+'.png';await writeFile(file,JSON.stringify(broken));
  const state=await store.state(),problem=state.list.find(t=>t.id===b.id);
  assert.equal(state.theme.id,a.id);assert.equal(problem.damaged,true);assert.equal(problem.recoverable,true);
  assert.equal((await store.inspect(b.id)).problem.recoverable,true);
  await store.restore(b.id);assert.deepEqual(await readFile(file),original);
  await rename(join(root,'themes','.recovery'),join(root,'old-backups'));await writeFile(join(root,'themes','.recovery'),'blocked');
  const blocked=await store.state();assert.equal(blocked.theme.id,a.id);assert.ok(blocked.list.find(t=>t.id===b.id).backupError);assert.ok(!blocked.list.find(t=>t.id===b.id).damaged);
  assert.equal((await store.inspect(b.id)).theme.id,b.id);
}));
for(const phase of ['archive','config','committed'])test(`theme recovery process exit at ${phase} preserves a complete revision`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Restart'},true),file=join(root,'themes',theme.id,'theme.json');
  const valid=await readFile(file);await writeFile(file,'damaged original');
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/theme-restore-crash.mjs',import.meta.url)),root,theme.id,phase],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,95,child.stderr);await recoverLibraryTransaction(root);await recoverLibraryTransaction(root);
  const archives=(await readdir(join(root,'themes','.recovery'))).filter(file=>file.startsWith('damaged-'));
  if(phase==='committed'){
    assert.deepEqual(await readFile(file),valid);assert.equal(archives.length,1);assert.equal(await readFile(join(root,'themes','.recovery',archives[0]),'utf8'),'damaged original');
  }else {assert.equal(await readFile(file,'utf8'),'damaged original');assert.equal(archives.length,0);}
  assert.deepEqual(await readFile(store.backupPath(theme.id)),valid);
}));
for(const invalid of ['{broken','null','[]','{}'])test(`unselected corrupt theme ${invalid} cannot block the active theme or unique names`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'));
  const active=await store.save({name:'Healthy'},true),broken=await store.save({name:'Other'},true);
  await store.setPreferences({activeId:active.id});
  const path=join(root,'themes',broken.id,'theme.json');await writeFile(path,invalid);
  const fresh=new ThemeStore(join(root,'themes')),state=await fresh.state();
  assert.equal(state.theme.id,active.id);assert.equal(state.preferences.activeId,active.id);
  assert.equal(state.list.find(t=>t.id===broken.id).damaged,true);
  assert.equal(state.list.find(t=>t.id===broken.id).configPath,path);
  const copied=await fresh.save({name:'Healthy'},true);assert.equal(copied.name,'Healthy 2');
  const changed=await fresh.save({...active,name:'Updated'});assert.equal(changed.name,'Updated');
  assert.equal(await readFile(path,'utf8'),invalid);
}));
for(const part of ['crossLayer','foreground','spines'])test(`invalid ${part} configuration is isolated without replacing the valid backup`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Invalid resource'},true),file=join(root,'themes',theme.id,'theme.json');
  const original=await readFile(file),broken=JSON.parse(original);
  if(part==='foreground')broken.foreground=[null];else broken[part][part==='spines'?'B01':'X01']=null;
  await writeFile(file,JSON.stringify(broken));const state=await store.state();
  assert.equal(state.list.find(t=>t.id===theme.id).damaged,true);assert.deepEqual(await readFile(store.backupPath(theme.id)),original);
  await store.restore(theme.id);assert.deepEqual(await readFile(file),original);
}));

test('active broken config falls back locally, survives restart and restores exact config/resources',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  const canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
  const saved=await store.save({name:'Recover me',spines:{B01:{image:canvas.toDataURL()}}},true);
  await store.setPreferences({activeId:saved.id});await store.setShelfView({widthScale:1.2},saved.id);
  const config=join(root,'themes',saved.id,'theme.json'),bytes=await readFile(config),backup=store.backupPath(saved.id);
  assert.deepEqual(await readFile(backup),bytes);
  const asset=join(root,'themes',saved.id,saved.spines.B01.asset),pixels=await readFile(asset);
  await writeFile(config,'{ damaged original');
  const fresh=new ThemeStore(join(root,'themes'),{assetURLs:true});const state=await fresh.state();
  assert.equal(state.theme.id,'simple');assert.equal(state.preferences.activeId,'simple');assert.equal(state.requestedActiveId,saved.id);
  assert.equal((await fresh.preferences()).activeId,saved.id);
  assert.equal(state.list.find(t=>t.id===saved.id).recoverable,true);
  await fresh.setPreferences({showForeground:false});assert.equal((await fresh.preferences()).activeId,saved.id);
  await fresh.setShelfView({jumpScroll:true});
  assert.equal((await fresh.state()).theme.shelf.jumpScroll,true);assert.equal((await fresh.preferences()).activeId,saved.id);
  assert.equal(await readFile(config,'utf8'),'{ damaged original');
  const collision=await fresh.save({name:'Recover me'},true);assert.equal(collision.name,'Recover me 2');
  const restored=await fresh.restore(saved.id);
  assert.equal(restored.theme.id,saved.id);assert.equal(restored.theme.shelf.widthScale,1.2);
  assert.equal(await readFile(restored.preservedPath,'utf8'),'{ damaged original');
  assert.deepEqual(await readFile(config),bytes);assert.deepEqual(await readFile(asset),pixels);
  assert.equal((await new ThemeStore(join(root,'themes')).state()).theme.id,saved.id);
}));

test('legacy healthy themes seed backups; missing or invalid backups cannot overwrite damage',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Legacy'},true);
  const backup=store.backupPath(theme.id),config=join(root,'themes',theme.id,'theme.json');await rm(backup);
  await store.state();assert.deepEqual(await readFile(backup),await readFile(config));
  await writeFile(config,'broken');await rm(backup);
  assert.equal((await store.state()).list.find(t=>t.id===theme.id).recoverable,false);
  await assert.rejects(store.restore(theme.id),{code:'ENOENT'});assert.equal(await readFile(config,'utf8'),'broken');
  await writeFile(backup,'{}');await assert.rejects(store.restore(theme.id),/配置无效/);assert.equal(await readFile(config,'utf8'),'broken');
  const removed=await store.remove(theme.id);assert.equal(removed.list.length,1);assert.equal(await readFile(removed.preservedPath,'utf8'),'broken');
  await assert.rejects(readFile(backup),{code:'ENOENT'});
}));

test('missing backup resource refuses restoration before touching the corrupt original',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
  const theme=await store.save({name:'Missing asset',spines:{B01:{image:canvas.toDataURL()}}},true),config=join(root,'themes',theme.id,'theme.json');
  await rm(join(root,'themes',theme.id,theme.spines.B01.asset));await writeFile(config,'damaged');
  assert.equal((await store.state()).list.find(t=>t.id===theme.id).recoverable,false);
  await assert.rejects(store.restore(theme.id),{code:'ENOENT'});assert.equal(await readFile(config,'utf8'),'damaged');
}));

for(const step of [1,2])test(`recovery write failure ${step} rolls back config and archived original`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Transactional'},true),config=join(root,'themes',theme.id,'theme.json');
  const valid=await readFile(config);await writeFile(config,'damaged');let state={},count=0,armed=true;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:next=>{state=next;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,remove:rm,
    async write(file,bytes){if(armed&&!file.includes('.bookshelf-transaction')&&++count===step){armed=false;throw Error('restore write failure');}await writeAtomic(file,bytes);},
  }})});
  await assert.rejects(tx.run(()=>store.restore(theme.id)),/restore write failure/);
  assert.equal(await readFile(config,'utf8'),'damaged');assert.deepEqual(await readFile(store.backupPath(theme.id)),valid);
  assert.deepEqual((await readdir(join(root,'themes','.recovery'))).sort(),['applied-'+theme.id+'.json',theme.id+'.json'].sort());
  const restored=await tx.run(()=>store.restore(theme.id));assert.equal(await readFile(restored.preservedPath,'utf8'),'damaged');
  assert.deepEqual(await readFile(config),valid);await recoverLibraryTransaction(root);
}));

test('backup write is part of the theme commit and missing-config deletion still removes the theme',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Before'},true),config=join(root,'themes',theme.id,'theme.json');
  const original=await readFile(config),backup=store.backupPath(theme.id);let state={},armed=true;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:next=>{state=next;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,remove:rm,
    async write(file,bytes){if(armed&&file===backup){armed=false;throw Error('backup write failed');}await writeAtomic(file,bytes);},
  }})});
  await assert.rejects(tx.run(()=>store.save({...theme,name:'After'})),/backup write failed/);
  assert.deepEqual(await readFile(config),original);assert.deepEqual(await readFile(backup),original);
  await rm(config);await tx.run(()=>store.remove(theme.id));assert.equal((await store.state()).list.length,1);
  assert.ok(!(await readdir(join(root,'themes'))).includes(theme.id));
  await assert.rejects(readFile(backup),{code:'ENOENT'});
  assert.equal(libraryRelative(root,join(root,'themes','.recovery','escape.json')),null);
  assert.equal(libraryRelative(root,join(root,'themes','.recovery','..','other.json')),null);
}));

for(const active of [true,false])test(`corrupt applied snapshot restores its own version, active=${active}`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'));const theme=await store.save({name:'Applied recovery',crossLayer:{X01:{span:2}},background:{color:'#123456'}},true);
  if(active)await store.setPreferences({activeId:theme.id});
  const applied=await readFile(store.appliedPath(theme.id));
  theme.background.color='#abcdef';theme.crossLayer.X01.span=3;await store.save(theme);
  const saved=await readFile(join(root,'themes',theme.id,'theme.json')),backup=await readFile(store.backupPath(theme.id));
  await writeFile(store.appliedPath(theme.id),'{ corrupt applied original');
  const fresh=new ThemeStore(join(root,'themes')),state=await fresh.state();
  assert.equal(state.list.filter(x=>x.id===theme.id).length,1);
  assert.equal(state.list.find(x=>x.id===theme.id).recoverable,true);
  assert.equal(state.theme.id,'simple');assert.equal((await fresh.inspect(theme.id)).problem.damaged,true);
  const restored=await fresh.restore(theme.id);
  assert.equal(await readFile(restored.preservedPath,'utf8'),'{ corrupt applied original');
  assert.deepEqual(await readFile(fresh.appliedPath(theme.id)),applied);
  assert.deepEqual(await readFile(join(root,'themes',theme.id,'theme.json')),saved);
  assert.deepEqual(await readFile(fresh.backupPath(theme.id)),backup);
  assert.equal((await fresh.inspect(theme.id)).theme.background.color,'#abcdef');
  assert.equal((await fresh.applied(theme.id)).background.color,'#123456');
  assert.notEqual((await fresh.applied(theme.id)).crossLayer.X01.span,(await fresh.read(theme.id)).crossLayer.X01.span);
  assert.equal((await new ThemeStore(join(root,'themes')).state()).theme.id,active?theme.id:'simple');
  await fresh.save(await fresh.view(theme.id));
}));
test('applied-only asset corruption is diagnosed and cannot report false recovery',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
  const theme=await store.save({name:'Applied pixels',background:{image:canvas.toDataURL()}},true);await store.setPreferences({activeId:theme.id});
  const raw=await store.read(theme.id),asset=join(root,'themes',theme.id,raw.background.asset),pixels=await readFile(asset);
  theme.background={color:'#abcdef'};await store.save(theme);
  await writeFile(asset,Buffer.from('corrupted pixels'));
  const state=await store.state();assert.equal(state.theme.id,'simple');assert.equal(state.list.find(x=>x.id===theme.id).recoverable,false);
  const snapshot=await readFile(store.appliedPath(theme.id));
  await assert.rejects(store.restore(theme.id),/损坏/);assert.deepEqual(await readFile(store.appliedPath(theme.id)),snapshot);
  // Restoring the exact original asset makes the original application version usable again.
  await writeFile(asset,pixels);assert.equal((await store.state()).theme.id,theme.id);
}));
test('missing applied file uses its applied backup, never the saved draft',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Missing snapshot',background:{color:'#123456'}},true);
  await store.setPreferences({activeId:theme.id});theme.background.color='#abcdef';await store.save(theme);
  await rm(store.appliedPath(theme.id));assert.equal((await store.state()).theme.id,'simple');
  await store.restore(theme.id);assert.equal((await store.state()).theme.background.color,'#123456');
}));
for(const phase of ['archive','applied','committed'])test(`applied snapshot recovery survives process exit at ${phase}`,()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Applied crash'},true);await store.setPreferences({activeId:theme.id});
  const valid=await readFile(store.appliedPath(theme.id));await writeFile(store.appliedPath(theme.id),'bad application snapshot');
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/theme-restore-crash.mjs',import.meta.url)),root,theme.id,phase],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,95,child.stderr);await recoverLibraryTransaction(root);
  const current=await readFile(store.appliedPath(theme.id));
  if(phase==='committed'){assert.deepEqual(current,valid);assert.equal((await store.state()).theme.id,theme.id);}
  else assert.equal(current.toString(),'bad application snapshot');
  assert.deepEqual(await readFile(store.appliedBackupPath(theme.id)),valid);
}));
test('restoration validates scene before changing saved or applied files',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Scene guard'},true);
  await writeFile(store.appliedPath(theme.id),'broken');
  await assert.rejects(store.restore(theme.id,()=>{throw Error('scene invalid');}),/scene invalid/);
  assert.equal(await readFile(store.appliedPath(theme.id),'utf8'),'broken');
}));

test('retiring examples migrates both revisions and backups atomically, preserving personal images',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes')),canvas=createCanvas(8,16);canvas.getContext('2d').fillRect(1,1,6,15);
  const theme=await store.save({name:'Legacy examples',foreground:[{image:canvas.toDataURL()}]},true);
  const files=[join(store.directory(theme.id),'theme.json'),store.backupPath(theme.id),store.appliedPath(theme.id),store.appliedBackupPath(theme.id)],before=[];
  for(const file of files){
    const raw=JSON.parse(await readFile(file,'utf8'));raw.crossLayer.X01={visual:'pothos',span:2};raw.decorations.D01={visual:'chair-cat',span:1};
    raw.foreground[0].visual='chair-cat';raw.foreground.push({visual:'chair-cat'});
    const bytes=JSON.stringify(raw);await writeFile(file,bytes);before.push(bytes);
  }
  const tx=createLibraryTransactions({root:()=>root,capture:()=>({}),install:()=>{}});
  await assert.rejects(tx.run(async()=>{await store.removeExampleResources();throw Error('rollback cleanup');}),/rollback cleanup/);
  for(let i=0;i<files.length;i++)assert.equal(await readFile(files[i],'utf8'),before[i]);
  const removed=await tx.run(()=>store.removeExampleResources());assert.deepEqual(removed[theme.id],['D01','X01']);
  const after=[];
  for(const file of files){const bytes=await readFile(file,'utf8'),raw=JSON.parse(bytes);after.push(bytes);assert(!bytes.includes('chair-cat'));assert(!bytes.includes('pothos'));assert.equal(raw.foreground.length,1);assert.ok(raw.foreground[0].asset);assert.equal(raw.crossLayer.X01.enabled,false);}
  await tx.run(()=>store.removeExampleResources());for(let i=0;i<files.length;i++)assert.equal(await readFile(files[i],'utf8'),after[i]);
  const empty=await store.save({name:'Old imported examples',crossLayer:{X01:{visual:'pothos'}},foreground:[{visual:'chair-cat'}]},true);
  assert.equal(empty.foreground.length,0);assert.ok(Object.values(empty.crossLayer).every(r=>r.enabled===false));
  const simple=await store.view('simple');assert.equal(simple.foreground.length,0);assert.ok(Object.values(simple.decorations).every(r=>r.enabled===false));assert.ok(Object.values(simple.crossLayer).every(r=>r.enabled===false));
}));
