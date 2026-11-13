import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createLibraryTransactions,commitLibraryFiles,recoverLibraryTransaction} from '../src/library-transaction.mjs';
import {fileTransactionScope,readTransactional} from '../src/file-transaction-context.mjs';
import {writeAtomic,removeAtomic} from '../src/atomic-file.mjs';
import {ThemeStore,normalizeThemeImage,THEME_RESOURCE_POLICY} from '../src/themes.mjs';
import * as canvas from '@napi-rs/canvas';
import AdmZip from 'adm-zip';
import {validatePackage} from '../theme_maker/tools/lib/package.mjs';
import {useApplicationRuntime} from '../theme_maker/tools/lib/common.mjs';
// Match the App command's runtime injection; a clean checkout must not depend
// on an unexported standalone authoring cache under tools/runtime.
useApplicationRuntime({ThemeStore,normalizeThemeImage,resourcePolicy:THEME_RESOURCE_POLICY,canvas,AdmZip});
const project=fileURLToPath(new URL('..',import.meta.url));
const fixture=async action=>{
  const root=await mkdtemp(join(project,'.smoke-transaction-'));
  try{return await action(root);}finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-transaction-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
};
const gate=()=>{let release;return {promise:new Promise(resolve=>{release=resolve;}),release:()=>release()};};

for(const phase of ['removed','committed'])test(`theme source cleanup survives process exit at ${phase} and exports a valid round trip`,()=>fixture(async root=>{
  const {createCanvas}=await import('@napi-rs/canvas'),canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
  const store=new ThemeStore(join(root,'themes')),theme=await store.save({name:'Crash recovery',spines:{B01:{image:canvas.toDataURL()}}},true);
  const old=(await store.read(theme.id)).spines.B01.asset;
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/theme-update-crash.mjs',import.meta.url)),root,theme.id,phase],{encoding:'utf8',timeout:30000,windowsHide:true});
  assert.equal(child.status,94,child.stderr);
  await recoverLibraryTransaction(root);await recoverLibraryTransaction(root);
  const fresh=new ThemeStore(join(root,'themes')),current=(await fresh.read(theme.id)).spines.B01.asset;
  if(phase==='committed')assert.notEqual(current,old);else assert.equal(current,old);
  assert.deepEqual((await readdir(join(root,'themes',theme.id))).filter(f=>f.endsWith('.png')),[current]);
  // Simulate an orphan left by a pre-fix build: exports must ignore it, while
  // still failing if a currently referenced resource is missing.
  await writeFile(join(root,'themes',theme.id,'a'.repeat(64)+'.png'),canvas.toBuffer('image/png'));
  const bytes=await fresh.export(theme.id);
  assert.deepEqual(new Set(new AdmZip(bytes).getEntries().map(e=>e.entryName)),new Set(['theme.json',current]));
  assert.equal((await validatePackage(bytes)).passed,true);
  await rm(join(root,'themes',theme.id,current));
  await assert.rejects(fresh.export(theme.id),{code:'ENOENT'});
}));

test('business drafts serialize, preserve Map/descriptor identity, and hide uncommitted state',()=>fixture(async root=>{
  const book={path:'one'},original={spines:[book],books:new Map([['one',{descriptor:book}]]),value:0};let state=original;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;}});
  const started=gate(),resume=gate(),order=[];
  const first=tx.run(async()=>{order.push('first');state.value=1;started.release();await resume.promise;assert.equal(state.books.get('one').descriptor,state.spines[0]);});
  await started.promise;assert.equal(tx.state.value,0);assert.equal(original.value,0);
  const failing=tx.run(async()=>{order.push('failed');state.value=9;throw Error('controlled');});
  const later=tx.run(async()=>{order.push('later');assert.equal(state.value,1);state.value=2;});
  const failed=assert.rejects(failing,/controlled/);resume.release();await first;await failed;await later;
  assert.deepEqual(order,['first','failed','later']);assert.equal(state.value,2);assert.equal(original.value,0);
}));

test('nested operations share staged image/JSON writes, and reads see their own latest draft',()=>fixture(async root=>{
  let state={value:0};const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;}});
  const file=join(root,'bookshelf-shelf.json');await writeFile(file,'old');
  await tx.run(async()=>{
    await writeAtomic(file,'first');await tx.run(()=>writeAtomic(file,'second'));
    assert.equal(await readTransactional(file,'utf8'),'second');assert.equal(await readFile(file,'utf8'),'old');
    state.value=2;
  });
  assert.equal(await readFile(file,'utf8'),'second');assert.equal(state.value,2);assert.deepEqual(await readdir(root),['bookshelf-shelf.json']);
}));

