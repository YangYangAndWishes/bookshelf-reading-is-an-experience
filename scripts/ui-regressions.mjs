import {mkdir,writeFile} from 'node:fs/promises';

export async function runUiRegressions(win) {
  const result = await win.webContents.executeJavaScript(`(async () => {
    const dev = window.__bookshelfDev;
    const wait = async (condition) => {
      for (let i = 0; i < 100; i++) {
        if (await condition()) return;
        await new Promise(r => setTimeout(r, 30));
      }
      throw new Error('Timed out waiting for UI state');
    };
    const book = dev.getBooks().find(b => !b.decoration && b.type !== 'pdf');
    if (!book) throw new Error('No text book for style regression');
    const beforeZoom=JSON.stringify(dev.getBooks().map(value=>[value.id,value.layer,value.spineRealWidth]));
    dev.openLayerZoom(dev.getLayers().find(layer=>layer.id===book.layer));
    const zoomSpine=[...document.querySelectorAll('#layer-zoom-body .spine')].find(el=>el.dataset.spineId===book.id);
    zoomSpine.scrollIntoView({block:'center'});zoomSpine.click();
    await wait(()=>!document.getElementById('cover-overlay').classList.contains('hidden'));
    const coverRect=document.getElementById('cover').getBoundingClientRect();
    if(!document.elementFromPoint(coverRect.left+coverRect.width/2,coverRect.top+coverRect.height/2)?.closest('#cover-overlay'))throw new Error('Zoom view masks the book cover');
    if(document.getElementById('layer-zoom-overlay').classList.contains('hidden')||JSON.stringify(dev.getBooks().map(value=>[value.id,value.layer,value.spineRealWidth]))!==beforeZoom)throw new Error('Opening a zoomed spine changed the shelf or closed the inspection view');
    dev.closeCover();
    if(document.getElementById('layer-zoom-overlay').classList.contains('hidden'))throw new Error('Closing the cover did not return to shelf inspection');
    document.getElementById('btn-layer-zoom-close').click();
    await dev.openCover(book);
    dev.openSettings();
    const modeRow=document.querySelector('#settings-overlay .settings-modes');
    const modeLabels=[...modeRow.querySelectorAll('.settings-option')].map(label=>label.textContent.trim());
    if(JSON.stringify(modeLabels)!==JSON.stringify(['主题书脊']))throw new Error('Spine mode labels are incorrect');
    const rowButtons=[...modeRow.querySelectorAll('.btn')];
    if(JSON.stringify(rowButtons.map(b=>b.textContent.trim()))!==JSON.stringify(['主题书脊','导入书脊','制作书脊','恢复默认']))throw Error('Spine action row differs');
    const rowControls=rowButtons.map(control=>control.getBoundingClientRect());
    if(!modeRow.contains(document.getElementById('btn-auto-spine-style'))||rowControls.some(rect=>Math.abs(rect.top+rect.height/2-rowControls[0].top-rowControls[0].height/2)>1))throw new Error('Spine mode controls are not on one row');
    if(document.getElementById('spine-style-selection-state'))throw new Error('Spine selection footnote remains');
    const defaultCss=getComputedStyle(document.getElementById('btn-auto-spine-style'));
    for(const label of modeRow.querySelectorAll('label')) {
      const css=getComputedStyle(label);
      if(['fontSize','fontFamily','fontWeight','backgroundColor','borderRadius','borderColor'].some(key=>css[key]!==defaultCss[key]))throw new Error('Spine mode button styling differs from Restore');
    }
    const pages = document.getElementById('spine-pages-input');
    const textInput=document.getElementById('spine-text-input'),extension=document.getElementById('spine-show-extension');
    const originalIdentity=JSON.stringify([book.id,book.path,book.fileName,book.title]);
    if(textInput.value!==(book.spineText??book.title)||!extension.checked)throw Error('Spine text defaults differ from the displayed filename');
    const alias='<b>自定书名</b> & 📖';
    textInput.value=alias;textInput.dispatchEvent(new Event('input'));
    extension.click();
    const colorMode = document.querySelector('input[name="spine-mode"][value="color"]');
    colorMode.checked = true;
    colorMode.dispatchEvent(new Event('change'));
    const previewText=document.querySelector('#spine-preview .spine-title');
    if(previewText.textContent!==alias||previewText.children.length||document.querySelector('#spine-preview .type-tag'))throw Error('Spine text preview is unsafe or ignores extension visibility');
    document.querySelector('#spine-color-list [data-style-id="B04"]').click();
    pages.value = '432';
    pages.dispatchEvent(new Event('input'));
    const preview=document.getElementById('spine-preview'),previewRect=preview.getBoundingClientRect();
    if(Math.abs(previewRect.width/previewRect.height-parseFloat(preview.style.width)/parseFloat(preview.style.height))>1e-5)throw new Error('Spine preview distorts the aspect ratio');
    document.getElementById('btn-settings-save').click();
    await wait(() => document.getElementById('settings-overlay').classList.contains('hidden'));
    dev.openSettings();
    if (document.querySelector('#spine-color-list .active').dataset.styleId !== 'B04' || pages.value !== '432') throw new Error('Reopened editor has stale style');
    if(textInput.value!==alias||extension.checked)throw Error('Reopened settings lost display preferences');
    const saved=(await window.bookshelf.restore()).books.find(value=>value.id===book.id);
    if(saved.spineText!==alias||saved.showExtension!==false||JSON.stringify([saved.id,saved.path,saved.fileName,saved.title])!==originalIdentity)throw Error('Display preferences changed file identity or failed to persist');
    textInput.value='取消这次更改';textInput.dispatchEvent(new Event('input'));extension.click();
    document.getElementById('btn-settings-cancel').click();
    dev.openSettings();
    if(textInput.value!==alias||extension.checked)throw Error('Cancelled edits were retained');
    textInput.value='';textInput.dispatchEvent(new Event('input'));
    if(document.querySelector('#spine-preview .spine-title').textContent!=='')throw Error('Empty spine text fell back to filename');
    document.getElementById('btn-settings-cancel').click();
    let rejected=false;
    try{await window.bookshelf.setSpineStyle(book.id,{mode:'color',spineText:42,showExtension:false});}catch{rejected=true;}
    if(!rejected||(await window.bookshelf.restore()).books.find(value=>value.id===book.id).spineText!==alias)throw Error('Invalid IPC text was accepted or changed saved data');

    // Upload through the real input, save, reopen without leaving the cover.
    dev.openSettings();
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'regression.png', { type: 'image/png' }));
    const input = document.getElementById('spine-image-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
    await wait(() => document.querySelector('input[name="spine-mode"][value="image"]').checked);
    document.getElementById('btn-settings-save').click();
    await wait(() => document.getElementById('settings-overlay').classList.contains('hidden'));
    dev.openSettings();
    if (document.getElementById('spine-image-name').textContent !== '已选择图片') throw new Error('Reopened editor lost saved image');
    document.getElementById('btn-settings-save').click();
    await wait(() => document.getElementById('settings-overlay').classList.contains('hidden'));
    dev.closeCover();
    dev.setZoomIndex(0);
    await wait(async () => (await window.bookshelf.themeState()).theme.shelf.widthScale === .6);
    return { style: true, image: true, spineText:true,extensionVisibility:true,literalText:true,cancelPreservesText:true,fileIdentityUnchanged:true,invalidTextRejected:true };
  })()`);
  const capture=async name=>{
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/'+name+'.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
  };
  await win.webContents.executeJavaScript(`(async()=>{
    const dev=window.__bookshelfDev,api=window.bookshelf,$=id=>document.getElementById(id);
    const wait=async check=>{for(let i=0;i<100;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw Error('Theme controls did not save');};
    if($('btn-shelf-style')||document.querySelector('.theme-controls'))throw Error('Old global shelf settings still exist');
    const settings=await api.getSettings(),preferences=dev.getTheme().preferences;
    window.__settingsMigrationRestore={settings,preferences};
    await dev.themeEditor.open('spines');
    const show=$('show-spine-images');
    if(!show||!$('theme-fields').contains(show)||show.disabled||$('show-theme-foreground'))throw Error('Spine visibility switch missing or foreground switch duplicated');
    show.click();await wait(()=>dev.getTheme().preferences.showImages!==preferences.showImages);
    $('show-spine-images').click();await wait(()=>dev.getTheme().preferences.showImages===preferences.showImages);
    document.querySelector('#theme-tabs [data-section="shelf"]').click();
    const pos=$('theme-plate-position'),align=$('theme-spine-align'),font=getComputedStyle(document.querySelector('#theme-fields .theme-field')).fontSize;
    if(pos.disabled||align.disabled||[pos,align].some(input=>getComputedStyle(input.parentElement).fontSize!==font))throw Error('Migrated shelf settings font or availability differs');
    pos.value=String((Number(settings.shelfStyle?.platePos)||0)===6?0:6);pos.dispatchEvent(new Event('input'));pos.dispatchEvent(new Event('change'));
    await wait(async()=>(await api.getSettings()).shelfStyle.platePos===Number(pos.value));
    align.value=settings.shelfStyle?.align==='right'?'left':'right';align.dispatchEvent(new Event('change'));
    await wait(async()=>(await api.getSettings()).shelfStyle.align===align.value);
    if((await api.getSettings()).zoomIndex!==settings.zoomIndex)throw Error('Shelf placement settings overwrote the zoom preference');
  })()`);
  await capture('theme-shelf-settings');
  await win.webContents.executeJavaScript(`(async()=>{
    const dev=window.__bookshelfDev,saved=window.__settingsMigrationRestore;
    const pos=document.getElementById('theme-plate-position'),align=document.getElementById('theme-spine-align');
    pos.value=String(saved.settings.shelfStyle?.platePos||0);pos.dispatchEvent(new Event('change'));
    for(let i=0;i<100&&document.getElementById('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));
    align.value=saved.settings.shelfStyle?.align||'center';align.dispatchEvent(new Event('change'));
    for(let i=0;i<100&&document.getElementById('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));
    document.querySelector('#theme-tabs [data-section="spines"]').click();
  })()`);
  await capture('theme-spine-settings');
  await win.webContents.executeJavaScript("document.getElementById('theme-close').click();delete window.__settingsMigrationRestore;window.__bookshelfDev.openSettings(null,window.__bookshelfDev.getBooks().find(book=>!book.decoration))");
  await capture('spine-settings');
  await win.webContents.executeJavaScript("document.getElementById('btn-settings-cancel').click()");
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Renderer reload timed out')), 15000);
    win.webContents.once('did-finish-load', () => { clearTimeout(timeout); resolve(); });
    win.webContents.reload();
  });
  const zoom = await win.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 100; i++) {
      if (window.__bookshelfDev && document.getElementById('zoom-label').textContent === '60%') {
        await window.__bookshelfDev.startupReady;return true;
      }
      await new Promise(r => setTimeout(r, 30));
    }
    return false;
  })()`);
  if (!zoom) throw new Error('Smallest zoom did not survive renderer reload');
  return { ...result, zoom };
}
