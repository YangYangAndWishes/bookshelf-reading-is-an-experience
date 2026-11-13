// Native validation of an export made after the committed-decision crash.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {ThemeStore} from '../src/themes.mjs';
import {recoverLibraryTransaction} from '../src/library-transaction.mjs';
const project=fileURLToPath(new URL('..',import.meta.url)),root=await mkdtemp(join(project,'.smoke-transaction-theme-'));
try {
  const store=new ThemeStore(join(root,'themes')),canvas=createCanvas(2,2);canvas.getContext('2d').fillRect(0,0,2,2);
  const theme=await store.save({name:'Native crash export',spines:{B01:{image:canvas.toDataURL()}}},true);
  const old=(await store.read(theme.id)).spines.B01.asset;
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/theme-update-crash.mjs',import.meta.url)),root,theme.id,'committed'],{encoding:'utf8',timeout:30000,windowsHide:true});
  assert.equal(child.status,94,child.stderr);
  assert.equal(JSON.parse(await readFile(join(root,'.bookshelf-transaction','manifest.json'),'utf8')).state,'committed');
  await recoverLibraryTransaction(root);
  const fresh=new ThemeStore(join(root,'themes')),current=(await fresh.read(theme.id)).spines.B01.asset;
  assert.notEqual(current,old);assert.deepEqual((await readdir(join(root,'themes',theme.id))).filter(f=>f.endsWith('.png')),[current]);
  const zip=join(root,'recovered.zip');await writeFile(zip,await fresh.export(theme.id));
  const env={...process.env,THEME_MAKER_TEMP:root};delete env.ELECTRON_RUN_AS_NODE;
  const validation=spawnSync(createRequire(import.meta.url)('electron'),[project,'--theme-maker','validate',zip],{cwd:project,env,encoding:'utf8',timeout:45000,windowsHide:true});
  assert.equal(validation.status,0,validation.stderr||validation.stdout);
  const report=JSON.parse(validation.stdout.trim());assert.equal(report.passed,true);
  // Keep compact reproducible evidence outside the disposable book library.
  const evidence=join(project,'.tools','2026-11-05-theme-recovery');await mkdir(evidence,{recursive:true});
  await writeFile(join(evidence,'recovered.zip'),await readFile(zip));
  await writeFile(join(evidence,'validation.json'),JSON.stringify(report,null,2));
  console.log('THEME_UPDATE_RECOVERY_OK',JSON.stringify({exitCode:child.status,committedPreserved:true,oldAssetRemoved:true,nativeValidation:true,checks:report.checks}));
} finally {
  const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-transaction-theme-'));
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
