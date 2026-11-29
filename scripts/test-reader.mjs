import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {EventEmitter} from 'node:events';
import {buildPdfBundles} from './build-pdf.mjs';
import { createOptionalReader, READER_FILES } from '../src/optional-reader.mjs';
import { writeAtomic, flushFileWrites } from '../src/atomic-file.mjs';
import { patchReaderSource,patchReaderHtml,pdfEntryPatches,readerStylePatches } from '../modules/bookshelf/integration/rendering-patch.mjs';

const project=resolve(fileURLToPath(new URL('..',import.meta.url)));
async function fixture(run){
  const root=await mkdtemp(join(project,'.smoke-reader-'));
  try{return await run(root);}finally{await flushFileWrites();const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-reader-'));await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
}
const options=root=>({root:join(root,'modules','bookshelf'),dataDirectory:join(root,'data','reader'),parent:()=>null,writeAtomic});
async function fakeReader(root){
  for(const file of READER_FILES){const path=join(root,file);await mkdir(dirname(path),{recursive:true});await writeFile(path,'');}
  await writeFile(join(root,'integration','reader-module.mjs'),'export async function createReader(){return {open:async()=>true,unmount:async()=>{},dispose(){}}}');
}

test('reader detaches on window close before native teardown, with a scoped hard-close fallback',()=>fixture(async root=>{
  const config=options(root);await fakeReader(config.root);
  await writeFile(join(config.root,'integration/reader-module.mjs'),'export async function createReader({observeDispose}){return {open:async()=>true,unmount:async()=>{},dispose:owner=>observeDispose(owner)}}');
  const observed=[],host=createOptionalReader({...config,observeDispose:owner=>observed.push({owner,closed:!!owner.closed})});
  await host.setEnabled(true);
  const owner=new EventEmitter();owner.webContents=new EventEmitter();host.attachWindow(owner);
  owner.emit('close');assert.deepEqual(observed,[{owner,closed:false}]);
  owner.closed=true;owner.emit('closed');assert.equal(owner.listenerCount('close'),0);
  const hard=new EventEmitter();hard.webContents=new EventEmitter();host.attachWindow(hard);hard.closed=true;hard.emit('closed');
  assert.deepEqual(observed.at(-1),{owner:hard,closed:true});assert.equal(hard.listenerCount('close'),0);
}));

test('missing optional reader never loads at default startup, and enable errors show its actual path',()=>fixture(async root=>{
  const config=options(root),host=createOptionalReader(config);
  assert.equal((await host.state()).enabled,false);
  await assert.rejects(host.setEnabled(true),error=>error.message===`未找到阅读器，请检查 ${config.root}`);
  assert.equal((await host.state()).enabled,false);
  await assert.rejects(readFile(join(config.dataDirectory,'feature.json')),error=>error.code==='ENOENT');
}));

test('reader enable/disable persists separately and startup survives removal of its files',()=>fixture(async root=>{
  const config=options(root);await fakeReader(config.root);
  const host=createOptionalReader(config);assert.equal((await host.state()).enabled,false);
  assert.equal((await host.setEnabled(true)).enabled,true);
  assert.equal((await createOptionalReader(config).state()).enabled,true);
  const annotation=join(config.dataDirectory,'annotations','keep.json');await writeAtomic(annotation,'{"highlights":[1]}');
  assert.equal((await host.setEnabled(false)).enabled,false);
  assert.equal(await readFile(annotation,'utf8'),'{"highlights":[1]}');
  await host.setEnabled(true);
  await rm(config.root,{recursive:true,force:true});
  const restarted=await createOptionalReader(config).state();
  assert.equal(restarted.enabled,false);assert.equal(restarted.error,`未找到阅读器，请检查 ${config.root}`);
}));

test('enabled reader degrades safely if removed later, and failed saving does not enable it',()=>fixture(async root=>{
  const config=options(root);await fakeReader(config.root);
  const host=createOptionalReader(config);await host.setEnabled(true);
  await rm(config.root,{recursive:true,force:true});
  await assert.rejects(host.open('book'),/未找到阅读器/);assert.equal((await host.state()).enabled,false);
  await fakeReader(config.root);
  const failed=createOptionalReader({...config,dataDirectory:join(root,'blocked'),writeAtomic:async()=>{throw new Error('save failed');}});
  await assert.rejects(failed.setEnabled(true),/save failed/);assert.equal((await failed.state()).enabled,false);
}));

const dataModule=new URL('../modules/bookshelf/integration/reader-data.mjs',import.meta.url);
const hasReader=existsSync(dataModule);
test('annotations, font settings and excerpt images survive unloading without touching shelf files',{skip:!hasReader},()=>fixture(async root=>{
  const {createReaderData}=await import(dataModule.href),data=createReaderData(join(root,'reader'),writeAtomic);
  const book={id:'a',path:'D:/Books/Same.epub'},other={id:'b',path:'E:/Books/Same.epub'};
  await writeAtomic(join(root,'bookshelf-shelf.json'),'{"scene":{"items":[1]}}');
  await writeAtomic(join(root,'bookshelf-settings.json'),'{"zoomIndex":0}');
  await data.run(()=>data.saveAnnotations(book,{bookmarks:[{page:3}],highlights:[{page:1,flow:0,start:2,end:4,text:'测试'}],annoColor:'#aabbcc'}));
  await data.run(()=>data.saveSettings({epubFontIndex:6}));
  const excerpt=await data.run(()=>data.createExcerpt('原版摘抄'));
  await data.run(()=>data.appendExcerpt('选中的文字'));
  const image=await data.run(()=>data.saveExcerptImage('data:image/png;base64,YWJj'));
  const restarted=createReaderData(join(root,'reader'),writeAtomic);
  assert.equal((await restarted.annotations(book)).bookmarks[0].page,3);
  assert.equal((await restarted.annotations(other)).bookmarks.length,0);
  assert.equal((await restarted.settings()).epubFontIndex,6);
  assert.equal((await restarted.excerptsState()).current,excerpt.path);
  assert.match(await readFile(excerpt.path,'utf8'),/选中的文字/);
  assert.match(await readFile(excerpt.path,'utf8'),/!\[摘抄图片\]/);
  assert.equal(await readFile(join(image.dir,image.file),'utf8'),'abc');
  assert.equal(await readFile(join(root,'bookshelf-shelf.json'),'utf8'),'{"scene":{"items":[1]}}');
  assert.equal(await readFile(join(root,'bookshelf-settings.json'),'utf8'),'{"zoomIndex":0}');
  const files=await readdir(join(root,'reader','annotations'));await writeFile(join(root,'reader','annotations',files[0]),'{bad');
  await assert.rejects(restarted.run(()=>restarted.saveAnnotations(book,{bookmarks:[]})));
  assert.equal(await readFile(join(root,'reader','annotations',files[0]),'utf8'),'{bad');
}));

test('reader sources match upstream plus the explicit generation patch, and PDF bundles match source',{skip:!hasReader},async()=>{
  const root=new URL('../modules/bookshelf/',import.meta.url),manifest=JSON.parse(await readFile(new URL('integration/source-manifest.json',root),'utf8'));
  for(const [file,digest]of Object.entries(manifest)){
    // source-manifest preserves the upstream snapshot, including its stale
    // generated artifact. Source files still match; compiled code is checked
    // against a fresh build rather than preserving that known broken artifact.
    if(file==='renderer/pdf/pdf-lib.js')continue;
    let bytes=await readFile(new URL(file,root));
    if(file==='renderer/js/app.js')bytes=Buffer.from(patchReaderSource(bytes.toString('utf8'),true));
    if(file==='renderer/pdf/entry.js')bytes=Buffer.from(patchReaderSource(bytes.toString('utf8'),true,pdfEntryPatches));
    if(file==='renderer/css/style.css')bytes=Buffer.from(patchReaderSource(bytes.toString('utf8'),true,readerStylePatches));
    if(file==='renderer/index.html')bytes=Buffer.from(patchReaderHtml(bytes.toString('utf8'),true));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest,file);
  }
  const bundles=await buildPdfBundles({write:false});
  for(const output of bundles)assert.deepEqual(await readFile(new URL('../'+output.outfile,import.meta.url)),Buffer.from(output.contents),'Stale PDF bundle; run npm run build:pdf: '+output.outfile);
});
