import { runShelfScrollUiRegressions } from './shelf-scroll-ui-regressions.mjs';
import { runThemePerformanceUiRegressions } from './theme-performance-ui-regressions.mjs';
import { runShelfViewUiRegressions } from './shelf-view-ui-regressions.mjs';
import { runArtworkPreviewUiRegressions } from './artwork-preview-ui-regressions.mjs';
import { runDecorationEditorUiRegressions } from './decoration-editor-ui-regressions.mjs';
import { runInteractiveThemeUiRegressions } from './interactive-theme-ui-regressions.mjs';
import { runForegroundUiRegressions } from './foreground-ui-regressions.mjs';
import { runDecorationBackgroundUiRegressions } from './decoration-background-ui-regressions.mjs';
import { runThemeActionsUiRegressions } from './theme-actions-ui-regressions.mjs';
export async function runSceneUiRegressions(win) {
  const diagnostic=setInterval(async()=>{
    const page=await win.webContents.executeJavaScript('({stage:window.__sceneTestStage,frames:window.__sceneFrames,visibility:document.visibilityState,focus:document.hasFocus()})').catch(()=>({stage:'unavailable'}));
    console.log('SMOKE scene pending',JSON.stringify({...page,visible:win.isVisible(),focused:win.isFocused(),throttling:win.webContents.getBackgroundThrottling()}));
  },15000);
  try {
  const result = await win.webContents.executeJavaScript(`(${async function () {
    window.__sceneTestStage='initial setup';
    const api = window.bookshelf, dev = window.__bookshelfDev, $ = id => document.getElementById(id);
    const assert = (ok, message) => { if (!ok) throw new Error('Scene: ' + message); };
    const frames=window.__sceneFrames={requested:0,first:0,completed:0};
    const frame = () => new Promise(resolve => {frames.requested++;requestAnimationFrame(() => {frames.first++;requestAnimationFrame(()=>{frames.completed++;resolve()})})});
    await api.themePreferences({activeId:'simple',showForeground:false});
    window.__sceneTestStage='open foreground';await dev.themeEditor.open('foreground');
    window.__sceneTestStage='toggle foreground';
    assert(document.querySelectorAll('.theme-foreground-row').length===0,'simple theme contains a default foreground');
    const toggle=$('theme-foreground-visible'); assert(toggle && !toggle.disabled,'foreground toggle disabled in simple theme');
    toggle.click();
    for(let i=0;i<100 && !(await api.themeState()).preferences.showForeground;i++) await new Promise(r=>setTimeout(r,20));
    assert(!document.querySelector('#theme-foreground .theme-foreground-object'),'simple theme still shows an example');
    assert((await api.themeState()).preferences.showForeground,'foreground visibility was not persisted');
    window.__sceneTestStage='copy foreground';
    const edit=[...document.querySelectorAll('#theme-fields button')].find(b=>b.textContent==='复制主题并编辑前景');
    assert(edit && !edit.disabled,'no editable foreground entry from simple theme'); edit.click();
    for(let i=0;i<100 && $('theme-name').disabled;i++) await new Promise(r=>setTimeout(r,20));
    assert(!$('theme-name').disabled,'foreground copy did not enter editable theme');
    $('theme-close').click();
    window.__sceneTestStage='install examples';
    let snapshot = await api.installSceneExamples(); dev.applyShelf(snapshot); await dev.themeEditor.reload();
    window.__sceneTestStage='first scene frame';
    const plant = snapshot.scene.items[0];
    assert(plant.layerId === snapshot.layers[1].id, 'example did not start on second shelf');
    assert((await api.themeState()).theme.foreground[0].image, 'foreground not stored in theme');
    assert(!$('btn-scene-editor') && !$('scene-editor'), 'standalone scene menu remains');
    dev.setZoomIndex(0); await frame();
    const beforeIds = snapshot.books.map(book => book.id).join('|');
    const beforeWidths = snapshot.books.map(book => book.spineRealWidth).join('|');
    const scene = structuredClone(snapshot.scene);
    scene.items.push({...plant,id:'overlap'});
    let rejected = false;
    try { await api.setScene(scene); } catch { rejected = true; }
    assert(rejected, 'overlapping reservations accepted');
    assert((await api.restore()).scene.items.length === 1, 'failed edit changed scene');

    const verify = () => {
      const object = document.querySelector('#shelves .scene-cross-object');
      assert(object, 'plant not drawn');
      const box = object.getBoundingClientRect();
      const first = [...document.querySelectorAll('#shelves > .shelf')].find(row => row.dataset.layerId === plant.layerId);
      const second = first.nextElementSibling;
      const svg = object.querySelector('svg');
      const scale = box.width / 260;
      assert(Math.abs(box.top + 180 * scale - first.querySelector('.shelf-board').getBoundingClientRect().top) < 2, 'pot floats above/below first board');
      assert(Math.abs(box.bottom - second.querySelector('.shelf-board').getBoundingClientRect().top) < 2, 'leaves detached from second board');
      for (const row of [first,second]) for (const spine of row.querySelectorAll('.spine')) {
        const rect = spine.getBoundingClientRect();
        assert(rect.right <= box.left + 2 || rect.left >= box.right - 2, 'book overlaps reserved column');
      }
      assert(object.querySelectorAll('.scene-painted-background').length === 1, 'missing illustrated background books');
      assert(!object.querySelector('.spine, [data-spine-id], [draggable="true"]'), 'illustrated books became real books');
      const fakes=[...object.querySelectorAll('.decorative-spine')];
      assert(fakes.length>1 && fakes.every(el=>el.querySelector('.spine-title')), 'background bypasses the real spine renderer');
      const real=document.querySelector('#shelves .spine');
      assert(getComputedStyle(fakes[0]).boxShadow===getComputedStyle(real).boxShadow && getComputedStyle(fakes[0]).borderRadius===getComputedStyle(real).borderRadius,'background spine material differs from real spines');
      assert(fakes.every(el=>getComputedStyle(el).pointerEvents==='auto'),'background books cannot receive hover');
      assert(Math.abs(fakes[0].getBoundingClientRect().left-box.left)<2 && Math.abs(fakes.at(-1).getBoundingClientRect().right-box.right)<2,'background leaves wide horizontal margins');
      const bbox=svg.getBBox(), matrix=svg.getScreenCTM();
      const left=new DOMPoint(bbox.x,0).matrixTransform(matrix).x, right=new DOMPoint(bbox.x+bbox.width,0).matrixTransform(matrix).x;
      assert(Math.abs(left-box.left)<2 && Math.abs(right-box.right)<2,'artwork boundaries differ from occupied width');
      return svg;
    };
    window.__sceneTestStage='initial animation';
    let svg = verify();
    const transformBefore = document.querySelector('#shelves .scene-cross-object').style.cssText;
    const parts=[...svg.querySelectorAll('[data-motion]')];
    const resting=parts.map(part=>({opacity:getComputedStyle(part).opacity,transform:getComputedStyle(part).transform}));
    svg.dispatchEvent(new MouseEvent('click', {bubbles:true}));
    assert(svg.dataset.playing === 'true', 'click did not start plant animation');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Sample a known point on the running timeline, independent of CI timing.
    for(const animation of svg.getAnimations({subtree:true})){
      const timing=animation.effect.getTiming();animation.currentTime=Number(timing.delay)+Number(timing.duration)*.3;
    }
    assert(parts.some(part=>reduced?Number(getComputedStyle(part).opacity)<.95:getComputedStyle(part).transform!=='none'&&getComputedStyle(part).transform!=='matrix(1, 0, 0, 1, 0, 0)'), 'image animation has no visible '+(reduced?'opacity feedback':'motion'));
    if(reduced)assert(parts.every(part=>['none','matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(part).transform)),'reduced motion moved the image');
    console.log('SCENE_ANIMATION_MODE',reduced?'reduced':'normal');
    const count = svg.getAnimations({subtree:true}).length;
    svg.dispatchEvent(new MouseEvent('click', {bubbles:true}));
    assert(svg.getAnimations({subtree:true}).length === count, 'repeated clicks stacked animations');
    document.querySelector('.theme-foreground-object svg').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
    assert(document.querySelector('.theme-foreground-object svg').dataset.playing === 'true', 'chair keyboard animation failed');
    assert($('settings-overlay').classList.contains('hidden'), 'animation opened decoration settings');
    await Promise.all(svg.getAnimations({subtree:true}).map(animation => animation.finished)); await frame();
    assert(!svg.dataset.playing, 'plant did not return to idle');
    assert(parts.every((part,i)=>getComputedStyle(part).opacity===resting[i].opacity&&getComputedStyle(part).transform===resting[i].transform),'image animation did not restore its appearance');
    assert(document.querySelector('#shelves .scene-cross-object').style.cssText === transformBefore, 'animation changed placement');

    const chair = document.querySelector('.theme-foreground-object').getBoundingClientRect();
    $('bookshelf').scrollTop = 240; await frame(); verify();
    assert(Math.abs(document.querySelector('.theme-foreground-object').getBoundingClientRect().top - chair.top) < 1, 'window foreground scrolled with shelf');
    $('bookshelf').scrollTop = 0;
    dev.setZoomIndex(2); await frame(); verify();
    assert(Math.abs(document.querySelector('.theme-foreground-object').getBoundingClientRect().width - chair.width) < 1, 'shelf zoom resized window foreground');
    dev.openLayerZoom(snapshot.layers[1]); await frame();
    assert(document.querySelector('#layer-zoom-body .scene-cross-object'), 'zoomed view omitted part of cross-layer decoration');
    const moved = structuredClone(snapshot.scene); moved.items[0].x = 740;
    dev.applyShelf(await api.setScene(moved)); await frame();
    assert(dev.getScene().items[0].x===740 && Number.isFinite(document.querySelector('#layer-zoom-body .scene-cross-object').getBoundingClientRect().left), 'zoomed scene failed to restore the edited accurate position');
    document.getElementById('btn-layer-zoom-close').click();
    snapshot = await api.setScene({...snapshot.scene,items:[plant]}); dev.applyShelf(snapshot);

    // Populate the reserved layers with wide objects to exercise both lanes in the actual renderer.
    const targetLayer = snapshot.layers.find(layer => layer.id === plant.layerId);
    const originalIds=new Set(snapshot.books.map(book=>book.id));
    for (let i = 0; i < 16; i++) snapshot = await api.createDecoration(targetLayer.id, {pages:1500,height:300,styleId:'D03'});
    const wideFixtures=snapshot.books.filter(book=>!originalIds.has(book.id)).map(book=>book.id);
    dev.applyShelf(snapshot); await frame(); verify();
    const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    for(const id of wideFixtures){
      const record=snapshot.books.find(book=>book.id===id);
      const node=document.querySelector('#shelves [data-spine-id="'+CSS.escape(id)+'"]');
      const rect=node.closest('.shelf-books').getBoundingClientRect();
      assert(Math.abs((node.getBoundingClientRect().left-rect.left-rect.width/2)/scale+704-record.flowX)<2,'ordinary ornament drifted from accurate position');
    }
    const populatedIds = snapshot.books.map(book => book.id).join('|');
    const unreserved = await api.setScene({...snapshot.scene,items:[]});
    assert(unreserved.books.map(book => book.id).join('|') === populatedIds, 'removing plant removed/reordered books');
    dev.applyShelf(unreserved); await frame();
    assert(!document.querySelector('#shelves .scene-cross-object'), 'removed plant remains');
    snapshot = await api.setScene({...unreserved.scene,items:[plant]}); dev.applyShelf(snapshot);
    assert(snapshot.books.slice(0, beforeIds ? beforeIds.split('|').length : 0).map(book=>book.spineRealWidth).join('|') === beforeWidths, 'book dimensions changed');

    window.__sceneTestStage='uploaded resources';
    // Uploaded resources use the same geometry and interaction path as built-in art.
    const resourceTheme = (await api.themeState()).theme;
    const canvas=document.createElement('canvas'); canvas.width=200; canvas.height=900;
    canvas.getContext('2d').fillRect(0,0,200,900);
    const uploaded=await api.themeSave({...resourceTheme,crossLayer:{...resourceTheme.crossLayer,X02:{image:canvas.toDataURL(),interaction:'sway',width:180,span:3}}});
    await api.themePreferences({activeId:uploaded.id});
    await dev.themeEditor.reload();
    const triple={id:'uploaded-cross',styleId:'X02',width:180,span:3,layerId:snapshot.layers[0].id,x:20};
    dev.applyShelf(await api.setScene({...snapshot.scene,items:[plant,triple]})); await frame();
    const uploadedObject=document.querySelector('[data-object-id="uploaded-cross"]');
    assert(uploadedObject.querySelector('image'),'uploaded cross-layer style rendered as a fixed example');
    const bottom=[...document.querySelectorAll('#shelves > .shelf')][2].querySelector('.shelf-board').getBoundingClientRect().top;
    assert(Math.abs(uploadedObject.getBoundingClientRect().bottom-bottom)<2,'three-layer uploaded object misaligned');
    uploadedObject.querySelector('svg').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    assert(uploadedObject.querySelector('svg').dataset.playing==='true','uploaded style does not animate');
    dev.applyShelf(await api.setScene({...snapshot.scene,items:[plant]}));
    const themed = await api.themeState();
    const {sceneForStorage}=await import('./js/scene-model.mjs');
    const geometry=scene=>JSON.stringify(sceneForStorage(scene).items);
    await api.themePreferences({activeId:'simple'}); await dev.themeEditor.reload();
    assert(!document.querySelector('#theme-foreground .theme-foreground-object'), 'simple theme still has foreground');
    assert(geometry((await api.restore()).scene)===geometry(snapshot.scene),'theme switch changed saved cross-layer geometry');
    await api.themePreferences({activeId:themed.theme.id}); await dev.themeEditor.reload();
    assert(document.querySelector('.theme-foreground-object'), 'foreground not restored with theme');
    await dev.themeEditor.open('crossLayer');
    assert(document.querySelector('#theme-tabs .active').dataset.section==='decorations','cross-layer theme category missing');
    assert(document.querySelector('#theme-fields select[aria-label]'), 'placement layer selector missing');
    const initialCount=dev.getScene().items.length;
    const placeButton=[...document.querySelectorAll('#theme-placement button')].find(b=>b.textContent==='保存并放置到此层');
    placeButton.click();
    for(let i=0;i<100 && !$('theme-overlay').classList.contains('hidden');i++) await new Promise(r=>setTimeout(r,20));
    assert(dev.getScene().items.length===initialCount+1,'placing saved theme slot through editor failed');
    const added=dev.getScene().items.find(item=>item.id!==plant.id);
    assert(added.styleId==='X01' && added.span===2,'placement did not use saved theme defaults');
    dev.applyShelf(await api.setScene({...dev.getScene(),items:[plant]}));
    const secondId = snapshot.layers[snapshot.layers.findIndex(l=>l.id===plant.layerId)+1].id;
    dev.applyShelf(await api.deleteLayer(secondId));
    assert(dev.getScene().items.length === 0, 'deleting occupied layer left an orphaned plant');

    window.__sceneTestStage='reserved-row drops';
    // Real drop handlers: insert on either side of a reservation in a group with later rows.
    const original=await api.restore();
    const incoming=original.books.filter(book=>!book.decoration && book.spineRealWidth<65).slice(0,2);
    assert(incoming.length===2,'missing book fixtures for reserved-row drag');
    let fixture=await api.createLayer('拖放回归');
    const target=fixture.layers.at(-1), group=target.group;
    for(let i=0;i<14;i++) fixture=await api.createDecoration(target.id,{pages:2200,height:300,styleId:'D03'});
    fixture=await api.setScene({items:[{id:'drop-fixture',styleId:'X01',width:260,span:2,layerId:target.id,x:1000}]});
    dev.applyShelf(fixture); await frame();
    for(let i=0;i<incoming.length;i++) {
      const object=document.querySelector('[data-object-id="drop-fixture"]');
      const targetRow=[...document.querySelectorAll('#shelves > .shelf')].find(row=>row.dataset.layerId===target.id);
      targetRow.scrollIntoView({block:'center'});await frame();
      const rowBox=targetRow.getBoundingClientRect();
      const source=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===incoming[i].id);
      const dataTransfer=new DataTransfer(); source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));
      const dropTarget=i ? object.querySelector('image') : targetRow;
      const accurateBox=object.getBoundingClientRect();
      const point={bubbles:true,cancelable:true,dataTransfer,clientX:i?accurateBox.right+8:accurateBox.left-8,clientY:rowBox.bottom-30};
      dropTarget.dispatchEvent(new DragEvent('dragover',point));
      const preview=document.querySelector('.scene-drop-guide:not(.invalid)');
      assert(document.querySelector('.shelf-insert-guide')&&preview,'missing valid insertion preview');
      const proposed=preview.getBoundingClientRect();
      dropTarget.dispatchEvent(new DragEvent('drop',point));
      assert([...document.querySelectorAll('#shelves .spine')].some(el=>el.dataset.spineId===incoming[i].id),'optimistic render hid moved book before placement was computed');
      for(let wait=0;wait<150&&dev.getBooks().find(b=>b.id===incoming[i].id)?.group!==group;wait++)await new Promise(r=>setTimeout(r,20));
      assert(dev.getBooks().find(b=>b.id===incoming[i].id)?.group===group,'book did not commit the previewed drop');
      const placed=document.querySelector(`[data-spine-id="${CSS.escape(incoming[i].id)}"]`).getBoundingClientRect();
      const saved=dev.getBooks().find(b=>b.id===incoming[i].id);
      const scale=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      assert(Math.abs(proposed.left-(rowBox.left+rowBox.width/2+(saved.flowX-704)*scale))<2&&Math.abs(placed.width-proposed.width)<1,'drag preview differs from saved accurate position');
      assert(!document.querySelector('.shelf-insert-guide,.scene-drop-guide'),'book drop left transient hints');
    }
    for(let i=0;i<150 && !incoming.every(book=>dev.getBooks().find(b=>b.id===book.id)?.group===group);i++) await new Promise(r=>setTimeout(r,20));
    const dropped=await api.restore();
    for(const book of incoming) {
      const saved=dropped.books.find(b=>b.id===book.id);
      assert(saved && saved.layer===target.id && saved.flowRegion,'dropped book went to group tail or lost its region');
      assert([...document.querySelectorAll('#shelves .spine')].some(el=>el.dataset.spineId===book.id),'moved book missing from rendered shelf');
    }
    assert(dropped.books.length===fixture.books.length,'drag changed book count');
    assert($('confirm-overlay').classList.contains('hidden'),'decoration drop was misclassified as removal');
    await api.setScene({items:[]});
    for(const book of incoming) await api.moveSpines([book.id],book.layer);
    const testLayers=(await api.restore()).layers.filter(layer=>layer.group===group);
    for(const layer of testLayers.reverse()) await api.deleteLayer(layer.id);
    await api.reorder(original.books.map(book=>book.id));
    const recovered=await api.removeSpines(wideFixtures);
    for(let i=recovered.layers.length;i<6;i++)await api.createLayer('滚动验证');

    // Leave room for native vertical movement even when the full application
    // suite has left a nearly full shelf in the first group.
    const home=new Map(recovered.layers.slice(0,2).map(layer=>[layer.group,layer.id]));
    const used=new Map(),parking=new Map();
    for(const book of recovered.books) {
      if(!home.has(book.group))continue;
      const width=(used.get(book.group)||0)+book.spineRealWidth+3;
      if(width<=600){used.set(book.group,width);continue;}
      const layerId=home.get(book.group);
      if(!parking.has(layerId))parking.set(layerId,[]);
      parking.get(layerId).push(book.id);
    }
    if(parking.size) {
      const extra=await api.createLayer('拖放容量验证'),temporary=extra.layers.at(-1);
      await api.moveSpines([...parking.values()].flat(),temporary.id);
      window.__sceneParking={moves:[...parking],group:temporary.group};
    }
    dev.applyShelf(await api.restore());

    // Leave the requested example visible for visual inspection.
    snapshot = await api.installSceneExamples(); dev.applyShelf(snapshot); await dev.themeEditor.reload();
    dev.setZoomIndex(0); $('bookshelf').scrollTop = 0; await frame();
    return { reservations:true, overlapRejected:true, clickAnimation:true, scroll:true, zoom:true, removal:true, layerDeletion:true, scene:snapshot.scene };
  }} )()`).catch(async error=>{
    const stage=await win.webContents.executeJavaScript('window.__sceneTestStage').catch(()=>'?');
    throw new Error(`Scene initial script (${stage}): ${error?.message||error?.name||String(error)}`);
  });
  const measure = () => win.webContents.executeJavaScript(`(${function () {
    const dev = window.__bookshelfDev, plant = dev.getScene().items[0];
    const rows = [...document.querySelectorAll('#shelves > .shelf')];
    const first = rows.find(row => row.dataset.layerId === plant.layerId);
    const object = document.querySelector('#shelves .scene-cross-object').getBoundingClientRect();
    const chair = document.querySelector('.theme-foreground-object').getBoundingClientRect();
    const top = first.querySelector('.shelf-board').getBoundingClientRect().top;
    const bottom = first.nextElementSibling.querySelector('.shelf-board').getBoundingClientRect().top;
    // Raster resources use an image hit box; test its outer boundary, not retired SVG paths.
    const blankHit = document.elementFromPoint(chair.left - 2, chair.top + 2);
    const hitBox=document.querySelector('#shelves .scene-object-hit')?.getBoundingClientRect()||object;
    return { viewport: innerWidth, chairWidth:chair.width, potError:Math.abs(object.top + object.width / 260 * 180 - top), leafError:Math.abs(object.bottom - bottom),
      outsidePassesThrough:!blankHit?.closest('.theme-foreground-object'),
      books:dev.getBooks().map(book=>[book.id,book.layer,book.spineRealWidth]),
      targetX:Math.round(object.left+(500-plant.x)*object.width/260),
      hit:{x:Math.round(hitBox.left+hitBox.width*.5),y:Math.round(hitBox.top+hitBox.height*.5)} };
  }} )()`);
  const before = await measure(), size = win.getSize();
  win.setSize(1100, 740);
  // The app intentionally debounces resize; wait for layout to settle as well as the viewport.
  await new Promise(resolve=>setTimeout(resolve,450));
  const resized = await measure();
  if (resized.viewport === before.viewport || resized.potError > 2 || resized.leafError > 2 || JSON.stringify(resized.books) !== JSON.stringify(before.books)) throw new Error('Scene resize changed layout or detached the plant');
  if (Math.abs(resized.chairWidth / before.chairWidth - resized.viewport / before.viewport) > .02 || !resized.outsidePassesThrough) throw new Error('Foreground resize / image hit boundary failed');
  win.setSize(...size); await new Promise(resolve=>setTimeout(resolve,450));
  const restored = await measure();
  const settledScene=async(predicate,label)=>{
    const deadline=Date.now()+10000;
    while(Date.now()<deadline) {
      const state=await win.webContents.executeJavaScript(`(async()=>{
        await window.bookshelf.restore();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return window.__bookshelfDev.getScene();
      })()`);
      if(predicate(state))return state;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error('Scene commit did not settle: '+label);
  };
  win.focus();
  win.webContents.sendInputEvent({type:'mouseDown',button:'left',modifiers:['leftButtonDown'],clickCount:1,...restored.hit});
  win.webContents.sendInputEvent({type:'mouseMove',modifiers:['leftButtonDown'],...restored.hit,x:restored.targetX});
  await new Promise(r=>setTimeout(r,80));
  const guides = await win.webContents.executeJavaScript("document.querySelectorAll('.shelf-insert-guide').length");
  if(guides!==2) throw new Error('Dragging did not preview a viable position in both occupied rows');
  win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...restored.hit,x:restored.targetX});
  await new Promise(r=>setTimeout(r,200));
  const movedScene = await settledScene(scene=>scene.items[0].x<result.scene.items[0].x,'horizontal drag');
  if(movedScene.items[0].x>=result.scene.items[0].x) throw new Error('Physical drag did not move shared column');
  result.scene=movedScene;
  Object.assign(restored,await measure());
  const vertical=await win.webContents.executeJavaScript(`(()=>{const rows=[...document.querySelectorAll('#shelves > .shelf')];return {delta:rows[0].querySelector('.shelf-board').getBoundingClientRect().top-rows[1].querySelector('.shelf-board').getBoundingClientRect().top,first:rows[0].dataset.layerId};})()`);
  const dragTo = async (dy, cancel=false) => {
    const hit=(await measure()).hit;
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',modifiers:['leftButtonDown'],clickCount:1,...hit});
    win.webContents.sendInputEvent({type:'mouseMove',modifiers:['leftButtonDown'],x:hit.x,y:Math.round(hit.y+dy)});
    await new Promise(r=>setTimeout(r,60));
    if(!cancel&&!(await win.webContents.executeJavaScript("!!document.querySelector('.shelf-insert-guide')")))
      throw Error('Vertical test destination did not have a valid insertion preview');
    if(cancel) await win.webContents.executeJavaScript("document.querySelector('#shelves .scene-cross-object').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:hit.x,y:Math.round(hit.y+dy)});
    await new Promise(r=>setTimeout(r,160));
    if(cancel)return win.webContents.executeJavaScript('(async()=>{await window.bookshelf.restore();return window.__bookshelfDev.getScene();})()');
    return settledScene(scene=>scene.items[0].layerId===vertical.first,'vertical drag');
  };
  const cancelled=await dragTo(vertical.delta,true);
  if(JSON.stringify(cancelled)!==JSON.stringify(result.scene)) throw new Error('Escape changed the saved placement');
  const upward=await dragTo(vertical.delta);
  if(upward.items[0].layerId!==vertical.first) throw new Error('Vertical drag did not move all linked rows');
  await win.webContents.executeJavaScript(`window.bookshelf.setScene(${JSON.stringify(result.scene)}).then(window.__bookshelfDev.applyShelf)`);
  Object.assign(restored,await measure());
  win.webContents.sendInputEvent({type:'mouseDown',button:'left',modifiers:['leftButtonDown'],clickCount:1,...restored.hit});
  win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...restored.hit});
  await new Promise(resolve=>setTimeout(resolve,100));
  const clicked = await win.webContents.executeJavaScript("document.querySelector('#shelves .scene-cross-object svg').dataset.playing === 'true'");
  if (!clicked) throw new Error('Physical mouse click did not reach plant');
  await win.webContents.executeJavaScript(`(async()=>{
    const saved=window.__sceneParking;if(!saved)return;
    const api=window.bookshelf;
    for(const [layerId,ids] of saved.moves)await api.moveSpines(ids,layerId);
    const rows=(await api.restore()).layers.filter(layer=>layer.group===saved.group);
    for(const layer of rows.reverse())await api.deleteLayer(layer.id);
    window.__bookshelfDev.applyShelf(await api.restore());delete window.__sceneParking;
  })()`);
  await win.webContents.executeJavaScript(`(async()=>{const svg=document.querySelector('#shelves .scene-cross-object svg');await Promise.all(svg.getAnimations({subtree:true}).map(a=>a.finished)); svg.blur(); document.getElementById('bookshelf').scrollTop=125; document.getElementById('toast').classList.add('hidden'); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`);
  const step=async(name,run)=>{try{return await run(win)}catch(error){throw new Error(`Scene ${name}: ${error?.message||error?.name||String(error)}`)}};
  const foregroundEditing=await step('foreground editing',runForegroundUiRegressions);
  const interactiveThemes=await step('interactive themes',runInteractiveThemeUiRegressions);
  const decorationEditing=await step('decoration editing',runDecorationEditorUiRegressions);
  const artworkPreview=await step('artwork preview',runArtworkPreviewUiRegressions);
  const shelfScroll=await step('shelf scroll',runShelfScrollUiRegressions);
  const themePerformance=await step('theme performance',runThemePerformanceUiRegressions);
  const shelfView=await step('shelf view',runShelfViewUiRegressions);
  const decorationBackground=await step('decoration background',runDecorationBackgroundUiRegressions);
  const themeActions=await step('theme actions',runThemeActionsUiRegressions);
  return {...result, themeActions, decorationBackground, shelfView, themePerformance, shelfScroll, artworkPreview, foregroundEditing, interactiveThemes, decorationEditing, resize:true, imageBoundaryHitTest:true, mouseClick:true, drag:true, verticalDrag:true, cancelDrag:true};
  }finally{clearInterval(diagnostic)}
}
