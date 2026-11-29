import { readFile, writeFile, mkdir } from 'node:fs/promises';

// Runs inside the Electron renderer. A frame does not imply that the editor's
// scheduled preview has run, and an existing node may still show older inputs.
async function waitForInstancePreview(edit, id, matches = () => true) {
  const host = edit?.querySelector('.decoration-live-preview');
  const error = edit?.querySelector('.decoration-preview-error');
  const started = performance.now();
  const timeout = 5000;
  while (true) {
    const item = host?.querySelector(`[data-object-id="${id}"]`);
    const failed = error && !error.hidden;
    if (!failed && item && matches(item)) return item;

    const elapsedMs = Math.round(performance.now() - started);
    if (failed || !edit?.isConnected || elapsedMs >= timeout) {
      const bounds = host?.getBoundingClientRect();
      const diagnostic = {
        id,
        elapsedMs,
        error: failed ? error.textContent.trim() : null,
        editorConnected: !!edit?.isConnected,
        targetPresent: !!item,
        renderedIds: [...(host?.querySelectorAll('[data-object-id]') ?? [])]
          .map(node => node.dataset.objectId),
        target: item ? {
          width: item.style.width,
          x: item.dataset.previewX,
          edited: item.querySelector('svg')?.dataset.edited,
          interaction: item.querySelector('svg')?.dataset.interaction,
        } : null,
        previewSize: bounds ? [bounds.width, bounds.height] : null,
        windowSize: [innerWidth, innerHeight],
        visibility: document.visibilityState,
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      };
      throw new Error('Decoration editor: live shelf preview did not reach the expected state: ' + JSON.stringify(diagnostic));
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

export async function runDecorationEditorUiRegressions(win) {
  const font=await readFile(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',import.meta.url));
  const js=code=>win.webContents.executeJavaScript(code);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  try {
    await js(`(${async function (fontData, waitForPreview) {
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
      const assert=(ok,message)=>{if(!ok)throw new Error('Decoration editor: '+message);};
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const settle=async()=>{for(let i=0;i<300&&$('theme-overlay').classList.contains('theme-busy');i++)await sleep(20);assert(!$('theme-error').textContent,$('theme-error').textContent);};
      const cropLeft=async(host,percent)=>{
        const details=host.querySelector('details');if(details)details.open=true;
        host.querySelector('[data-mode="crop"]').click();await new Promise(r=>requestAnimationFrame(r));
        const stage=host.querySelector('.artwork-stage'),r=stage.getBoundingClientRect(),box=stage.querySelector('.artwork-image-boundary');
        const left=r.left+parseFloat(box.style.left),top=r.top+parseFloat(box.style.top),width=parseFloat(box.style.width);
        const capture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
        const event=(type,x,y)=>new PointerEvent(type,{bubbles:true,pointerId:1,button:0,clientX:x,clientY:y});
        stage.querySelector('[data-corner="nw"]').dispatchEvent(event('pointerdown',left,top));
        stage.dispatchEvent(event('pointermove',left+width*percent/100,top));stage.dispatchEvent(event('pointerup',left+width*percent/100,top));stage.setPointerCapture=capture;
      };
      window.__decorationEditorTest={original:await api.restore(),preferences:(await api.themeState()).preferences};
      const saved=window.__decorationEditorTest;
      const picture=document.createElement('canvas');picture.width=100;picture.height=300;picture.getContext('2d').fillRect(0,0,100,300);
      const theme=await api.themeSave({name:'装饰物编辑回归',foreground:[{image:picture.toDataURL(),x:98,y:100,width:20}],decorations:{D01:{image:picture.toDataURL(),span:1}},typography:{family:'serif',fontData,fontName:'Liberation Sans'}},true);saved.themeId=theme.id;
      await api.themePreferences({activeId:theme.id,showForeground:true});await dev.themeEditor.reload();
      await dev.themeEditor.open('decorations');
      assert(!document.querySelector('[aria-label="跨层层数"]') && document.querySelector('[aria-label="绘制书脊于"]').options.length===2,'single-row settings not collapsed');
      assert(!document.querySelector('.theme-cross-preview'),'single-row preview changed');
      assert(![...document.querySelectorAll('#theme-overlay button')].some(b=>b.textContent.includes('批量上传')||b.textContent==='整组恢复简洁资源'),'unused buttons remain');
      assert($('theme-restore-resource').hidden && getComputedStyle($('theme-restore-resource')).display==='none','custom theme still shows restore-simple control');
      assert(document.querySelector('#theme-placement [aria-label="跨层装饰物起始层"]'),'placement not below preview');
      [...document.querySelectorAll('#theme-fields label')].find(e=>e.textContent==='是否跨层展示').querySelector('input').click();
      const background=document.querySelector('[aria-label="绘制书脊于"]');background.value='2';background.dispatchEvent(new Event('change'));
      const names=document.querySelector('[aria-label="渲染书名"]');names.value=names.value.replace(/"[^"]*"/g,'"测试植物"');names.dispatchEvent(new Event('blur'));
      await new Promise(r=>requestAnimationFrame(r));
      assert(document.querySelectorAll('.theme-preview-row').length===2,'multi-row preview missing');
      assert(document.querySelector('.theme-preview-background .spine-title').textContent==='测试植物','preview background titles not rendered');
      $('theme-save').click();await settle();$('theme-use').click();await settle();
      $('theme-close').click();await sleep(20);assert($('theme-overlay').classList.contains('hidden'),'saved theme close prompted after section '+document.querySelector('#theme-tabs .active')?.textContent);
      dev.applyShelf(await api.setScene({items:[{id:'edit-one',styleId:'D01',layerId:saved.original.layers[0].id,span:2,width:230,x:150},{id:'edit-two',styleId:'D01',layerId:saved.original.layers[0].id,span:2,width:230,x:800}]}));
      const canonical=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))):v;
      const geometry=JSON.stringify(canonical(dev.getScene()));
      await dev.themeEditor.open('decorations');
      await cropLeft($('theme-fields'),15);
      $('theme-save').click();await settle();$('theme-use').click();await settle();
      assert(JSON.stringify(canonical(dev.getScene()))===geometry,'theme default edit changed placed geometry');
      assert(!document.querySelector('[data-object-id="edit-one"] svg').dataset.edited,'theme crop changed existing instance');
      $('theme-close').click();await sleep(20);assert($('theme-overlay').classList.contains('hidden'),'saved theme close prompted after section '+document.querySelector('#theme-tabs .active')?.textContent);
      const fontElement=document.querySelector('.decorative-spine .spine-title');
      await document.fonts.ready;assert(getComputedStyle(fontElement).fontFamily.includes('BookshelfImported'),'imported font not used');
      const beforeWidth=$('shelf-frame').getBoundingClientRect().width,bookOrder=dev.getBooks().map(b=>[b.id,b.layer,b.spineRealWidth]);
      await dev.themeEditor.open('shelf');
      const width=[...document.querySelectorAll('#theme-fields label')].find(e=>e.textContent==='书架整体缩放 %').querySelector('input');width.value='80';width.dispatchEvent(new Event('input'));
      $('theme-save').click();await settle();$('theme-use').click();await settle();$('theme-close').click();await sleep(20);assert($('theme-overlay').classList.contains('hidden'),'saved theme close prompted after section '+document.querySelector('#theme-tabs .active')?.textContent);
      assert(Math.abs($('shelf-frame').getBoundingClientRect().width/beforeWidth-.8)<.01,'shelf width not scaled');
      assert(JSON.stringify(dev.getBooks().map(b=>[b.id,b.layer,b.spineRealWidth]))===JSON.stringify(bookOrder),'width scaling repacked books');
      const fg=document.querySelector('.theme-foreground-object');fg.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100}));
      [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='关闭景片').click();
      for(let i=0;i<150&&document.querySelector('.theme-foreground-object');i++)await sleep(20);
      assert(!document.querySelector('.theme-foreground-object'),'foreground close failed');
      await dev.themeEditor.open('foreground');
      [...document.querySelectorAll('.theme-foreground-row label')].find(e=>e.textContent==='显示此景片').querySelector('input').click();
      $('theme-save').click();await settle();$('theme-use').click();await settle();$('theme-close').click();await sleep(20);assert($('theme-overlay').classList.contains('hidden'),'saved theme close prompted after section '+document.querySelector('#theme-tabs .active')?.textContent);assert(document.querySelector('.theme-foreground-object'),'foreground restore failed');

      // Right-click editing affects only the selected instance, never its theme or neighbor.
      const obj=document.querySelector('[data-object-id="edit-one"]');obj.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:200}));
      [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
      const edit=$('decoration-edit-overlay');assert(edit,'instance editor did not open');
      await waitForPreview(edit, 'edit-one');
      const live=edit.querySelector('.decoration-live-preview'),stage=edit.querySelector('.artwork-stage'),leftFields=edit.querySelector('.artwork-inputs'),rightFields=edit.querySelector('.decoration-placement');
      assert(live.querySelector('[data-object-id="edit-one"]'),'live shelf preview did not render selected decoration');
      assert(Math.abs(stage.getBoundingClientRect().top-live.getBoundingClientRect().top)<1&&Math.abs(leftFields.getBoundingClientRect().top-rightFields.getBoundingClientRect().top)<1,'image and shelf preview columns are not aligned');
      assert(Math.abs(leftFields.getBoundingClientRect().left-stage.getBoundingClientRect().left)<1&&Math.abs(rightFields.getBoundingClientRect().left-live.getBoundingClientRect().left)<1,'settings are not aligned with their preview columns');
      assert(getComputedStyle(leftFields.querySelector('label')).fontSize===getComputedStyle(rightFields.querySelector('label')).fontSize,'image/placement fonts differ');
      assert(!edit.textContent.includes('仅修改当前装饰物'),'instance-only footnote remains');
      const motion=edit.querySelector('[aria-label="使用内置动效"]'),effect=edit.querySelector('[aria-label="单击动效"]');
      assert(motion&&effect&&effect.options.length===3,'instance animation controls missing');
      if(!motion.checked)motion.click();effect.value='bounce';effect.dispatchEvent(new Event('change'));
      await cropLeft(edit,8);
      const sizeField=edit.querySelector('[aria-label="物体等比大小 %"]'),xField=edit.querySelector('[aria-label="书架水平位置"]');sizeField.value='80';sizeField.dispatchEvent(new Event('input'));xField.value='190';xField.dispatchEvent(new Event('input'));
      await waitForPreview(edit, 'edit-one', item => {
        const svg = item.querySelector('svg');
        return parseFloat(item.style.width) === 184 && item.dataset.previewX === '190'
          && svg?.dataset.edited === 'true' && svg.dataset.interaction === 'bounce';
      });
      assert((await api.restore()).scene.items.find(item=>item.id==='edit-one').x===150,'preview wrote changes before confirmation');
      edit.querySelector('[data-action="save"]').click();
      for(let i=0;i<150&&$('decoration-edit-overlay');i++)await sleep(20);
      assert(!$('decoration-edit-overlay'),'instance save failed');
      const changed=(await api.restore()).scene.items;
      assert(changed[0].width===184 && changed[0].x===190 && Math.abs(changed[0].artwork.left-8)<.01,'instance crop/size/move not persisted');
      assert(changed[0].useBuiltinInteraction===true&&changed[0].interaction==='bounce'&&document.querySelector('[data-object-id="edit-one"] svg').dataset.interaction==='bounce','instance motion not persisted or rendered');
      assert(changed[1].interaction===undefined&&(await api.themeView(theme.id)).decorations.D01.interaction!=='bounce','instance motion changed theme or neighbor');
      assert(changed[1].width===230 && changed[1].artwork.left===0,'neighbor was edited');
      assert(Math.abs((await api.themeView(theme.id)).decorations.D01.artwork.left-15)<.01,'instance edit modified theme');
      saved.beforeDrag=JSON.stringify((await api.restore()).scene);
      // Existing ordinary decorations can enter the same editor, including D00.
      const result=await api.createDecoration(saved.original.layers[0].id,{pages:100,height:240,styleId:'D00',title:'透明编辑回归'});dev.applyShelf(result);
      saved.ordinaryId=result.books.find(b=>b.title==='透明编辑回归').id;
      const normal=[...document.querySelectorAll('.spine')].find(el=>el.dataset.spineId===saved.ordinaryId);
      normal.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100}));
      [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
      $('decoration-edit-overlay').querySelector('[aria-label="书架水平位置"]').value='1100';
      $('decoration-edit-overlay').querySelector('[data-action="save"]').click();
      for(let i=0;i<150&&$('decoration-edit-overlay');i++)await sleep(20);
      assert(!$('decoration-edit-overlay'),'ordinary decoration editing failed');
      const promoted=(await api.restore()).scene.items.find(item=>item.styleId==='D00');assert(promoted && promoted.span===1,'ordinary decoration not preserved');
      dev.applyShelf(await api.setScene({items:changed}));
      saved.ordinaryId=null;$('bookshelf').scrollTop=0;dev.setZoomIndex(0);await sleep(100);
    }})(${JSON.stringify('data:font/ttf;base64,'+font.toString('base64'))}, ${waitForInstancePreview})`);

    await js(`(()=>{const object=document.querySelector('#shelves [data-object-id="edit-one"]');object.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:150}));[...document.querySelectorAll('.cursor-menu-item')].find(button=>button.textContent==='编辑模式').click();})()`);
    await js(`(${waitForInstancePreview})(document.getElementById('decoration-edit-overlay'), 'edit-one').then(() => true)`);
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/decoration-instance-editor.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    await js("document.querySelector('#decoration-edit-overlay [data-action=cancel]').click()");

    const dragOut=async()=>{
      const hit=await js(`(()=>{const obj=document.querySelector('[data-object-id="edit-one"]'),r=obj.getBoundingClientRect(),f=document.getElementById('shelf-frame').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(Math.max(95,r.top+40)),outside:Math.max(2,Math.round(f.left-30))};})()`);
      win.webContents.sendInputEvent({type:'mouseMove',x:hit.x,y:hit.y});
      win.webContents.sendInputEvent({type:'mouseDown',button:'left',modifiers:['leftButtonDown'],clickCount:1,x:hit.x,y:hit.y});
      win.webContents.sendInputEvent({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:hit.outside,y:hit.y});
      win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:hit.outside,y:hit.y});
      await wait(160);
      if(!await js(`!document.getElementById('confirm-overlay').classList.contains('hidden')`))throw new Error('Dragging decoration outside did not ask for removal: '+await js(`JSON.stringify({focused:document.hasFocus(),active:document.activeElement?.id,overlays:[...document.querySelectorAll('.overlay:not(.hidden)')].map(e=>e.id),hit:document.elementFromPoint(${hit.x},${hit.y})?.outerHTML?.slice(0,400)})`));
    };
    await dragOut();await js(`document.getElementById('btn-confirm-cancel').click()`);await wait(80);
    if(!await js(`JSON.stringify(window.__bookshelfDev.getScene())===window.__decorationEditorTest.beforeDrag`))throw new Error('Cancel outside removal changed placement');
    await dragOut();await js(`document.getElementById('btn-confirm-ok').click()`);await wait(200);
    if(await js(`window.__bookshelfDev.getScene().items.some(item=>item.id==='edit-one')`))throw new Error('Confirmed removal did not remove object');
    await js(`(()=>{document.querySelector('[data-object-id="edit-two"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100}));[...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='删除装饰物').click();})()`);await wait(150);
    // The click starts an asynchronous, durable transaction. A fixed 150ms
    // delay cannot establish that it has completed on a busy disk. The read
    // barrier joins the real transaction queue; still assert disk + UI state.
    const deletion=await js(`(async()=>{const pendingAt150ms=window.__bookshelfDev.getScene().items.map(item=>item.id),start=performance.now();const saved=await window.bookshelf.restore();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {pendingAt150ms,persisted:saved.scene.items.map(item=>item.id),displayed:window.__bookshelfDev.getScene().items.map(item=>item.id),barrierMs:performance.now()-start};})()`);
    console.log('DECORATION_DELETE_COMPLETION',JSON.stringify(deletion));
    if(deletion.persisted.length||deletion.displayed.length)throw new Error('Right click delete failed');
    await js(`(async()=>{await window.__bookshelfDev.themeEditor.open('decorations');await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`);
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/decoration-editor.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    return {collapsedSettings:true,multiRowPreview:true,customTitles:true,placementMoved:true,instanceCrop:true,independentDefaults:true,outsideConfirmation:true,contextDelete:true,ordinaryEditor:true,foregroundHideRestore:true,widthPreservesLayout:true,font:true};
  } finally {
    await js(`(async()=>{const saved=window.__decorationEditorTest;if(!saved)return;document.getElementById('theme-close').click();document.getElementById('decoration-edit-overlay')?.remove();if(saved.ordinaryId)await window.bookshelf.removeSpines([saved.ordinaryId]);window.__bookshelfDev.applyShelf(await window.bookshelf.setScene(saved.original.scene));await window.bookshelf.themePreferences(saved.preferences);if(saved.themeId)await window.bookshelf.themeDelete(saved.themeId);await window.__bookshelfDev.themeEditor.reload();delete window.__decorationEditorTest;})()`);
  }
}
