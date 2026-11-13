// Exercise resource URLs through Chromium, and verify local edits keep existing nodes.
export async function runThemePerformanceUiRegressions(win) {
  return win.webContents.executeJavaScript(`(${async function () {
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
    const assert=(ok,message)=>{if(!ok)throw new Error('Theme performance: '+message);};
    const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const prefs=(await api.themeState()).preferences;
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=512;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#2468ac';ctx.fillRect(0,0,128,512);
    const image=canvas.toDataURL(),spines=Object.fromEntries(Array.from({length:36},(_,i)=>['B'+String(i+1).padStart(2,'0'),{image}]));
    const theme=await api.themeSave({name:'资源复用回归',spines,decorations:{D01:{image,span:1,backgroundLayer:1}},foreground:[]},true);
    try {
      assert(theme.spines.B01.image.startsWith('themeasset:'),'Saved images still cross IPC as base64');
      const im=new Image();im.crossOrigin='anonymous';im.src=theme.spines.B01.image;await im.decode();
      assert(im.naturalWidth===128 && im.naturalHeight===512,'Runtime image was resized');
      ctx.clearRect(0,0,128,512);ctx.drawImage(im,0,0);const pixel=ctx.getImageData(10,10,1,1).data;
      assert(pixel[0]===36 && pixel[1]===104 && pixel[2]===172,'Protocol changed pixels or blocked image access');
      assert(JSON.stringify(theme).length<40000,'Theme state contains duplicated image payloads');
      await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
      const shelf=$('shelves').firstElementChild;
      await dev.themeEditor.open('spines');await frame();
      assert($('shelves').firstElementChild===shelf,'Opening the editor rebuilt the bookshelf');
      const slots=[...$('theme-grid').children],sample=$('theme-preview').querySelector('.theme-sample-spine');
      for(let i=1;i<10;i++)slots[i].click();
      assert(slots.every((el,i)=>$('theme-grid').children[i]===el),'Selecting a slot rebuilt the thumbnail grid');
      assert($('theme-preview').querySelector('.theme-sample-spine')===sample,'Selecting a spine rebuilt the preview');
      await dev.themeEditor.open('decorations');
      $('theme-fields').querySelector('details').open=true;await frame();
      const stage=$('theme-fields').querySelector('.artwork-stage'),art=stage.querySelector('svg'),preview=$('theme-preview').querySelector('svg');
      const stageImage=art.querySelector('image'),previewImage=preview.querySelector('image');
      const fakeBook=$('theme-preview').querySelector('.decorative-spine');
      const input=$('theme-fields').querySelector('[aria-label="图片水平位置 %"]');
      let changes=0;const observer=new MutationObserver(rs=>changes+=rs.filter(r=>r.type==='attributes'&&r.attributeName==='viewBox').length);
      observer.observe(preview,{attributes:true});
      const before=preview.getAttribute('viewBox');
      for(let i=1;i<=30;i++){input.value=String(i);input.dispatchEvent(new Event('input'));}
      await frame();observer.disconnect();
      assert(stage.querySelector('svg')===art && art.querySelector('image')===stageImage,'Editing recreated the source image');
      assert($('theme-preview').querySelector('svg')===preview && preview.querySelector('image')===previewImage,'Editing recreated the preview image');
      assert($('theme-preview').querySelector('.decorative-spine')===fakeBook,'Moving artwork rebuilt background books');
      assert(preview.getAttribute('viewBox')!==before && changes<=2,'Input updates were not coalesced per frame');
      return {localResourcePixels:true,compactIPC:true,openPreservesShelf:true,stableThumbnails:true,stablePreview:true,batchedEdits:true};
    } finally {
      $('theme-close').click();await api.themePreferences(prefs);await api.themeDelete(theme.id);await dev.themeEditor.reload();
    }
  }.toString()})()`);
}
