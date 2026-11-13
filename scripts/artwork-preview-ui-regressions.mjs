import {mkdir,writeFile} from 'node:fs/promises';

export async function runArtworkPreviewUiRegressions(win) {
  const js=code=>win.webContents.executeJavaScript(code),wait=ms=>new Promise(r=>setTimeout(r,ms));
  try {
    const points=await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
      const assert=(ok,message)=>{if(!ok)throw new Error('Artwork preview: '+message);};
      const settle=async()=>{for(let i=0;i<200&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));assert(!$('theme-error').textContent,$('theme-error').textContent);};
      window.__artPreview={original:await api.restore(),preferences:(await api.themeState()).preferences};
      const saved=window.__artPreview;
      const theme=await api.themeSave({name:'上传裁剪回归'},true);saved.id=theme.id;
      await api.themePreferences({activeId:theme.id,showForeground:false});await dev.themeEditor.reload();await dev.themeEditor.open('decorations');
      [...$('theme-grid').children].find(el=>el.textContent==='D02').click();
      const canvas=document.createElement('canvas');canvas.width=120;canvas.height=240;const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,60,240);ctx.fillStyle='#0000ff';ctx.fillRect(60,0,60,240);
      const blob=await new Promise(r=>canvas.toBlob(r));const file=new File([blob],'two-colors.png',{type:'image/png'});
      const input=$('theme-upload'),click=input.click;input.click=()=>{};[...$('theme-fields').querySelectorAll('button')].find(el=>el.textContent==='上传GIF图片').click();input.click=click;
      const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;input.dispatchEvent(new Event('change'));await settle();
      assert($('theme-preview').querySelector('[data-style-id="D02"] image'),'uploaded D02 did not replace preview');
      assert($('theme-preview').querySelector('image').getAttribute('href').startsWith('data:image/png'),'preview not using uploaded image');
      $('theme-fields').querySelector('details').open=true;$('theme-fields').querySelector('[data-mode="crop"]').click();
      const stage=$('theme-fields').querySelector('.artwork-stage');stage.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const box=stage.querySelector('.artwork-image-boundary'),r=stage.getBoundingClientRect(),x=r.left+parseFloat(box.style.left),y=r.top+parseFloat(box.style.top),w=parseFloat(box.style.width),h=parseFloat(box.style.height);
      assert(getComputedStyle(box).borderTopStyle==='dashed','image boundary is not dashed');
      return {from:{x:Math.round(x+w*.1),y:Math.round(y+h*.1)},to:{x:Math.round(x+w*.4),y:Math.round(y+h*.9)}};
    }})()`);
    win.webContents.sendInputEvent({type:'mouseMove',...points.from});
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...points.from});
    win.webContents.sendInputEvent({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],...points.to});
    win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...points.to});await wait(80);
    await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),saved=window.__artPreview;
      const assert=(ok,message)=>{if(!ok)throw new Error('Artwork preview: '+message);};
      const settle=async()=>{for(let i=0;i<200&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));assert(!$('theme-error').textContent,$('theme-error').textContent);};
      let art=$('theme-preview').querySelector('svg'),clip=art.querySelector('clipPath rect');
      assert(clip && Math.abs(Number(clip.getAttribute('x'))-12)<2 && Math.abs(Number(clip.getAttribute('width'))-36)<2,'physical drag did not crop uploaded preview');
      const before=art.getAttribute('viewBox'),scale=$('theme-fields').querySelector('[aria-label="图片等比缩放 %"]');scale.value='75';scale.dispatchEvent(new Event('input'));
      await new Promise(r=>requestAnimationFrame(r));
      art=$('theme-preview').querySelector('svg');assert(art.getAttribute('viewBox')!==before,'edit did not update preview live');
      // Zooming out must not reveal the blue pixels outside the retained red region.
      const svg=art.cloneNode(true);svg.setAttribute('width','120');svg.setAttribute('height','240');
      const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
      const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=120;canvas.height=240;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,120,240);URL.revokeObjectURL(url);
      const pixels=ctx.getImageData(0,0,120,240).data;let red=0,blue=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>100){if(pixels[i]>200)red++;if(pixels[i+2]>200)blue++;}
      assert(red>100 && blue===0,'cropped-away pixels visible after zooming out');
      const expected=art.getAttribute('viewBox');$('theme-save').click();await settle();$('theme-use').click();await settle();
      assert($('theme-preview').querySelector('svg').getAttribute('viewBox')===expected,'saved preview differs from edited preview');
      const resource=(await api.themeView(saved.id)).decorations.D02;assert(Math.abs(resource.artwork.left-10)<2 && resource.artwork.scale===.75,'crop not saved');
      saved.resource=resource;
      // Single-row backgrounds are available for both the last slot and D00.
      for(const slot of ['D36','D00']) {
        [...$('theme-grid').children].find(el=>el.textContent===slot).click();
        const select=$('theme-fields').querySelector('[aria-label="绘制书脊于"]');assert(select.options.length===2,slot+' background options missing');select.value='1';select.dispatchEvent(new Event('change'));
        const names=$('theme-fields').querySelector('[aria-label="渲染书名"]');names.value=names.value.replace(/"[^"]*"/g,'"'+slot+' 背景"');names.dispatchEvent(new Event('blur'));
        await new Promise(r=>requestAnimationFrame(r));
        assert($('theme-preview').querySelector('.decorative-spine .spine-title').textContent===slot+' 背景',slot+' background preview missing');
        $('theme-save').click();await settle();$('theme-use').click();await settle();
      }
      $('theme-close').click();
      dev.applyShelf(await api.setScene({items:[{id:'single-preview',styleId:'D00',layerId:saved.original.layers[0].id,span:1,width:150,x:800,height:353,anchorHeight:353},{id:'image-preview',styleId:'D02',layerId:saved.original.layers[0].id,span:1,width:100,x:1000,height:353,anchorHeight:353,artwork:resource.artwork}]}));
      assert(document.querySelector('[data-object-id="single-preview"] .decorative-spine .spine-title').textContent==='D00 背景','placed single-layer background missing');
      assert(document.querySelector('[data-object-id="image-preview"] svg').getAttribute('viewBox')===expected,'placed image differs from edited preview');
      const state=await api.createDecoration(saved.original.layers[0].id,{pages:100,height:240,styleId:'D00',title:'单层背景回归'});dev.applyShelf(state);saved.ordinary=state.books.find(b=>b.title==='单层背景回归').id;
      const normal=document.querySelector('[data-spine-id="'+saved.ordinary+'"]');assert(normal.querySelector('.decorative-spine .spine-title').textContent==='D00 背景','ordinary D00 background missing');
      normal.querySelector('.decorative-spine').click();assert(!$('settings-overlay').classList.contains('hidden')&&!$('spine-text-row').hidden,'fake spine did not open normal spine settings');$('btn-settings-cancel').click();
      await dev.themeEditor.open('decorations');[...$('theme-grid').children].find(el=>el.textContent==='D02').click();$('theme-fields').querySelector('details').open=true;$('theme-fields').querySelector('[data-mode="crop"]').click();$('theme-fields').querySelector('.artwork-stage').scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    }})()`);
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/artwork-preview.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    return {selectedUpload:true,physicalCrop:true,livePreview:true,croppedPixelCheck:true,savedPreview:true,singleLayerBackground:true,ordinaryD00:true};
  } finally {
    await js(`(async()=>{const s=window.__artPreview;if(!s)return;document.getElementById('theme-close').click();if(s.ordinary)await window.bookshelf.removeSpines([s.ordinary]);window.__bookshelfDev.applyShelf(await window.bookshelf.setScene(s.original.scene));await window.bookshelf.themePreferences(s.preferences);if(s.id)await window.bookshelf.themeDelete(s.id);await window.__bookshelfDev.themeEditor.reload();delete window.__artPreview;})()`);
  }
}
