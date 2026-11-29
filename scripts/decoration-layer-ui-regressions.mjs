// Run in an isolated bookshelf window, then reopen the same profile.
export async function verifyDecorationLayers(restart){
  const api=window.bookshelf,dev=window.__bookshelfDev;
  const wait=async(fn)=>{for(let i=0;i<250;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Window did not settle: '+fn);};
  const assert=(value,label)=>{if(!value)throw Error(label);};
  const node=id=>document.querySelector('#shelves [data-object-id="'+id+'"]');
  const rows=host=>[...host.querySelectorAll('[data-background-layer]')].map(el=>el.dataset.backgroundLayer).join(',');
  const open=async(id,pointer)=>{
    const target=pointer?document.elementFromPoint(pointer.clientX,pointer.clientY):node(id);
    target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,...pointer}));
    [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
    await wait(()=>document.querySelector('#decoration-edit-overlay'));
    const editor=document.querySelector('#decoration-edit-overlay');
    await wait(()=>editor.querySelector('.decoration-preview-selected')&&!editor.querySelector('.decoration-live-preview').hasAttribute('aria-busy'));
    return editor;
  };
  const label=(host,name)=>host.querySelector('[aria-label="'+name+'"]');
  const first=await api.restore();
  if(restart){
    const item=first.scene.items.find(i=>i.id===restart.id);
    assert(item.backgroundLayers.join()==='1'&&item.backgroundSpines['1:0'].spineText==='第一层'&&!item.backgroundSpines['3:0'],'Saved instance settings after restart');
    const editor=await open(item.id);label(editor,'核心层 3').click();
    assert(label(editor,'作用于').value==='1','Re-enabling a cleared core selected its old books');
    const select=label(editor,'作用于');select.value='all';select.dispatchEvent(new Event('change'));
    await wait(()=>rows(editor.querySelector('.decoration-preview-selected'))==='1,3');
    assert(!label(editor,'渲染书名').value.includes('第三层')&&label(editor,'渲染书名').value.includes('第一层'),'Cleared per-book theme settings returned');
    editor.querySelector('[data-action=cancel]').click();await wait(()=>!document.getElementById('confirm-overlay').classList.contains('hidden'));
    document.getElementById('btn-confirm-ok').click();await wait(()=>!editor.isConnected);
    const d=first.scene.items.find(i=>i.styleId==='D01'),zero=await open(d.id);
    label(zero,'此装饰物不占位').click();zero.querySelector('[data-action=save]').click();await wait(()=>!zero.isConnected);
    const off=(await api.restore()).scene.items.find(i=>i.id===d.id);
    assert(off.noOccupation&&off.backgroundLayers.length===0&&!Object.keys(off.backgroundSpines).length,'Zero-core commit retained per-book settings');
    return {restarted:true,id:item.id,zeroCoreCleared:true};
  }
  let shelf=first;
  while(shelf.layers.length<3)shelf=await api.createLayer('逐层绘制');
  dev.applyShelf(shelf);
  const canvas=document.createElement('canvas');canvas.width=120;canvas.height=540;
  const ctx=canvas.getContext('2d');ctx.fillStyle='rgba(230,20,40,.16)';ctx.fillRect(0,0,60,540);
  ctx.fillStyle='rgb(230,20,40)';ctx.fillRect(60,0,60,540);
  const slot={image:canvas.toDataURL(),span:3,coreLayers:[1,3],backgroundLayers:[3],backgroundCount:4,
    backgroundSpines:{'1:0':{spineText:'第一层'},'3:0':{spineText:'第三层'}}};
  const theme=await api.themeSave({name:'逐层假书脊',decorations:{D01:slot},crossLayer:{X01:{...slot,defaultX:0}}},true);
  await dev.themeEditor.reload(await api.themePreferences({activeId:theme.id}));
  let last;
  for(const style of ['D01','X01']){
    await dev.themeEditor.open('decorations');
    document.querySelector('#theme-grid [data-slot="'+style+'"]').click();
    const preview=document.querySelector('#theme-preview'),fields=document.getElementById('theme-fields');
    await wait(()=>preview.querySelector('.theme-cross-preview')?.dataset.styleId===style&&rows(preview)==='3'&&label(fields,'绘制书脊于')?.value==='3');
    assert(label(fields,'绘制书脊于').querySelector('[value="2"]').disabled,'Theme non-core choice was enabled');
    await document.querySelector('#theme-placement button').onclick();
    const item=(await api.restore()).scene.items.find(i=>i.styleId===style);
    assert(item,'Failed to place '+style+' '+document.getElementById('theme-error').textContent);
    assert(rows(node(item.id))==='3'&&node(item.id).querySelectorAll('.decorative-spine').length===4,'New shelf placement lost the four books on layer 3');
    const spine=node(item.id).querySelector('.decorative-spine');
    spine.scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const box=spine.getBoundingClientRect(),pointer={button:2,clientX:box.left+box.width/2,clientY:box.top+box.height/2};
    const visible=document.elementFromPoint(pointer.clientX,pointer.clientY);
    assert(visible?.closest('.decorative-spine')===spine,'Exposed spine did not receive a left click');
    visible.click();await wait(()=>!document.getElementById('settings-overlay').classList.contains('hidden'));
    document.querySelector('#settings-overlay button[data-close=settings]').click();
    await wait(()=>document.getElementById('settings-overlay').classList.contains('hidden'));
    const editor=await open(item.id,pointer),selected=()=>editor.querySelector('.decoration-preview-selected');
    assert(selected().dataset.objectId===item.id,'Right-clicking the exposed spine selected another owner');
    label(editor,'核心层 3').click();await wait(()=>rows(selected())==='');
    label(editor,'核心层 3').click();await wait(()=>rows(selected())==='3');
    assert(label(editor,'渲染书名').value.includes('第三层'),'Rechecking a core lost its name');
    label(editor,'此装饰物不占位').click();await wait(()=>rows(selected())==='');
    assert(label(editor,'绘制假书脊').disabled,'Zero-core drawing control enabled');
    label(editor,'此装饰物不占位').click();await wait(()=>rows(selected())==='3');
    label(editor,'核心层 3').click();editor.querySelector('[data-action=cancel]').click();
    await wait(()=>!document.getElementById('confirm-overlay').classList.contains('hidden'));document.getElementById('btn-confirm-ok').click();
    await wait(()=>!editor.isConnected);assert(rows(node(item.id))==='3','Cancelling changed shelf');
    last=item.id;
  }
  const editor=await open(last),select=label(editor,'作用于');
  select.value='all';select.dispatchEvent(new Event('change'));
  await wait(()=>rows(editor.querySelector('.decoration-preview-selected'))==='1,3');
  label(editor,'核心层 3').click();
  editor.querySelector('[data-action=save]').click();await wait(()=>!editor.isConnected);
  assert(rows(node(last))==='1','Submitted non-core layer remained visible');
  return {id:last,styles:['D01','X01'],saved:true};
}
