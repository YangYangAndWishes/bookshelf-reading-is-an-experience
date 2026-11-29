import { BrowserWindow } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';

export async function runThemeActionsUiRegressions(win) {
  const js=code=>win.webContents.executeJavaScript(code);
  const pause=()=>new Promise(resolve=>setTimeout(resolve,30));
  let child;
  try {
    await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
      const assert=(ok,message)=>{if(!ok)throw new Error('Theme actions: '+message);};
      const settle=async()=>{for(let i=0;i<300&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));assert(!$('theme-error').textContent,$('theme-error').textContent);};
      const saved=window.__themeActions={prefs:(await api.themeState()).preferences,settings:await api.getSettings()};
      await api.themePreferences({activeId:'simple',showForeground:true});await dev.themeEditor.reload();
      await dev.themeEditor.open('background');
      assert(!$('theme-restore-resource').hidden&&$('theme-restore-resource').getClientRects().length,'simple theme lost restore control');
      const picture=document.createElement('canvas');picture.width=100;picture.height=200;picture.getContext('2d').fillRect(20,20,60,180);
      const theme=await api.themeSave({name:'操作分离测试',background:{color:'#243b33'},foreground:[{image:picture.toDataURL(),useBuiltinInteraction:true,interaction:'fade-out',anchor:'viewport',x:22,y:78,width:18,opacity:1}]},true);saved.id=theme.id;
      await dev.themeEditor.open('background');$('theme-list').value=theme.id;$('theme-list').dispatchEvent(new Event('change'));await settle();
      assert($('theme-restore-resource').hidden&&getComputedStyle($('theme-restore-resource')).display==='none','custom restore still visible');
      assert($('theme-use').textContent==='应用'&&$('theme-save').textContent==='保存'&&$('theme-window-preview').textContent==='预览','action labels incorrect');
      const rename=value=>{$('theme-name').value=value;$('theme-name').dispatchEvent(new Event('input'));};
      rename('仅保存测试');$('theme-save').click();await settle();
      assert((await api.themeView(theme.id)).name==='仅保存测试','save did not persist');
      assert((await api.themeState()).preferences.activeId==='simple'&&dev.getTheme().theme.id==='simple','save activated an inactive theme');
      $('theme-use').click();await settle();assert(dev.getTheme().theme.id===theme.id,'use failed');
      const before=dev.getTheme().theme.background.color,color=$('theme-fields').querySelector('input[type=color]');color.value='#6f655c';color.dispatchEvent(new Event('input'));
      $('theme-save').click();await settle();
      assert((await api.themeView(theme.id)).background.color==='#6f655c','active edit not saved');
      assert(dev.getTheme().theme.background.color===before,'save applied active theme edits');
      rename('未保存的预览');
      document.querySelector('[data-section="foreground"]').click();
      const field=(label,value)=>{const el=[...document.querySelectorAll('.theme-foreground-metrics label')].find(el=>el.textContent===label).querySelector('input');el.value=value;el.dispatchEvent(new Event('input'));};
      field('水平 %',35);field('垂直 %',69);field('宽度 %',23);
      saved.beforePreviewPrefs=JSON.stringify((await api.themeState()).preferences);
      saved.shelf=JSON.stringify(await api.restore());
      $('theme-window-preview').click();await settle();
    }})()`);
    for(let i=0;i<200;i++) {
      child=BrowserWindow.getAllWindows().find(window=>window!==win&&window.getParentWindow()===win);
      if(child && await child.webContents.executeJavaScript("!!window.__bookshelfDev && window.__bookshelfDev.getTheme().theme.name==='未保存的预览' && document.querySelectorAll('.theme-foreground-object').length===1"))break;
      await pause();
    }
    if(!child)throw new Error('Theme preview did not open a native child window: '+JSON.stringify(BrowserWindow.getAllWindows().map(w=>({title:w.getTitle(),parent:w.getParentWindow()?.id})))+'; '+await js("document.getElementById('theme-error').textContent"));
    await child.webContents.executeJavaScript(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
      const assert=(ok,message)=>{if(!ok)throw new Error('Theme preview: '+message);};
      const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      await frame();const theme=dev.getTheme().theme;
      assert(api.isThemePreview&&theme.name==='未保存的预览'&&theme.background.color==='#6f655c','unsaved theme not rendered');
      assert(theme.foreground[0].x===35&&theme.foreground[0].width===23,'preview used saved foreground coordinates');
      const host=$('theme-foreground').getBoundingClientRect(),piece=document.querySelector('.theme-foreground-object').getBoundingClientRect();
      assert(Math.abs(piece.width-host.width*.23)<1,'foreground size inaccurate');
      assert(Math.abs(piece.left-host.left-(host.width-piece.width)*.35)<1,'foreground position inaccurate');
      assert(getComputedStyle(document.querySelector('.app-menus')).display==='none','editing menus visible');
      let blocked=false;try{await api.themePreferences({activeId:'simple'});}catch{blocked=true;}assert(blocked,'preview can alter real theme');
      const before=JSON.stringify(await api.restore());
      document.querySelector('.spine')?.click();assert($('cover-overlay').classList.contains('hidden'),'preview opened a book');
      const art=document.querySelector('.theme-foreground-object svg');art.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      assert(document.querySelector('.foreground-faded')&&!$('btn-restore-foreground').hidden,'fade interaction unavailable');
      $('btn-restore-foreground').click();assert(!document.querySelector('.foreground-faded'),'restore unavailable');
      dev.setZoomIndex(0);await frame();assert(JSON.stringify(await api.restore())===before,'preview zoom changed shelf snapshot');
    }})()`);
    const dir=new URL('../.smoke-artifacts/',import.meta.url);await mkdir(dir,{recursive:true});
    await writeFile(new URL('theme-window-preview.png',dir),(await child.webContents.capturePage()).toPNG());
    // Closing destroys the frame before executeJavaScript can acknowledge a
    // programmatic click on newer Electron. Send a real button click instead.
    const closePoint=await child.webContents.executeJavaScript("(()=>{const r=document.getElementById('btn-close-theme-preview').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    child.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...closePoint});
    child.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...closePoint});
    for(let i=0;i<100&&!child.isDestroyed();i++)await pause();
    if(!child.isDestroyed())throw new Error('Close preview button did not close native window');
    child=null;
    await js(`(${async function(){
      const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),saved=window.__themeActions;
      const assert=(ok,message)=>{if(!ok)throw new Error('Theme actions: '+message);};
      assert(!$('theme-overlay').classList.contains('hidden')&&$('theme-name').value==='未保存的预览','preview lost editor draft');
      assert([...document.querySelectorAll('.theme-foreground-metrics label')].find(el=>el.textContent==='水平 %').querySelector('input').value==='35','preview lost editing position');
      assert((await api.themeView(saved.id)).name==='仅保存测试','preview saved draft');
      assert(JSON.stringify((await api.themeState()).preferences)===saved.beforePreviewPrefs,'preview changed preferences');
      assert(JSON.stringify(await api.getSettings())===JSON.stringify(saved.settings),'preview zoom changed main settings');
      assert(JSON.stringify(await api.restore())===saved.shelf,'preview changed library');
      $('theme-use').click();for(let i=0;i<200&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));
      assert(dev.getTheme().theme.name==='未保存的预览'&&dev.getTheme().theme.foreground[0].x===35,'Apply did not save and apply draft');
      assert(dev.getTheme().theme.background.color==='#6f655c','Use failed to apply saved changes');
    }})()`);
    return {saveOnly:true,applySavesDraft:true,restoreVisibility:true,nativePreview:true,unsavedPreview:true,foregroundGeometry:true,readonly:true,closeReturnsToDraft:true};
  } finally {
    if(child&&!child.isDestroyed())child.close();
    await js(`(async()=>{const saved=window.__themeActions;if(!saved)return;document.getElementById('theme-close').click();await window.bookshelf.themePreferences(saved.prefs);if(saved.id)await window.bookshelf.themeDelete(saved.id);await window.__bookshelfDev.themeEditor.reload();delete window.__themeActions;})()`);
  }
}
