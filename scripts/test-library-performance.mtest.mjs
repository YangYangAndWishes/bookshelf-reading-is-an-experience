import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir,symlink,stat} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {directoryScanner,inspectFolder} from '../src/library-files.mjs';
import {fileTransactionScope,stageFileWrite,statTransactional} from '../src/file-transaction-context.mjs';
import {spineResourceURL,createSpineResourceHandler} from '../src/spine-resource-protocol.mjs';
import {createShelfPublisher} from '../src/shelf-publisher.mjs';
import {booksByLayer} from '../renderer/js/shelf-index.mjs';
const project=fileURLToPath(new URL('..',import.meta.url));
async function fixture(action){const root=await mkdtemp(join(project,'.smoke-scale-unit-'));try{await action(root);}finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-scale-unit-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}}
test('a sync round shares recursive directory snapshots across overlapping subscriptions and retains unreadable folders',()=>fixture(async root=>{
  const child=join(root,'sub');await mkdir(child);await writeFile(join(child,'a.txt'),'a');await writeFile(join(root,'b.md'),'b');
  const calls=new Map(),scan=directoryScanner(async(...args)=>{calls.set(args[0],(calls.get(args[0])||0)+1);return readdir(...args);});
  const parent=await inspectFolder(root,[{path:join(root,'gone.txt')}],scan),nested=await inspectFolder(child,[],scan);
  assert.equal(parent.files.length,2);assert.equal(nested.files.length,1);assert.equal(parent.missing.length,1);assert.deepEqual([...calls.values()],[1,1]);
  let attempts=0;const denied=directoryScanner(async()=>{attempts++;throw Object.assign(Error('unreadable'),{code:'EACCES'});});
  for(let i=0;i<2;i++){const value=await inspectFolder(root,[{path:join(root,'b.md')}],denied);assert.equal(value.missing.length,0);assert.match(value.warning,/EACCES/);}
  assert.equal(attempts,1);assert.equal((await directoryScanner()(root)).length,2);
}));
test('transactional image metadata sees staged bytes without rereading the full file, and restores disk metadata outside the draft',()=>fixture(async root=>{
  const file=join(root,'spine','book.png');await mkdir(join(root,'spine'));await writeFile(file,'old');const before=spineResourceURL('book.png',await statTransactional(file));
  await fileTransactionScope.run({root,files:new Map(),active:true},async()=>{assert.equal(stageFileWrite(file,Buffer.from('new pixels')),true);const info=await statTransactional(file);assert.equal(info.size,10);assert.ok(info.isFile());assert.notEqual(spineResourceURL('book.png',info),before);assert.equal(await readFile(file,'utf8'),'old');});
  assert.equal(spineResourceURL('book.png',await statTransactional(file)),before);
}));
test('spine resources stream exact authorized bytes, reject arbitrary paths and revoke removed books',()=>fixture(async root=>{
  const dir=join(root,'spine');await mkdir(dir);await writeFile(join(dir,'a.png'),'image sentinel');const files=new Set(['a.png']),fetched=[];
  const handler=createSpineResourceHandler({root:()=>dir,allowed:()=>files,fetchFile:async url=>{fetched.push(url);return new Response(await readFile(fileURLToPath(url)));}});
  const url=spineResourceURL('a.png',await stat(join(dir,'a.png'))),get=url=>handler({url,method:'GET'});
  assert.equal(await (await get(url)).text(),'image sentinel');assert.equal(fetched.length,1);fetched.length=0;
  for(const bad of [url.replace('local','other'),url.replace('/a.png','/..%5csecret.png'),url.replace('/a.png','/secret.png'),url+'&x=1'])assert.equal((await get(bad)).status,403);
  files.clear();assert.equal((await get(url)).status,403);assert.deepEqual(fetched,[]);
  const outside=join(root,'outside');await mkdir(outside);await writeFile(join(outside,'a.png'),'outside sentinel');await rm(dir,{recursive:true});await symlink(outside,dir,process.platform==='win32'?'junction':'dir');
  // The storage root is an explicit application-owned directory. Individual
  // references cannot introduce nested paths, even via encoded separators.
  assert.equal(spineResourceURL('../a.png',await stat(join(outside,'a.png'))),null);
}));
test('per-layer indexes preserve order and avoid scanning the library again for every row',()=>{
  const books=Array.from({length:10000},(_,i)=>({id:String(i),layer:String(i%500)}));
  const index=booksByLayer(books);assert.equal(index.size,500);assert.equal(index.get('0').length,20);assert.strictEqual(booksByLayer(books),index);
  assert.deepEqual(index.get('0').slice(0,2).map(v=>v.id),['0','500']);
});
test('shelf IPC sends only changed records and preserves public snapshots across dropped or out-of-order replies',async()=>{
  const publisher=createShelfPublisher(),client={},other={},messages=[];
  let current={books:Array.from({length:1000},(_,i)=>({id:String(i),title:'Book '+i,layer:'L'})),layers:[{id:'L'}],folders:[],scene:{items:[]},metrics:{width:1}};
  let api;const listeners=new Map();
  const electron={contextBridge:{exposeInMainWorld:(_name,value)=>api=value},ipcRenderer:{invoke:async channel=>channel==='books:restore'?publisher(client,current,true):messages.shift(),on:(channel,fn)=>listeners.set(channel,fn)}};
  vm.runInNewContext(await readFile(join(project,'src/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;},console});
  assert.equal((await api.restore()).books.length,1000);
  current=structuredClone(current);current.books[25].title='Changed';const patch=publisher(client,current);assert.equal(patch.shelfWire.changed.length,1);assert.equal(patch.shelfWire.order,undefined);assert.equal(patch.layers,undefined);assert.ok(JSON.stringify(patch).length<400);
  messages.push(patch);assert.equal((await api.setSpineStyle('25',{})).books[25].title,'Changed');
  current=structuredClone(current);current.books.pop();publisher(client,current); // deliberately drop a response
  current=structuredClone(current);current.books.reverse();messages.push({...publisher(client,current),addInfo:{files:1}});
  const recovered=await api.addFiles([]);assert.equal(recovered.books.length,999);assert.equal(recovered.books[0].id,'998');assert.equal(recovered.addInfo.files,1);
  messages.push(patch);assert.equal((await api.setSpineStyle('25',{})).books[0].id,'998');
  assert.equal(publisher(other,current).shelfWire.full,true);
});
