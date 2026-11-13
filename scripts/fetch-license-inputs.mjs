// Explicit, read-only upstream retrieval. Does not install packages or run their code.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url)),tar=createRequire(import.meta.url)('tar-stream');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fetchBytes(url){const r=await fetch(url,{signal:AbortSignal.timeout(30000)});assert.ok(r.ok,url+': '+r.status);return Buffer.from(await r.arrayBuffer());}
async function save(file,bytes){await mkdir(join(root,'scripts/license-inputs',file,'..'),{recursive:true});await writeFile(join(root,'scripts/license-inputs',file),bytes);}
const bundle='modules/bookspine-maker/out/renderer/assets/index-CGKiILBP.js';
const embedded=[];
for(const [name,version] of [['react','18.3.1'],['react-dom','18.3.1'],['scheduler','0.23.2']]){
  const meta=JSON.parse(await fetchBytes(`https://registry.npmjs.org/${name}/${version}`));
  assert.equal(meta.name,name);assert.equal(meta.version,version);
  assert.ok(meta.dist.tarball.startsWith('https://registry.npmjs.org/'));
  const bytes=await fetchBytes(meta.dist.tarball),[algorithm,expected]=meta.dist.integrity.split('-');
  assert.ok(['sha256','sha512'].includes(algorithm));assert.equal(createHash(algorithm).update(bytes).digest('base64'),expected);
  const extract=tar.extract();let license;
  const done=new Promise((yes,no)=>{extract.on('finish',yes);extract.on('error',no);});
  extract.on('entry',(h,s,next)=>{const chunks=[];s.on('data',c=>chunks.push(c));s.on('end',()=>{if(h.name==='package/LICENSE')license=Buffer.concat(chunks);next();});s.resume();});
  extract.end(gunzipSync(bytes));await done;assert.ok(license);
  const file=`embedded/${name}-${version}/LICENSE`;await save(file,license);
  embedded.push({name,version,license:meta.license,source:meta.dist.tarball,integrity:meta.dist.integrity,licenseFiles:[file],bundleHashes:{[bundle]:hash(await readFile(join(root,bundle)))},versionEvidence:name==='scheduler'?'Scheduler production header in embedded bundle; version corroborated by editor source lock. Not proof of reproducible build.':'18.3.1 version marker in embedded bundle; no claim of reproducible editor build.'});
}
await save('embedded.json',JSON.stringify(embedded,null,2)+'\n');
// Codec pins are collected by collect-runtime-notices.py; never infer versions from dates.
const sources=[];
for(const [version,commit] of [['1.0.8','7219df0fb0ff64f26adad448f94e8c001b964e6a']]){
  const source=`https://raw.githubusercontent.com/google/skia/${commit}/LICENSE`;
  const bytes=await fetchBytes(source),file=`native/skia-for-canvas-${version}/LICENSE`;
  await save(file,bytes);sources.push({canvasVersion:version,skiaCommit:commit,source,file,sha256:hash(bytes)});
}
const review=JSON.parse(await readFile(join(root,'scripts/license-inputs/native-review.json'),'utf8'));
review.sources=sources;
await save('native-review.json',JSON.stringify(review,null,2)+'\n');
console.log('Refreshed React and pinned Skia root notices; preserved curated codec evidence and review status.');