for(const failAt of [1,2,3,4])test(`commit failure at business step ${failAt} restores all prior files and memory`,()=>fixture(async root=>{
  await mkdir(join(root,'spine'));await mkdir(join(root,'bookshelf-layers'));
  const shelf=join(root,'bookshelf-shelf.json'),image=join(root,'spine','same.png'),layer=join(root,'bookshelf-layers','L.json');
  await writeFile(shelf,'old shelf');await writeFile(image,'old image');await writeFile(layer,'old layer');
  let state={revision:1},count=0,failed=false;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,
    async write(file,bytes){if((!file.includes('.bookshelf-transaction')||file.endsWith('manifest.json')&&JSON.parse(bytes).state==='committed')&&!failed&&++count===failAt){failed=true;throw Error('injected save failure');}await writeAtomic(file,bytes);},
    async remove(file,options){if(!file.includes('.bookshelf-transaction')&&!failed&&++count===failAt){failed=true;throw Error('injected save failure');}await rm(file,options);},
  }})});
  await assert.rejects(tx.run(async()=>{state.revision=2;await writeAtomic(shelf,'new shelf');await writeAtomic(image,'new image');await removeAtomic(layer);}),/injected/);
  assert.equal(state.revision,1);assert.equal(await readFile(shelf,'utf8'),'old shelf');assert.equal(await readFile(image,'utf8'),'old image');assert.equal(await readFile(layer,'utf8'),'old layer');
  await tx.run(async()=>{state.revision=3;await writeAtomic(shelf,'later success');});
  assert.equal(state.revision,3);assert.equal(await readFile(shelf,'utf8'),'later success');
}));

for(const phase of ['prepared','target-1','target-2','target-3','committed'])test(`process exit at ${phase} recovers one complete revision`,()=>fixture(async root=>{
  await mkdir(join(root,'bookshelf-layers'));await writeFile(join(root,'bookshelf-layers','old.json'),'old layer');await writeFile(join(root,'bookshelf-shelf.json'),'old shelf');
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/transaction-crash.mjs',import.meta.url)),root,phase],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,91,child.stderr);
  await recoverLibraryTransaction(root);
  if(phase==='committed') {
    assert.match(await readFile(join(root,'bookshelf-shelf.json'),'utf8'),/new.txt/);assert.equal(await readFile(join(root,'spine','new.png'),'utf8'),'new pixels');
    await assert.rejects(readFile(join(root,'bookshelf-layers','old.json')),{code:'ENOENT'});
  }else {
    assert.equal(await readFile(join(root,'bookshelf-shelf.json'),'utf8'),'old shelf');assert.equal(await readFile(join(root,'bookshelf-layers','old.json'),'utf8'),'old layer');
    await assert.rejects(readFile(join(root,'spine','new.png')),{code:'ENOENT'});
  }
  assert.ok(!(await readdir(root)).includes('.bookshelf-transaction'));await recoverLibraryTransaction(root);
}));

test('invalid journal paths fail closed before touching any saved data',()=>fixture(async root=>{
  await mkdir(join(root,'.bookshelf-transaction'));await writeFile(join(root,'bookshelf-shelf.json'),'keep');
  await writeFile(join(root,'.bookshelf-transaction','manifest.json'),JSON.stringify({version:1,state:'prepared',files:[{path:'../outside.json',existed:false}]}));
  await assert.rejects(recoverLibraryTransaction(root),/路径无效/);assert.equal(await readFile(join(root,'bookshelf-shelf.json'),'utf8'),'keep');
}));

test('unrecoverable rollback blocks later mutations and preserves journal for restart',()=>fixture(async root=>{
  const file=join(root,'bookshelf-shelf.json');await writeFile(file,'original');let state={revision:1};
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,remove:rm,write:async(file,bytes)=>{if(!file.includes('.bookshelf-transaction'))throw Error('persistent disk error');await writeAtomic(file,bytes);}}})});
  await assert.rejects(tx.run(async()=>{state.revision=2;await writeAtomic(file,'next');}),/自动回退未完成/);
  await assert.rejects(tx.run(()=>{throw Error('must not run');}),/自动回退未完成/);assert.equal(state.revision,1);
  assert.equal(JSON.parse(await readFile(join(root,'.bookshelf-transaction','manifest.json'),'utf8')).state,'prepared');
  await recoverLibraryTransaction(root);assert.equal(await readFile(file,'utf8'),'original');
}));

