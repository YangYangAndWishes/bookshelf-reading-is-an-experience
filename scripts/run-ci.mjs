// Native suites run sequentially; visible windows must not steal each other's focus.
import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const suites=['check:runtime','check:security','check:licenses','check:generated','check:editor-source','check:smoke','check:theme-maker',
  'test:services','test:regressions','test:smoke','test:ui','test:scene-reduced-ui','test:decoration-artwork-ui','test:ipc-ui','test:reader-ui','test:reader-missing',
  'test:parse-ui','test:instance-ui','test:transaction-ui','test:theme-recovery-ui','test:theme-cleanup-ui','test:theme-applied-ui','test:markdown-cover-ui',
  'test:pdf-resource-native','test:spine-project-ui','test:spine-inbox-ui','test:theme-maker',
  'test:startup-ui','test:theme-resource-ui','test:production-ui'];
if(process.platform==='win32')suites.push('test:edge-ui');
const logs=join('.smoke-artifacts','ci-'+new Date().toISOString().replaceAll(/[:.]/g,'-'));
await mkdir(logs,{recursive:true});const results=[];
for(const suite of suites){
  console.log('\nGATE '+suite);const started=Date.now();let output='';
  if(!process.env.npm_execpath)throw Error('Run through npm run test:ci');
  const child=spawn(process.execPath,[process.env.npm_execpath,'run',suite],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk;process.stdout.write(chunk);});
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve(code??1));});
  results.push({suite,code,milliseconds:Date.now()-started});
  await writeFile(join(logs,suite.replaceAll(':','-')+'.log'),output);
  await writeFile(join(logs,'results.json'),JSON.stringify(results,null,2)+'\n');
  if(code!==0){process.exitCode=code;break;}
}
