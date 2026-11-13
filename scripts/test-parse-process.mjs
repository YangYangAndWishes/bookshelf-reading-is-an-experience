import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {ParseProcessQueue} from '../src/parse-process.mjs';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute,join} from 'node:path';
import AdmZip from 'adm-zip';
import {imageDimensions} from '../renderer/js/image-dimensions.mjs';
import {PROCESS_TIMEOUT_MS,withProcessDeadline} from '../src/process-deadline.mjs';

const worker=fileURLToPath(new URL('./fixtures/parse-process-child.mjs',import.meta.url));
const exited=pid=>{try{process.kill(pid,0);return false}catch(error){return error.code==='ESRCH'}};

test('production defaults terminate blocked work without a per-call timeout and notify after process exit',async()=>{
  assert.equal(new ParseProcessQueue().timeoutMs,300000);
  assert.equal(PROCESS_TIMEOUT_MS,300000);
  const pool=new ParseProcessQueue({worker,timeoutMs:2000});
  let failed;
  pool.on('failure',(error,task)=>{failed={error,task,exited:exited(pid)};});
  const blocked=pool.run({kind:'block'}),pid=pool.stats.pids[0];
  const rejection=assert.rejects(blocked,error=>error.code==='PARSE_TIMEOUT'&&/进程超时.*源文件未修改/.test(error.message));
  const next=pool.run({kind:'result',value:'recovered'});
  try{
    await rejection;assert.ok(failed.exited);assert.equal(failed.task.kind,'block');
    assert.equal((await next).value,'recovered');
    assert.deepEqual(pool.stats,{active:0,queued:0,pids:[]});
  }finally{await pool.close();}
});

test('processing deadline starts when a queued operation starts, not when it was enqueued',async()=>{
  const pool=new ParseProcessQueue({worker,timeoutMs:3000});
  try{
    const first=pool.run({kind:'delay',ms:1700}),second=pool.run({kind:'delay',ms:1700});
    const result=await Promise.all([first,second]);
    assert.ok(result.every(item=>exited(item.pid)));
  }finally{await pool.close();}
});

test('renderer deadline cleans up on success and preserves timeout if termination itself fails',async()=>{
  let stopped=0;
  assert.equal(await withProcessDeadline(()=>42,{timeoutMs:25,terminate:()=>stopped++}),42);
  await new Promise(resolve=>setTimeout(resolve,50));assert.equal(stopped,0);
  await assert.rejects(withProcessDeadline(()=>new Promise(()=>{}),{timeoutMs:25,terminate:()=>{throw Error('already gone');}}),error=>error.code==='PARSE_TIMEOUT'&&error.cause.message==='already gone');
});

test('parsers execute outside the caller, preserve buffers and release their process before resolving',async()=>{
  const pool=new ParseProcessQueue({worker});
  try{
    const result=await pool.run({kind:'result',value:'fixture'});
    assert.notEqual(result.pid,process.pid);assert.equal(result.value,'fixture');assert.ok(Buffer.isBuffer(result.bytes));
    assert.deepEqual([...result.bytes],[1,2,3]);assert.ok(exited(result.pid));assert.equal(pool.stats.active,0);
  }finally{await pool.close();}
});

test('a blocked parser does not block the caller and timeout kills it, allowing the next queued task',async()=>{
  const pool=new ParseProcessQueue({worker});let ticks=0;
  const timer=setInterval(()=>ticks++,10);
  try{
    const blocked=pool.run({kind:'block'},{timeoutMs:250});
    const blockedPid=pool.stats.pids[0];
    const rejection=assert.rejects(blocked,{code:'PARSE_TIMEOUT'});
    const next=pool.run({kind:'result',value:'after timeout'});
    assert.equal(pool.stats.active,1);assert.equal(pool.stats.queued,1);
    await rejection;assert.ok(exited(blockedPid));assert.ok(ticks>=3);
    assert.equal((await next).value,'after timeout');
  }finally{clearInterval(timer);await pool.close();}
});

test('cancellation kills running work and removes queued work without spawning it',async()=>{
  const pool=new ParseProcessQueue({worker}),running=new AbortController(),queued=new AbortController();
  try{
    const task=pool.run({kind:'block'},{signal:running.signal}),pid=pool.stats.pids[0];
    const pending=pool.run({kind:'result'},{signal:queued.signal});
    const checked=Promise.all([assert.rejects(task,{code:'PARSE_CANCELLED'}),assert.rejects(pending,{code:'PARSE_CANCELLED'})]);
    queued.abort();running.abort();await checked;
    assert.ok(exited(pid));assert.deepEqual(pool.stats,{active:0,queued:0,pids:[]});
    assert.ok((await pool.run({kind:'result'})).pid);
  }finally{await pool.close();}
});

test('process crash and shutdown reject pending work; a crash does not poison the queue',async()=>{
  const pool=new ParseProcessQueue({worker});
  await assert.rejects(pool.run({kind:'crash'}),{code:'PARSE_PROCESS_EXIT'});
  assert.ok((await pool.run({kind:'result'})).pid);
  const task=pool.run({kind:'block'}),pending=pool.run({kind:'result'});
  const checked=Promise.all([assert.rejects(task,{code:'PARSE_CANCELLED'}),assert.rejects(pending,{code:'PARSE_CANCELLED'})]);
  await pool.close();await checked;
  await assert.rejects(pool.run({kind:'result'}),{code:'PARSE_CANCELLED'});
});

