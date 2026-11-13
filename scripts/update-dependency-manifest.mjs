// Explicit maintenance command. Never refresh expectations during an audit.
// References come from integrity-checked npm tarballs, not the current node_modules.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {productionClosure,runtimeFile} from './dependency-closure.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),tar=createRequire(import.meta.url)('tar-stream');
const lock=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'));
const targets=[{platform:'win32',arch:'x64'},{platform:'darwin',arch:'x64'},{platform:'darwin',arch:'arm64'}];
const records=new Map(targets.flatMap(target=>productionClosure(lock,target)).map(record=>[record.name+'@'+record.version,record]));
const cache=join(root,'.tools','dependency-archives');await mkdir(cache,{recursive:true});
const packages={};
for(const [id,record] of records){
  const [algorithm,expected]=record.integrity.split('-');assert.ok(['sha512','sha256'].includes(algorithm));
  const local=record.name==='pdfjs-dist'&&record.resolved==='file:third_party/pdfjs-dist/4.10.38-bookshelf.1.tgz';
  assert.ok(local||record.resolved.startsWith('https://registry.npmjs.org/'),'Unexpected dependency registry');
  const cacheFile=join(cache,createHash('sha256').update(record.integrity).digest('hex')+'.tgz');
  let bytes;if(local)bytes=await readFile(join(root,record.resolved.slice(5)));
  else try{bytes=await readFile(cacheFile);}catch{
    const response=await fetch(record.resolved,{signal:AbortSignal.timeout(60000)});assert.ok(response.ok,'Cannot fetch '+id);
    bytes=Buffer.from(await response.arrayBuffer());
  }
  assert.equal(createHash(algorithm).update(bytes).digest('base64'),expected,'Tarball integrity mismatch: '+id);
  await writeFile(cacheFile,bytes);
  const files={},extract=tar.extract();let metadata;
  const done=new Promise((resolve,reject)=>{extract.on('finish',resolve);extract.on('error',reject);});
  extract.on('entry',(header,stream,next)=>{
    const chunks=[];stream.on('data',chunk=>chunks.push(chunk));stream.on('end',()=>{
      try{
        assert.ok(header.name.startsWith('package/')&&!header.name.split('/').includes('..'));
        const name=header.name.slice(8),value=Buffer.concat(chunks);
        if(header.type==='file'&&runtimeFile(name)){
          if(name==='package.json')metadata=JSON.parse(value);
          else files[name]={bytes:value.length,sha256:createHash('sha256').update(value).digest('hex')};
        }
        next();
      }catch(error){extract.destroy(error);}
    });stream.resume();
  });
  extract.end(gunzipSync(bytes));await done;assert.equal(metadata?.name,record.name);assert.equal(metadata.version,record.version);
  packages[id]={integrity:record.integrity,resolved:record.resolved,metadata:Object.fromEntries(['name','version','main','module','type','exports'].filter(key=>metadata[key]!==undefined).map(key=>[key,metadata[key]])),files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)))};
  console.log(id+': '+Object.keys(files).length+' runtime files');
}
await writeFile(join(root,'scripts/dependency-runtime-manifest.json'),JSON.stringify({schemaVersion:1,source:'lockfile integrity-verified npm tarballs',targets,packages},null,2)+'\n');
