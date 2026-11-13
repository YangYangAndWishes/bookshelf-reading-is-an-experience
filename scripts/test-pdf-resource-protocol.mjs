import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createPdfResourceHandler} from '../src/pdf-resource-protocol.mjs';

const project=fileURLToPath(new URL('..',import.meta.url));
async function fixture(run){
  const root=await mkdtemp(join(project,'.smoke-pdf-res-')),base=join(root,'pdfjs-dist'),calls=[];
  for(const dir of ['cmaps','standard_fonts'])await mkdir(join(base,dir),{recursive:true});
  const handler=createPdfResourceHandler(base,async url=>{calls.push(url);return new Response(await readFile(fileURLToPath(url)),{headers:{'Content-Type':'application/octet-stream'}});});
  const get=(path,method='GET')=>handler({url:'pdfres://local/'+path,method});
  try{return await run({root,base,calls,handler,get});}
  finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-pdf-res-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
test('PDF resource protocol preserves valid bytes, CORS and missing-file status',()=>fixture(async({base,get,calls})=>{
  const bytes=Buffer.from([0,1,2,128,255]);
  for(const path of ['cmaps/GBK-EUC-H.bcmap','standard_fonts/LiberationSans-Regular.ttf','standard_fonts/FoxitSerif.pfb']){
    await writeFile(join(base,path),bytes);const response=await get(path);
    assert.equal(response.status,200);assert.equal(response.headers.get('Access-Control-Allow-Origin'),'null');
    assert.equal(response.headers.get('Content-Type'),'application/octet-stream');assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
  assert.equal((await get('cmaps/missing.bcmap')).status,404);assert.equal(calls.length,3);
}));
test('PDF resource protocol denies sibling prefixes, encoded Windows traversal and non-resource requests before fetch',()=>fixture(async({root,base,get,handler,calls})=>{
  await mkdir(join(root,'pdfjs-dist-private'));await writeFile(join(root,'pdfjs-dist-private','sentinel.bcmap'),'outside sentinel');
  await writeFile(join(base,'package.json'),'package sentinel');
  for(const path of ['..%5cpdfjs-dist-private%5csentinel.bcmap','cmaps/%2e%2e%5c%2e%2e%5cpdfjs-dist-private%5csentinel.bcmap','cmaps/../../pdfjs-dist-private/sentinel.bcmap','cmaps/%252e%252e%255csecret.bcmap','cmaps/%2f%2fserver/share.bcmap','cmaps/%5c%5c?%5cC:%5csecret.bcmap','cmaps/test.bcmap:stream','cmaps/test%00.bcmap','package.json','build/pdf.mjs','standard_fonts/LICENSE_FOXIT','standard_fonts/foo.bcmap','cmaps/foo.ttf','cmaps/','cmaps/foo.bcmap?x=1','cmaps/foo.bcmap#fragment'])assert.equal((await get(path)).status,403,path);
  for(const url of ['https://local/cmaps/test.bcmap','pdfres://other/cmaps/test.bcmap','pdfres://local.evil/cmaps/test.bcmap','pdfres://user:pass@local/cmaps/test.bcmap','pdfres://local:42/cmaps/test.bcmap'])assert.equal((await handler({url,method:'GET'})).status,403,url);
  assert.equal((await get('cmaps/%broken.bcmap')).status,400);
  for(const method of ['POST','PUT','DELETE','HEAD','OPTIONS']){const response=await get('cmaps/test.bcmap',method);assert.equal(response.status,405);assert.equal(response.headers.get('Allow'),'GET');}
  assert.deepEqual(calls,[]);
}));
test('PDF resource protocol blocks escaping category links and sibling-prefix directories',()=>fixture(async({root,base,get,calls})=>{
  const outside=join(root,'cmaps-private');await mkdir(outside);await writeFile(join(outside,'sentinel.bcmap'),'outside sentinel');
  // Windows directory junctions exercise real reparse-point traversal without
  // requiring the separate privilege needed to create file symbolic links.
  if(process.platform!=='win32'){
    await symlink(join(outside,'sentinel.bcmap'),join(base,'cmaps','escape.bcmap'),'file');
    assert.equal((await get('cmaps/escape.bcmap')).status,403);assert.deepEqual(calls,[]);
    await writeFile(join(base,'cmaps','real.bcmap'),'inside');await symlink(join(base,'cmaps','real.bcmap'),join(base,'cmaps','alias.bcmap'),'file');
    assert.equal(await (await get('cmaps/alias.bcmap')).text(),'inside');calls.length=0;
  }
  await rm(join(base,'cmaps'),{recursive:true});await symlink(outside,join(base,'cmaps'),process.platform==='win32'?'junction':'dir');
  assert.equal((await get('cmaps/sentinel.bcmap')).status,403);assert.deepEqual(calls,[]);
  await rm(join(base,'cmaps'));const sibling=join(base,'cmaps-private');await mkdir(sibling);await writeFile(join(sibling,'sentinel.bcmap'),'same-prefix sentinel');
  await symlink(sibling,join(base,'cmaps'),process.platform==='win32'?'junction':'dir');
  assert.equal((await get('cmaps/sentinel.bcmap')).status,403);assert.deepEqual(calls,[]);
}));
test('PDF resource protocol allows every installed CMap and standard font without changing its bytes',async()=>{
  const base=join(project,'node_modules','pdfjs-dist'),handler=createPdfResourceHandler(base,async url=>new Response(await readFile(fileURLToPath(url))));let count=0;
  for(const category of ['cmaps','standard_fonts'])for(const name of await readdir(join(base,category))){
    if(!/\.(bcmap|ttf|pfb)$/.test(name))continue;
    const response=await handler({url:`pdfres://local/${category}/${name}`,method:'GET'});assert.equal(response.status,200,name);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(join(base,category,name)));count++;
  }
  assert.ok(count>100);
});
