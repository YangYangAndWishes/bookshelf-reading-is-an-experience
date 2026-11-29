import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir,access} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {toolkitFiles} from '../src/theme-maker-kit.mjs';

const root=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(import.meta.url);
const appIndex=process.argv.indexOf('--app');
const executable=appIndex<0?require('electron'):resolve(process.argv[appIndex+1]);
const appArgs=appIndex<0?[root]:[];
const work=await mkdtemp(join(root,'.smoke-theme-maker-'));
const env={...process.env,THEME_MAKER_TEMP:work};delete env.ELECTRON_RUN_AS_NODE;
function run(file,args,{ok=true}={}){
  return new Promise((accept,reject)=>{
    const child=spawn(file,args,{cwd:work,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',errors='';
    child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
    const timer=setTimeout(()=>child.kill(),45000);
    child.once('error',error=>{clearTimeout(timer);reject(error)});
    child.once('close',code=>{
      clearTimeout(timer);
      try{
        if(!ok){assert.notEqual(code,0,'Expected command to fail');accept({output,errors});return}
        assert.equal(code,0,errors||output);accept(JSON.parse(output.trim()));
      }catch(error){reject(error)}
    });
  });
}
const app=(args,options)=>run(executable,[...appArgs,'--theme-maker',...args],options);
const node=(file,args=[],options)=>run(process.execPath,[file,...args],options);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
try{
  const info=await app(['info']);assert.equal(info.passed,true);assert.equal(info.commandApiVersion,1);
  const expected=JSON.parse(await readFile(join(root,'theme_maker/compatibility.json'),'utf8'));
  assert.equal(info.runtimeFingerprint,digest(JSON.stringify(expected.runtime.files)));
  assert.equal(info.toolkitVersion,expected.toolkitVersion);
  const {createCanvas}=require('@napi-rs/canvas'),canvas=createCanvas(8,16),ctx=canvas.getContext('2d');
  ctx.fillStyle='#897263';ctx.fillRect(0,0,8,16);await writeFile(join(work,'image.png'),canvas.toBuffer('image/png'));
  const source=JSON.parse(await readFile(join(root,'theme_maker/templates/source.template.json'),'utf8'));
  function fill(value){if(!value||typeof value!=='object')return;if(Object.hasOwn(value,'file'))value.file='image.png';for(const child of Object.values(value))fill(child)}
  fill(source);source.name='App command fixture';source.foreground=[{file:'image.png',anchor:'viewport',width:12,x:10,y:80,interaction:'fade-out'}];
  source.decorations[0]={file:'image.png',span:2,coreLayers:[2],noOccupation:true,artwork:{scale:1.6,scaleY:1.2,padding:{right:20},frameWidth:280,frameLeft:-20,syncRange:false}};
  if(source.authoringVersion===2)source.metadata.decorationInventory.push({slot:'D01',name:'盆花',kind:'standing',reason:'样例置于层板'});
  for(const category of ['background','shelf','plaque']){
    const [w,h]=info.resourcePolicy.images[category],fixed=createCanvas(w,h);fixed.getContext('2d').fillRect(0,0,w,h);
    await writeFile(join(work,category+'.png'),fixed.toBuffer('image/png'));source[category].file=category+'.png';
  }
  const sourceFile=join(work,'source with spaces.json'),out=join(work,'native theme.zip');
  await writeFile(sourceFile,JSON.stringify(source));
  const built=await app(['build',sourceFile,out,'--report',join(work,'build.json')]);
  assert.equal(built.passed,true);assert.equal(built.visualAcceptance,false);assert.equal(built.application.runtimeFingerprint,info.runtimeFingerprint);
  const valid=await app(['validate',out,'--report',join(work,'validate.json')]);assert.equal(valid.passed,true);
  assert.equal(valid.slots.foreground,1);assert.equal(valid.sha256,built.sha256);
  for(const category of ['background','shelf','plaque'])assert.deepEqual(built.dimensionAudit.find(r=>r.label===category).savedSize,info.resourcePolicy.images[category]);
  const wrongRatio=structuredClone(source);wrongRatio.shelf.file='image.png';const wrongFile=join(work,'wrong-ratio.json');await writeFile(wrongFile,JSON.stringify(wrongRatio));
  await app(['build',wrongFile,join(work,'wrong-ratio.zip')],{ok:false});await assert.rejects(access(join(work,'wrong-ratio.zip')));
  // Large reports must be fully written to stdout before Electron exits.
  const many=structuredClone(source);many.foreground=Array.from({length:400},()=>({...source.foreground[0]}));
  const manyFile=join(work,'many-pieces.json');await writeFile(manyFile,JSON.stringify(many));
  const large=await app(['build',manyFile,join(work,'many-pieces.zip')]);
  assert.equal(large.slots.foreground,400);assert.ok(JSON.stringify(large).length>65536,'Fixture must exercise a large pipe write');
  const original=await readFile(out);await app(['build',sourceFile,out],{ok:false});assert.deepEqual(await readFile(out),original);
  await app(['validate',out,'--report',out],{ok:false});assert.deepEqual(await readFile(out),original);
  await app(['build',sourceFile,join(work,'no-output.zip'),'--report',sourceFile],{ok:false});
  await assert.rejects(access(join(work,'no-output.zip')));
  const AdmZip=require('adm-zip'),packed=JSON.parse(new AdmZip(original).readAsText('theme.json')).decorations.D01;
  assert.deepEqual(packed.coreLayers,[2]);assert.equal(packed.noOccupation,true);
  for(const [key,value] of Object.entries(source.decorations[0].artwork))assert.deepEqual(packed.artwork[key],value);
  const bad=new AdmZip(original);bad.addFile('extra.txt',Buffer.from('wrong'));
  await writeFile(join(work,'bad.zip'),bad.toBuffer());await app(['validate',join(work,'bad.zip')],{ok:false});
  await app(['unknown'],{ok:false});

  const destination=join(work,'Agent workspace with spaces');await mkdir(join(destination,'theme_maker'),{recursive:true});
  const sentinel=join(destination,'theme_maker','keep.txt');await writeFile(sentinel,'untouched');
  const exported=await app(['export',destination]);assert.equal(exported.directory,join(destination,'theme_maker-2'));
  assert.equal(await readFile(sentinel,'utf8'),'untouched');
  const kit=exported.directory,files=await toolkitFiles(join(root,'theme_maker'));
  assert.equal(exported.files,files.length+1);
  for(const file of files)assert.deepEqual(await readFile(join(kit,file)),await readFile(join(root,'theme_maker',file)));
  for(const file of ['theme-output','node_modules','package.json','package-lock.json','tools/runtime','tools/tests','tools/sync-runtime.mjs'])await assert.rejects(access(join(kit,file)),undefined,file+' must not ship');
  const locator=JSON.parse(await readFile(join(kit,'app-command.json'),'utf8'));assert.equal(locator.executable,executable);
  const check=await node(join(kit,'tools/check-environment.mjs'));assert.equal(check.runtimeFingerprint,info.runtimeFingerprint);
  const fromExport=await node(join(kit,'tools/build-theme.mjs'),[sourceFile,join(work,'exported.zip')]);assert.equal(fromExport.passed,true);
  assert.equal((await node(join(kit,'tools/validate-theme.mjs'),[join(work,'exported.zip')])).passed,true);

  // Format and runtime drift must be caught before creating any output.
  const compat=join(kit,'compatibility.json'),saved=await readFile(compat,'utf8');
  for(const mutate of [c=>c.commandApiVersion++,c=>c.toolkitVersion='0.0.0',c=>c.runtime.files[0].sha256='0'.repeat(64)]){
    const changed=JSON.parse(saved);mutate(changed);await writeFile(compat,JSON.stringify(changed));
    await node(join(kit,'tools/build-theme.mjs'),[sourceFile,join(work,'mismatch.zip')],{ok:false});await assert.rejects(access(join(work,'mismatch.zip')));
  }
  await writeFile(compat,saved);
  await writeFile(join(kit,'app-command.json'),JSON.stringify({executable:join(work,'missing-app.exe'),args:[]}));
  await node(join(kit,'tools/check-environment.mjs'),[],{ok:false});
  assert.equal((await node(join(kit,'tools/check-environment.mjs'),['--app',appIndex<0?root:executable])).passed,true);
  const leftovers=(await readdir(work)).filter(name=>name.startsWith('bookshelf-theme-cli-')||name.startsWith('bookshelf-theme-maker-'));
  // Chromium can retain Local State and its shader disk cache at shutdown.
  // Theme workspaces must be gone; no user-library files may appear there.
  const shaderCache=/^(?:GrShaderCache|ShaderCache)(?:\/(?:index|data_[0-3]))?$/;
  const graphiteCache=/^GPUPersistentCache(?:\/DawnGraphiteCache(?:\/[A-Z2-7]{32}(?:\/(?:cache\.db(?:-wal)?|cache\.journal))?)?)?$/;
  function runtimeProfileEntry(file){
    const path=file.replaceAll('\\','/');
    return path==='Local State'||shaderCache.test(path)||graphiteCache.test(path);
  }
  const graphiteDir='GPUPersistentCache/DawnGraphiteCache/4W3ZQHJBCX2Q64K2BK6LMR5E5ZRMOQ46';
  for(const file of ['ShaderCache/data_3',graphiteDir+'/cache.db-wal'])assert.ok(runtimeProfileEntry(file));
  for(const file of ['bookshelf-shelf.json','themes/theme.json','spine/image.png','GrShaderCache/bookshelf-shelf.json','other/Local State','ShaderCache/theme.json',graphiteDir+'/bookshelf-shelf.json','GPUPersistentCache/unknown/cache.db'])assert.equal(runtimeProfileEntry(file),false,'Business or unknown files must not pass the CLI isolation check');
  for(const name of leftovers){
    assert.ok(name.startsWith('bookshelf-theme-cli-'),'Theme workspace was not cleaned');
    const retained=await readdir(join(work,name),{recursive:true});
    assert.ok(retained.every(runtimeProfileEntry),'Unexpected data in isolated CLI profile: '+JSON.stringify({name,retained}));
  }
  console.log('THEME_MAKER_APP_OK: native build, validation, export without installation, collision safety, compatibility and isolated data');
}finally{
  const rel=relative(root,work);
  if(!isAbsolute(rel)&&/^\.smoke-theme-maker-[^\\/]+$/.test(rel))await rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  else throw Error('Refusing cleanup outside theme-maker test directory');
}
