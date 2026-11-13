import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdtemp, writeFile, readFile, mkdir, rm, open, rename, symlink, unlink} from 'node:fs/promises';
import {join, resolve, relative, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isWindowFrame, windowIpc} from '../src/ipc-permissions.mjs';
const require = createRequire(import.meta.url);
const {createEditorSecurity,parseImageDataURL,MAX_IMAGE_BYTES} = require('../modules/bookspine-maker/out/main/ipc-security.cjs');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const bytes = parseImageDataURL(PNG).buffer;
const project = resolve(fileURLToPath(new URL('..', import.meta.url)));
async function fixture(run) {
  const root = await mkdtemp(join(project,'.smoke-ipc-'));
  try { await run(root); }
  finally {
    const rel = relative(project,root);
    assert.ok(!isAbsolute(rel) && rel.startsWith('.smoke-ipc-'));
    await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
function windowFixture() {
  const window = new EventEmitter(), contents = new EventEmitter();
  contents.isDestroyed = () => false;
  contents.mainFrame = {url:'file:///editor/index.html'};
  window.webContents = contents; window.isDestroyed = () => false;
  return {window,event:{sender:contents,senderFrame:contents.mainFrame}};
}
const INPUT_KEY='12'.repeat(32);
function attestation(security,session,file,overrides={}) {
  const {id:context,expires}=security.dropContext(session);
  const proof={context,nonce:randomBytes(16).toString('hex'),expires,...overrides};
  proof.mac=createHmac('sha256',Buffer.from(INPUT_KEY,'hex')).update(JSON.stringify(['bsm-drop-v1',proof.context,file,proof.nonce,proof.expires])).digest('hex');
  return proof;
}
test('drop authority requires an isolated-preload attestation, even for a legitimate editor session',()=>fixture(async root=>{
  const security=createEditorSecurity({}),{window}=windowFixture(),session=security.attach(window,'file:///editor/index.html',INPUT_KEY);
  const image=join(root,'never-selected.png');await writeFile(image,bytes);
  await assert.rejects(security.authorizeDrop(session,image),/来源凭证/);
  const {id:context,expires}=security.dropContext(session);
  await assert.rejects(security.authorizeDrop(session,image,{context,nonce:'ab'.repeat(16),expires,mac:'00'.repeat(32)}),/来源凭证/);
  assert.equal(session.drops.size,0);assert.equal(session.reads.size,0);
  await assert.rejects(security.consumeDrops(session,[image]),/拖放/);
  await assert.rejects(security.readImage(session,image),/未经授权/);
  await assert.rejects(security.selectedPath(session,image),/未经授权/);
}));
test('drop attestations bind the exact path and window, expire and can only be redeemed once',()=>fixture(async root=>{
  const security=createEditorSecurity({}),a=windowFixture(),b=windowFixture();
  const first=security.attach(a.window,a.event.senderFrame.url,INPUT_KEY),second=security.attach(b.window,b.event.senderFrame.url,INPUT_KEY);
  const image=join(root,'selected.png'),other=join(root,'other.png');await writeFile(image,bytes);await writeFile(other,bytes);
  const proof=attestation(security,first,image);
  await assert.rejects(security.authorizeDrop(first,other,proof),/来源凭证/);
  await assert.rejects(security.authorizeDrop(second,image,proof),/来源凭证/);
  for(const expires of [Date.now()-1,Date.now()+120000])await assert.rejects(security.authorizeDrop(first,image,attestation(security,first,image,{expires})),/来源凭证/);
  const results=await Promise.allSettled([security.authorizeDrop(first,image,proof),security.authorizeDrop(first,image,proof)]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.filter(result=>result.status==='rejected').length,1);
  const consumed=await security.consumeDrops(first,[image]);assert.equal(consumed[0].original,image);
  await assert.rejects(security.consumeDrops(first,[image]),/拖放/);
  await assert.rejects(security.authorizeDrop(first,image,proof),/已使用/);
  const old=attestation(security,first,image);
  a.window.webContents.emit('did-start-navigation',{},a.event.senderFrame.url,false,true);
  await assert.rejects(security.authorizeDrop(security.sender(a.event),image,old),/来源凭证/);
}));
test('concurrent imports reserve drop grants once and preserve signed directory roots',()=>fixture(async root=>{
  const security=createEditorSecurity({}),{window}=windowFixture(),session=security.attach(window,'file:///editor/index.html',INPUT_KEY);
  const directory=join(root,'selected');await mkdir(directory);
  await security.authorizeDrop(session,directory,attestation(security,session,directory));
  const results=await Promise.allSettled([security.consumeDrops(session,[directory]),security.consumeDrops(session,[directory])]);
  const accepted=results.filter(result=>result.status==='fulfilled');assert.equal(accepted.length,1);
  assert.equal(accepted[0].value[0].real,directory);assert.equal(results.filter(result=>result.status==='rejected').length,1);
}));
test('IPC permissions require window identity, main frame, and exact page source', () => {
  const {window,event} = windowFixture(), url=event.senderFrame.url;
  assert.equal(isWindowFrame(event,window,url),true);
  assert.equal(isWindowFrame({...event,sender:{}},window,url),false);
  assert.equal(isWindowFrame({...event,senderFrame:{url}},window,url),false);
  assert.equal(isWindowFrame({...event,senderFrame:null},window,url),false);
  event.senderFrame.url += '#editor'; assert.equal(isWindowFrame(event,window,url),true);
  event.senderFrame.url = 'file:///editor/index.html?foreign'; assert.equal(isWindowFrame(event,window,url),false);
  const handles = new Map(), listeners = new Map();
  const ipc = windowIpc({handle:(channel,fn)=>handles.set(channel,fn),on:(channel,fn)=>listeners.set(channel,fn)},()=>window,url);
  let mutations=0; ipc.handle('save',()=>++mutations);ipc.on('delete',()=>++mutations);
  assert.throws(()=>handles.get('save')(event),/无权/);
  listeners.get('delete')(event);assert.equal(mutations,0);
});
test('editor read/write authority is per window and revoked on close or document navigation',()=>fixture(async root=>{
  const security=createEditorSecurity({}), a=windowFixture(), b=windowFixture();
  const session=security.attach(a.window,a.event.senderFrame.url), other=security.attach(b.window,b.event.senderFrame.url);
  const image=join(root,'source.png'),output=join(root,'output.png'); await writeFile(image,bytes);
  assert.equal(security.sender(a.event),session);
  assert.throws(()=>security.sender({...a.event,senderFrame:{url:a.event.senderFrame.url}}),/无权/);
  await assert.rejects(security.readImage(session,image),/未经授权/);
  await security.grantRead(session,image);assert.deepEqual((await security.readImage(session,image)).buffer,bytes);
  await assert.rejects(security.readImage(other,image),/未经授权/);
  await assert.rejects(security.writeImage(session,output,PNG),/未经授权/);
  await security.grantWrite(session,output);await security.writeImage(session,output,PNG);
  assert.deepEqual(await readFile(output),bytes);
  await assert.rejects(security.writeImage(other,output,PNG),/未经授权/);
  a.window.webContents.emit('did-start-navigation',{},'file:///editor/index.html',false,true);
  await assert.rejects(security.readImage(session,image),/已关闭/);
  const reloaded=security.sender(a.event);
  await security.grantRead(reloaded,image);a.window.emit('closed');
  assert.throws(()=>security.sender(a.event),/无权/);
  await assert.rejects(security.readImage(session,image),/已关闭/);
}));
test('image endpoints reject non-images, misleading extensions, invalid MIME and oversized inputs before reading',()=>fixture(async root=>{
  const security=createEditorSecurity({}),{window}=windowFixture(), session=security.attach(window,'file:///editor/index.html');
  const text=join(root,'data.txt'),fake=join(root,'fake.png'),big=join(root,'big.png');
  await writeFile(text,'sentinel');await writeFile(fake,'sentinel');
  await assert.rejects(security.grantRead(session,text),/格式/);
  await security.grantRead(session,fake);await assert.rejects(security.readImage(session,fake),/内容与格式/);
  const handle=await open(big,'w');try{await handle.truncate(MAX_IMAGE_BYTES+1);}finally{await handle.close();}
  await security.grantRead(session,big);await assert.rejects(security.readImage(session,big),/256 MiB/);
  for(const value of ['data:text/plain;base64,c2VudGluZWw=','data:image/png;base64,c2VudGluZWw=',PNG.replace('image/png','image/jpeg'),PNG+'?', 'data:image/png,hello']) assert.throws(()=>parseImageDataURL(value));
  assert.equal(MAX_IMAGE_BYTES,256*1024*1024);
}));
test('canonical paths reject a directory junction redirected after authorization',()=>fixture(async root=>{
  const a=join(root,'a'),b=join(root,'b'),link=join(root,'link');await mkdir(a);await mkdir(b);
  await writeFile(join(a,'source.png'),bytes);await writeFile(join(b,'source.png'),bytes);
  await symlink(a,link,process.platform==='win32'?'junction':'dir');
  const security=createEditorSecurity({}),{window}=windowFixture(),session=security.attach(window,'file:///editor/index.html');
  const image=join(link,'source.png'),output=join(link,'output.png');
  await security.grantRead(session,image);await security.grantWrite(session,output);
  await rename(link,join(root,'old-link'));await symlink(b,link,process.platform==='win32'?'junction':'dir');
  await assert.rejects(security.readImage(session,image),/已改变/);
  await assert.rejects(security.writeImage(session,output,PNG),/未经授权/);
}));
test('output grants expire; missing and corrupt selected images retain locate/trash authorization',()=>fixture(async root=>{
  const security=createEditorSecurity({}),{window}=windowFixture(),session=security.attach(window,'file:///editor/index.html');
  const source=join(root,'source.png'),output=join(root,'output.png');await writeFile(source,bytes);
  await security.grantRead(session,source);await security.grantWrite(session,output);
  session.writes.get(security.key(output)).expires=Date.now()-1;
  await assert.rejects(security.writeImage(session,output,PNG),/过期/);
  await writeFile(source,'corrupt');
  assert.equal(await security.selectedPath(session,source),source);
  await assert.rejects(security.shellPath(session,source),/内容与格式/);
  await unlink(source);assert.equal(await security.selectedPath(session,source,true),source);
  await assert.rejects(security.selectedPath(session,join(root,'unselected.png'),true),/未经授权/);
}));