test('real text parser summary preserves page count and cover without transferring whole-book flows',async()=>{
  const pool=new ParseProcessQueue();
  try{
    const file=fileURLToPath(new URL('../samples/bookshelf/Norwegian Wood.epub',import.meta.url));
    const full=await pool.run({kind:'book',type:'epub',file});
    const summary=await pool.run({kind:'book',type:'epub',file,mode:'summary'});
    assert.ok(full.flows.length);assert.equal(summary.pageCount,full.pageCount);assert.equal(summary.coverDataUrl,full.coverDataUrl);
    assert.equal(summary.flows,undefined);
  }finally{await pool.close();}
});

test('all book formats retain their parser results across process isolation',async()=>{
  const pool=new ParseProcessQueue();
  const samples=[['pdf','The Signal and the Noise.pdf','pdf.mjs','getPdfInfo'],['epub','The Alchemist.epub','epub.mjs','getEpubData'],['txt','Sample Notes.txt','txt.mjs','getTxtData'],['mobi','Sample Mobi Book.mobi','mobi.mjs','getMobiData'],['md','Sample Markdown Book.md','md.mjs','getMdData']];
  try {
    for(const [type,name,module,method]of samples) {
      const file=fileURLToPath(new URL('../samples/bookshelf/'+name,import.meta.url));
      const original=await import('../src/services/'+module);
      assert.deepEqual(await pool.run({kind:'book',file,type}),await original[method](file),type);
      if(type!=='pdf') {
        const reader=await import('../modules/bookshelf/src/services/'+module);
        assert.deepEqual(await pool.run({kind:'book',file,type,reader:true}),await reader[method](file),'original reader '+type);
      }
    }
  }finally{await pool.close();}
});

test('no proposed EPUB entry-count restriction is enabled',async()=>{
  const project=fileURLToPath(new URL('..',import.meta.url)),root=await mkdtemp(join(project,'.smoke-parse-')),pool=new ParseProcessQueue();
  try {
    const zip=new AdmZip(fileURLToPath(new URL('../samples/bookshelf/The Alchemist.epub',import.meta.url)));
    for(let i=0;i<10001;i++)zip.addFile(`unused/${i}.txt`,Buffer.from('x'));
    const file=join(root,'many-entries.epub');await writeFile(file,zip.toBuffer());
    const result=await pool.run({kind:'book',file,type:'epub',mode:'summary'});assert.ok(result.pageCount>0);assert.equal(result.flows,undefined);
  }finally{
    await pool.close();const rel=relative(resolve(project),resolve(root));assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-parse-'));await rm(root,{recursive:true,force:true});
  }
});

test('existing theme pixel limit rejects oversized headers before native decoding and the next image still works',async()=>{
  const pool=new ParseProcessQueue();
  try {
    const bytes=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.write('IHDR',12);bytes.writeUInt32BE(100000,16);bytes.writeUInt32BE(100000,20);
    await assert.rejects(pool.run({kind:'theme-image',data:'data:image/png;base64,'+bytes.toString('base64'),category:'decorations'}),/4000 万像素/);
    const {createCanvas,loadImage}=await import('@napi-rs/canvas'),canvas=createCanvas(2,3);
    const output=await pool.run({kind:'theme-image',data:canvas.toDataURL('image/png'),category:'decorations'});
    assert.equal((await loadImage(output)).height,3);
  }finally{await pool.close();}
});

test('PNG, GIF, JPEG and WebP dimensions are read without decompression; unknown headers preserve decoder fallback',()=>{
  const gif=Buffer.alloc(13);gif.write('GIF89a');gif.writeUInt16LE(10000,6);gif.writeUInt16LE(9000,8);assert.deepEqual(imageDimensions(gif),{width:10000,height:9000});
  const jpeg=Buffer.from([255,216,255,192,0,7,8,0,10,0,20]);assert.deepEqual(imageDimensions(jpeg),{width:20,height:10});
  for(const variant of ['VP8X','VP8L','VP8 ']) {
    const webp=Buffer.alloc(30);webp.write('RIFF');webp.write('WEBP',8);webp.write(variant,12);webp.writeUInt32LE(10,16);
    if(variant==='VP8X'){webp[24]=9;webp[27]=19;}
    if(variant==='VP8L'){webp[20]=47;webp.writeUInt32LE(9|(19<<14),21);}
    if(variant==='VP8 '){webp[23]=157;webp[24]=1;webp[25]=42;webp.writeUInt16LE(10,26);webp.writeUInt16LE(20,28);}
    assert.deepEqual(imageDimensions(webp),{width:10,height:20},variant);
  }
  for(const input of [Buffer.alloc(0),Buffer.from('unknown'),Buffer.from([255,216,255]),Buffer.from('RIFF\x00\x00')])assert.equal(imageDimensions(input),null);
});
