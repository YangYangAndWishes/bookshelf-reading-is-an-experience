// Verify actual ZIP and read-only mounted DMG against the audited .app bundle.
import assert from 'node:assert/strict';
import {readFile,readdir,readlink,lstat,mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute,sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditPayload,projectRoot,digest,filesIn} from './release-payload.mjs';
import {runPackagedSmoke} from './packaged-smoke.mjs';
const output=resolve(projectRoot,process.argv[2]||'release');
const outputRelative=relative(projectRoot,output);
assert.ok(outputRelative&&!isAbsolute(outputRelative)&&outputRelative!=='..'&&!outputRelative.startsWith('..'+sep));
const pkg=JSON.parse(await readFile(join(projectRoot,'package.json'),'utf8'));
function run(command,args){const result=spawnSync(command,args,{encoding:'utf8',maxBuffer:32*1024*1024});assert.equal(result.status,0,result.stderr||result.stdout||result.error?.message);return result.stdout;}
async function tree(root){
  const result={};
  async function visit(folder,prefix=''){
    for(const name of (await readdir(folder)).sort()){
      const file=join(folder,name),key=prefix+name,info=await lstat(file);
      if(info.isSymbolicLink()){
        const target=await readlink(file),rel=relative(root,resolve(folder,target));
        assert.ok(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep),'Bundle link leaves application: '+key);
        result[key]={link:target};
      }else if(info.isDirectory())await visit(file,key+'/');
      else result[key]={sha256:digest(await readFile(file)),executable:!!(info.mode&0o111)};
    }
  }
  await visit(root);return result;
}
const reports=[],inventory=[],sums=[];
const archIndex=process.argv.indexOf('--arch'),selected=archIndex>=0?process.argv[archIndex+1]:null;
if(selected)assert.ok(['x64','arm64'].includes(selected),'Invalid Mac architecture');
for(const [arch,directory] of [['x64','mac'],['arm64','mac-arm64']].filter(([arch])=>!selected||selected===arch)){
  const name=pkg.build.productName+'.app',bundle=join(output,directory,name);
  const payload=await auditPayload(join(bundle,'Contents/Resources'),projectRoot,{platform:'darwin',arch});
  const notices=join(bundle,'Contents/Resources/legal-macos');
  const originals=join(projectRoot,'build/mac-legal');
  assert.deepEqual(await filesIn(notices),await filesIn(originals));
  for(const file of await filesIn(originals)){
    assert.equal(digest(await readFile(join(notices,file))),digest(await readFile(join(originals,file))),file);
  }
  const record=JSON.parse(await readFile(join(notices,'source.json'),'utf8'));
  const ffmpeg=JSON.parse(await readFile(join(bundle,'Contents/Resources/legal/ffmpeg/source.json'),'utf8'));
  assert.equal(record.electronVersion,ffmpeg.electronVersion);
  assert.equal(record.ffmpegRevision,ffmpeg.ffmpegRevision);
  assert.equal(record.ffmpegSourceSHA256,ffmpeg.sourceSHA256);
  assert.equal(digest(await readFile(join(notices,'LICENSES.chromium.html'))),record.chromiumNoticesSHA256);
  const ffmpegHash=digest(await readFile(join(bundle,record.libraryPath)));
  assert.equal(ffmpegHash,record.architectures[arch].ffmpegSHA256,'Packaged Mac FFmpeg differs from reviewed upstream library');
  const expected=await tree(bundle);
  const work=await mkdtemp(join(projectRoot,'.smoke-mac-audit-'));
  let mounted=false;
  try{
    const zip=join(output,`Bookshelf-${pkg.version}-${arch}.zip`),dmg=join(output,`Bookshelf-${pkg.version}-${arch}.dmg`);
    // Reject traversal before extraction; Apple framework relative symlinks are checked by tree().
    const listing=run('/usr/bin/unzip',['-Z1',zip]).trim().split('\n');
    for(const file of listing)assert.ok(file.startsWith(name+'/')&&!file.split('/').includes('..')&&!file.includes('\\'),'Unexpected ZIP path: '+file);
    const extract=join(work,'zip');await mkdir(extract);
    run('/usr/bin/ditto',['-x','-k',zip,extract]);
    assert.deepEqual(await tree(join(extract,name)),expected,'ZIP application differs from verified bundle');
    const runtimeSmoke=await runPackagedSmoke(join(extract,name,'Contents/MacOS',pkg.build.productName));
    const mount=join(work,'dmg');await mkdir(mount);
    run('/usr/bin/hdiutil',['attach','-readonly','-nobrowse','-mountpoint',mount,dmg]);mounted=true;
    assert.deepEqual(await tree(join(mount,name)),expected,'DMG application differs from verified bundle');
    run('/usr/bin/hdiutil',['detach',mount]);mounted=false;
    for(const file of [zip,dmg])sums.push(`${digest(await readFile(file))}  ${relative(output,file)}`);
    inventory.push({architecture:arch,packageLockSHA256:payload.packageLockSHA256,dependencies:payload.dependencies,ffmpegSHA256:ffmpegHash});
    reports.push({architecture:arch,passed:true,...payload,runtimeSmoke,bundleFiles:Object.keys(expected).length,checks:['App exact runtime set and hashes','external resources','target production dependency closure and file hashes','actual ZIP application bytes','actual read-only DMG application bytes','actual extracted application startup and format/image calls'],signing:'deferred by owner'});
  }finally{
    if(mounted){run('/usr/bin/hdiutil',['detach',join(work,'dmg')]);mounted=false;}
    const rel=relative(projectRoot,work);
    if(!isAbsolute(rel)&&/^\.smoke-mac-audit-[^/\\]+$/.test(rel))await rm(work,{recursive:true,force:true});
  }
}
await writeFile(join(output,'packaging-audit.json'),JSON.stringify({passed:true,version:pkg.version,reports},null,2)+'\n');
await writeFile(join(output,'release-dependencies.json'),JSON.stringify(inventory,null,2)+'\n');
await writeFile(join(output,'SHA256SUMS.txt'),sums.join('\n')+'\n');
await writeFile(join(output,'SHA256SUMS-dmg.txt'),sums.filter(line=>line.endsWith('.dmg')).join('\n')+'\n');
console.log('macOS release audit passed ('+(selected||'x64 and arm64')+', ZIP and DMG)');
