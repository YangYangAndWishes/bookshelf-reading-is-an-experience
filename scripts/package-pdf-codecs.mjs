// Explicit maintenance after rebuild-pdf-codecs.py; never patch node_modules.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash,createHash as hashFactory} from 'node:crypto';
import {createRequire} from 'node:module';
import {gunzipSync,gzipSync} from 'node:zlib';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {transform} from 'esbuild';
const root=fileURLToPath(new URL('..',import.meta.url)),tar=createRequire(import.meta.url)('tar-stream');
const sha=b=>createHash('sha256').update(b).digest('hex');
const source={version:'4.10.38',url:'https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-4.10.38.tgz',integrity:'sha512-/Y3fcFrXEAsMjJXeL9J8+ZG9U01LbuWaYypvDW2ycW1jL269L3js3DVBjDJ0Up9Np1uqDXsDrRihHANhZOlwdQ=='};
const bytes=await readFile(join(root,'.tools/dependency-archives',sha(source.integrity)+'.tgz'));
assert.equal('sha512-'+hashFactory('sha512').update(bytes).digest('base64'),source.integrity);
const entries=new Map(),extract=tar.extract();
const done=new Promise((yes,no)=>{extract.on('finish',yes);extract.on('error',no);});
extract.on('entry',(h,s,next)=>{const chunks=[];s.on('data',c=>chunks.push(c));s.on('end',()=>{
  assert.ok(h.name.startsWith('package/')&&!h.name.split('/').includes('..'));
  if(h.type==='file')entries.set(h.name.slice(8),Buffer.concat(chunks));next();
});s.resume();});extract.end(gunzipSync(bytes));await done;
const outputs={},changes=[];
const codecs=[['openjpeg','openjpeg.js','OpenJPEG'],['quickjs','quickjs-eval.js','Module']];
for(const [name,file,symbol] of codecs){
  const rebuilt=await readFile(join(root,'.tools/pdf-codecs/output',file),'utf8');
  assert.match(rebuilt,new RegExp('export default '+symbol+';'));
  outputs[file]=sha(rebuilt);
  const marker=';// ./external/'+name+'/'+file+'\n';let count=0;
  for(const [path,buffer] of entries){
    if(!path.endsWith('.mjs')||path.endsWith('.min.mjs'))continue;
    const original=buffer.toString(),start=original.indexOf(marker);if(start<0)continue;
    assert.equal(original.indexOf(marker,start+marker.length),-1,'Duplicate module marker');
    const end=original.indexOf('\n;// ',start+marker.length);assert.ok(end>start,'Missing module boundary: '+path);
    const old=original.slice(start,end);
    const binding=old.match(/\/\* harmony default export \*\/ const (\w+) = \([^;]+\);/);
    assert.ok(binding,'Missing default binding: '+path);
    const replacement=rebuilt.replace(new RegExp('export default '+symbol+';'),`const ${binding[1]} = ${symbol};`);
    const result=original.slice(0,start)+marker+'// Rebuilt by Bookshelf with pinned Emscripten; see BOOKSHELF_BUILD.json.\n'+replacement+'\n'+original.slice(end);
    entries.set(path,Buffer.from(result));count++;
    changes.push({file:path,upstreamSHA256:sha(buffer),sha256:sha(result),codec:name});
  }
  assert.ok(count>=2,'Expected modern and legacy codec modules: '+name);
}
// Regenerate matching minified distributions and source maps, never ship stale codecs.
for(const change of [...changes]){
  const path=change.file,min=path.replace(/\.mjs$/,'.min.mjs');
  const upstreamHeader=entries.get(path).toString().match(/^\/\*[\s\S]*?\*\//)?.[0];
  assert.ok(upstreamHeader?.includes('Mozilla Foundation'),'Missing upstream copyright header: '+path);
  const banner=upstreamHeader.replace(/^\/\*\*/, '/*!')+'\n/*! Modified distribution by Bookshelf: rebuilt OpenJPEG/QuickJS using pinned Emscripten 3.1.74. See BOOKSHELF_BUILD.json and bookshelf-toolchain-notices. */';
  if(entries.has(min)){
    const result=await transform(entries.get(path).toString(),{minify:true,format:'esm',target:'es2022',legalComments:'inline',sourcemap:'external',sourcefile:path,banner});
    entries.set(min,Buffer.from(result.code));entries.set(min+'.map',Buffer.from(result.map));
    changes.push({file:min,sha256:sha(result.code),codec:change.codec});
  }
  // Original source maps point to pre-rebuild codec bytes. Regenerate them too.
  if(entries.has(path+'.map')){
    const result=await transform(entries.get(path).toString(),{format:'esm',target:'es2022',sourcemap:'external',sourcefile:path,legalComments:'inline',banner});
    entries.set(path,Buffer.from(result.code));entries.set(path+'.map',Buffer.from(result.map));change.sha256=sha(result.code);
  }
}
const version='4.10.38-bookshelf.1',pkg=JSON.parse(entries.get('package.json'));
async function includeNotices(directory,prefix=''){
  for(const e of await readdir(directory,{withFileTypes:true})){
    if(e.isDirectory())await includeNotices(join(directory,e.name),prefix+e.name+'/');
    else entries.set('bookshelf-toolchain-notices/'+prefix+e.name,await readFile(join(directory,e.name)));
  }
}
await includeNotices(join(root,'.tools/pdf-codecs/output/toolchain-notices'));
pkg.version=version;pkg.optionalDependencies={'@napi-rs/canvas':'1.0.8'};
entries.set('package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));
const provenance={schemaVersion:1,version,upstream:source,toolchain:{version:'3.1.74',image:'emscripten/emsdk@sha256:af45409f3199d88db4b1b03af0098532c8fb33a375ac257463eeb0a622870d06',versionOutput:await readFile(join(root,'.tools/pdf-codecs/output/toolchain.txt'),'utf8')},sources:JSON.parse(await readFile(join(root,'.tools/pdf-codecs/source-records.json'),'utf8')),outputs,changes,canvas:'1.0.8',note:'Modified distribution. Replaced only the OpenJPEG and QuickJS compiled module regions, regenerated affected minified files/maps, and pinned Canvas. PDF.js API/worker version remains 4.10.38.'};
entries.set('BOOKSHELF_BUILD.json',Buffer.from(JSON.stringify(provenance,null,2)+'\n'));
const pack=tar.pack(),chunks=[];
const packed=new Promise((yes,no)=>{pack.on('data',c=>chunks.push(c));pack.on('end',yes);pack.on('error',no);});
for(const [name,data] of [...entries].sort(([a],[b])=>a.localeCompare(b)))pack.entry({name:'package/'+name,size:data.length,type:'file',mode:0o644,mtime:new Date(0),uid:0,gid:0},data);
pack.finalize();await packed;
const artifact=gzipSync(Buffer.concat(chunks),{level:9}),folder=join(root,'third_party/pdfjs-dist');await mkdir(folder,{recursive:true});
const recorded={...provenance,artifactSHA256:sha(artifact),artifactIntegrity:'sha512-'+hashFactory('sha512').update(artifact).digest('base64')};
if(process.argv.includes('--verify')){
  assert.deepEqual(artifact,await readFile(join(folder,version+'.tgz')),'Rebuilt npm archive is not reproducible');
  assert.deepEqual(recorded,JSON.parse(await readFile(join(folder,'provenance.json'),'utf8')),'Rebuild provenance differs');
}else{
  await writeFile(join(folder,version+'.tgz'),artifact);
  await writeFile(join(folder,'provenance.json'),JSON.stringify(recorded,null,2)+'\n');
}
console.log(JSON.stringify({version,changes:changes.map(c=>c.file),bytes:artifact.length,sha256:sha(artifact)},null,2));
