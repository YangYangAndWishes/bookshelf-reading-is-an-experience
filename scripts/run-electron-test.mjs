import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const entries={'theme-resource':'test-theme-resource-ui.mjs',production:'fixtures/production-boundary.cjs'};
const entry=entries[process.argv[2]];
if(!entry)throw Error('Unknown Electron test');
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(createRequire(import.meta.url)('electron'),[resolve(root,'scripts',entry)],{cwd:root,env,windowsHide:true,stdio:'inherit'});
const timer=setTimeout(()=>{console.error('Electron test timed out');child.kill();},150000);
try{process.exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve(code??1));});}finally{clearTimeout(timer);}
