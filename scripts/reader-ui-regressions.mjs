import { mkdir, writeFile } from 'node:fs/promises';
import {app} from 'electron';
import {makeTurnBooks,verifyReaderTurns} from './reader-turn-ui-regressions.mjs';
import {verifyReaderEntry} from './reader-entry-ui-regressions.mjs';

export async function runReaderUiRegressions(win,{missing=false}={}) {
  const js=code=>win.webContents.executeJavaScript(code),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async(check,label)=>{for(let i=0;i<400;i++){const value=await check();if(value)return value;await sleep(30);}const stage=guest()?await Promise.race([guest().executeJavaScript('window.__mountedReaderStage'),sleep(1000).then(()=>'(unresponsive)')]):'(no reader view)';throw new Error('Reader UI timed out: '+label+'; stage='+stage+'; '+await js("document.getElementById('toast').textContent"));};
  const guest=()=>win.contentView.children.find(view=>view.webContents?.getURL().replaceAll('\\','/').includes('/modules/bookshelf/renderer/index.html'))?.webContents;
  const leave=async(control='back',{checkCover=false,bookmark=false}={})=>{
    const contents=guest();if(!contents)return;
    const title=await contents.executeJavaScript("document.getElementById('book-title').textContent");
    const matches=`!document.getElementById('cover-overlay').classList.contains('hidden') &&
      document.getElementById('cover-title').textContent===${JSON.stringify(title)} &&
      document.querySelector('#cover-content img')===window.__readerTest.coverImage &&
      window.__readerTest.coverImage?.naturalWidth>0`;
    if(checkCover)await js("window.__readerTest.coverImage=document.querySelector('#cover-content img');true");
    // Focus is handed back after pending annotation writes and native view removal.
    const host=win.webContents,focus=host.focus;
    let handedBack=false;
    host.focus=function(...args){const result=focus.apply(this,args);handedBack=true;return result;};
    try{
      if(control==='escape'){
        contents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      }else{
        const selector=control==='close'?'#book-overlay [data-close=book]':'#btn-back-cover';
        await contents.executeJavaScript(`setTimeout(()=>{${bookmark?'window.__bookshelfDev.toggleBookmark(2);':''}document.querySelector(${JSON.stringify(selector)}).click()},0);true`);
      }
      await wait(()=>!guest(),'reader detached');
      if(checkCover&&!await js(matches))throw Error('Reader did not reveal the original cover of '+title);
      await wait(()=>handedBack,'reader cleanup and focus handoff');
      if(checkCover){
        await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        if(!await js(matches))throw Error('Cover disappeared or changed after reader cleanup: '+title);
      }
    }finally{host.focus=focus;}
  };
  let turnIds;
  if(!missing){
    const paths=await makeTurnBooks(app.getPath('userData'));
    turnIds=await js(`(async()=>{const paths=${JSON.stringify(paths)},dev=window.__bookshelfDev;dev.applyShelf(await window.bookshelf.addFiles(paths));return paths.map(p=>dev.getBooks().find(b=>b.path===p).id);})()`);
  }
  await js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
    const assert=(ok,message)=>{if(!ok)throw new Error('Reader UI: '+message);};
    dev.applyShelf(await api.restore());
    const text=dev.getBooks().find(book=>book.type==='txt');
    if(text)dev.applyShelf(await api.setSpineStyle(text.id,{mode:'color',pages:3000,volumes:{enabled:true,count:3,items:[{w:1},{w:1},{w:1}]}}));
    const pageBased=dev.getBooks().find(book=>book.type==='md');
    if(pageBased)dev.applyShelf(await api.setSpineStyle(pageBased.id,{mode:'color',pages:1000,volumes:{enabled:true,count:3,startPages:[1,101,701],items:[{w:1},{w:1},{w:1}]}}));
    const pdfVolume=dev.getBooks().find(book=>book.type==='pdf'&&book.pageCount===5);
    if(pdfVolume)dev.applyShelf(await api.setSpineStyle(pdfVolume.id,{mode:'color',pages:1000,volumes:{enabled:true,count:3,startPages:[1,401,801],items:[{w:1},{w:1},{w:1}]}}));
    assert(!(await api.readerState()).enabled,'reader enabled by default');
    assert(document.title==='书架'&&$('btn-enable-reader').getAttribute('aria-checked')==='false','Shelf title/default unchecked state lost');
    const before=JSON.stringify(await api.restore());
    $('btn-enable-reader').click();assert(!$('confirm-overlay').classList.contains('hidden'),'missing second confirmation');
    $('btn-confirm-cancel').click();await new Promise(r=>setTimeout(r,50));
    assert(!(await api.readerState()).enabled&&JSON.stringify(await api.restore())===before,'cancel enabled reader or changed shelf');
    $('btn-enable-reader').click();$('btn-confirm-ok').click();
    window.__readerTest={before,settings:JSON.stringify(await api.getSettings()),preferences:JSON.stringify((await api.themeState()).preferences)};
  }})()`);
  await wait(()=>js("!document.getElementById('btn-enable-reader').disabled"),'enable settled');
  if(missing) {
    await js(`(${async function(){
      const api=window.bookshelf,state=await api.readerState(),dev=window.__bookshelfDev;
      if(state.enabled||document.title!=='书架')throw new Error('Missing reader broke basic shelf mode');
      if(document.getElementById('toast').textContent!==('未找到阅读器，请检查 '+state.path))throw new Error('Missing reader path message incorrect');
      if(JSON.stringify(await api.restore())!==window.__readerTest.before)throw new Error('Missing reader changed shelf');
      dev.setZoomIndex(0);await dev.themeEditor.open();document.getElementById('theme-close').click();
      if(!document.querySelector('#shelves .spine'))throw new Error('Missing reader broke shelf rendering');
    }})()`);
    return {defaultOff:true,confirmation:true,cancel:true,missingPath:true,basicShelf:true,basicThemes:true};
  }
  await wait(()=>js("window.bookshelf.readerState().then(s=>s.enabled)"),'reader enabled');
  await js(`if(document.title!=='书架 Plus'||document.querySelector('.brand-name').textContent!=='书架 Plus'||document.getElementById('btn-enable-reader').getAttribute('aria-checked')!=='true')throw new Error('Enabled reader did not show Plus title');`);
  const formats=await js("window.__bookshelfDev.getBooks().filter(b=>!b.decoration).filter((b,i,a)=>a.findIndex(v=>v.type===b.type)===i).map(b=>({id:b.id,type:b.type}))");
  await verifyReaderTurns({win,js,guest,leave,wait,ids:turnIds});
  await verifyReaderEntry({win,js,guest,leave,wait,ids:turnIds});
  // Reproduce a view whose initial compositor frame is unavailable. PDF.js
  // cover rendering must not wait for visibility that is granted after mount.
  const pdf=await js("window.__bookshelfDev.getBooks().find(book=>book.type==='pdf'&&book.pageCount===5)");
  if(!pdf)throw Error('PDF fixture missing');
  let hidden=false,initialThrottling;
  const suspendView=(_event,contents)=>{
    contents.once('dom-ready',()=>{
      if(!contents.getURL().replaceAll('\\','/').includes('/modules/bookshelf/renderer/index.html'))return;
      const view=win.contentView.children.find(view=>view.webContents===contents);
      if(!view)return;
      initialThrottling=contents.getBackgroundThrottling();view.setVisible(false);hidden=!view.getVisible();
      contents.executeJavaScript(`{
        const original=window.__pdfRender.renderTextLayer;
        const gate=new Promise(resolve=>{window.__releaseInitialPdfPage=resolve;});
        window.__pdfRender.renderTextLayer=async(...args)=>{
          window.__initialPdfPagePending=true;await gate;return original(...args);
        };
        true;
      }`).catch(error=>console.error('Reader render gate setup failed:',error.message));
    });
  };
  app.on('web-contents-created',suspendView);
  try{
    await js(`(async()=>{await window.__bookshelfDev.openCover(window.__bookshelfDev.getBooks().find(b=>b.id===${JSON.stringify(pdf.id)}));document.getElementById('cover').click();})()`);
    const contents=await wait(()=>guest(),'hidden PDF mount');
    await wait(()=>contents.executeJavaScript('window.__initialPdfPagePending===true'),'initial PDF render gate');
    if(await contents.executeJavaScript('window.__mountedReaderReady'))throw Error('Reader declared ready before its actual initial PDF pages completed');
    if(contents.getBackgroundThrottling()!==false)throw Error('Reader restored throttling while initial PDF rendering was pending');
    await contents.executeJavaScript('window.__releaseInitialPdfPage();true');
    await wait(()=>contents.executeJavaScript("window.__mountedReaderReady && !!document.querySelector('#page-stage .pdf-page-wrap')"),'hidden PDF initialization');
    if(!hidden||initialThrottling!==false)throw Error('Hidden PDF test did not exercise unthrottled initialization');
    if(contents.getBackgroundThrottling()!==false)throw Error('Visible owner left the reading view throttled');
    win.hide();await wait(()=>contents.getBackgroundThrottling()===true,'hidden owner pauses reader');
    win.show();await wait(()=>contents.getBackgroundThrottling()===false,'visible owner resumes reader');
    await leave();
    console.log('SMOKE reader hidden PDF initialization: ready; owner hide/show throttling verified');
  }finally{app.removeListener('web-contents-created',suspendView);}
  // Each volume starts its own target render, including the odd last page.
  for(const fraction of [0,.4,.75]) {
    const originalSize=win.getContentSize();
    const gate=(_event,contents)=>contents.once('dom-ready',()=>{
      if(!contents.getURL().replaceAll('\\','/').includes('/modules/bookshelf/renderer/index.html'))return;
      contents.executeJavaScript(`{
        const original=window.__pdfRender.renderTextLayer;
        const gate=new Promise(resolve=>window.__releaseVolumeTarget=resolve);
        window.__volumePending=[];
        window.__pdfRender.renderTextLayer=async(...args)=>{window.__volumePending.push(args[2]);await gate;return original(...args);};true;
      }`).catch(error=>console.error('Volume gate setup failed:',error));
    });
    app.on('web-contents-created',gate);
    try {
      await js(`window.__volumeOpenSettled=false;window.__volumeOpen=window.bookshelf.openReader(${JSON.stringify(pdf.id)},${fraction});window.__volumeOpen.then(()=>window.__volumeOpenSettled=true,()=>window.__volumeOpenSettled=true);true`);
      const contents=await wait(()=>guest(),'PDF volume mount');
      await wait(()=>contents.executeJavaScript('window.__volumePending?.length>0'),'PDF volume target pending');
      if(await contents.executeJavaScript('window.__mountedReaderReady')||await js('window.__volumeOpenSettled'))throw Error('PDF volume completed before its target text layer');
      if(fraction===.4)win.setContentSize(originalSize[0]-46,originalSize[1]-30);
      await contents.executeJavaScript('window.__releaseVolumeTarget();true');
      await js('window.__volumeOpen');
      if(fraction===.4){
        const view=win.contentView.children.find(view=>view.webContents===contents);
        const bounds=view.getBounds(),[width,height]=win.getContentSize();
        if(bounds.x!==0||bounds.y!==0||bounds.width!==width||bounds.height!==height)throw Error('Reader handoff used the old window size');
      }
      await contents.executeJavaScript(`(()=>{
        const state=window.__bookshelfDev.getState(),target=Math.min(state.totalPages,Math.round(${fraction}*state.totalPages)+1),anchor=target%2?target:target-1;
        if(!window.__mountedReaderReady||state.currentPage!==anchor||window.__mountedReaderRender.page!==anchor)throw Error('Wrong PDF volume completion');
        for(const [index,id]of ['page-stage','page-stage-2'].entries()) {
          const stage=document.getElementById(id),page=anchor+index;
          if(+stage.dataset.pdfPage!==page)throw Error('Wrong target stage page');
          if(page<=state.totalPages){const wrap=stage.querySelector('.pdf-page-wrap');if(+wrap?.dataset.pdfPage!==page||wrap.dataset.pdfGeneration!==stage.dataset.pdfGeneration)throw Error('Stale PDF page published');}
          else if(stage.querySelector('.muted')?.textContent!=='本页无内容')throw Error('Odd final spread lost blank page');
        }
      })()`);
      if(fraction===0) {
        // Let a newer spread finish before releasing the older text-layer job.
        await contents.executeJavaScript(`{
          const original=window.__pdfRender.renderTextLayer,gate=new Promise(resolve=>window.__releaseStaleSpread=resolve);
          window.__pdfRender.renderTextLayer=async(...args)=>{if(args[2]===3||args[2]===4){window.__stalePending=true;await gate;}return original(...args);};
          window.__staleSpread=window.__bookshelfDev.jumpTo(3);true;
        }`);
        await wait(()=>contents.executeJavaScript('window.__stalePending'),'older spread paused');
        await contents.executeJavaScript('window.__bookshelfDev.jumpTo(5)');
        await contents.executeJavaScript(`(async()=>{window.__releaseStaleSpread();const old=await window.__staleSpread;
          if(!old.stale||window.__bookshelfDev.getState().currentPage!==5||document.querySelector('#page-stage .pdf-page-wrap')?.dataset.pdfPage!=='5'||document.querySelector('#page-stage-2 .muted')?.textContent!=='本页无内容')throw Error('Older PDF render overwrote the current spread');
        })()`);
      }
      await leave();
    }finally{app.removeListener('web-contents-created',gate);if(fraction===.4)win.setContentSize(...originalSize);}
  }
  console.log('SMOKE PDF volumes: first/middle/odd-last target waits and stale render suppression verified');
  // Exercise the actual shelf click -> cover click -> mounted last PDF spread.
  await js(`document.querySelector('#cover-overlay [data-close="cover"]')?.click();`);
  const click=async source=>{
    const point=await js(`(async()=>{const el=${source};if(!el)throw Error('PDF click target missing');el.scrollIntoView({block:'center',inline:'center'});await Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=el.getBoundingClientRect();const x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);if(!el.contains(document.elementFromPoint(x,y)))throw Error('PDF click target obscured');return{x,y};})()`);
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
  };
  await click(`[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===${JSON.stringify(pdf.id)})?.querySelector('.sub-spine:last-child')`);
  await wait(()=>js(`!document.getElementById('cover-overlay').classList.contains('hidden')&&document.getElementById('cover-title').textContent===${JSON.stringify(pdf.title)}`),'clicked PDF cover');
  await click(`document.getElementById('cover')`);
  const clickedPdf=await wait(()=>guest(),'clicked PDF mounted');
  await wait(()=>clickedPdf.executeJavaScript('window.__mountedReaderReady'),'clicked PDF ready');
  if(!await clickedPdf.executeJavaScript(`window.bookshelf.mountState().then(m=>m.volumeFraction===.8&&window.__bookshelfDev.getState().currentPage===5&&document.querySelector('#page-stage .pdf-page-wrap')?.dataset.pdfPage==='5')`))throw Error('PDF mouse volume click lost target page');
  await leave();
  console.log('SMOKE PDF mouse volume: shelf -> cover -> page 5 verified');
  let reloadedBookmark=false;
  for(const {id,type}of formats) {
    await js(`(async()=>{const b=window.__bookshelfDev.getBooks().find(b=>b.id===${JSON.stringify(id)});if(b.type==='txt'||b.type==='md'){const el=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===b.id),sub=el.querySelector('.sub-spine:last-child');window.__readerTest.volumeFraction=b.volumes.startPages?(b.volumes.startPages.at(-1)-1)/(b.spinePages||b.pageCount):2/3;sub.click();for(let i=0;i<200&&document.getElementById('cover-title').textContent!==b.title;i++)await new Promise(r=>setTimeout(r,20));}else await window.__bookshelfDev.openCover(b);document.getElementById('cover').click();})()`);
    const contents=await wait(()=>guest(),'mount '+type);
    await wait(()=>contents.executeJavaScript("window.__mountedReaderReady && !document.getElementById('book-overlay').classList.contains('hidden') && (!!document.querySelector('#page-stage img') || !!document.querySelector('#page-stage .epub-page'))"),'page '+type);
    if(type==='pdf')await contents.executeJavaScript(`(async()=>{
      for(const file of ['cmaps/GBK-EUC-H.bcmap','standard_fonts/LiberationSans-Regular.ttf']){
        const response=await fetch('pdfres://local/'+file);
        if(!response.ok||!(await response.arrayBuffer()).byteLength)throw Error('PDF local font resource failed: '+file);
      }
      for(const file of ['package.json','..%5cpdfjs-dist-private%5csentinel.bcmap','cmaps/%2e%2e%5c%2e%2e%5cpdfjs-dist-private%5csentinel.bcmap']){
        const response=await fetch('pdfres://local/'+file);
        if(response.status!==403)throw Error('PDF resource boundary failed: '+file+' status='+response.status);
      }
    })()`);
    // Loading spinners loop indefinitely; only wait for finite page transitions.
    await contents.executeJavaScript('Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))');
    if(type==='txt'||type==='md') {
      const fraction=await js('window.__readerTest.volumeFraction');
      const passed=await contents.executeJavaScript('window.bookshelf.mountState().then(state=>state.volumeFraction)');
      if(Math.abs(passed-fraction)>1e-9)throw Error('Volume entry fraction differs from the displayed page boundary');
      const valid=await contents.executeJavaScript(`(()=>{const s=window.__bookshelfDev.getState(),page=Math.max(1,Math.min(s.totalPages,Math.round(${fraction}*s.totalPages)+1)),anchor=page%2?page:page-1;return s.currentPage===anchor;})()`);
      if(!valid)throw new Error('Clicked volume did not enter original proportional start page');
    }
    const result=await contents.executeJavaScript(`(${async function(type){
      const dev=window.__bookshelfDev,$=id=>document.getElementById(id),assert=(ok,message)=>{if(!ok)throw new Error('Original reader '+type+': '+message);};
      assert($('reading-pane').classList.contains('spread'),'two-page spread lost');
      const stage=$('page-stage').getBoundingClientRect(),hit=document.elementFromPoint(stage.left+stage.width/2,stage.top+stage.height/2);
      assert(hit?.closest('#book-overlay'),'cover blocks reader interaction');
      assert(dev.getState().totalPages>0,'empty book');
      assert($('page-fan').querySelectorAll('.page-edge').length===dev.getState().totalPages,'page fan missing');
      await dev.toggleBookmark(1);assert(dev.annotations().bookmarks.some(b=>b.page===1),'bookmark not saved');
      await dev.setAnnoColor('#b3c5a2');assert(dev.annoColor()==='#b3c5a2','annotation color lost');
      if(type!=='pdf') {
        const font=$('epub-font-slider');font.value='5';font.dispatchEvent(new Event('input'));
        const text=document.querySelector('#page-stage .epub-page p');
        assert(text&&text.textContent.length,'text paragraphs missing');
        const walker=document.createTreeWalker(text,NodeFilter.SHOW_TEXT);const first=walker.nextNode();
        if(first&&first.textContent.length>2) {
          const range=document.createRange();range.setStart(first,0);range.setEnd(first,Math.min(8,first.textContent.length));
          const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
          assert(await dev.highlightSelection(),'text highlighting lost');
          assert(dev.annotations().highlights.length>0,'highlight not persisted');
          selection.removeAllRanges();
          const fresh=document.querySelector('#page-stage .epub-page p'),walker2=document.createTreeWalker(fresh,NodeFilter.SHOW_TEXT),node=walker2.nextNode();
          if(node?.textContent.length>1){const excerptRange=document.createRange();excerptRange.setStart(node,0);excerptRange.setEnd(node,Math.min(6,node.textContent.length));selection.addRange(excerptRange);assert(await dev.sendSelectionToExcerpt(),'original text excerpt action failed');}
        }
      }else{
        assert(window.__pdfRender.renderTextLayer,'PDF text layer missing');
        $('pdf-actual-checkbox').click();for(let i=0;i<200&&$('actual-overlay').classList.contains('hidden');i++)await new Promise(r=>setTimeout(r,20));assert(!$('actual-overlay').classList.contains('hidden'),'PDF actual-size view missing');
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
        window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',repeat:true}));
        assert($('actual-overlay').classList.contains('hidden')&&!$('book-overlay').classList.contains('hidden'),'Escape should close only the actual-size view');
      }
      // Volume entry and font reflow can legitimately leave us on the last spread.
      await dev.jumpTo(1);
      const expected=dev.getState().totalPages>2?3:1;
      $('btn-next').click();
      for(let i=0;i<300&&dev.getState().currentPage!==expected;i++)await new Promise(r=>setTimeout(r,20));
      assert(dev.getState().currentPage===expected,'next page failed from the first spread');
      const state=await window.bookshelf.excerptsState();
      if(!state.current)await window.bookshelf.excerptsCreate('阅读挂载测试');
      await window.bookshelf.excerptsAppendText(type+' 摘抄测试');
      return {type,pages:dev.getState().totalPages};
    }})(${JSON.stringify(type)})`);
    if(type==='epub') {
      await contents.executeJavaScript('Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))');
      const dir=new URL('../.smoke-artifacts/',import.meta.url);await mkdir(dir,{recursive:true});
      await writeFile(new URL('mounted-reader-epub.png',dir),(await contents.capturePage()).toPNG());
      const excerpt=await contents.executeJavaScript(`(${async function(){
        const $=id=>document.getElementById(id),pane=$('reading-pane'),box=pane.getBoundingClientRect();
        window.getSelection().removeAllRanges();pane.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:box.left+30,clientY:box.top+40}));
        const action=[...document.querySelectorAll('.cursor-menu-item')].find(button=>button.textContent.includes('截取书页'));if(!action)throw new Error('Original screenshot menu missing');action.click();
        for(let i=0;i<250&&($('crop-overlay').classList.contains('hidden')||!$('crop-image').complete||!$('crop-image').naturalWidth);i++)await new Promise(r=>setTimeout(r,20));
        if($('crop-overlay').classList.contains('hidden')||!$('crop-image').naturalWidth)throw new Error('Screenshot capture did not open original crop editor');
        $('btn-crop-all').click();$('btn-crop-save').click();
        for(let i=0;i<250&&!$('crop-overlay').classList.contains('hidden');i++)await new Promise(r=>setTimeout(r,20));
        if(!$('crop-overlay').classList.contains('hidden'))throw new Error('Original crop save failed');
        return window.bookshelf.excerptsState();
      }})()`);
      const {readFile}=await import('node:fs/promises');if(!(await readFile(excerpt.current,'utf8')).includes('![摘抄图片]'))throw new Error('Screenshot image not recorded in excerpt');
    }
    await leave(type==='md'?'escape':type==='pdf'||type==='epub'||type==='txt'?'close':'back',{checkCover:true,bookmark:type==='txt'});
    if(type==='txt') {
      await js("document.getElementById('cover').click()");const again=await wait(()=>guest(),'reopen annotations');
      await wait(()=>again.executeJavaScript('window.__mountedReaderReady===true'),'reopen ready');
      reloadedBookmark=await again.executeJavaScript("[1,2].every(page=>window.__bookshelfDev.annotations().bookmarks.some(b=>b.page===page))");
      if(!reloadedBookmark)throw new Error('Bookmark lost when closing immediately after adding it');
      await leave('back',{checkCover:true});
    }
    const scroll=await js("document.getElementById('bookshelf').scrollTop");
    if(type==='md'){
      await js("window.__readerTest.repeated=false;window.addEventListener('keydown',e=>{window.__readerTest.repeated=e.key==='Escape'&&e.repeat&&e.isTrusted;},{once:true});true");
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape',modifiers:['isautorepeat']});
      await wait(()=>js('window.__readerTest.repeated'),'repeated native Escape received by host');
      if(await js("document.getElementById('cover-overlay').classList.contains('hidden')"))throw Error('Held Escape skipped the cover');
      for(const type of ['keyUp','keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Escape'});
    }else await js("document.querySelector('#cover-overlay .overlay-close').click()");
    await wait(()=>js("document.getElementById('cover-overlay').classList.contains('hidden')"),'separate cover close');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    if(await js("document.getElementById('bookshelf').scrollTop")!==scroll)throw Error('Explicit cover close changed shelf position');
    console.log('SMOKE reader format',JSON.stringify(result));
  }
  await js(`(${async function(){
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),test=window.__readerTest;
    if(JSON.stringify(await api.restore())!==test.before)throw new Error('Reader changed shelf geometry or book records');
    if(JSON.stringify(await api.getSettings())!==test.settings)throw new Error('Reader settings overwrote shelf settings');
    if(JSON.stringify((await api.themeState()).preferences)!==test.preferences)throw new Error('Reader overwrote theme preferences');
    $('btn-enable-reader').click();for(let i=0;i<200&&(await api.readerState()).enabled;i++)await new Promise(r=>setTimeout(r,20));
    if((await api.readerState()).enabled||document.title!=='书架')throw new Error('Disable failed to restore shelf name');
    await dev.themeEditor.open();$('theme-close').click();
  }})()`);
  return {defaultOff:true,confirmation:true,cancel:true,title:true,originalSpread:true,formats:formats.map(b=>b.type),hiddenPdfInitialization:true,initialPdfCompletionAwaited:true,pdfVolumeTargets:[1,3,5],stalePdfRenderIgnored:true,ownerVisibilityThrottling:true,pdfFontResources:true,pdfResourceBoundary:true,pageFan:true,bookmarks:true,reloadedBookmark,annotations:true,excerpts:true,screenshotCrop:true,volumeEntry:true,pageBasedVolumeEntry:true,legacyVolumeEntry:true,pdfActual:true,returnToCover:true,returnToShelf:true,shelfPreserved:true,settingsIndependent:true,disable:true};
}
