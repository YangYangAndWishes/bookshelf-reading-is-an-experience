import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),project=fileURLToPath(new URL('..',import.meta.url));
const root=await mkdtemp(join(project,'.smoke-project-'));let child;
try{
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.BSM_SELFTEST;delete env.ELECTRON_RENDERER_URL;
  child=spawn(require('electron'),[join(project,'scripts/fixtures/spine-project-app.cjs'),project,root],{env,cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',v=>{output+=v;process.stdout.write(v);});child.stderr.on('data',v=>process.stderr.write(v));
  const timeout=setTimeout(()=>child.kill(),60000);
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}).finally(()=>clearTimeout(timeout));
  assert.equal(code,0);assert.match(output,/SPINE_PROJECT_UI_OK/);
}finally{
  if(child&&child.exitCode===null)child.kill();
  assert.ok(!isAbsolute(relative(project,root))&&relative(project,root).startsWith('.smoke-project-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
