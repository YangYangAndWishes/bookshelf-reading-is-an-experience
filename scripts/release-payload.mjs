import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {toolkitFiles} from '../src/theme-maker-kit.mjs';
import {READER_FILES} from '../src/optional-reader.mjs';
import {auditDependencies} from './audit-dependencies.mjs';
import {checkLicenses,legalFiles} from './check-licenses.mjs';
import {editorRuntimeFiles} from './check-editor-source.mjs';
import {readLegalMaterial} from './legal-layout.mjs';
export const projectRoot=fileURLToPath(new URL('..',import.meta.url));
const asar=createRequire(import.meta.url)('@electron/asar');
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const portable=file=>file.replaceAll('\\','/').replace(/^\//,'');
export async function filesIn(directory){
  const files=[];
  async function visit(folder,prefix=''){
    for(const entry of await readdir(folder,{withFileTypes:true})){
      assert.ok(!entry.isSymbolicLink(),'Unexpected resource symlink: '+prefix+entry.name);
      if(entry.isDirectory())await visit(join(folder,entry.name),prefix+entry.name+'/');
      else files.push(prefix+entry.name);
    }
  }
  await visit(directory);return files.sort();
}
export function assertAppEntries(entries,required){
  for(const file of entries){
    assert.ok(['node_modules/','src/','renderer/','modules/bookshelf/','theme_maker/'].some(prefix=>file.startsWith(prefix))||['package.json','LICENSE','THIRD_PARTY_NOTICES.md'].includes(file),'Unexpected App file: '+file);
    if(file.startsWith('node_modules/'))continue;
    assert.ok(!/(^|\/)(theme-output|themes|spine|samples|excerpts|tests|scripts|release|\.upstream-git|\.npm-cache|\.smoke-[^/]*)(\/|$)/i.test(file),'Development/private data: '+file);
    assert.notEqual(file,'renderer/js/development-bridge.mjs','Development bridge is included');
  }
  for(const file of required)assert.ok(entries.includes(file),'Missing runtime file: '+file);
}
export async function auditPayload(resources,root=projectRoot,target={platform:process.platform,arch:process.arch}){
  const legalInventory=await checkLicenses(root);
  const archive=join(resources,'app.asar');
  const entries=asar.listPackage(archive).filter(file=>!asar.statFile(archive,file.replace(/^[\\/]/,'')).files).map(portable).sort();
  assert.ok(!entries.some(file=>file.startsWith('node_modules/pdfjs-dist/')&&file.endsWith('.mjs.map')),
    'Installer contains PDF.js debug source maps');
  const readerExpected=[...READER_FILES,'integration/source-manifest.json','integration/rendering-patch.mjs','renderer/pdf/entry.js'].map(file=>'modules/bookshelf/'+file).sort();
  const sourceExpected=['LICENSE','THIRD_PARTY_NOTICES.md',...(await filesIn(join(root,'src'))).map(file=>'src/'+file),...(await filesIn(join(root,'renderer'))).filter(file=>file!=='js/development-bridge.mjs').map(file=>'renderer/'+file)];
  const toolkit=(await toolkitFiles(join(root,'theme_maker'))).map(portable).sort();
  const toolSource=toolkit.filter(file=>file==='compatibility.json'||file==='tools/build-theme.mjs'||file==='tools/validate-theme.mjs'||file.startsWith('tools/lib/')).map(file=>'theme_maker/'+file);
  assertAppEntries(entries,['package.json',...sourceExpected,...readerExpected,...toolSource]);
  assert.deepEqual(entries.filter(file=>file!=='package.json'&&!file.startsWith('node_modules/')),[...sourceExpected,...readerExpected,...toolSource].sort(),'App runtime file set changed');
  for(const file of entries){
    if(file==='package.json'||file.startsWith('node_modules/'))continue;
    assert.equal(digest(asar.extractFile(archive,file.split('/').join(sep))),digest(await readFile(join(root,file))),'Packaged source mismatch: '+file);
  }
  const packageJson=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
  const packedPackage=JSON.parse(asar.extractFile(archive,'package.json'));
  for(const key of ['name','version','main','dependencies'])assert.deepEqual(packedPackage[key],packageJson[key],'Packaged metadata mismatch: '+key);
  const lock=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'));
  const inventory=await auditDependencies({archive,entries,lock,target});
  for(const [name,expected,source] of [['legal',await legalFiles(join(root,'legal')),'legal'],['theme_maker',toolkit,'theme_maker'],['bookspine-maker',await editorRuntimeFiles(join(root,'modules/bookspine-maker')),'modules/bookspine-maker']]){
    assert.deepEqual(await filesIn(join(resources,name)),expected,'Unexpected external resource files: '+name);
    for(const file of expected)assert.equal(digest(await readFile(join(resources,name,file))),digest(await readFile(join(root,source,file))),'External resource mismatch: '+name+'/'+file);
  }
  return {target,appFiles:entries.length,readerFiles:readerExpected.length,themeMakerFiles:toolkit.length,legalFiles:Object.keys(legalInventory.files).length+1,legalReview:JSON.parse(await readLegalMaterial(root,'native-review.json',legalInventory)).status,dependencies:inventory,packageLockSHA256:digest(await readFile(join(root,'package-lock.json')))};
}
