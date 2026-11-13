import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeAtomic} from '../src/atomic-file.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
async function fixture(run){
  const dir=await mkdtemp(join(root,'.smoke-sharing-'));
  try{await run(dir);}finally{assert.ok(!isAbsolute(relative(root,dir))&&relative(root,dir).startsWith('.smoke-sharing-'));await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
async function lock(file,ms){
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',join(root,'scripts/fixtures/hold-file.ps1'),'-Target',file,'-HoldMilliseconds',String(ms)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',errors='';child.stderr.on('data',v=>errors+=v);
  const done=once(child,'exit').then(([code])=>{assert.equal(code,0,errors);});
  await new Promise((resolve,reject)=>{
    child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('LOCKED '))resolve();});
    child.once('error',reject);child.once('exit',()=>{if(!output.includes('LOCKED '))reject(Error(errors||'lock process exited'));});
  });
  return {done,pid:child.pid};
}
test('Windows sharing lock releases before the save deadline; ordered snapshots remain atomic',{skip:process.platform!=='win32'},()=>fixture(async dir=>{
  const file=join(dir,'state.json');await writeFile(file,JSON.stringify({revision:0}));
  const holder=await lock(file,800),started=performance.now();
  try{
    const saves=[writeAtomic(file,JSON.stringify({revision:1})),writeAtomic(file,JSON.stringify({revision:2}))];
    await Promise.all(saves);assert.equal(JSON.parse(await readFile(file,'utf8')).revision,2);
    assert.deepEqual(await readdir(dir),['state.json']);
    console.log(JSON.stringify({case:'released',holderPid:holder.pid,holdMs:800,saveMs:performance.now()-started}));
  }finally{await holder.done;}
}));
test('Windows persistent sharing lock preserves old bytes, reports failure and permits later save',{skip:process.platform!=='win32'},()=>fixture(async dir=>{
  const file=join(dir,'state.json'),old='{"revision":0}';await writeFile(file,old);
  const holder=await lock(file,2800),started=performance.now();
  try{
    await assert.rejects(writeAtomic(file,'{"revision":1}'),error=>{
      assert.ok(['EPERM','EACCES','EBUSY'].includes(error.code));return true;
    });
    assert.equal(await readFile(file,'utf8'),old);assert.deepEqual(await readdir(dir),['state.json']);
    console.log(JSON.stringify({case:'persistent',holderPid:holder.pid,holdMs:2800,rejectMs:performance.now()-started}));
  }finally{await holder.done;}
  await writeAtomic(file,'{"revision":2}');assert.equal(JSON.parse(await readFile(file,'utf8')).revision,2);
}));
