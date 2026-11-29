export async function runShelfScrollUiRegressions(win) {
  const js=code=>win.webContents.executeJavaScript(code),sleep=ms=>new Promise(r=>setTimeout(r,ms));
  try {
    const point=await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
      const assert=(ok,message)=>{if(!ok)throw new Error('Shelf jump: '+message);};
      const saved=window.__scrollTest={preferences:(await api.themeState()).preferences,zoom:Number($('zoom-slider').value),scroll:$('bookshelf').scrollTop};
      const theme=await api.themeSave({name:'滚轮跳转测试'},true);saved.id=theme.id;
      await api.themePreferences({activeId:theme.id,showForeground:false});await dev.themeEditor.reload();await dev.themeEditor.open('shelf');
      const input=document.querySelector('[aria-label="开启跳转"]');assert(input&&!input.checked,'checkbox missing or default enabled');input.click();$('theme-save').click();
      for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));$('theme-use').click();for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));
      assert((await api.themeView(theme.id)).shelf.jumpScroll===true,'checkbox not saved');assert(dev.getTheme().theme.shelf.jumpScroll===true,'setting not applied');
      $('theme-close').click();dev.setZoomIndex(2);$('bookshelf').scrollTop=0;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const rows=[...$('shelves').querySelectorAll(':scope > .shelf')],r=$('bookshelf').getBoundingClientRect();
      assert(rows.length>1,'test requires multiple shelves');saved.pitch=rows[1].getBoundingClientRect().top-rows[0].getBoundingClientRect().top;
      saved.firstTop=rows[0].getBoundingClientRect().top;
      assert($('bookshelf').scrollHeight-$('bookshelf').clientHeight>=saved.pitch,'test requires scroll room');
      return {x:Math.round(r.left+30),y:Math.round(r.top+80)};
    }})()`);
    win.webContents.sendInputEvent({type:'mouseMove',...point});
    win.webContents.sendInputEvent({type:'mouseWheel',deltaY:-120,deltaX:0,canScroll:true,...point});await sleep(120);
    await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),saved=window.__scrollTest,host=$('bookshelf');
      const assert=(ok,message)=>{if(!ok)throw new Error('Shelf jump: '+message);};
      assert(Math.abs(host.scrollTop-saved.pitch)<1.1,'native wheel did not jump one row: '+host.scrollTop);
      assert(Math.abs($('shelves').children[1].getBoundingClientRect().top-saved.firstTop)<1.1,'next shelf did not take previous shelf position');
      const wheel=(target,deltaY,extra={})=>{const e=new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY,...extra});target.dispatchEvent(e);return e;};
      wheel(host,-20);assert(host.scrollTop===0,'up did not return to previous row');wheel(host,-20);assert(host.scrollTop===0,'top overscrolled');
      for(const zoom of [0,4]) {
        dev.setZoomIndex(zoom);host.scrollTop=0;const rows=$('shelves').querySelectorAll(':scope > .shelf');
        const pitch=rows[1].getBoundingClientRect().top-rows[0].getBoundingClientRect().top,max=host.scrollHeight-host.clientHeight;
        wheel(host,20);assert(Math.abs(host.scrollTop-Math.min(pitch,max))<1.1,'zoom broke row alignment');
        host.scrollTop=max;const bottom=host.scrollTop;wheel(host,20);assert(host.scrollTop===bottom,'bottom overscrolled');
      }
      dev.setZoomIndex(2);host.scrollTop=0;wheel(host,-120,{ctrlKey:true});assert(Number($('zoom-slider').value)===105&&host.scrollTop===0,'Ctrl wheel was intercepted');dev.setZoomIndex(2);
      host.scrollTop=0;assert(!wheel(host,0,{deltaX:100}).defaultPrevented,'horizontal wheel intercepted');
      await dev.themeEditor.open('shelf');wheel(document.querySelector('#theme-fields'),120);assert(host.scrollTop===0,'settings wheel moved shelf');
      document.querySelector('[aria-label="开启跳转"]').click();$('theme-save').click();
      for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));$('theme-use').click();for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));$('theme-close').click();
      assert(!wheel(host,20).defaultPrevented,'disabled setting still intercepts wheel');host.scrollTop=0;
    }})()`);
    // Wait for the closed dialog to leave Chromium's compositor hit-test tree
    // before sending the next native input; DOM visibility changes alone can
    // precede that update. The real scrolling assertions remain unchanged.
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    win.webContents.sendInputEvent({type:'mouseMove',...point});
    win.webContents.sendInputEvent({type:'mouseWheel',deltaY:-37,deltaX:0,canScroll:true,...point});await sleep(250);
    await js(`(()=>{const y=document.getElementById('bookshelf').scrollTop;if(!(y>0&&y<window.__scrollTest.pitch))throw new Error('Continuous wheel scroll not restored: '+y);})()`);
    return {checkbox:true,persistence:true,nativeWheel:true,alignment:true,zoom:true,bounds:true,ctrlZoom:true,dialogIsolation:true,continuousRestored:true};
  } finally {
    await js(`(async()=>{const s=window.__scrollTest;if(!s)return;document.getElementById('theme-close').click();await window.bookshelf.themePreferences(s.preferences);if(s.id)await window.bookshelf.themeDelete(s.id);await window.__bookshelfDev.themeEditor.reload();window.__bookshelfDev.setShelfScale(s.zoom);document.getElementById('bookshelf').scrollTop=s.scroll;delete window.__scrollTest;})()`);
  }
}
