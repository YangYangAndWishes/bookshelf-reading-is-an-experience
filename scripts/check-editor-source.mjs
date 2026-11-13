import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const editorRoot=fileURLToPath(new URL('../modules/bookspine-maker/',import.meta.url));
const projectRoot=fileURLToPath(new URL('..',import.meta.url));
export const editorDigest=(bytes,file)=>createHash('sha256').update(/(?:\.(?:[cm]?[jt]sx?|css|html|json|md|txt|svg|ya?ml)|(?:^|\/)\.gitignore)$/.test(file)?bytes.toString('utf8').replaceAll('\r\n','\n'):bytes).digest('hex');
export async function editorFiles(root=editorRoot,{runtime=false}={}) {
  const files=[];
  async function visit(folder,prefix='') {
    for(const entry of await readdir(folder,{withFileTypes:true})){
      const file=prefix+entry.name;assert.ok(!entry.isSymbolicLink(),'Editor distribution cannot contain links');
      if(runtime&&!prefix&&entry.name!=='out'&&!['LICENSE','README.md','package.json'].includes(entry.name))continue;
      if(entry.isDirectory())await visit(join(folder,entry.name),file+'/');
      else if(file!=='source-provenance.json')files.push(file);
    }
  }
  await visit(root);return files.sort();
}
export async function editorRuntimeFiles(root=editorRoot){return [...await editorFiles(root,{runtime:true}),'source-provenance.json'].sort();}
export async function checkEditorSource(root=editorRoot,{rebuild=false}={}) {
  const manifest=JSON.parse(await readFile(join(root,'source-provenance.json'),'utf8'));
  assert.equal(manifest.schemaVersion,1);assert.equal(manifest.hashConvention,'sha256; text CRLF normalized to LF');
  assert.deepEqual(await editorFiles(root,{runtime:!!manifest.source}),Object.keys(manifest.files).sort(),'Editor distribution file list changed; review its provenance');
  for(const [file,hash] of Object.entries(manifest.files))assert.equal(editorDigest(await readFile(join(root,file)),file),hash,'Editor local patch changed without provenance review: '+file);
  if(manifest.source){
    assert.equal(manifest.source.directory,'modules/bookspine-maker');
    const sourceRoot=join(projectRoot,manifest.source.directory);
    for(const [file,expected] of Object.entries(manifest.source.files)){
      const target=resolve(sourceRoot,file),rel=relative(sourceRoot,target);
      assert.ok(rel&&!isAbsolute(rel)&&!rel.startsWith('..'),'Invalid editor source path');
      assert.equal(editorDigest(await readFile(target),file),expected,'Editor development source changed: '+file);
    }
    if(rebuild){
      const temporary=await mkdtemp(join(projectRoot,'.smoke-editor-rebuild-'));
      try{
        await promisify(execFile)(process.execPath,[join(sourceRoot,'tools/build.mjs'),temporary],{cwd:sourceRoot,windowsHide:true,timeout:60000});
        const files=await editorFiles(temporary);
        assert.deepEqual(files,Object.keys(manifest.files).filter(file=>file.startsWith('out/')).map(file=>file.slice(4)).sort(),'Editor rebuilt file set differs');
        for(const file of files)assert.equal(editorDigest(await readFile(join(temporary,file)),file),manifest.files['out/'+file],'Editor rebuild differs: '+file);
        console.log('check:editor-source rebuild matches all distributed runtime files');
      }finally{
        const rel=relative(projectRoot,temporary);
        assert.ok(!isAbsolute(rel)&&/^\.smoke-editor-rebuild-[^\\/]+$/.test(rel));
        await rm(temporary,{recursive:true,force:true,maxRetries:3});
      }
    }
  }
  console.log(`check:editor-source ok (${Object.keys(manifest.files).length} files)`);return manifest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await checkEditorSource(editorRoot,{rebuild:process.argv.includes('--rebuild')});
