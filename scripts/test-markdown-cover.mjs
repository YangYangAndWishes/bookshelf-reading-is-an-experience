import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {getMdData} from '../src/services/md.mjs';
import {readMarkdownCover,MD_COVER_BYTES} from '../src/services/markdown-cover.mjs';
import {ParseProcessQueue} from '../src/parse-process.mjs';
const project=fileURLToPath(new URL('..',import.meta.url));
const fixture=async action=>{
  const root=await fs.mkdtemp(join(project,'.smoke-md-cover-')),dir=join(root,'book');await fs.mkdir(dir);
  const canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);const pixels=canvas.toBuffer('image/png');
  try{await action({root,dir,pixels,file:join(dir,'book.md')});}finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-md-cover-'));await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
};
const document=target=>`---\ntitle: Boundary\ncover: ${target}\n---\n# One\nReadable body.`;
test('local Markdown covers preserve source bytes, spaces, Unicode, actual MIME and ordinary SVG',()=>fixture(async({dir,file,pixels})=>{
  await fs.mkdir(join(dir,'图片'));const target=join(dir,'图片','封 面.jpg');await fs.writeFile(target,pixels);
  for(const reference of ['图片/封%20面.jpg',target]){
    await fs.writeFile(file,document(reference));const data=await getMdData(file);
    assert.equal(data.coverDataUrl,'data:image/png;base64,'+pixels.toString('base64'));assert.match(data.flows[0].text,/Readable/);
  }
  await fs.writeFile(join(dir,'vector.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>');
  await fs.writeFile(file,document('vector.svg'));assert.match((await getMdData(file)).coverDataUrl,/^data:image\/svg\+xml/);
}));
test('outside, encoded traversal, UNC, device and URL references never open a cover file',()=>fixture(async({root,dir,file,pixels})=>{
  await fs.writeFile(join(root,'outside.png'),pixels);await fs.writeFile(join(root,'outside-sentinel.txt'),'private sentinel');
  const original=fs.open,opened=[];fs.open=async(...args)=>{opened.push(args[0]);return original(...args);};syncBuiltinESMExports();
  try {
    for(const target of ['../outside.png','..%2Foutside.png',join(root,'outside.png'),'../outside-sentinel.txt','\\\\server\\share\\secret.png','%5C%5Cserver%5Cshare%5Csecret.png','\\\\.\\pipe\\secret.png','\\\\?\\C:\\secret.png','C:secret.png','file:///C:/secret.png','https://example.invalid/cover.png','NUL.png','cover.png:secret','%broken.png']){
      await fs.writeFile(file,document(target));assert.equal((await getMdData(file)).coverDataUrl,null,target);
      await fs.writeFile(file,`# Body\nReadable.\n![](${target})`);assert.equal((await getMdData(file)).coverDataUrl,null,target);
    }
    assert.deepEqual(opened,[]);
  } finally {fs.open=original;syncBuiltinESMExports();}
}));
test('junctions cannot escape the book directory; local links still work',()=>fixture(async({root,dir,file,pixels})=>{
  const outside=join(root,'outside'),inside=join(dir,'images');await fs.mkdir(outside);await fs.mkdir(inside);
  await fs.writeFile(join(outside,'cover.png'),pixels);await fs.writeFile(join(inside,'cover.png'),pixels);
  await fs.symlink(outside,join(dir,'escape'),process.platform==='win32'?'junction':'dir');
  await fs.symlink(inside,join(dir,'local'),process.platform==='win32'?'junction':'dir');
  await fs.writeFile(file,document('escape/cover.png'));assert.equal((await getMdData(file)).coverDataUrl,null);
  await fs.writeFile(file,document('local/cover.png'));assert.ok((await getMdData(file)).coverDataUrl);
}));
test('size is rejected before image reads, and fake images or external SVG references are rejected',()=>fixture(async({dir,file})=>{
  const big=join(dir,'large.png'),handle=await fs.open(big,'w');await handle.truncate(MD_COVER_BYTES+1);await handle.close();
  const original=fs.open;let reads=0;fs.open=async(...args)=>{const h=await original(...args),read=h.read.bind(h);h.read=(...args)=>{reads++;return read(...args);};return h;};syncBuiltinESMExports();
  try {await assert.rejects(readMarkdownCover(big),/8 MiB/);assert.equal(reads,0);}finally{fs.open=original;syncBuiltinESMExports();}
  await fs.writeFile(join(dir,'fake.png'),'private text');await fs.writeFile(file,document('fake.png'));assert.equal((await getMdData(file)).coverDataUrl,null);
  for(const body of ['<image href="file:///outside.png"/>','<image href="https://example.invalid/secret.png"/>','<style>@import "https://example.invalid/a.css";</style>','<rect fill="url(file:///outside.png)"/>']){
    await fs.writeFile(join(dir,'unsafe.svg'),`<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2">${body}</svg>`);
    await assert.rejects(readMarkdownCover(join(dir,'unsafe.svg')),/外部内容/);
  }
}));
test('summary and reader processes share the cover boundary while retaining full Markdown text',()=>fixture(async({root,dir,file,pixels})=>{
  await fs.writeFile(join(root,'external.png'),pixels);await fs.writeFile(file,document('../external.png'));
  const pool=new ParseProcessQueue();try{
    for(const reader of [false,true]){const data=await pool.run({kind:'book',type:'md',file,reader,mode:reader?'full':'summary'});assert.equal(data.coverDataUrl,null);assert.equal(data.title,'Boundary');if(reader)assert.match(data.flows[0].text,/Readable/);}
    assert.equal(await pool.run({kind:'markdown-cover',file:join(root,'external.png')}),'data:image/png;base64,'+pixels.toString('base64'));
  }finally{await pool.close();}
}));
