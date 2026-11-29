import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir,readFile,copyFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {projectRoot,assertAppEntries,auditPayload,filesIn,portable} from './release-payload.mjs';
import {toolkitFiles} from '../src/theme-maker-kit.mjs';
import {READER_FILES} from '../src/optional-reader.mjs';
import {productionClosure} from './dependency-closure.mjs';
test('production dependency closure selects one shared canvas version for only the target architecture',async()=>{
  const lock=JSON.parse(await readFile(join(projectRoot,'package-lock.json'),'utf8'));
  for(const target of [{platform:'win32',arch:'x64'},{platform:'darwin',arch:'x64'},{platform:'darwin',arch:'arm64'}]){
    const closure=productionClosure(lock,target),native=closure.filter(item=>item.name.startsWith('@napi-rs/canvas-'));
    assert.equal(native.length,1);
    assert.deepEqual(closure.filter(item=>!item.name.startsWith('@napi-rs/canvas-')).map(item=>item.name).sort(),[
      '@napi-rs/canvas','@nodable/entities','adm-zip','anynum','fast-xml-builder','fast-xml-parser',
      'is-unsafe','path-expression-matcher','pdfjs-dist','strnum','xml-naming',
    ].sort());
    assert.ok(native.every(item=>item.os.includes(target.platform)&&item.cpu.includes(target.arch)));
    assert.deepEqual(closure.filter(item=>item.name==='@napi-rs/canvas').map(item=>item.version).sort(),['1.0.8']);
    assert.ok(closure.every(item=>!item.dev));assert.ok(closure.some(item=>item.name==='strnum'));
  }
});
import {assertGenerated} from './check-generated.mjs';
import {checkEditorSource,editorDigest,editorRuntimeFiles} from './check-editor-source.mjs';
test('generation gate rejects stale content and tolerates checkout line endings',()=>{
  assertGenerated(Buffer.from('one\r\ntwo\r\n'),Buffer.from('one\ntwo\n'),'fixture.js');
  assert.throws(()=>assertGenerated(Buffer.from('old'),Buffer.from('new'),'fixture.js'),/Generated file is stale/);
});
test('release gate rejects shipped development bridge and missing runtime',()=>{
  const required=['src/main.mjs','renderer/js/shelf-renderer.mjs'];
  assertAppEntries(required,required);
  assert.throws(()=>assertAppEntries([...required,'renderer/js/development-bridge.mjs'],required),/Development bridge/);
  assert.throws(()=>assertAppEntries(['src/main.mjs'],required),/Missing runtime/);
  assert.throws(()=>assertAppEntries([...required,'scripts/smoke-harness.mjs'],required),/Unexpected App file/);
});
test('editor provenance rejects changed and unlisted files',async()=>{
  const root=await mkdtemp(join(projectRoot,'.smoke-provenance-'));
  try{
    await writeFile(join(root,'entry.js'),'original\n');
    await writeFile(join(root,'source-provenance.json'),JSON.stringify({schemaVersion:1,hashConvention:'sha256; text CRLF normalized to LF',files:{'entry.js':editorDigest(Buffer.from('original\n'),'entry.js')}}));
    await checkEditorSource(root);
    await writeFile(join(root,'entry.js'),'changed\n');await assert.rejects(checkEditorSource(root),/patch changed/);
    await writeFile(join(root,'unexpected.js'),'extra');await assert.rejects(checkEditorSource(root),/file list changed/);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('actual ASAR audit detects stale source, missing runtime and a shipped test bridge',async()=>{
  // Real App/resources and the target production dependency closure, not dev dependencies.
  const work=await mkdtemp(join(projectRoot,'.smoke-asar-gate-'));
  const app=join(work,'app'),resources=join(work,'resources'),asar=createRequire(import.meta.url)('@electron/asar');
  const copy=async(from,to)=>{await mkdir(dirname(to),{recursive:true});await copyFile(from,to);};
  try{
    const source=[...(await filesIn(join(projectRoot,'src'))).map(file=>'src/'+file),...(await filesIn(join(projectRoot,'renderer'))).filter(file=>file!=='js/development-bridge.mjs').map(file=>'renderer/'+file),...[...READER_FILES,'integration/source-manifest.json','integration/rendering-patch.mjs','renderer/pdf/entry.js'].map(file=>'modules/bookshelf/'+file),'package.json'];
    for(const file of [...source,'LICENSE','THIRD_PARTY_NOTICES.md'])await copy(join(projectRoot,file),join(app,file));
    for(const file of await filesIn(join(projectRoot,'legal')))await copy(join(projectRoot,'legal',file),join(resources,'legal',file));
    for(const file of (await toolkitFiles(join(projectRoot,'theme_maker'))).map(portable)){
      await copy(join(projectRoot,'theme_maker',file),join(resources,'theme_maker',file));
      if(file==='compatibility.json'||['tools/build-theme.mjs','tools/validate-theme.mjs'].includes(file)||file.startsWith('tools/lib/'))await copy(join(projectRoot,'theme_maker',file),join(app,'theme_maker',file));
    }
    for(const file of await editorRuntimeFiles())await copy(join(projectRoot,'modules/bookspine-maker',file),join(resources,'bookspine-maker',file));
    const pkg=JSON.parse(await readFile(join(projectRoot,'package.json'),'utf8'));
    for(const name of Object.keys(pkg.dependencies))await copy(join(projectRoot,'node_modules',name,'package.json'),join(app,'node_modules',name,'package.json'));
    const archive=join(resources,'app.asar');
    const build=async()=>{asar.uncache(archive);await asar.createPackageWithOptions(app,archive,{unpack:'*.node'});asar.uncache(archive);};
    await build();await assert.rejects(auditPayload(resources),/Missing dependency runtime file/,'Metadata-only payload must fail');
    const lock=JSON.parse(await readFile(join(projectRoot,'package-lock.json'),'utf8'));
    const manifest=JSON.parse(await readFile(new URL('./dependency-runtime-manifest.json',import.meta.url),'utf8'));
    const closure=productionClosure(lock,{platform:process.platform,arch:process.arch});
    for(const record of closure){
      const reference=manifest.packages[record.name+'@'+record.version];
      for(const file of ['package.json',...Object.keys(reference.files)])await copy(join(projectRoot,record.location,file),join(app,record.location,file));
    }
    await build();const report=await auditPayload(resources);assert.equal(report.dependencies.length,closure.length);
    const debugMap='node_modules/pdfjs-dist/build/pdf.mjs.map';
    await copy(join(projectRoot,debugMap),join(app,debugMap));
    await build();await assert.rejects(auditPayload(resources),/PDF\.js debug source maps/);
    await rm(join(app,debugMap));await build();
    await rm(join(resources,'legal','LICENSE'));await assert.rejects(auditPayload(resources),/Unexpected external resource files/,'Missing shipped legal notice must fail');
    await copy(join(projectRoot,'legal','LICENSE'),join(resources,'legal','LICENSE'));
    await writeFile(join(resources,'legal','LICENSE'),'truncated');await assert.rejects(auditPayload(resources),/External resource mismatch/,'Changed shipped legal notice must fail');
    await copy(join(projectRoot,'legal','LICENSE'),join(resources,'legal','LICENSE'));
    const nativePath=closure.find(record=>record.name.includes('canvas-')).location;
    const nativeFile=Object.keys(manifest.packages[closure.find(record=>record.location===nativePath).name+'@1.0.8'].files).find(file=>file.endsWith('.node'));
    await rm(join(archive+'.unpacked',nativePath,nativeFile));
    await assert.rejects(auditPayload(resources),/ENOENT/,'A native entry in the ASAR header cannot replace the missing physical file');
    await copy(join(projectRoot,nativePath,nativeFile),join(archive+'.unpacked',nativePath,nativeFile));
    for(const file of ['node_modules/adm-zip/adm-zip.js','node_modules/strnum/package.json','node_modules/pdfjs-dist/cmaps/Adobe-Japan1-UCS2.bcmap',...closure.filter(record=>record.name.includes('canvas-')).map(record=>record.location+'/'+Object.keys(manifest.packages[record.name+'@'+record.version].files).find(file=>file.endsWith('.node')))]){
      await rm(join(app,file));await build();await assert.rejects(auditPayload(resources),/Missing (?:dependency runtime file|production dependency)/,file);
      await copy(join(projectRoot,file),join(app,file));
    }
    await writeFile(join(app,'src/main.mjs'),'stale');await build();await assert.rejects(auditPayload(resources),/Packaged source mismatch/);
    await copy(join(projectRoot,'src/main.mjs'),join(app,'src/main.mjs'));
    await rm(join(app,'renderer/js/shelf-renderer.mjs'));await build();await assert.rejects(auditPayload(resources),/Missing runtime/);
    await copy(join(projectRoot,'renderer/js/shelf-renderer.mjs'),join(app,'renderer/js/shelf-renderer.mjs'));
    await copy(join(projectRoot,'renderer/js/development-bridge.mjs'),join(app,'renderer/js/development-bridge.mjs'));await build();await assert.rejects(auditPayload(resources),/Development bridge/);
  }finally{asar.uncacheAll();await rm(work,{recursive:true,force:true});}
});
