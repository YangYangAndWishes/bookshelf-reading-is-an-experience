import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
const project=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(import.meta.url);
const root=await mkdtemp(join(project,'.smoke-library-performance-')),results=[];
const baseline=process.argv.includes('--baseline');
const visual=process.argv.includes('--visual');
const canvas=createCanvas(3840,2160),ctx=canvas.getContext('2d');
for(let i=0;i<2160;i++){ctx.fillStyle=`rgb(${i%256},${i*3%256},${i*7%256})`;ctx.fillRect(0,i,3840,1);}
const pixels=canvas.toBuffer('image/png');
function launch(profile){
  const env={...process.env,BOOKSHELF_PERF_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[join(project,'scripts/fixtures/library-transaction-app.cjs'),project,profile],{cwd:project,env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  let serial=0,output='',readyResolve,readyReject;const requests=new Map();
  const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const exit=new Promise(resolve=>child.once('close',code=>{resolve(code);for(const item of requests.values())item.reject(Error('Exited '+code+' '+output));}));
  child.on('error',readyReject);child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
  child.on('message',v=>{if(v.event==='ready')readyResolve();if(v.event==='fixture-error')readyReject(Error(v.error));if(v.event==='response'){const item=requests.get(v.id);requests.delete(v.id);if(item)v.error?item.reject(Error(v.error)):item.resolve(v.value);}});
  const call=(kind,fields={})=>new Promise((resolve,reject)=>{const id=++serial;requests.set(id,{resolve,reject});child.send({id,kind,...fields});});
  return {ready,exit,child,call,js:source=>call('js',{source}),get output(){return output;}};
}
try{
  for(const count of visual?[100]:[100,1000,10000]){
    const profile=join(root,String(count));await mkdir(join(profile,'bookshelf-layers'),{recursive:true});await mkdir(join(profile,'spine'));
    const layers=Array.from({length:Math.ceil(count/20)},(_,i)=>({id:'layer-'+i,group:'group-'+i,name:'书架'+i,style:{}}));
    for(const layer of layers)await writeFile(join(profile,'bookshelf-layers',layer.id+'.json'),JSON.stringify(layer));
    const spines=Array.from({length:count},(_,i)=>({id:join(root,'books',i+'.txt'),path:join(root,'books',i+'.txt'),fileName:i+'.txt',title:'样本 '+i,type:'txt',pageCount:100,spinePages:100,spineHeight:353,group:layers[Math.floor(i/20)].group,layer:layers[Math.floor(i/20)].id,spineMode:i<10?'image':'color',spineImageFile:i<10?'sample.png':null,...(i===0?{volumes:{enabled:true,count:13,items:Array.from({length:13},()=>({w:1,imageFile:'sample.png'}))}}:{})}));
    await writeFile(join(profile,'spine/sample.png'),pixels);
    await writeFile(join(profile,'bookshelf-shelf.json'),JSON.stringify({layers:layers.map(v=>v.id),spines,scene:{version:2,items:[]}}));
    await writeFile(join(profile,'bookshelf-folders.json'),JSON.stringify({folders:[]}));
    const started=performance.now(),actor=launch(profile),timer=setTimeout(()=>actor.child.kill(),180000);
    try{
      await actor.ready;
      await actor.js(`(async()=>{window.__bookshelfDev.applyShelf(await window.bookshelf.restore());await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`);
      const startupMs=performance.now()-started;
      let themeSample;
      if(visual){
        const frames=(width,height)=>{const c=createCanvas(width,height),context=c.getContext('2d');return ['#2468ac','#9c4523'].map(color=>{context.fillStyle=color;context.fillRect(0,0,width,height);return {image:c.toDataURL(),duration:160};});};
        const hd=frames(1920,1080),uhd=frames(3840,2160),cross=frames(800,1200)[0].image;
        const theme={name:'规模验证图像',background:{image:canvas.toDataURL()},crossLayer:{X01:{image:cross}},foreground:[{image:hd[0].image,animation:{frames:hd},x:20,y:100,width:20,useBuiltinInteraction:false},{image:uhd[0].image,animation:{frames:uhd},x:80,y:100,width:20,useBuiltinInteraction:false}]};
        themeSample=await actor.js(`(async()=>{const saved=await window.bookshelf.themeSave(${JSON.stringify(theme)},true);await window.bookshelf.themePreferences({activeId:saved.id});await window.__bookshelfDev.themeEditor.reload();window.__bookshelfDev.applyShelf(await window.bookshelf.setScene({items:[{id:'scale-cross',styleId:'X01',width:100,span:2,layerId:'layer-0',x:1200}]}));for(const art of document.querySelectorAll('#theme-foreground svg'))art.playInteraction?.();await new Promise(r=>setTimeout(r,400));return {background:[saved.background.imageWidth,saved.background.imageHeight],crossLayer:[saved.crossLayer.X01.imageWidth,saved.crossLayer.X01.imageHeight],animations:saved.foreground.map(v=>({width:v.imageWidth,height:v.imageHeight,frames:v.animation.frames.length})),ipcBytes:JSON.stringify(saved).length};})()`);
        assert.deepEqual(themeSample.background,[3840,2160]);assert.deepEqual(themeSample.animations.map(v=>[v.width,v.height,v.frames]),[[1920,1080,2],[3840,2160,2]]);
      }
      await actor.call('metrics-reset');
      const before=await actor.js(`(()=>{window.__perfNodes=[...document.querySelectorAll('#shelves .spine')];window.__perfTasks=[];window.__perfObserver=new PerformanceObserver(list=>window.__perfTasks.push(...list.getEntries().map(e=>e.duration)));window.__perfObserver.observe({type:'longtask'});return {dom:document.querySelectorAll('*').length,spines:window.__perfNodes.length,heap:performance.memory?.usedJSHeapSize};})()`);
      const id=JSON.stringify(spines[25].id);
      const operation=await actor.js(`(async()=>{const start=performance.now();const result=await window.bookshelf.setSpineStyle(${id},{mode:'color',pages:100,color:'#123456',height:354});const saved=performance.now();window.__bookshelfDev.applyShelf(result);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {saveMs:saved-start,paintMs:performance.now()-saved,publicResultBytes:new TextEncoder().encode(JSON.stringify(result)).length,keptNodes:window.__perfNodes.filter(n=>n.isConnected).length,dom:document.querySelectorAll('*').length,heap:performance.memory?.usedJSHeapSize};})()`);
      await new Promise(r=>setTimeout(r,100));
      const longTasks=await actor.js('window.__perfObserver.disconnect();window.__perfTasks'),metrics=await actor.call('metrics');
      const imageReads=metrics.reads.filter(v=>/^spine[\\/]/.test(v.file));
      if(!baseline){assert.equal(imageReads.length,0,'Single-book edit reread unrelated images');assert.equal(metrics.assets.length,0,'Unchanged image requested again');assert.ok(operation.keptNodes>=count-40,'Unchanged layers were rebuilt');assert.ok(metrics.wire.find(v=>v.channel==='spine:setStyle').bytes<2000,'Single-book IPC contains the whole library');}
      let syncDirectories;
      if(!baseline&&count===100){
        const folder=join(root,'scan-test'),nested=join(folder,'sub');await mkdir(nested,{recursive:true});await writeFile(join(folder,'old.txt'),'old');await writeFile(join(nested,'keep.txt'),'keep');
        await actor.js(`window.bookshelf.scan(${JSON.stringify(folder)})`);await actor.js(`window.bookshelf.scan(${JSON.stringify(nested)})`);
        await rm(join(folder,'old.txt'));await writeFile(join(nested,'new.txt'),'new');await actor.call('metrics-reset');
        const synced=await actor.js('window.bookshelf.syncFolders()'),scanMetrics=await actor.call('metrics');
        syncDirectories=Object.fromEntries([folder,nested].map(dir=>[relative(root,dir),scanMetrics.directories.filter(v=>v===dir).length]));assert.deepEqual(Object.values(syncDirectories),[1,1]);
        assert.ok(!synced.books.some(b=>b.path===join(folder,'old.txt')));assert.ok(synced.books.some(b=>b.path===join(nested,'keep.txt')));assert.ok(synced.pendingNew.some(g=>g.files.includes(join(nested,'new.txt'))));
      }
      let recovery;
      if(!baseline){
        await actor.call('arm',{mode:'crash',at:1});await assert.rejects(actor.js(`window.bookshelf.setSpineStyle(${id},{mode:'color',pages:100,color:'#654321',height:355})`));assert.equal(await actor.exit,93);
        const recoveryStarted=performance.now(),restarted=launch(profile),recoveryTimer=setTimeout(()=>restarted.child.kill(),180000);
        try{await restarted.ready;const shelf=await restarted.js('window.bookshelf.restore()');assert.equal(shelf.books.find(b=>b.id===spines[25].id).spineColor,'#123456');
          const stats=await restarted.call('metrics');recovery={restartMs:performance.now()-recoveryStarted,journalRecoveryMs:stats.recoveryMs};assert.ok(recovery.journalRecoveryMs!==null);
          await restarted.call('quit').catch(()=>{});assert.equal(await restarted.exit,0);
        }finally{clearTimeout(recoveryTimer);if(restarted.child.exitCode===null){restarted.child.kill();await restarted.exit;}}
      }else{await actor.call('quit').catch(()=>{});assert.equal(await actor.exit,0);}
      const value={count,baseline,themeSample,uhdImage:{width:3840,height:2160,bytes:pixels.length,books:10,volumes:13},startupMs,before,operation,imageReads:imageReads.length,imageReadBytes:imageReads.reduce((sum,v)=>sum+v.bytes,0),assetFetches:metrics.assets.length,wire:metrics.wire,journalBytes:metrics.journalBytes,longTasks,mainMemory:metrics.memory,nativeMemory:metrics.nativeMemory,processMemory:metrics.processes,syncDirectories,recovery};results.push(value);console.log('LIBRARY_PERFORMANCE_SAMPLE',JSON.stringify(value));
    }catch(error){console.error(actor.output);throw error;}finally{clearTimeout(timer);if(actor.child.exitCode===null){actor.child.kill();await actor.exit;}}
  }
  if(process.env.BOOKSHELF_PERF_OUTPUT)await writeFile(process.env.BOOKSHELF_PERF_OUTPUT,JSON.stringify(results,null,2)+'\n');
  console.log('LIBRARY_PERFORMANCE_OK');
}finally{const rel=relative(project,root);assert.ok(!isAbsolute(rel)&&rel.startsWith('.smoke-library-performance-'));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
