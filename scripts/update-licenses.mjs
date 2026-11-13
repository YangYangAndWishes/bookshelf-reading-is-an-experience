// Explicit maintenance only. Audit/build commands never refresh license baselines.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,rm,readdir,rmdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {gunzipSync} from 'node:zlib';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {productionClosure} from './dependency-closure.mjs';
import {organizeLegalMaterials,legalPath} from './legal-layout.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const tar=createRequire(import.meta.url)('tar-stream');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const lock=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'));
const targets=[{platform:'win32',arch:'x64'},{platform:'darwin',arch:'x64'},{platform:'darwin',arch:'arm64'}];
const records=new Map(targets.flatMap(target=>productionClosure(lock,target)).map(r=>[r.name+'@'+r.version,r]));
const packages={},files={},inputs=new Map();
const npmSupplemental=JSON.parse(await readFile(join(root,'scripts/license-inputs/npm-supplemental.json'),'utf8'));
const previous=JSON.parse(await readFile(join(root,'legal/manifest.json'),'utf8').catch(()=>'{"files":{}}'));
async function save(file,bytes){legalPath(file);inputs.set(file,Buffer.from(bytes));}
for(const [id,r] of records){
  const bytes=await readFile(join(root,'.tools/dependency-archives',hash(r.integrity)+'.tgz'));
  const [algorithm,expected]=r.integrity.split('-');
  assert.ok(['sha512','sha256'].includes(algorithm));
  assert.equal(createHash(algorithm).update(bytes).digest('base64'),expected,'Archive integrity: '+id);
  const entries=[],extract=tar.extract();
  const done=new Promise((yes,no)=>{extract.on('finish',yes);extract.on('error',no);});
  extract.on('entry',(header,stream,next)=>{
    const chunks=[];stream.on('data',chunk=>chunks.push(chunk));stream.on('end',()=>{
      if(header.type==='file'&&header.name.startsWith('package/')&&!header.name.split('/').includes('..')){
        const file=header.name.slice(8);
        if(/(^|\/)(?:licen[cs]e|notice|copying|copyright|authors)(?:[._-].*)?$/i.test(file))entries.push([file,Buffer.concat(chunks)]);
      }
      next();
    });stream.resume();
  });extract.end(gunzipSync(bytes));await done;
  const licenseFiles=[];
  for(const [name,value] of entries){const file='npm/'+id.replaceAll('/','__')+'/'+name;await save(file,value);licenseFiles.push(file);}
  packages[id]={name:r.name,version:r.version,license:r.license,integrity:r.integrity,resolved:r.resolved,licenseFiles};
}
for(const [id,p] of Object.entries(packages)){
  if(!p.licenseFiles.length){
    const notice=npmSupplemental.find(item=>item.package===id);
    if(notice){
      assert.equal(notice.archiveIntegrity,p.integrity,'Supplemental npm notice version differs: '+id);
      assert.equal(notice.license,p.license,'Supplemental npm license differs: '+id);
      p.licenseFiles=[notice.file];p.note=notice.basis;continue;
    }
    assert.ok(p.name.startsWith('@napi-rs/canvas-'),'No license file: '+id);
    p.licenseFiles=packages['@napi-rs/canvas@'+p.version].licenseFiles;
    p.note='Native package declares MIT; wrapper license retained. This does not establish complete coverage of statically linked dependencies. See native-review.json.';
  }
}
// Embedded React packages: preserve published notices independently of the editor's build tree.
const embedded=JSON.parse(await readFile(join(root,'scripts/license-inputs/embedded.json'),'utf8'));
for(const item of embedded){for(const file of item.licenseFiles)await save(file,await readFile(join(root,'scripts/license-inputs',file)));}
const supplemental=[...JSON.parse(await readFile(join(root,'scripts/license-inputs/supplemental.json'),'utf8')),...npmSupplemental];
for(const item of supplemental){const bytes=await readFile(join(root,'scripts/license-inputs',item.file));assert.equal(hash(bytes),item.sha256);await save(item.file,bytes);}
const nativeReview=await readFile(join(root,'scripts/license-inputs/native-review.json'));
await save('native-review.json',nativeReview);
for(const item of JSON.parse(nativeReview).sources){const bytes=await readFile(join(root,'scripts/license-inputs',item.file));assert.equal(hash(bytes),item.sha256);await save(item.file,bytes);}
const nativeComponents=JSON.parse(await readFile(join(root,'scripts/license-inputs/native-components.json'),'utf8'));
const nativeExtra=JSON.parse(await readFile(join(root,'scripts/license-inputs/native-extra.json'),'utf8'));
assert.deepEqual(nativeComponents.errors,[],'Native notice retrieval has unresolved errors');
for(const component of [...nativeComponents.components,...nativeExtra.components]){
  assert.ok(component.files.length,'No notices for native component: '+component.component);
  for(const item of component.files){const bytes=await readFile(join(root,'scripts/license-inputs',item.file));assert.equal(hash(bytes),item.sha256);await save(item.file,bytes);}
}
for(const name of ['native-components.json','native-extra.json'])await save(name,await readFile(join(root,'scripts/license-inputs',name)));
const nativeEvidence=JSON.parse(await readFile(join(root,'scripts/license-inputs/native-evidence.json'),'utf8'));
for(const item of nativeEvidence.files){const bytes=await readFile(join(root,'scripts/license-inputs',item.file));assert.equal(hash(bytes),item.sha256);await save(item.file,bytes);}
await save('native-evidence.json',await readFile(join(root,'scripts/license-inputs/native-evidence.json')));
const electronVersion=lock.packages['node_modules/electron'].version;
assert.equal((await readFile(join(root,'node_modules/electron/dist/version'),'utf8')).trim(),electronVersion,'Installed Electron differs from lock');
await save('electron/LICENSE',await readFile(join(root,'node_modules/electron/dist/LICENSE')));
await save('electron/LICENSES.chromium.html',await readFile(join(root,'node_modules/electron/dist/LICENSES.chromium.html')));
await save('LICENSE',await readFile(join(root,'LICENSE')));
await save('THIRD_PARTY_NOTICES.md',await readFile(join(root,'THIRD_PARTY_NOTICES.md')));
const {physical,materials}=organizeLegalMaterials(inputs);
for(const [file,bytes] of physical){await mkdir(join(root,'legal',file,'..'),{recursive:true});await writeFile(join(root,'legal',file),bytes);files[file]=hash(bytes);}
const manifest={schemaVersion:2,source:'Complete original materials grouped by component family; byte-identical texts share a section. Production archives and official runtime notices retain their original checksums and source mappings.',targets,packages,embedded,supplemental,electronVersion,materials,files};
await writeFile(join(root,'legal/manifest.json'),JSON.stringify(manifest,null,2)+'\n');
// Remove only formerly managed materials that are no longer in the inventory.
for(const file of Object.keys(previous.files))if(!files[file]){
  assert.ok(!file.includes('..')&&!file.includes('\\')&&!file.startsWith('/')&&!file.includes(':'));
  await rm(join(root,'legal',file),{force:true});
}
async function removeEmptyDirectories(folder){for(const entry of await readdir(folder,{withFileTypes:true})){assert.ok(!entry.isSymbolicLink());if(entry.isDirectory()){const child=join(folder,entry.name);await removeEmptyDirectories(child);if(!(await readdir(child)).length)await rmdir(child);}}}
await removeEmptyDirectories(join(root,'legal'));
console.log(`Updated legal inventory: ${records.size} locked package versions; ${inputs.size} original materials in ${Object.keys(files).length+1} organized files.`);
