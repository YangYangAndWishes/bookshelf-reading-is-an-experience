// Export the finished source tree without relying on a partly staged Git index.
import assert from 'node:assert/strict';
import {readFile,readdir,lstat,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import AdmZip from 'adm-zip';
import {editorRuntimeFiles} from './check-editor-source.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const destination=resolve(root,process.argv[2]||'release/public-source');
const inside=relative(resolve(root,'release'),destination);
assert.ok(inside&&!isAbsolute(inside)&&inside!=='..'&&!inside.startsWith('..'+sep),'Choose a new directory inside release/');
const files=new Set();
const localPdfTests=new Set([
  'scripts/pdf-encoding-probe.mjs',
  'scripts/test-pdf-encoding-reader-ui.mjs',
]);
const blocked=/(?:^|\/)(?:node_modules|\.git|\.tools|\.npm-cache|__pycache__|evaluation|theme-output|推荐主题包|打包工具测试|\.e2e|\.smoke-[^/]*)(?:\/|$)|(?:\.log|\.pyc)$/;
async function add(file){
  assert.ok(!blocked.test(file),'Local-only content selected: '+file);
  const info=await lstat(join(root,file));
  assert.ok(info.isFile()&&!info.isSymbolicLink(),'Expected ordinary source file: '+file);
  assert.ok(info.size<100*1024*1024,'File exceeds GitHub normal Git file limit: '+file);
  files.add(file);
}
async function tree(folder){
  for(const entry of await readdir(join(root,folder),{withFileTypes:true})){
    const file=folder+'/'+entry.name;
    if(blocked.test(file)||localPdfTests.has(file))continue;
    assert.ok(!entry.isSymbolicLink(),'Source export rejects links: '+file);
    if(entry.isDirectory())await tree(file);else await add(file);
  }
}
for(const file of ['.gitattributes','.gitignore','LICENSE','THIRD_PARTY_NOTICES.md','README.md','package.json','package-lock.json'])await add(file);
for(const folder of ['.github','build','docs','src','renderer','scripts','legal','samples'])await tree(folder);
for(const file of ['使用说明.md','主题制作与导入规范.md','技能依赖说明.md','compatibility.json','distribution.json','package.json','package-lock.json'])await add('theme_maker/'+file);
for(const folder of ['skills','templates','tools'])await tree('theme_maker/'+folder);
for(const file of await editorRuntimeFiles())await add('modules/bookspine-maker/'+file);
await tree('third_party/pdfjs-dist');
const editor=JSON.parse(await readFile(join(root,'modules/bookspine-maker/source-provenance.json')));
assert.equal(editor.source.directory,'modules/bookspine-maker');
for(const file of Object.keys(editor.source.files)){
  assert.ok(!isAbsolute(file)&&!file.split(/[\\/]/).includes('..'),'Invalid editor source path');
  await add(editor.source.directory+'/'+file);
}
const reader=JSON.parse(await readFile(join(root,'modules/bookshelf/integration/source-manifest.json')));
for(const file of [...Object.keys(reader),'README.md','LICENSE','package.json'])await add('modules/bookshelf/'+file);
await tree('modules/bookshelf/integration');

// Exclusive creation avoids overwriting a source tree someone is editing.
await mkdir(dirname(destination),{recursive:true});
await mkdir(destination);
const source=join(destination,'source');await mkdir(source);
const manifest={schemaVersion:1,version:JSON.parse(await readFile(join(root,'package.json'))).version,createdAt:new Date().toISOString(),files:{}};
const zip=new AdmZip();
for(const file of [...files].sort()){
  const target=join(source,file);await mkdir(dirname(target),{recursive:true});
  await copyFile(join(root,file),target);
  const bytes=await readFile(target);
  manifest.files[file]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  zip.addFile(file,bytes);
}
const archive=`Bookshelf-Source-${manifest.version}.zip`;
await zip.writeZipPromise(join(destination,archive));
const bytes=await readFile(join(destination,archive));
manifest.archive={file:archive,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
await writeFile(join(destination,'source-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(destination,'SHA256SUMS-source.txt'),`${manifest.archive.sha256}  ${archive}\n`);
console.log(JSON.stringify({directory:destination,sourceFiles:files.size,archive:manifest.archive},null,2));
