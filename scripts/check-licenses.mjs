import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {productionClosure} from './dependency-closure.mjs';
import {readLegalMaterial} from './legal-layout.mjs';
const defaultRoot=fileURLToPath(new URL('..',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function legalFiles(folder){
  const result=[];
  async function visit(dir,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){
    assert.ok(!entry.isSymbolicLink(),'Legal material must not contain symlinks');
    if(entry.isDirectory())await visit(join(dir,entry.name),prefix+entry.name+'/');else result.push(prefix+entry.name);
  }}await visit(folder);return result.sort();
}
export async function checkLicenses(root=defaultRoot){
  const manifest=JSON.parse(await readFile(join(root,'legal/manifest.json'),'utf8'));
  assert.equal(manifest.schemaVersion,2);
  const original=name=>readLegalMaterial(root,name,manifest);
  const lock=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'));
  const targets=[{platform:'win32',arch:'x64'},{platform:'darwin',arch:'x64'},{platform:'darwin',arch:'arm64'}];
  const records=new Map(targets.flatMap(target=>productionClosure(lock,target)).map(r=>[r.name+'@'+r.version,r]));
  assert.deepEqual(Object.keys(manifest.packages).sort(),[...records.keys()].sort(),'License inventory dependency set is stale');
  for(const [id,r] of records){
    const item=manifest.packages[id];
    assert.equal(item.integrity,r.integrity,'License archive integrity changed: '+id);
    assert.equal(item.license,r.license,'License declaration changed: '+id);
    assert.ok(item.licenseFiles.length,'Missing notices: '+id);
    for(const file of item.licenseFiles)assert.ok(manifest.materials[file],'Untracked notice: '+file);
  }
  assert.equal(manifest.electronVersion,lock.packages['node_modules/electron'].version,'Electron notices need refresh');
  const ffmpeg=JSON.parse(await readFile(join(root,'legal/ffmpeg/source.json'),'utf8'));
  assert.equal(ffmpeg.electronVersion,manifest.electronVersion,'FFmpeg corresponding source needs refresh');
  assert.equal(ffmpeg.patches.length,4,'FFmpeg Electron patch set is incomplete');
  assert.ok(/^[a-zA-Z0-9.-]+\.tar\.xz$/.test(ffmpeg.sourceArchive),'Invalid FFmpeg source archive name');
  assert.equal(hash(await readFile(join(root,'legal/ffmpeg',ffmpeg.sourceArchive))),ffmpeg.sourceSHA256,'FFmpeg source archive changed');
  assert.deepEqual(await legalFiles(join(root,'legal')),['manifest.json',...Object.keys(manifest.files)].sort(),'Legal file set changed');
  for(const [file,expected] of Object.entries(manifest.files))assert.equal(hash(await readFile(join(root,'legal',file))),expected,'Legal file changed: '+file);
  for(const name of Object.keys(manifest.materials))await original(name);
  for(const file of ['LICENSE','THIRD_PARTY_NOTICES.md'])assert.equal(hash(await readFile(join(root,file))),manifest.files[file],'Legal root copy is stale: '+file);
  for(const item of manifest.embedded){
    for(const [file,expected] of Object.entries(item.bundleHashes))assert.equal(hash(await readFile(join(root,file))),expected,'Embedded dependency changed; review licenses: '+file);
  }
  const native=JSON.parse(await original('native-components.json'));
  const extra=JSON.parse(await original('native-extra.json'));
  const pdfBuild=extra.pdfBuild;
  assert.ok(pdfBuild?.artifactSHA256,'Missing PDF rebuild provenance');
  const artifact='third_party/pdfjs-dist/'+pdfBuild.version+'.tgz';
  assert.equal(hash(await readFile(join(root,artifact))),pdfBuild.artifactSHA256,'Rebuilt PDF archive changed');
  assert.deepEqual(JSON.parse(await readFile(join(root,'third_party/pdfjs-dist/provenance.json'),'utf8')),pdfBuild,'PDF provenance differs from reviewed notices');
  assert.equal(lock.packages['node_modules/pdfjs-dist'].integrity,pdfBuild.artifactIntegrity,'PDF archive lock does not match provenance');
  assert.deepEqual(native.errors,[],'Native notice collection is incomplete');
  for(const component of [...native.components,...extra.components]){
    assert.ok(component.files.length,'Native component lacks notices: '+component.component);
    for(const item of component.files)assert.equal(manifest.materials[item.file]?.sha256,item.sha256,'Native notice not tracked: '+item.file);
  }
  const review=JSON.parse(await original('native-review.json'));
  const evidence=JSON.parse(await original('native-evidence.json'));
  const expectedMaterials=new Set(['LICENSE','THIRD_PARTY_NOTICES.md','electron/LICENSE','electron/LICENSES.chromium.html','native-review.json','native-components.json','native-extra.json','native-evidence.json',...Object.values(manifest.packages).flatMap(item=>item.licenseFiles),...manifest.embedded.flatMap(item=>item.licenseFiles),...manifest.supplemental.map(item=>item.file),...review.sources.map(item=>item.file),...[...native.components,...extra.components].flatMap(item=>item.files.map(file=>file.file)),...evidence.files.map(item=>item.file)]);
  assert.deepEqual(Object.keys(manifest.materials).sort(),[...expectedMaterials].sort(),'Original legal material coverage changed');
  for(const item of [...manifest.supplemental,...review.sources,...evidence.files])assert.equal(manifest.materials[item.file]?.sha256,item.sha256,'Original legal source checksum differs: '+item.file);
  for(const record of records.values())if(record.name==='@napi-rs/canvas'){
    assert.ok(review.sources.some(item=>item.canvasVersion===record.version),'Canvas native notices need source review: '+record.version);
  }
  assert.equal(review.status,review.remaining.length?'incomplete':'complete','Native review status contradicts remaining items');
  const notices=await readFile(join(root,'THIRD_PARTY_NOTICES.md'),'utf8');
  assert.ok(notices.includes('This software is based in part on the work of the Independent JPEG Group.'),'Missing IJG attribution');
  assert.ok(notices.includes('This product uses the FreeType Project.'),'Missing FreeType attribution');
  console.log(`check:licenses ok (${records.size} locked packages; ${expectedMaterials.size} complete original materials; see legal/reference/native-review.json)`);
  return manifest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await checkLicenses();
