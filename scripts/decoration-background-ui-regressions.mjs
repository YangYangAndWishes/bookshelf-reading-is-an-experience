import {mkdir,writeFile} from 'node:fs/promises';

export async function runDecorationBackgroundUiRegressions(win) {
  const js=code=>win.webContents.executeJavaScript(code);
  try {
    await js(`(async()=>{
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const assert=(ok,message)=>{if(!ok)throw new Error('Decoration background: '+message);};
      const saved=window.__backgroundTest={original:await api.restore(),preferences:(await api.themeState()).preferences,ordinary:[]};
      const existingDecorations=saved.original.books.filter(b=>b.decoration).length;
      const canvas=document.createElement('canvas');canvas.width=80;canvas.height=800;canvas.getContext('2d').fillRect(10,0,60,800);
      const square=document.createElement('canvas');square.width=square.height=800;square.getContext('2d').fillRect(0,0,800,800);
      const theme=await api.themeSave({name:'逐层装饰物验证',decorations:{D00:{backgroundLayers:[]},D02:{image:canvas.toDataURL(),span:2,backgroundLayers:[2]}},crossLayer:{X01:{image:canvas.toDataURL(),span:3,backgroundLayers:[1,2,3]},X02:{image:square.toDataURL(),span:3,backgroundLayers:[1]}}},true);saved.id=theme.id;
      await api.themePreferences({activeId:theme.id,showForeground:false});await dev.themeEditor.reload();
      assert(saved.original.layers.length>=3,'fixture needs three layers');
      dev.applyShelf(await api.setScene({items:[{id:'background-main',styleId:'X01',span:3,layerId:saved.original.layers[0].id,x:180,width:120,height:1200,anchorHeight:260},{id:'background-neighbor',styleId:'X01',span:3,layerId:saved.original.layers[0].id,x:900,width:120,height:1200,anchorHeight:260}]}));
      const count=id=>document.querySelectorAll('#shelves [data-object-id="'+id+'"] .scene-painted-background').length;
      assert(count('background-main')===3&&count('background-neighbor')===3,'not every shelf drew fake books');
      const order=dev.getBooks().map(b=>b.id).sort().join('|');
      const ordinary=await api.createDecoration(saved.original.layers[0].id,{pages:100,height:240,styleId:'D00',title:'单层列表验证'});dev.applyShelf(ordinary);
      const id=ordinary.books.find(b=>b.title==='单层列表验证').id;saved.ordinary.push(id);
      await dev.themeEditor.open('decorations');
      const list=$('theme-placed-decorations');assert(list.querySelectorAll('.theme-placed-row').length===existingDecorations+3,'list omitted ordinary or cross-layer decoration: '+list.querySelectorAll('.theme-placed-row').length+' vs '+(existingDecorations+3));
      const main=list.querySelector('[data-placed-id="background-main"]');assert(main.textContent.includes('第 1 层')&&main.textContent.includes('第 3 层')&&main.textContent.includes('左边缘'),'list missing shelf position');
      main.querySelector('.theme-placed-edit').click();assert($('decoration-edit-overlay')&&!$('theme-overlay').classList.contains('hidden'),'placed scene edit did not open over theme draft');await new Promise(resolve=>requestAnimationFrame(resolve));
      const editorBox=$('decoration-edit-overlay').querySelector('.settings-panel').getBoundingClientRect();assert(document.elementFromPoint(editorBox.left+editorBox.width/2,editorBox.top+editorBox.height/2)?.closest('#decoration-edit-overlay'),'placed editor is covered by theme dialog');$('decoration-edit-overlay').querySelector('[data-action="cancel"]').click();
      if(existingDecorations+3>12)assert(!list.querySelector('svg')&&list.textContent.includes('省略预览'),'existing large library ignored preview budget');
      // The surrounding smoke library can already contain many ordinary decorations.
      // Exercise the small-list renderer independently without deleting those records.
      const {mountPlacedDecorations}=await import('./js/placed-decorations.mjs'),small=document.createElement('section');small.id='small-placed-preview-test';document.querySelector('.theme-resource-editor').prepend(small);
      const smallList=mountPlacedDecorations(small,()=>saved.original.layers,()=>[{id:'small-test',key:'small-test',styleId:'X01',layerId:saved.original.layers[0].id,span:3,x:180,resource:theme.crossLayer.X01}],async action=>action());
      smallList.render();small.scrollIntoView({block:'center'});await sleep(200);
      const thumbnail=small.querySelector('svg');assert(thumbnail,'small visible list did not load a preview');
      smallList.render();assert(small.querySelector('svg')===thumbnail,'refresh rebuilt an unchanged preview');smallList.render(false);small.remove();
      $('theme-grid').querySelector('[data-slot="D02"]').click();assert(list.querySelectorAll('.theme-placed-row').length===existingDecorations+3,'selection rebuilt or lost placed entries');
      const setCount=value=>{const input=$('theme-background-count');input.value=String(value);input.dispatchEvent(new Event('input'));input.dispatchEvent(new Event('change'));return input;};
      $('theme-grid').querySelector('[data-slot="D00"]').click();
      const zeroSelect=$('theme-fields').querySelector('[aria-label="绘制书脊于"]');assert(zeroSelect,'D00 missing draw controls');zeroSelect.value='1';zeroSelect.dispatchEvent(new Event('change'));
      assert(Number($('theme-background-count').value)>0,'automatic count not displayed');setCount(2);
      assert($('theme-preview').querySelectorAll('.decorative-spine').length===2,'D00 count did not update preview');
      setCount(999);assert($('theme-background-count').value==='2'&&$('theme-preview').querySelectorAll('.decorative-spine').length===2&&$('toast').textContent==='超过绘制宽度下限，请重新输入。','invalid narrow spines changed D00');
      assert(Number(getComputedStyle($('toast')).zIndex)>Number(getComputedStyle($('theme-overlay')).zIndex),'width warning is behind theme dialog');
      $('theme-grid').querySelector('[data-slot="X02"]').click();const previous=$('theme-background-count').value;setCount(1);
      assert($('theme-background-count').value===previous&&$('toast').textContent==='超过绘制宽度上限，请重新输入。','wide spine not rejected');
      $('theme-grid').querySelector('[data-slot="D02"]').click();
      const builtinWidth=parseFloat($('theme-preview').querySelector('.theme-preview-object').style.width)/(parseFloat($('theme-preview').querySelector('.theme-preview-board').style.height)/22);
      const maximum=Math.floor((builtinWidth+1)/21);setCount(maximum);assert(Number($('theme-background-count').value)===maximum,'built-in trimmed bounds rejected valid count');
      setCount(maximum+1);assert(Number($('theme-background-count').value)===maximum,'built-in width validation disagrees with preview');
      $('theme-grid').querySelector('[data-slot="D02"]').click();const crossLabel=[...$('theme-fields').querySelectorAll('label')].find(el=>el.textContent==='是否跨层展示');
      const row=$('theme-fields').querySelector('.theme-background-controls'),quantity=$('theme-background-count');
      assert(row.getBoundingClientRect().top>=crossLabel.getBoundingClientRect().bottom,'background controls share cross checkbox row');
      assert(Math.abs(row.querySelector('select').getBoundingClientRect().top-quantity.getBoundingClientRect().top)<3,'draw count and layer select are not on same row');
      $('theme-grid').querySelector('[data-slot="X01"]').click();
      let themeSpan=$('theme-fields').querySelector('[aria-label="跨层层数"]');assert(themeSpan.min==='2','theme cross-layer minimum is not two');
      [...$('theme-fields').querySelectorAll('label')].find(el=>el.textContent==='是否跨层展示').querySelector('input').click();await sleep(30);
      const enabled=[...$('theme-fields').querySelectorAll('label')].find(el=>el.textContent==='是否跨层展示').querySelector('input');
      assert(!enabled.checked&&!$('theme-fields').querySelector('[aria-label="跨层层数"]')&&$('theme-preview').querySelectorAll('.theme-preview-row').length===1,'single-shelf decoration still presented as cross-layer');
      const previewObject=$('theme-preview').querySelector('.theme-preview-object').getBoundingClientRect(),previewBoard=$('theme-preview').querySelector('.theme-preview-board').getBoundingClientRect();
      assert(Math.abs(previewObject.bottom-previewBoard.bottom)<.1,'single-shelf preview does not extend to board lower edge');
      enabled.click();themeSpan=$('theme-fields').querySelector('[aria-label="跨层层数"]');themeSpan.value='3';themeSpan.dispatchEvent(new Event('input'));await sleep(30);
      const bg=$('theme-fields').querySelector('[aria-label="绘制书脊于"]');assert(bg.value==='all','theme every-layer setting not selected');
      assert($('theme-preview').querySelectorAll('.theme-preview-background').length===3,'theme preview missing multi-layer fake books');
      setCount(3);assert([...$('theme-preview').querySelectorAll('.theme-preview-background')].every(el=>el.children.length===3),'count did not apply to every preview layer');
      bg.value='2';bg.dispatchEvent(new Event('change'));assert($('theme-preview').querySelectorAll('.theme-preview-background').length===1,'theme preview did not remove other layers');
      bg.value='all';bg.dispatchEvent(new Event('change'));$('theme-save').click();
      for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await sleep(20);$('theme-use').click();for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await sleep(20);
      const stored=await api.themeView(theme.id);assert(stored.crossLayer.X01.backgroundCount===3&&stored.decorations.D00.backgroundCount===2,'count not persisted');
      assert(!(stored.crossLayer.X01.backgroundLayers.some((n,i)=>n!==i+1)),'theme setting not persisted');$('theme-close').click();
      assert([...document.querySelectorAll('#shelves [data-object-id="background-main"] .scene-painted-background')].every(el=>el.children.length===3),'placed decoration ignored theme count');
      const open=id=>{document.querySelector('#shelves [data-object-id="'+id+'"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:150}));[...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();return $('decoration-edit-overlay');};
      const commit=async edit=>{edit.querySelector('[data-action="save"]').click();for(let i=0;i<150&&$('decoration-edit-overlay');i++)await sleep(20);assert(!$('decoration-edit-overlay'),'save failed: '+edit.querySelector('[role="status"]').textContent);};
      let edit=open('background-main');assert(edit.querySelector('[aria-label="绘制假书脊"]').checked&&edit.querySelector('[aria-label="跨层显示"]').checked,'missing instance settings');
      const choice=edit.querySelector('[aria-label="作用于"]');choice.value='2';choice.dispatchEvent(new Event('change'));
      const waitPreview=async(test,message)=>{
        for(let i=0;i<150;i++){
          if(!edit.querySelector('.decoration-live-preview').hasAttribute('aria-busy')&&test())return;
          await sleep(20);
        }
        throw Error(message+': '+edit.querySelector('.decoration-preview-error').textContent);
      };
      await waitPreview(()=>edit.querySelectorAll('.decoration-live-preview [data-object-id="background-main"] .scene-painted-background').length===1,'live preview did not update background layers');await commit(edit);
      assert(count('background-main')===1&&count('background-neighbor')===3,'instance change affected neighbor');
      assert(JSON.stringify((await api.restore()).scene.items[0].backgroundLayers)==='[2]','instance override not stored');
      assert((await api.themeView(theme.id)).crossLayer.X01.backgroundLayers.length===3,'instance edit modified theme');
      edit=open('background-main');edit.querySelector('[aria-label="跨层显示"]').click();assert(getComputedStyle(edit.querySelector('[aria-label="跨层层数"]').parentElement).display==='none','cross settings did not collapse visually');
      await waitPreview(()=>edit.querySelector('.decoration-live-preview [data-object-id="background-main"]')?.dataset.previewSpan==='1','live preview did not update occupied shelves');await commit(edit);
      let item=(await api.restore()).scene.items.find(i=>i.id==='background-main');assert(item.span===1,'cross-layer toggle did not change occupied layers');
      const ratio=item.width/item.height;
      edit=open('background-main');edit.querySelector('[aria-label="跨层显示"]').click();const span=edit.querySelector('[aria-label="跨层层数"]');span.value='3';span.dispatchEvent(new Event('input'));edit.querySelector('[aria-label="绘制假书脊"]').click();await commit(edit);
      item=(await api.restore()).scene.items.find(i=>i.id==='background-main');assert(item.span===3&&item.backgroundLayers.length===3&&Math.abs(item.width/item.height-ratio)<1e-9,'cross-layer edit distorted geometry');
      assert(count('background-main')===3,'all layers not restored');
      edit=open('background-main');edit.querySelector('[aria-label="跨层显示"]').click();await commit(edit);
      item=(await api.restore()).scene.items.find(i=>i.id==='background-main');assert(item.span===1&&item.crossLayerEnabled===true,'single-shelf cross-layer mode not stored');
      const single=document.querySelector('#shelves [data-object-id="background-main"]'),singleRect=single.getBoundingClientRect(),board=[...document.querySelectorAll('#shelves > .shelf')].find(row=>row.dataset.layerId===item.layerId).querySelector('.shelf-board').getBoundingClientRect(),displayScale=Number($('shelf-frame').dataset.displayScale);
      assert(single.classList.contains('scene-single-cross')&&Number(getComputedStyle(single).zIndex)>2,'single-shelf cross-layer object not above book row');
      assert(Math.abs(singleRect.bottom-parseFloat(single.style.getPropertyValue('--scene-bottom-clip'))*displayScale-board.bottom)<.1,'single-shelf cross-layer clipping did not stop at board lower edge');
      edit=open('background-main');let one=edit.querySelector('[aria-label="跨层层数"]');assert(!edit.querySelector('[aria-label="跨层显示"]').checked&&one.min==='2'&&one.parentElement.hidden,'reopening editor presents one shelf as cross-layer');edit.querySelector('[aria-label="跨层显示"]').click();one.value='3';one.dispatchEvent(new Event('input'));await commit(edit);
      const beforeCancel=await api.restore();
      edit=open('background-main');const target=edit.querySelector('[aria-label="放置书层"]');target.value=target.options[target.options.length-1].value;
      target.dispatchEvent(new Event('change'));
      await waitPreview(()=>edit.querySelectorAll('.decoration-preview-canvas > [data-layer-id^="drop-row:"]').length===2,'missing projected shelves');
      edit.querySelector('[data-action="cancel"]').click();if(!$('confirm-overlay').classList.contains('hidden'))$('btn-confirm-ok').click();await sleep(20);
      const afterCancel=await api.restore();
      assert(!$('decoration-edit-overlay')&&JSON.stringify(afterCancel.layers)===JSON.stringify(beforeCancel.layers)&&JSON.stringify(afterCancel.scene)===JSON.stringify(beforeCancel.scene),'cancel changed shelves or saved placements');
      await dev.themeEditor.open('decorations');$('theme-placed-decorations').querySelector('[data-placed-id="'+id+'"] .theme-placed-edit').click();
      edit=$('decoration-edit-overlay');if(!edit.querySelector('[aria-label="绘制假书脊"]').checked)edit.querySelector('[aria-label="绘制假书脊"]').click();edit.querySelector('[aria-label="书架水平位置"]').value='1200';await commit(edit);
      const promoted=(await api.restore()).scene.items.find(i=>i.styleId==='D00');assert(promoted&&promoted.backgroundLayers[0]===1&&count(promoted.id)===1,'ordinary decoration fake books not applied');
      assert(dev.getBooks().map(b=>b.id).sort().join('|')===order,'editing lost or duplicated a book');
      await dev.themeEditor.open('decorations');assert($('theme-placed-decorations').querySelectorAll('.theme-placed-row').length===existingDecorations+3,'list stale after promoting single-layer decoration');
      // Add lightweight ordinary decorations to exercise the no-preview budget path.
      for(let i=0;i<10;i++){const next=await api.createDecoration(saved.original.layers[0].id,{pages:30,height:120,styleId:'D00',title:'列表预算 '+i});saved.ordinary.push(next.books.find(b=>b.title==='列表预算 '+i).id);dev.applyShelf(next);}
      assert($('theme-placed-decorations').querySelectorAll('.theme-placed-row').length===existingDecorations+13,'large list omitted entries');
      assert(!$('theme-placed-decorations').querySelector('svg')&&$('theme-placed-decorations').textContent.includes('省略预览'),'large list retained expensive previews');
      const remove=$('theme-placed-decorations').querySelector('[data-placed-id="'+saved.ordinary.at(-1)+'"] .theme-placed-remove');remove.click();
      for(let i=0;i<400&&$('theme-placed-decorations').querySelector('[data-placed-id="'+saved.ordinary.at(-1)+'"]');i++)await sleep(25);
      assert($('theme-placed-decorations').querySelectorAll('.theme-placed-row').length===existingDecorations+12,'list removal failed to refresh');
      $('theme-placed-decorations').scrollIntoView({block:'start'});await sleep(100);
    })()`);
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/decoration-background-list.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    await js(`document.querySelector('#theme-grid [data-slot="X01"]').click();document.querySelector('.theme-background-controls').scrollIntoView({block:'center'});document.getElementById('toast').classList.add('hidden');`);
    await writeFile(new URL('../.smoke-artifacts/decoration-background-controls.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    return {backgroundCount:true,countLimits:true,d00Count:true,separateRow:true,singleShelfCrossMode:true,singleShelfLowerEdge:true,everyLayer:true,themePreview:true,instanceOverride:true,spanToggle:true,proportionalSpan:true,canceledTailRows:true,ordinaryBackground:true,placedList:true,stablePreview:true,previewBudget:true,removeRefresh:true};
  } finally {
    await js(`(async()=>{const saved=window.__backgroundTest;if(!saved)return;document.getElementById('decoration-edit-overlay')?.remove();document.getElementById('theme-close').click();window.__bookshelfDev.applyShelf(await window.bookshelf.setScene(saved.original.scene));if(saved.ordinary.length)window.__bookshelfDev.applyShelf(await window.bookshelf.removeSpines(saved.ordinary));await window.bookshelf.themePreferences(saved.preferences);if(saved.id)await window.bookshelf.themeDelete(saved.id);await window.__bookshelfDev.themeEditor.reload();delete window.__backgroundTest;})()`);
  }
}
