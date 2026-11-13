import assert from 'node:assert/strict';
import {auditPayload,digest,portable,filesIn} from './release-payload.mjs';
import {runPackagedSmoke} from './packaged-smoke.mjs';
import {readFile,stat,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,join,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root=resolve(fileURLToPath(new URL('..',import.meta.url))),require=createRequire(import.meta.url);
// Use the same checksum-pinned extractor as the locked builder. Recent builder
// releases no longer provide the old 7zip-bin package as a transitive dependency.
const sevenZip=await require('app-builder-lib/out/toolsets/7zip.js').getPath7za();
const output=resolve(root,process.argv[2]||'release');
const outputRelative=relative(root,output);
assert.ok(outputRelative&&!isAbsolute(outputRelative)&&outputRelative!=='..'&&!outputRelative.startsWith('..'+sep),'Release directory must be inside the project');
await writeFile(join(output,'packaging-audit.json'),JSON.stringify({passed:false,status:'running',startedAt:new Date().toISOString()},null,2)+'\n');
await Promise.all(['SHA256SUMS.txt','release-dependencies.json'].map(file=>rm(join(output,file),{force:true})));
try{
if(process.platform==='darwin'){await import('./audit-release-mac.mjs');process.exit(0);}
const unpacked=join(output,'win-unpacked');
const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const installer=join(output,`Bookshelf-Setup-${pkg.version}.exe`);
const ffmpeg=JSON.parse(await readFile(join(unpacked,'resources/legal/ffmpeg/source.json'),'utf8'));
assert.equal(digest(await readFile(join(unpacked,'ffmpeg.dll'))),ffmpeg.binarySHA256,'Shipped FFmpeg DLL differs from its corresponding source record');
function zip(args){
  const result=spawnSync(sevenZip,args,{encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
  assert.equal(result.status,0,result.stderr||result.stdout||result.error?.message);return result.stdout;
}
const payloadAudit=await auditPayload(join(unpacked,'resources'),root,{platform:'win32',arch:'x64'});
// Test and enumerate the actual installer payload without installing or touching
// Windows registry, shortcuts, existing installations or user AppData.
zip(['t','-bd','-bso0',installer]);
const listing=zip(['l','-slt','-sccUTF-8',installer]).split(/\r?\n----------\r?\n/)[1];
assert.ok(listing,'Installer payload listing missing');
const payload=listing.split(/\r?\n\r?\n/).map(block=>Object.fromEntries(block.split(/\r?\n/).filter(line=>line.includes(' = ')).map(line=>{const at=line.indexOf(' = ');return[line.slice(0,at),line.slice(at+3)]})));
const packedFiles=payload.filter(record=>record.Path&&record.Attributes?.startsWith('A'));
for(const record of payload.filter(record=>record.Path)){
  const file=record.Path.replaceAll('\\','/');
  assert.ok(!file.startsWith('/')&&!file.includes(':')&&!file.split('/').includes('..'),'Unsafe installer payload path');
}
assert.deepEqual(packedFiles.map(record=>portable(record.Path)).sort(),await filesIn(unpacked),'Installer payload differs from verified App folder');
for(const record of packedFiles)assert.equal(Number(record.Size),(await stat(join(unpacked,record.Path))).size);
const temporary=await mkdtemp(join(root,'.smoke-installer-audit-'));
let runtimeSmoke;
try{
  zip(['x','-y','-bd','-bso0','-sccUTF-8','-o'+temporary,installer]);
  const extracted=await filesIn(temporary);
  assert.deepEqual(extracted,await filesIn(unpacked),'Extracted installer file set differs');
  for(const file of extracted)assert.equal(digest(await readFile(join(temporary,file))),digest(await readFile(join(unpacked,file))),'Installer content mismatch: '+file);
  runtimeSmoke=await runPackagedSmoke(join(temporary,'Bookshelf.exe'));
}finally{
  const rel=relative(root,temporary);
  if(!isAbsolute(rel)&&/^\.smoke-installer-audit-[^\\/]+$/.test(rel))await rm(temporary,{recursive:true,force:true,maxRetries:10,retryDelay:250});
}
const info=await stat(installer);
payloadAudit.runtimeSmoke=runtimeSmoke;
payloadAudit.ffmpegSource={electronVersion:ffmpeg.electronVersion,revision:ffmpeg.ffmpegRevision,binarySHA256:ffmpeg.binarySHA256,archive:ffmpeg.sourceArchive,sourceSHA256:ffmpeg.sourceSHA256,offlineDelivery:true};
const report={passed:true,version:pkg.version,architecture:'Windows x64',installer:relative(root,installer),bytes:info.size,sha256:digest(await readFile(installer)),...payloadAudit,installerPayloadFiles:packedFiles.length,excluded:['theme_maker/theme-output','custom theme packages','user AppData','module development files and private data','root tests, samples, caches and production leftovers'],checks:['App allowlist','runtime source hashes','reader module allowlist','theme maker exact distribution manifest','no theme-output or user data','installer archive integrity','installer payload matches App folder','extracted App and tool resources match verified hashes']};
await writeFile(join(output,'release-dependencies.json'),JSON.stringify({packageLockSHA256:payloadAudit.packageLockSHA256,dependencies:payloadAudit.dependencies},null,2)+'\n');
await writeFile(join(output,'packaging-audit.json'),JSON.stringify(report,null,2)+'\n');
await writeFile(join(output,'SHA256SUMS.txt'),`${report.sha256}  Bookshelf-Setup-${pkg.version}.exe\n`);
console.log(JSON.stringify(report,null,2));
}catch(error){
  await writeFile(join(output,'packaging-audit.json'),JSON.stringify({passed:false,status:'failed',checkedAt:new Date().toISOString(),error:error.stack||error.message},null,2)+'\n');
  throw error;
}
