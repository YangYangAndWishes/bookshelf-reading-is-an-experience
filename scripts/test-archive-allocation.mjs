import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import AdmZip from 'adm-zip';
import {getEpubData} from '../src/services/epub.mjs';
import {getEpubData as readerEpub} from '../modules/bookshelf/src/services/epub.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
for(const [name,parse] of [['host',getEpubData],['reader',readerEpub]]){
  for(const method of [0,8])test(`${name} EPUB does not preallocate an untrusted ZIP header size (method ${method})`,async()=>{
    const folder=await mkdtemp(join(root,'.smoke-zip-safety-'));
    const original=Buffer.alloc,attempts=[];
    try{
      const zip=new AdmZip();zip.addFile('META-INF/container.xml',Buffer.from('<container/>'));
      zip.getEntry('META-INF/container.xml').header.method=method;
      const bytes=zip.toBuffer(),central=bytes.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));
      assert.ok(central>=0);assert.equal(bytes.readUInt16LE(central+10),method);
      bytes.writeUInt32LE(1024*1024*1024,central+24);
      const file=join(folder,'header.epub');await writeFile(file,bytes);
      // Guard before allocation; a regression cannot allocate a gigabyte in CI.
      Buffer.alloc=function(size,...args){
        if(size>1024*1024){attempts.push(size);throw Error('AUDIT_BLOCKED_LARGE_ALLOCATION');}
        return original.call(Buffer,size,...args);
      };
      try{parse(file,{summary:true});}catch(error){assert.notEqual(error.message,'AUDIT_BLOCKED_LARGE_ALLOCATION');}
      assert.deepEqual(attempts,[],'Malformed metadata must not cause eager output allocation');
    }finally{
      Buffer.alloc=original;
      assert.equal(dirname(resolve(folder)),root);
      await rm(folder,{recursive:true,force:true});
    }
  });
}

test('valid ZIP data remains byte-exact without a new application size budget',()=>{
  const input=Buffer.alloc(2*1024*1024,0x5a),zip=new AdmZip();zip.addFile('original.bin',input);
  assert.deepEqual(new AdmZip(zip.toBuffer()).readFile('original.bin'),input);
});
