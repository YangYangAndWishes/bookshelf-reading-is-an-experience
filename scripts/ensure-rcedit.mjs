// Build-only tool from Electron's official release, verified before execution.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const RCEDIT = Object.freeze({
  version:'2.0.0',
  url:'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe',
  sha256:'3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a',
  bytes:1360384,
});
const root=fileURLToPath(new URL('..',import.meta.url));
export function verifyRcedit(bytes){
  assert.equal(bytes.length,RCEDIT.bytes,'Unexpected rcedit size');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),RCEDIT.sha256,'rcedit integrity check failed');
}
export async function ensureRcedit(){
  const exe=join(root,'.tools','rcedit-'+RCEDIT.version,'rcedit-x64.exe');
  let bytes;
  try{bytes=await readFile(exe);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(bytes){verifyRcedit(bytes);}else{
    const response=await fetch(RCEDIT.url,{signal:AbortSignal.timeout(60000)});
    assert.ok(response.ok,'Cannot download rcedit: HTTP '+response.status);
    bytes=Buffer.from(await response.arrayBuffer());verifyRcedit(bytes);
    await mkdir(dirname(exe),{recursive:true});
    await writeFile(exe,bytes,{flag:'wx'});
  }
  await copyFile(join(root,'scripts/license-inputs/build-tools/rcedit-2.0.0-LICENSE'),join(dirname(exe),'LICENSE'));
  return exe;
}
