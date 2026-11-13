import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSpineInbox} from '../src/spine-inbox.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),bytes=Buffer.from('synthetic image bytes');
async function fixture(action){const dir=await fs.mkdtemp(join(root,'.smoke-inbox-unit-'));try{await action(dir);}finally{assert.ok(!isAbsolute(relative(root,dir))&&relative(root,dir).startsWith('.smoke-inbox-unit-'));await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}}
test('upload reservations bind targets and block out-of-order publication until earlier work finishes',()=>fixture(async dir=>{
  const q=createSpineInbox(dir,{now:()=>100}),owner={},seen=[];
  const a=await q.reserve('A',owner),b=await q.reserve('B',owner);
  await q.publish(b,owner,bytes,'image/png');
  const consume=async(_name,load)=>{const task=await load();seen.push([task.bookId,task.id]);await q.cleanup(task);};
  await q.drain(consume,assert.fail);assert.deepEqual(seen,[]);
  await q.publish(a,owner,bytes,'image/png');await q.drain(consume,assert.fail);
  assert.deepEqual(seen,[['A',a],['B',b]]);assert.deepEqual(await fs.readdir(q.jobs),[]);
}));
test('same-time uploads have distinct IDs, cancellation unblocks later work and ownership cannot be forged',()=>fixture(async dir=>{
  const q=createSpineInbox(dir,{now:()=>100}),owner={},other={};
  const a=await q.reserve('A',owner),b=await q.reserve('A',owner);assert.notEqual(a,b);
  await assert.rejects(q.publish(a,other,bytes,'image/png'),/失效/);q.cancel(a,other);
  await q.publish(b,owner,bytes,'image/png');let count=0;
  await q.drain(()=>{count++;},assert.fail);assert.equal(count,0);
  q.release(owner);await q.drain(async(_n,load)=>{count++;await q.cleanup(await load());},assert.fail);assert.equal(count,1);
}));
test('concurrent drain calls consume once; failed jobs stay separate while later jobs succeed',()=>fixture(async dir=>{
  const q=createSpineInbox(dir),owner={},seen=[],failed=[];
  for(const book of ['bad','good'])await q.publish(await q.reserve(book,owner),owner,bytes,'image/png');
  const consume=async(_n,load)=>{const task=await load();seen.push(task.bookId);if(task.bookId==='bad')throw Error('save failed');await q.cleanup(task);};
  await Promise.all([q.drain(consume,(_e,n)=>failed.push(n)),q.drain(consume,assert.fail)]);
  assert.deepEqual(seen,['bad','good']);assert.equal(failed.length,1);
  const entries=await fs.readdir(q.jobs);assert.equal(entries.length,1);assert.ok(entries[0].endsWith('.failed'));assert.deepEqual(await fs.readFile(join(q.jobs,entries[0],'image.png')),bytes);
}));
test('only complete atomic publications survive restart as tasks; legacy and partial images are preserved',()=>fixture(async dir=>{
  const owner={},q=createSpineInbox(dir);await fs.writeFile(join(dir,'old.png'),bytes);
  const id=await q.reserve('A',owner);await q.publish(id,owner,bytes,'image/png');
  await fs.mkdir(join(q.jobs,'.pending-example'));await fs.writeFile(join(q.jobs,'.pending-example','image.png'),bytes);
  const restarted=createSpineInbox(dir),seen=[];await restarted.drain(async(_n,load)=>{const task=await load();seen.push(task.id);await restarted.cleanup(task);},assert.fail);
  assert.deepEqual(seen,[id]);assert.deepEqual(await fs.readFile(join(dir,'old.png')),bytes);assert.deepEqual(await fs.readdir(q.jobs),['.pending-example']);
}));
test('traversal metadata and altered image bytes fail without deleting other files',()=>fixture(async dir=>{
  const q=createSpineInbox(dir),owner={};await fs.writeFile(join(dir,'sentinel'),'keep');
  const result=await q.publish(await q.reserve('A',owner),owner,bytes,'image/png');
  const name=(await fs.readdir(q.jobs))[0],file=join(q.jobs,name,'task.json'),task=JSON.parse(await fs.readFile(file));task.image='../../sentinel';await fs.writeFile(file,JSON.stringify(task));
  await assert.rejects(q.read(name),/内容无效/);assert.equal(await fs.readFile(join(dir,'sentinel'),'utf8'),'keep');
  task.image='image.png';await fs.writeFile(file,JSON.stringify(task));await fs.writeFile(result.filePath,'changed');await assert.rejects(q.read(name),/不完整/);
}));
test('interrupted publication keeps the source but never exposes a ready task',()=>fixture(async dir=>{
  const q=createSpineInbox(dir,{io:{...fs,rename:async()=>{throw Error('publish failure');}}}),owner={};
  await assert.rejects(q.publish(await q.reserve('A',owner),owner,bytes,'image/png'),/publish failure/);
  const names=await fs.readdir(q.jobs);assert.equal(names.length,1);assert.ok(names[0].startsWith('.pending-'));assert.deepEqual(await fs.readFile(join(q.jobs,names[0],'image.png')),bytes);
  await q.drain(()=>assert.fail('incomplete task consumed'),assert.fail);
}));
test('a blocked library recovery leaves ready jobs untouched for restart instead of marking them failed',()=>fixture(async dir=>{
  const q=createSpineInbox(dir),owner={};await q.publish(await q.reserve('A',owner),owner,bytes,'image/png');
  await assert.rejects(q.drain(()=>{throw Object.assign(Error('recovery required'),{recoveryRequired:true});},assert.fail),/recovery required/);
  assert.ok((await fs.readdir(q.jobs))[0].endsWith('.ready'));
}));