test('combined theme and shelf commit rolls back new theme files and keeps previous theme assets',()=>fixture(async root=>{
  const themes=new ThemeStore(join(root,'themes'));let state={scene:1},fail=false;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},
    commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,remove:rm,
      write:async(file,bytes)=>{if(fail&&file===join(root,'bookshelf-shelf.json')){fail=false;throw Error('theme/layout save failed');}await writeAtomic(file,bytes);},
    }}),
  });
  await writeFile(join(root,'bookshelf-shelf.json'),'old shelf');
  fail=true;
  await assert.rejects(tx.run(async()=>{state.scene=2;await themes.save({name:'新主题'},true);await writeAtomic(join(root,'bookshelf-shelf.json'),'new shelf');}),/theme\/layout/);
  assert.equal(state.scene,1);assert.equal((await themes.state()).list.length,1);assert.equal(await readFile(join(root,'bookshelf-shelf.json'),'utf8'),'old shelf');
  const {createCanvas}=await import('@napi-rs/canvas'),canvas=createCanvas(20,40);canvas.getContext('2d').fillRect(0,0,20,40);
  const first=await tx.run(()=>themes.save({name:'已提交',spines:{B01:{image:canvas.toDataURL()}}},true));
  const asset=(await themes.read(first.id)).spines.B01.asset,assetPath=join(root,'themes',first.id,asset),pixels=await readFile(assetPath);
  fail=true;
  await assert.rejects(tx.run(async()=>{await themes.save({...first,name:'不应留下',spines:{}});await writeAtomic(join(root,'bookshelf-shelf.json'),'new shelf');}),/theme\/layout/);
  assert.equal((await themes.view(first.id)).name,'已提交');
  assert.deepEqual(await readFile(assetPath),pixels);
}));

for(const preparation of [1,2,3])test(`journal preparation failure ${preparation} cannot alter any business target`,()=>fixture(async root=>{
  const file=join(root,'bookshelf-shelf.json');await writeFile(file,'old');let count=0;
  await assert.rejects(commitLibraryFiles(root,new Map([[file,{bytes:Buffer.from('new'),options:{}}]]),{io:{read:readFile,mkdir,remove:rm,write:async(path,bytes)=>{if(++count===preparation)throw Error('preparation failed');await writeAtomic(path,bytes);}}}),/preparation failed/);
  assert.equal(await readFile(file,'utf8'),'old');assert.deepEqual(await readdir(root),['bookshelf-shelf.json']);
}));

test('a durable committed decision remains successful if its writer reports a late cleanup error',()=>fixture(async root=>{
  const file=join(root,'bookshelf-shelf.json');await writeFile(file,'old');
  await commitLibraryFiles(root,new Map([[file,{bytes:Buffer.from('new'),options:{}}]]),{io:{read:readFile,mkdir,remove:rm,write:async(path,bytes)=>{await writeAtomic(path,bytes);if(path.endsWith('manifest.json')&&JSON.parse(bytes).state==='committed')throw Error('late cleanup error');}}});
  assert.equal(await readFile(file,'utf8'),'new');assert.ok(!(await readdir(root)).includes('.bookshelf-transaction'));
}));

test('transactional theme deletion rolls back its preference and files, then can commit',()=>fixture(async root=>{
  const themes=new ThemeStore(join(root,'themes')),theme=await themes.save({name:'待删除'},true);
  await themes.setPreferences({activeId:theme.id});let state={},fail=true;
  const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,
    write:writeAtomic,remove:async(path,options)=>{if(fail&&path.endsWith('theme.json')){fail=false;throw Error('delete failure');}await rm(path,options);},
  }})});
  await assert.rejects(tx.run(()=>themes.remove(theme.id)),/delete failure/);
  assert.equal((await themes.preferences()).activeId,theme.id);assert.equal((await themes.view(theme.id)).name,'待删除');
  await tx.run(()=>themes.remove(theme.id));assert.equal((await themes.state()).list.length,1);
  await assert.rejects(readFile(join(root,'themes',theme.id,'theme.json')),{code:'ENOENT'});
}));
