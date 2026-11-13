import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {toolkitFiles} from '../src/theme-maker-kit.mjs';
import {THEME_RESOURCE_POLICY} from '../renderer/js/theme-resource-limits.mjs';

export async function checkThemeMaker(){
  const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
  const json=async file=>JSON.parse(await readFile(join(root,file),'utf8'));
  const pkg=await json('package.json'),compat=await json('theme_maker/compatibility.json');
  const manifest=await json('theme_maker/distribution.json');
  assert.equal(compat.commandApiVersion,1);assert.equal(compat.themeFormatVersion,1);assert.equal(compat.authoringVersion,2);
  assert.equal(compat.application.name,pkg.name);assert.equal(compat.application.version,pkg.version);
  assert.deepEqual(compat.resourcePolicy,THEME_RESOURCE_POLICY,'Toolkit resource budgets differ from the App');
  for(const entry of compat.runtime.files){
    const file=resolve(root,entry.path),rel=relative(root,file);
    assert.ok(rel&&!isAbsolute(rel)&&!rel.startsWith('..'),'Invalid runtime path');
    assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),entry.sha256,'Theme runtime changed; sync toolkit compatibility: '+entry.path);
  }
  const resource=pkg.build.extraResources.find(entry=>entry.to==='theme_maker');
  assert.ok(resource,'Toolkit must be bundled as ordinary external resources');
  assert.deepEqual(resource.filter,manifest.entries.map(entry=>entry.endsWith('/')?entry+'**/*':entry),'Builder and export file lists must match');
  const files=await toolkitFiles(join(root,'theme_maker'));
  for(const file of files)assert.ok(!/(^|[\\/])(theme-output|node_modules|runtime|tests|__pycache__)([\\/]|$)/.test(file),'Unexpected distribution file: '+file);
  for(const file of ['compatibility.json','tools/build-theme.mjs','tools/validate-theme.mjs','tools/lib/**/*'])assert.ok(pkg.build.files.includes('theme_maker/'+file),'Missing App command engine: '+file);
  let bytes=0;for(const file of files)bytes+=(await stat(join(root,'theme_maker',file))).size;
  return {passed:true,files:files.length,bytes,commandApiVersion:compat.commandApiVersion};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(JSON.stringify(await checkThemeMaker()))}catch(error){console.error(error.message);process.exitCode=1}
}
