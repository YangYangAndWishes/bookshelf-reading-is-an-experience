import { createCanvas, GifEncoder } from '@napi-rs/canvas';

export async function runInteractiveThemeUiRegressions(win) {
  const canvas=createCanvas(32,64),context=canvas.getContext('2d'),encoder=new GifEncoder(32,64,{repeat:0});
  for(const color of ['red','green','blue']) {
    context.fillStyle=color;context.fillRect(0,0,32,64);
    encoder.addFrame(new Uint8Array(context.getImageData(0,0,32,64).data.buffer),32,64,{delay:160});
  }
  const gif=encoder.finish().toString('base64');encoder.dispose();
  return win.webContents.executeJavaScript(`(${async function (gif) {
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
    const assert=(ok,message)=>{if(!ok)throw new Error('Interactive theme: '+message);};
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const settle=async()=>{for(let i=0;i<300&&$('theme-overlay').classList.contains('theme-busy');i++)await wait(20);assert(!$('theme-error').textContent,$('theme-error').textContent);};
    const original=await api.restore(),prefs=(await api.themeState()).preferences;
    const seed=document.createElement('canvas');seed.width=32;seed.height=64;seed.getContext('2d').fillRect(0,0,32,64);const theme=await api.themeSave({name:'互动编辑回归',crossLayer:{X01:{image:seed.toDataURL(),span:2}}},true);let testLayer;
    try {
      await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
      const {readThemeImage}=await import('./js/theme-upload.mjs');
      const {themeObjectArt}=await import('./js/scene-art.mjs');
      const bytes=Uint8Array.from(atob(gif),c=>c.charCodeAt(0));
      const file=new File([bytes],'test.gif',{type:'image/gif'});
      const resource=await readThemeImage(file);
      assert(resource.animation.frames.length===3,'GIF frames lost at decode');
      assert(resource.animation.frames.every(f=>f.image.startsWith('data:image/png;')),'original GIF retained');
      const art=themeObjectArt(resource);Object.assign(art.style,{position:'fixed',left:'100px',top:'100px',width:'32px',height:'64px'});document.body.append(art);const image=art.querySelector('image');
      await wait(200);assert(image.getAttribute('href')===resource.image && !art.dataset.playing,'GIF played at rest');
      art.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(220);
      assert(image.getAttribute('href')!==resource.image && art.dataset.playing,'GIF did not advance');
      art.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(340);
      assert(!art.dataset.playing && image.getAttribute('href')===resource.image,'GIF looped/restarted or failed to restore first frame');art.remove();
      const built=themeObjectArt({...resource,useBuiltinInteraction:true,interaction:'bounce'});document.body.append(built);
      built.playInteraction();await wait(200);
      assert(built.getAnimations().length && built.querySelector('image').getAttribute('href')===resource.image,'builtin effect played GIF too');built.remove();
      const single=await readThemeImage(file,false);assert(!single.animation,'noninteractive upload retained animation');

      // Exercise the actual file input and checkbox, then persistence and the foreground renderer.
      await dev.themeEditor.open('foreground');
      const upload=[...document.querySelectorAll('.theme-foreground-actions button')].find(b=>b.textContent==='导入...');
      const input=$('theme-upload'),nativeClick=input.click;input.click=()=>{};upload.click();input.click=nativeClick;
      const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;input.dispatchEvent(new Event('change'));await settle();
      const row=document.querySelector('.theme-foreground-row');
      const builtin=[...row.querySelectorAll('label')].find(e=>e.textContent==='使用内置互动').querySelector('input');
      assert(!builtin.checked && row.querySelector('[aria-label="单击互动"]').disabled,'uploaded GIF enabled builtin interaction');
      builtin.click();assert(!document.querySelector('.theme-foreground-row [aria-label="单击互动"]').disabled,'checkbox did not enable effects');
      [...document.querySelectorAll('.theme-foreground-row label')].find(e=>e.textContent==='使用内置互动').querySelector('input').click();
      $('theme-save').click();await settle();$('theme-use').click();await settle();
      const saved=(await api.themeState()).theme;
      assert(saved.foreground[0].animation.frames.length===3 && saved.foreground[0].useBuiltinInteraction===false,'GIF not persisted');
      const live=document.querySelector('#theme-foreground svg');live.playInteraction();await wait(220);
      assert(live.querySelector('image').getAttribute('href')!==saved.foreground[0].image,'saved foreground does not play');await wait(350);

      // Existing instances keep their settings. Newly placed instances use the saved span.
      dev.applyShelf(await api.setScene({items:[{id:'span-test',styleId:'X01',layerId:original.layers[0].id,x:0,width:260,span:2}]}));
      await dev.themeEditor.open('crossLayer');
      assert(!document.querySelector('#theme-tabs [data-section="crossLayer"]'),'tabs not merged');
      assert(!document.querySelector('#theme-fields [aria-label="示例"]'),'retired example dropdown remains');
      assert(![...document.querySelectorAll('#theme-fields button')].some(b=>b.textContent.includes('使用内置')),'example buttons remain');
      const span=document.querySelector('[aria-label="跨层层数"]');span.value='3';span.dispatchEvent(new Event('input'));
      const background=document.querySelector('[aria-label="绘制书脊于"]');background.value='3';background.dispatchEvent(new Event('change'));
      $('theme-save').click();await settle();$('theme-use').click();await settle();
      let scene=(await api.restore()).scene,placed=scene.items[0];
      assert(placed.span===2&&placed.width===260,'default span changed existing placement');
      document.querySelector('#theme-placement button').click();await settle();
      scene=(await api.restore()).scene;placed=scene.items.find(item=>item.id!=='span-test');
      assert(placed.span===3&&placed.height,'new instance missed saved span');
      const object=document.querySelector('[data-object-id="'+placed.id+'"]'),svg=object.querySelector('svg'),box=object.getBoundingClientRect();
      const view=svg.viewBox.baseVal;assert(Math.abs(box.width/box.height-view.width/view.height)<.01,'cross-layer art stretched');
      const fakes=object.querySelectorAll('.scene-painted-background');assert(fakes.length===1,'fake spines drawn on multiple rows');
      const third=[...document.querySelectorAll('#shelves > .shelf')][2].querySelector('.shelf-board').getBoundingClientRect().top;
      assert(Math.abs(fakes[0].getBoundingClientRect().top-third)<2,'fake spines not on selected third row');
      const fake=object.querySelector('.decorative-spine');fake.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      assert(!svg.dataset.playing && !$('settings-overlay').classList.contains('hidden'),'fake click should edit its spine without triggering decoration interaction');
      $('btn-settings-cancel').click();
      await api.themePreferences({activeId:'simple'});await dev.themeEditor.reload();
      const {sceneForStorage}=await import('./js/scene-model.mjs');
      const canonical=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))):v;
      const savedGeometry=value=>canonical(sceneForStorage(value).items);
      assert(JSON.stringify(savedGeometry((await api.restore()).scene))===JSON.stringify(savedGeometry(scene)),'theme switching changed saved geometry');
      await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
      await dev.themeEditor.open('crossLayer');
      const cross=[...document.querySelectorAll('#theme-fields label')].find(e=>e.textContent==='是否跨层展示').querySelector('input');cross.click();
      $('theme-save').click();await settle();$('theme-use').click();await settle();assert((await api.restore()).scene.items[0].span===2,'theme disabled an existing instance span');

      // Impossible edits are rejected before modifying theme or shelf.
      const empty=await api.createLayer('层数校验');testLayer=empty.layers.at(-1).id;
      dev.applyShelf(await api.setScene({items:[{id:'span-test',styleId:'X01',layerId:testLayer,x:0,width:260,span:1}]}));
      await dev.themeEditor.open('crossLayer');
      [...document.querySelectorAll('#theme-fields label')].find(e=>e.textContent==='是否跨层展示').querySelector('input').click();
      $('theme-use').click();
      for(let i=0;i<100&&$('theme-overlay').classList.contains('theme-busy');i++)await wait(20);
      assert((await api.restore()).scene.items[0].span===1&&(await api.themeView(theme.id)).crossLayer.X01.span===2,'default change resized final-row instance');
      return {gifUpload:true,playOnce:true,builtinToggle:true,mergedTabs:true,spanUpdate:true,proportionalSize:true,backgroundLayer:true,invalidEditPreserved:true};
    } finally {
      $('theme-close').click();await wait(20);if(!$('confirm-overlay').classList.contains('hidden'))$('btn-confirm-ok').click();await wait(20);dev.applyShelf(await api.setScene(original.scene));
      if(testLayer)dev.applyShelf(await api.deleteLayer(testLayer));
      await api.themePreferences(prefs);await api.themeDelete(theme.id);await dev.themeEditor.reload();
    }
  }})(${JSON.stringify(gif)})`);
}
