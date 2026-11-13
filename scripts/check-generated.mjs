import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildPdfBundles} from './build-pdf.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
export function assertGenerated(actual,expected,file) {
  // Git may check out text files as CRLF; generated JavaScript uses LF.
  const digest=value=>createHash('sha256').update(Buffer.from(value).toString().replaceAll('\r\n','\n')).digest('hex');
  assert.equal(digest(actual),digest(expected),`Generated file is stale: ${file}. Run npm run build:pdf and review the diff.`);
}
export async function checkGenerated() {
  const outputs=await buildPdfBundles({write:false});
  assert.equal(outputs.length,2,'Both PDF entry points must be present for this distribution');
  for(const output of outputs)assertGenerated(await readFile(resolve(root,output.outfile)),output.contents,output.outfile);
  console.log('check:generated ok (both PDF bundles match source and installed dependencies)');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await checkGenerated();
