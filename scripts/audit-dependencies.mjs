import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {sep} from 'node:path';
import {productionClosure,resolveDependency,runtimeFile} from './dependency-closure.mjs';
const asar=createRequire(import.meta.url)('@electron/asar');
const manifestURL=new URL('./dependency-runtime-manifest.json',import.meta.url);
export async function auditDependencies({archive,entries,lock,target,manifest}){
  manifest??=JSON.parse(await readFile(manifestURL,'utf8'));
  assert.equal(manifest.schemaVersion,1);
  const closure=productionClosure(lock,target),expected=new Map(closure.map(record=>[record.location,record]));
  const present=new Set(entries),inventory=[],visited=new Set();
  const native=file=>file.split('/').join(sep);
  const visit=(expectedLocation,parent)=>{
    const record=expected.get(expectedLocation);assert.ok(record,'Dependency outside target closure');
    const location=resolveDependency(parent,record.name,path=>present.has(path+'/package.json'));
    assert.ok(location,'Missing production dependency: '+record.name+' from '+parent);
    const id=record.name+'@'+record.version,reference=manifest.packages[id];assert.ok(reference,'Dependency manifest needs review: '+id);
    assert.equal(reference.integrity,record.integrity,'Dependency lock integrity changed: '+id);
    const metadata=JSON.parse(asar.extractFile(archive,native(location+'/package.json')));
    for(const key of ['name','version','main','module','type','exports'])assert.deepEqual(metadata[key],reference.metadata[key],'Packaged dependency metadata changed: '+id+'/'+key);
    if(visited.has(location))return;
    visited.add(location);
    for(const [file,details] of Object.entries(reference.files)){
      const path=location+'/'+file;assert.ok(present.has(path),'Missing dependency runtime file: '+path);
      const bytes=asar.extractFile(archive,native(path)); // Reads app.asar.unpacked for native entries too.
      assert.equal(bytes.length,details.bytes,'Dependency size mismatch: '+path);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),details.sha256,'Dependency content mismatch: '+path);
      if(file.endsWith('.node'))assert.equal(asar.statFile(archive,native(path)).unpacked,true,'Native module must be unpacked: '+path);
    }
    for(const file of entries.filter(file=>file.startsWith(location+'/'))){
      const name=file.slice(location.length+1);
      if(name.startsWith('node_modules/')||name==='package.json'||!runtimeFile(name))continue;
      assert.ok(reference.files[name],'Unexpected dependency runtime file: '+file);
    }
    inventory.push({path:location+'/package.json',name:record.name,version:record.version,lockPath:expectedLocation,integrity:record.integrity,runtimeFiles:Object.keys(reference.files).length});
    for(const name of Object.keys({...record.dependencies,...record.optionalDependencies})){
      const child=resolveDependency(expectedLocation,name,path=>!!lock.packages[path]);
      if(expected.has(child))visit(child,location);
    }
  };
  for(const name of Object.keys(lock.packages[''].dependencies))visit(resolveDependency('',name,path=>!!lock.packages[path]),'');
  for(const file of entries.filter(file=>/^node_modules\/(?:(?:@[^/]+\/)?[^/]+\/node_modules\/)*(?:@[^/]+\/)?[^/]+\/package\.json$/.test(file)))assert.ok(visited.has(file.slice(0,-13)),'Dependency outside selected production closure: '+file);
  return inventory;
}
