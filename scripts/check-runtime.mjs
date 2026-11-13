import assert from 'node:assert/strict';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const RELEASES_URL='https://releases.electronjs.org/releases.json';
const MAX_CACHE_AGE=30*24*60*60*1000;
const project=fileURLToPath(new URL('..',import.meta.url));
const snapshotFile=new URL('./electron-support.json',import.meta.url);
const stable=version=>typeof version==='string'&&/^\d+\.\d+\.\d+$/.test(version);
const parts=version=>version.split('.').map(Number);
const compare=(a,b)=>{const left=parts(a),right=parts(b);for(let i=0;i<3;i++)if(left[i]!==right[i])return right[i]-left[i];return 0;};

export function supportSnapshot(releases,now=Date.now(),approvedVersion) {
  assert.ok(Array.isArray(releases),'Electron 发布列表格式无效');
  const latest=new Map();
  for(const release of releases.filter(record=>stable(record?.version)).sort((a,b)=>compare(a.version,b.version))) {
    const date=Date.parse(release.date),major=parts(release.version)[0];
    if(!Number.isFinite(date)||date>now||latest.has(major))continue;
    assert.ok(typeof release.chrome==='string'&&stable(release.node),'Electron 组件版本信息缺失');
    latest.set(major,{major,latest:release.version,date:release.date,chrome:release.chrome,node:release.node});
    if(latest.size===3)break;
  }
  assert.equal(latest.size,3,'无法确定三个受支持的 Electron 稳定分支');
  const approved=releases.find(record=>record.version===approvedVersion&&Number.isFinite(Date.parse(record.date))&&Date.parse(record.date)<=now);
  return {schemaVersion:1,source:RELEASES_URL,verifiedAt:new Date(now).toISOString(),expiresAt:new Date(now+MAX_CACHE_AGE).toISOString(),supportedReleases:[...latest.values()],
    ...(approved?{approvedRelease:{version:approved.version,date:approved.date,chrome:approved.chrome,node:approved.node}}:{})};
}

export function validateRuntime(versions,snapshot,now=Date.now(),policy) {
  assert.equal(snapshot.schemaVersion,1,'Electron 支持清单版本无效');
  assert.equal(snapshot.source,RELEASES_URL,'Electron 支持清单必须来自官方发布列表');
  const checked=Date.parse(snapshot.verifiedAt),expiry=Date.parse(snapshot.expiresAt);
  assert.ok(Number.isFinite(checked)&&checked<=now+5*60*1000,'Electron 支持清单时间无效');
  assert.ok(Number.isFinite(expiry)&&expiry>now&&expiry<=checked+MAX_CACHE_AGE,'Electron 支持清单已过期，请运行 npm run check:runtime -- --refresh');
  assert.ok(Array.isArray(snapshot.supportedReleases)&&snapshot.supportedReleases.length===3,'Electron 支持分支清单无效');
  assert.equal(new Set(snapshot.supportedReleases.map(record=>record.major)).size,3,'Electron 支持分支重复');
  assert.ok(stable(versions.declared),'Electron 必须锁定到明确的稳定版本');
  assert.equal(versions.locked,versions.declared,'package-lock 与 Electron 声明版本不一致');
  assert.equal(versions.installed,versions.locked,'已安装的 Electron 与锁文件不一致');
  assert.equal(versions.binaryVersion,versions.locked,'实际 Electron 可执行文件与锁文件不一致');
  if(versions.targetVersion!==undefined)assert.equal(versions.targetVersion,versions.locked,'打包目标覆盖了已验证的 Electron 版本');
  const branch=snapshot.supportedReleases.find(record=>record.major===parts(versions.locked)[0]);
  assert.ok(branch,`Electron ${versions.locked} 已不在官方支持的三个稳定分支内`);
  let release=branch;
  if(policy){
    assert.equal(policy.schemaVersion,1,'Electron 项目版本策略无效');
    assert.equal(policy.mode,'approved-version','Electron 项目版本策略模式无效');
    assert.ok(stable(policy.version),'Electron 项目批准版本必须是明确的稳定版');
    assert.equal(versions.locked,policy.version,'Electron 与项目批准的发行版本不一致');
    release=snapshot.approvedRelease;
    assert.equal(release?.version,policy.version,'官方清单缺少项目批准版本，请刷新运行时清单');
    assert.ok(typeof release.chrome==='string'&&stable(release.node),'批准版本的官方组件信息缺失');
  }else assert.equal(versions.locked,branch.latest,`请更新当前分支到 Electron ${branch.latest}`);
  return {passed:true,electron:versions.locked,chrome:release.chrome,node:release.node,supportedMajors:snapshot.supportedReleases.map(record=>record.major),verifiedAt:snapshot.verifiedAt,source:snapshot.source,
    policy:policy?'approved-version':'latest-patch',latestAvailable:branch.latest,updateAvailable:versions.locked!==branch.latest};
}

async function onlineSnapshot(policy) {
  const response=await fetch(RELEASES_URL,{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error(`Electron 官方发布列表读取失败：HTTP ${response.status}`);
  return supportSnapshot(await response.json(),Date.now(),policy?.version);
}

export async function checkRuntime({online=false,refresh=false,targetVersion}={}) {
  const [pkg,lock]=await Promise.all(['package.json','package-lock.json'].map(async file=>JSON.parse(await readFile(join(project,file),'utf8'))));
  const policy=JSON.parse(await readFile(new URL('./runtime-policy.json',import.meta.url),'utf8'));
  const snapshot=online||refresh?await onlineSnapshot(policy):JSON.parse(await readFile(snapshotFile,'utf8'));
  if(process.env.ELECTRON_OVERRIDE_DIST_PATH)throw Error('发布检查不能覆盖 Electron 可执行运行时路径');
  const require=createRequire(import.meta.url),installed=require('electron/package.json');
  const runtimeRoot=dirname(require.resolve('electron/package.json'));
  const relativeExecutable=(await readFile(join(runtimeRoot,'path.txt'),'utf8')).trim();
  const executable=join(runtimeRoot,'dist',relativeExecutable);
  assert.ok((await stat(executable)).isFile(),'Electron 可执行文件未安装；请运行 npm run install:runtime');
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const probe=spawnSync(executable,['--version'],{env,windowsHide:true,encoding:'utf8',timeout:15000});
  assert.equal(probe.status,0,probe.error?.message||probe.stderr||'Electron 可执行文件版本检查失败');
  const binaryVersion=/^v?(\d+\.\d+\.\d+)$/m.exec(probe.stdout.trim())?.[1];
  const result=validateRuntime({declared:pkg.devDependencies.electron,locked:lock.packages?.['node_modules/electron']?.version,installed:installed.version,binaryVersion,targetVersion},snapshot,Date.now(),policy);
  if(refresh)await writeFile(snapshotFile,JSON.stringify(snapshot,null,2)+'\n');
  return {...result,mode:online||refresh?'official-live':'cached'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await checkRuntime({online:process.argv.includes('--online'),refresh:process.argv.includes('--refresh')}))); }
  catch(error) { console.error(error.message);process.exitCode=1; }
}
