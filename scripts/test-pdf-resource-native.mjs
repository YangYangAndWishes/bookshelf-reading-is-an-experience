import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,copyFile,readFile,rm} from 'node:fs/promises';
import {join,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const project=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(import.meta.url);
const root=await mkdtemp(join(project,'.smoke-pdf-native-')),source=join(root,'archive-source'),archive=join(root,'fixture.asar');
let child;
try{
  for(const path of ['src/pdf-resource-protocol.mjs','src/library-files.mjs','node_modules/pdfjs-dist/cmaps/GBK-EUC-H.bcmap','node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf','node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb']){
    await mkdir(dirname(join(source,path)),{recursive:true});await copyFile(join(project,path),join(source,path));
    if(path.startsWith('node_modules/')){const target=join(root,'resources',path.slice('node_modules/'.length));await mkdir(dirname(target),{recursive:true});await copyFile(join(project,path),target);}
  }
  for(const base of [join(source,'node_modules'),join(root,'resources')]){
    await mkdir(join(base,'pdfjs-dist-private'),{recursive:true});await writeFile(join(base,'pdfjs-dist-private/sentinel.bcmap'),'sentinel content');
    await writeFile(join(base,'pdfjs-dist/package.json'),'package sentinel content');
  }
  await require('@electron/asar').createPackage(source,archive);
  // Add standard ASAR link entries directly, preserving the original payload.
  // This avoids depending on Windows Developer Mode or administrator privileges.
  const bytes=await readFile(archive),headerSize=bytes.readUInt32LE(4),jsonSize=bytes.readUInt32LE(12);
  const header=JSON.parse(bytes.subarray(16,16+jsonSize).toString());
  const maps=header.files.node_modules.files['pdfjs-dist'].files.cmaps.files;
  maps['escape.bcmap']={link:'node_modules/pdfjs-dist-private/sentinel.bcmap'};
  maps['alias.bcmap']={link:'node_modules/pdfjs-dist/cmaps/GBK-EUC-H.bcmap'};
  const pickle=require('chromium-pickle-js'),headerPickle=pickle.createEmpty(),sizePickle=pickle.createEmpty();
  headerPickle.writeString(JSON.stringify(header));const encoded=headerPickle.toBuffer();sizePickle.writeUInt32(encoded.length);
  await writeFile(archive,Buffer.concat([sizePickle.toBuffer(),encoded,bytes.subarray(8+headerSize)]));
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  child=spawn(require('electron'),[join(project,'scripts/fixtures/pdf-resource-app.cjs'),project,root],{cwd:project,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',data=>{output+=data;process.stdout.write(data);});child.stderr.on('data',data=>process.stderr.write(data));
  const timer=setTimeout(()=>child.kill(),30000);
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}).finally(()=>clearTimeout(timer));
  assert.equal(code,0);assert.match(output,/PDF_RESOURCE_NATIVE_OK/);
}finally{
  if(child&&child.exitCode===null)child.kill();
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-pdf-native-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
