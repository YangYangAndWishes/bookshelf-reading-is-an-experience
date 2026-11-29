import assert from 'node:assert/strict';
import {cp,mkdir} from 'node:fs/promises';
import {join} from 'node:path';

// Runs in each real window, including the two fresh processes used for restart.
function installWindowChecks(){
  const api=window.bookshelf,dev=window.__bookshelfDev;
  const node=()=>document.querySelector('#shelves [data-object-id="end-target"]');
  const editor=()=>document.querySelector('#decoration-edit-overlay');
  async function wait(check,description=''){
    for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}
    const error=editor()?.querySelector('.decoration-preview-error');
    throw Error('Last-row window did not settle: '+description+' '+check+' '+(error?.hidden?'':error?.textContent));
  }
  async function open(){
    node().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:240,clientY:160}));
    [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
    await wait(()=>editor()?.querySelector('.decoration-preview-selected'));
    const target=editor().querySelector('[aria-label="放置书层"]');
    target.value=target.options[1].value;target.dispatchEvent(new Event('change'));
    await projected(1);
  }
  async function projected(count){
    await wait(()=>!editor().querySelector('.decoration-live-preview').hasAttribute('aria-busy')&&
      editor().querySelectorAll('.decoration-preview-canvas > [data-layer-id^="drop-row:"]').length===count,'expected '+count+' temporary rows');
    return editor().querySelector('.decoration-preview-error').hidden;
  }
  async function save(message){
    editor().querySelector('[data-action=save]').click();
    await wait(()=>message?editor()?.querySelector('[role=status]').textContent.includes(message):!editor());
  }
  async function cancel(){
    editor().querySelector('[data-action=cancel]').click();
    await wait(()=>!document.querySelector('#confirm-overlay').classList.contains('hidden'));
    document.querySelector('#btn-confirm-ok').click();await wait(()=>!editor());
  }
  async function drag(){
    const [source,target]=document.querySelectorAll('#shelves > .shelf');
    target.scrollIntoView({block:'center',behavior:'instant'});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const box=node().querySelector('.scene-object-hit').getBoundingClientRect(),x=box.left+box.width/2;
    const delta=target.querySelector('.shelf-board').getBoundingClientRect().top-source.querySelector('.shelf-board').getBoundingClientRect().top;
    const viewport=document.querySelector('#bookshelf').getBoundingClientRect();
    const y=Math.min(viewport.bottom-50,Math.max(viewport.top+50,target.querySelector('.shelf-books').getBoundingClientRect().top+50));
    const object=node(),send=(type,clientY)=>object.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,pointerId:48,clientX:x,clientY}));
    object.setPointerCapture=()=>{};send('pointerdown',y-delta);send('pointermove',y);
    if(!document.querySelector('.decoration-drop-frame'))throw Error('Missing drag target frame');
    send('pointerup',y);await wait(()=>dev.getScene().items[0].layerId===target.dataset.layerId);
  }
  window.tailTest={open,projected,save,cancel,drag,
    async seed(){
      let shelf=await api.restore();if(shelf.layers.length===1)shelf=await api.createLayer('末层对照');
      if(shelf.layers.length!==2)throw Error('Expected two starting shelves');
      const item={id:'end-target',styleId:'D01',layerId:shelf.layers[0].id,x:212,width:102,height:520,anchorHeight:110,span:2,coreLayers:[1,2],backgroundLayers:[],artwork:{frameWidth:102,syncRange:false}};
      dev.applyShelf(await api.setScene({items:[item]}));
    },
    async blocker(enabled){
      const shelf=await api.restore(),target=shelf.scene.items[0],items=[target];
      if(enabled)items.push({id:'neighbor',styleId:'D00',layerId:shelf.layers[1].id,x:212,width:102,span:1});
      dev.applyShelf(await api.setScene({items}));
    },
    async expand(){
      const field=editor().querySelector('[aria-label="跨层层数"]');field.value='4';field.dispatchEvent(new Event('input'));
      return projected(3);
    },
  };
}

export async function verifyLastRowDecoration({launch,root,snapshot}){
  const editDir=join(root,'tail-edit'),dragDir=join(root,'tail-drag');
  let actor;
  const js=source=>actor.call('js',{source});
  async function openProfile(dir){
    actor=launch(dir);await actor.wait('ready');await js('('+installWindowChecks+')()');
  }
  async function quit(){
    await actor.call('quit');assert.equal(await actor.exit,0);
  }
  const state=()=>js('window.bookshelf.restore()');
  await openProfile(editDir);await js('tailTest.seed()');
  const original=await state(),baseline=await snapshot(editDir);
  await mkdir(dragDir);
  for(const file of ['bookshelf-shelf.json','bookshelf-layers'])await cp(join(editDir,file),join(dragDir,file),{recursive:true});

  for(const span of [2,4]){
    await js('tailTest.open()');
    assert.equal(await js(span===4?'tailTest.expand()':'tailTest.projected(1)'),true);
    await js('tailTest.cancel()');
    assert.deepEqual(await state(),original);assert.deepEqual(await snapshot(editDir),baseline);
  }
  await js('tailTest.blocker(true)');
  const blocked=await state(),blockedFiles=await snapshot(editDir);
  await js('tailTest.open()');assert.equal(await js('tailTest.projected(1)'),false);
  await js('tailTest.save("重叠")');await js('tailTest.cancel()');
  assert.deepEqual(await state(),blocked);assert.deepEqual(await snapshot(editDir),blockedFiles);
  await js('tailTest.blocker(false)');
  const beforeWrite=await state(),beforeFiles=await snapshot(editDir);
  await js('tailTest.open()');assert.equal(await js('tailTest.projected(1)'),true);
  await actor.call('arm',{mode:'fail',at:2});
  await js('tailTest.save("Controlled business save failure")');
  assert.deepEqual(await state(),beforeWrite);assert.deepEqual(await snapshot(editDir),beforeFiles);

  function placement(shelf){
    assert.equal(shelf.layers.length,3);assert.deepEqual(shelf.layers.slice(0,2),original.layers);
    assert.equal(shelf.layers[2].group,original.layers[1].group);
    assert.ok(!shelf.layers[2].id.startsWith('drop-row:'));
    const [item]=shelf.scene.items;assert.equal(shelf.scene.items.length,1);
    assert.equal(item.layerId,original.layers[1].id);assert.equal(item.span,2);
    assert.deepEqual(item.coreLayers,[1,2]);assert.equal(item.display.frame.width,102);
    assert.ok(Math.abs(item.x-212)<.001,`Expected left edge 212; measured ${item.x}`);return item.x;
  }
  async function checkRestart(dir){
    const saved=await state(),x=placement(saved);await quit();
    await openProfile(dir);const reopened=await state();
    assert.equal(placement(reopened),x);assert.deepEqual(reopened.layers,saved.layers);
    await quit();return x;
  }
  await js('tailTest.save()');const editX=await checkRestart(editDir);
  await openProfile(dragDir);assert.deepEqual(await state(),original);await js('tailTest.drag()');
  const dragX=await checkRestart(dragDir);
  return {editX,dragX,rows:3,firstRow:2,frameWidth:102,restartedBoth:true,canceledSpans:[2,4],conflictPreserved:true,failedWriteRolledBack:true};
}
