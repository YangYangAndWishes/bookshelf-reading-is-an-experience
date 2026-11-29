import {mkdir,writeFile} from 'node:fs/promises';
import {screen} from 'electron';
import {measureSpineGeometry} from './spine-geometry-measurement.mjs';

export async function runShelfViewUiRegressions(win) {
  const js=code=>win.webContents.executeJavaScript(code),size=win.getSize();
  const diagnostics=[];let stage='setup';
  await js(`(async()=>{
    const api=window.bookshelf,dev=window.__bookshelfDev;
    window.__viewTest={prefs:(await api.themeState()).preferences,settings:await api.getSettings()};
    const image=document.createElement('canvas');image.width=40;image.height=80;image.getContext('2d').fillRect(0,0,40,80);
    const theme=await api.themeSave({name:'整体缩放验证',shelf:{widthScale:1,visibleRows:2,safeInsets:{top:6,bottom:8,left:4,right:4}},foreground:Array.from({length:16},(_,i)=>({image:image.toDataURL(),anchor:i%2?'shelf':'viewport',hidden:i>1,width:5,x:i===1?-4:50,y:0,artwork:i===0?{left:20,top:10,scale:1.2}:undefined,useBuiltinInteraction:true,interaction:'fade-out'}))},true);
    window.__viewTest.id=theme.id;
    await api.themePreferences({activeId:theme.id,showForeground:true});await dev.themeEditor.reload();dev.setZoomIndex(2);
    window.__viewTest.library=JSON.stringify(await api.restore());
    document.getElementById('bookshelf').scrollTop=0;
  })()`);
  win.webContents.sendInputEvent({type:'mouseMove',x:0,y:0});
  const frame=()=>js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const measure=async()=>{
    // rAF acknowledges a frame, not the end of a hovered spine's transform.
    // Measure settled geometry while retaining the same strict pixel checks.
    await js('Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))');
    const sample=await js(`(async()=>{
    const geometry=${measureSpineGeometry.toString()};
    const frame=document.getElementById('shelf-frame'),s=Number(frame.dataset.displayScale),first=document.querySelector('#shelves > .shelf').getBoundingClientRect();
    const rows=[...document.querySelectorAll('#shelves > .shelf')].map(row=>{
      const r=row.getBoundingClientRect(),booksRow=row.querySelector('.shelf-books').getBoundingClientRect();
      return {id:row.dataset.layerId,y:(r.top-first.top)/s,books:[...row.querySelectorAll('.spine')].map(el=>{const layout=geometry(el,s),b=${process.env.BOOKSHELF_RAW_GEOMETRY==='1'?'layout.visual':'layout'};return {id:el.dataset.spineId,style:el.dataset.styleId,x:(b.left-booksRow.left)/s,y:(b.top-booksRow.top)/s,w:b.width/s,h:b.height/s,layout,booksRow:{left:booksRow.left,top:booksRow.top}};})};
    });
    const viewport=document.getElementById('bookshelf').getBoundingClientRect();
    const pieces=[...document.querySelectorAll('.theme-foreground-object')].map(el=>{const r=el.getBoundingClientRect();return {index:el.dataset.foregroundIndex,left:r.left,top:r.top,width:r.width};});
    return {s,rows,pieces,settings:await window.bookshelf.getSettings(),viewport:{left:viewport.left,top:viewport.top,width:viewport.width,height:viewport.height},count:window.__bookshelfDev.getTheme().theme.foreground.length};
  })()`);
    diagnostics.push({stage,bounds:win.getBounds(),cursor:screen.getCursorScreenPoint(),sample});return sample;
  };
  try {
    await js(`(async()=>{
      const $=id=>document.getElementById(id),frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      await window.__bookshelfDev.themeEditor.open('shelf');await frame();
      if($('theme-preview').querySelectorAll('.theme-sample-foreground').length!==2)throw new Error('Shelf tab omitted configured foreground pieces');
      const canvas=$('theme-preview').querySelector('.theme-composition-frame'),before=canvas.getBoundingClientRect();
      const change=(label,value)=>{const input=[...$('theme-fields').querySelectorAll('label')].find(el=>el.textContent.startsWith(label)).querySelector('input');input.value=String(value);input.dispatchEvent(new Event('input'));};
      change('书架整体缩放',70);await frame();const smaller=canvas.getBoundingClientRect();
      if(Math.abs(smaller.width/before.width-.7)>.005||Math.abs(smaller.height/before.height-.7)>.005)throw new Error('Preview did not scale uniformly');
      change('上方留白',15);await frame();
      if(canvas.getBoundingClientRect().top<=smaller.top)throw new Error('Preview ignored safe margins');
      change('适配可见层数',3);await frame();
      if(canvas.querySelectorAll('.theme-composition-row').length!==3)throw new Error('Preview ignored reference row count');
      const boards=[...canvas.querySelectorAll('.theme-composition-board')].map(el=>el.getBoundingClientRect());
      if(boards.some((r,i)=>i && r.top<=boards[i-1].bottom))throw new Error('Preview layers overlapped');
      await window.__bookshelfDev.themeEditor.open('foreground');await frame();
      if(![...$('theme-fields').querySelector('[aria-label="单击互动"]').options].some(option=>option.value==='fade-out'))throw new Error('Missing foreground fade option');
      const outline=$('theme-preview').querySelector('.theme-composition-outline');
      if(!outline||getComputedStyle(outline).borderTopStyle!=='dashed'||getComputedStyle(outline).backgroundColor==='transparent')throw new Error('Missing translucent dashed shelf outline');
      if(outline.querySelector('.theme-composition-spine,.theme-composition-board,.theme-composition-row'))throw new Error('Foreground tab rendered detailed shelf artwork');
      const scene=$('theme-preview').querySelector('.theme-composition-viewport').getBoundingClientRect(),actualHost=$('theme-foreground').getBoundingClientRect(),q=scene.width/actualHost.width;
      const pieces=[...$('theme-preview').querySelectorAll('.theme-sample-foreground')];if(pieces.length!==2)throw new Error('Foreground visibility filtering changed');
      pieces.forEach((art,i)=>{
        const actual=document.querySelector('[data-foreground-index="'+i+'"] svg'),a=actual.getBoundingClientRect(),p=art.getBoundingClientRect();
        const expected={left:scene.left+(a.left-actualHost.left)*q,top:scene.top+(a.top-actualHost.top)*q,width:a.width*q,height:a.height*q};
        for(const key of ['left','top','width','height'])if(Math.abs(p[key]-expected[key])>.15)throw new Error('Foreground preview mismatched actual '+key+' for piece '+i);
        if(art.getAttribute('viewBox')!==actual.getAttribute('viewBox')||art.querySelector('image').getAttribute('href')!==actual.querySelector('image').getAttribute('href'))throw new Error('Foreground preview changed cropped artwork appearance');
      });
      const firstRow=$('theme-fields').querySelector('.theme-foreground-row');
      for(const [name,value]of [['水平 %',23],['垂直 %',64],['宽度 %',18],['不透明度',.6]]){
        const input=[...firstRow.querySelectorAll('.theme-foreground-metrics label')].find(el=>el.textContent===name).querySelector('input');input.value=String(value);input.dispatchEvent(new Event('input'));
      }
      await frame();
      const assertLive=()=>{
        const art=$('theme-preview').querySelector('.theme-sample-foreground'),r=art.getBoundingClientRect(),s=$('theme-preview').querySelector('.theme-composition-viewport').getBoundingClientRect(),q=s.width/actualHost.width;
        const w=actualHost.width*.18,h=w/.5,expected={left:s.left+(actualHost.width-w)*.23*q,top:s.top+(actualHost.height-h)*.64*q,width:w*q,height:h*q};
        for(const key of ['left','top','width','height'])if(Math.abs(r[key]-expected[key])>.15)throw new Error('Preview ignored unsaved foreground '+key);
        if(Math.abs(Number(getComputedStyle(art).opacity)-.6)>.001)throw new Error('Preview ignored foreground opacity');
      };
      assertLive();if($('theme-preview').querySelector('.theme-sample-foreground')!==pieces[0])throw new Error('Position edits unnecessarily rebuilt foreground art');
      for(const section of ['spines','decorations','plaque','typography']) {
        document.querySelector('[data-section="'+section+'"]').click();await frame();
        if($('theme-preview').querySelector('.theme-sample-foreground'))throw new Error(section+' tab displayed foreground pieces');
      }
      for(const section of ['shelf','background']) {
        document.querySelector('[data-section="'+section+'"]').click();await frame();
        if(!$('theme-preview').querySelector('.theme-composition-board')||$('theme-preview').querySelectorAll('.theme-sample-foreground').length!==2||$('theme-preview').querySelector('.theme-composition-outline'))throw new Error(section+' tab omitted the full composition');
        assertLive();
      }
      document.querySelector('[data-section="foreground"]').click();await frame();
      if($('theme-preview').querySelectorAll('.theme-composition-outline').length!==1||$('theme-preview').querySelectorAll('.theme-sample-foreground').length!==2)throw new Error('Tab switching retained stale preview contents');
      assertLive();
      $('theme-save').click();for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));$('theme-use').click();for(let i=0;i<150&&$('theme-overlay').classList.contains('theme-busy');i++)await new Promise(r=>setTimeout(r,20));await frame();
      const saved=await window.bookshelf.themeView(window.__viewTest.id);if(saved.foreground[0].x!==23||saved.foreground[0].y!==64||saved.foreground[0].width!==18)throw new Error('Edited foreground settings did not persist');
      // A shelf-anchored piece must also use the user's non-default zoom setting.
      window.__bookshelfDev.setZoomIndex(3);document.querySelector('[data-section="shelf"]').click();await frame();
      const mini=$('theme-preview').querySelector('.theme-composition-viewport').getBoundingClientRect(),currentHost=$('theme-foreground').getBoundingClientRect(),factor=mini.width/currentHost.width;
      [...$('theme-preview').querySelectorAll('.theme-sample-foreground')].forEach((art,i)=>{
        const a=document.querySelector('[data-foreground-index="'+i+'"] svg').getBoundingClientRect(),p=art.getBoundingClientRect();
        if(Math.abs(p.left-mini.left-(a.left-currentHost.left)*factor)>.15||Math.abs(p.top-mini.top-(a.top-currentHost.top)*factor)>.15||Math.abs(p.width-a.width*factor)>.15)throw new Error('Composition preview fell back to default zoom');
      });
      window.__bookshelfDev.setZoomIndex(2);document.querySelector('[data-section="foreground"]').click();await frame();
    })()`);
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/foreground-preview-outline.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    await js("(async()=>{document.getElementById('theme-close').click();if(!document.getElementById('confirm-overlay').classList.contains('hidden'))document.getElementById('btn-confirm-ok').click();await Promise.resolve();})()");
    stage='baseline';await frame();const baseline=await measure();
    const compare=current=>{
      if(current.rows.length!==baseline.rows.length)throw new Error('Scaling changed shelf count');
      for(let i=0;i<baseline.rows.length;i++) {
        const a=baseline.rows[i],b=current.rows[i];
        if(a.id!==b.id || a.books.length!==b.books.length || Math.abs(a.y-b.y)>.15)throw new Error(`Scaling moved shelf ${i}: ${a.id}/${b.id}, books ${a.books.length}/${b.books.length}, y ${a.y}/${b.y}, scale ${current.s}`);
        for(let k=0;k<a.books.length;k++) {
          const x=a.books[k],y=b.books[k];
          if(x.id!==y.id||x.style!==y.style)throw new Error('Scaling changed spine order or style');
          for(const key of ['x','y','w','h'])if(Math.abs(x[key]-y[key])>.15)throw new Error(`Scaling changed relative ${key} of ${x.id}: ${x[key]} vs ${y[key]}`);
          if(Math.abs(x.w/x.h-y.w/y.h)>.001)throw new Error('Scaling stretched a spine');
        }
      }
    };
    const hover=await js(`(()=>{const nodes=[...document.querySelectorAll('#shelves .spine.spine-decoration'),...document.querySelectorAll('#shelves .spine')];for(const el of nodes){const r=el.getBoundingClientRect();for(const fx of [.1,.5,.9])for(const fy of [.1,.5,.9]){const x=Math.round(r.left+r.width*fx),y=Math.round(r.top+r.height*fy);if(x>0&&x<innerWidth&&y>0&&y<innerHeight&&document.elementFromPoint(x,y)?.closest('.spine')===el)return {id:el.dataset.spineId,x,y};}}throw Error('No reachable native hover control');})()`);
    win.webContents.sendInputEvent({type:'mouseMove',x:hover.x,y:hover.y});await frame();stage='forced-native-hover';
    const hovered=await measure();
    const before=baseline.rows.flatMap(row=>row.books).find(book=>book.id===hover.id),after=hovered.rows.flatMap(row=>row.books).find(book=>book.id===hover.id);
    if(!after.layout.hovered||after.layout.transform==='none')throw Error('Native hover control did not apply');
    if(Math.abs(after.layout.visual.left-before.layout.visual.left)<.15)throw Error('Hover control did not change the visual rectangle');
    compare(hovered); // Raw historical measurement must fail this exact same check.
    await js(`(()=>{const el=[...document.querySelectorAll('#shelves .spine')].find(el=>el.dataset.spineId===${JSON.stringify(hover.id)});window.__geometryControl={el,style:el.style.cssText};el.style.position='relative';el.style.left='8px';})()`);
    stage='real-layout-displacement-8px';await frame();let rejected=false;
    try{compare(await measure());}catch(error){if(!error.message.includes('Scaling changed relative x'))throw error;rejected=true;}
    finally{await js('window.__geometryControl.el.style.cssText=window.__geometryControl.style;delete window.__geometryControl');}
    if(!rejected)throw Error('Geometry check missed a real 8px layout displacement');
    for(const index of [0,1,3,4,2]){stage='zoom-'+index;await js(`window.__bookshelfDev.setZoomIndex(${index})`);await frame();compare(await measure());}
    for(const dims of [[1000,740],[1600,960]]){stage='window-'+dims.join('x');win.setSize(...dims);await new Promise(r=>setTimeout(r,250));compare(await measure());}
    for(const widthScale of [.7,1.3]){
      stage='theme-width-'+widthScale;
      await js(`(async()=>{const t=await window.bookshelf.themeView(window.__viewTest.id);await window.bookshelf.themeShelfView({widthScale:${widthScale}},t.id);await window.__bookshelfDev.themeEditor.reload();})()`);
      await frame();compare(await measure());
    }
    const anchored=await measure();if(anchored.count!==16)throw new Error('Foreground list was truncated');
    await js("document.getElementById('bookshelf').scrollTop=90");await frame();
    const scrolled=await measure();
    if(Math.abs(scrolled.pieces[0].top-anchored.pieces[0].top)>.1)throw new Error('Window piece scrolled');
    if(Math.abs(scrolled.pieces[1].top-anchored.pieces[1].top)>.1)throw new Error('Shelf-reference foreground moved while scrolling');
    if(scrolled.viewport.top<=66 || scrolled.viewport.left<=0)throw new Error('Safe viewport margins were not applied');
    const fixed=(before,after)=>{
      for(let i=0;i<before.pieces.length;i++)for(const key of ['left','top','width'])if(Math.abs(before.pieces[i][key]-after.pieces[i][key])>.1)throw new Error(`Foreground ${i} changed ${key} while scrolling/repainting`);
    };
    const scrollBefore=await js("document.getElementById('bookshelf').scrollTop");
    win.webContents.sendInputEvent({type:'mouseWheel',deltaY:-120,deltaX:0,canScroll:true,x:Math.round(scrolled.viewport.left+scrolled.viewport.width-25),y:Math.round(scrolled.viewport.top+60)});
    await new Promise(r=>setTimeout(r,250));
    if(await js("document.getElementById('bookshelf').scrollTop")<=scrollBefore)throw new Error('Native wheel did not scroll test bookshelf');
    fixed(scrolled,await measure());
    await js(`(async()=>{window.__bookshelfDev.applyShelf(await window.bookshelf.restore());})()`);await frame();fixed(scrolled,await measure());
    await js('window.__bookshelfDev.setZoomIndex(4)');await frame();const wide=await measure();
    await js("document.getElementById('bookshelf').scrollLeft=60");await frame();
    if(await js("document.getElementById('bookshelf').scrollLeft")<=0)throw new Error('Horizontal scrolling fixture did not overflow');
    fixed(wide,await measure());
    await js(`(async()=>{window.__bookshelfDev.applyShelf(await window.bookshelf.restore());})()`);await frame();fixed(wide,await measure());
    await js(`(async()=>{const api=window.bookshelf,t=await api.themeView(window.__viewTest.id);await api.themeShelfView({jumpScroll:true},t.id);await window.__bookshelfDev.themeEditor.reload();})()`);await frame();
    const jumping=await measure(),jumpBefore=await js("document.getElementById('bookshelf').scrollTop");
    await js("document.getElementById('bookshelf').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}))");await frame();
    if(await js("document.getElementById('bookshelf').scrollTop")<=jumpBefore)throw new Error('Jump scroll fixture did not advance');
    fixed(jumping,await measure());
    await js('window.__bookshelfDev.setZoomIndex(2)');await frame();
    await js(`(()=>{
      const art=document.querySelector('[data-foreground-index="0"] svg'),before=art.getBoundingClientRect();
      art.dataset.interaction='bounce';art.playInteraction();const animations=art.getAnimations({subtree:true});
      if(!animations.length||art.getAnimations().length)throw new Error('Foreground animation must run inside its fixed root');
      animations.forEach(a=>{a.pause();a.currentTime=300;});const after=art.getBoundingClientRect();
      for(const key of ['left','top','width','height'])if(Math.abs(before[key]-after[key])>.1)throw new Error('Foreground animation moved its positioning viewport');
      animations.forEach(a=>a.cancel());art.dataset.interaction='fade-out';
    })()`);
    const clickPoint=await js(`(()=>{const r=document.querySelector('[data-foreground-index="0"] svg').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...clickPoint});
    win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...clickPoint});
    await new Promise(r=>setTimeout(r,300));
    await js(`(async()=>{
      const $=id=>document.getElementById(id),first=()=>document.querySelector('[data-foreground-index="0"]');
      if(!first().inert||Number(getComputedStyle(first()).opacity)!==0||$('btn-restore-foreground').hidden)throw new Error('Foreground did not fade on native click');
      const r=first().getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      if(first().contains(hit))throw new Error('Faded foreground blocked books');
      await window.__bookshelfDev.themeEditor.reload();
      if(!first().classList.contains('foreground-faded'))throw new Error('Repaint forgot faded state');
      document.querySelector('[data-foreground-index="1"] svg').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      if(document.querySelectorAll('.foreground-faded').length!==2)throw new Error('Multiple pieces did not fade independently');
      $('btn-restore-foreground').click();
      if(document.querySelectorAll('.foreground-faded').length||!$('btn-restore-foreground').hidden||first().inert)throw new Error('Restore did not restore all pieces');
      const stored=await window.bookshelf.themeView(window.__viewTest.id);
      if(stored.foreground[0].hidden||stored.foreground[1].hidden)throw new Error('Fade changed saved theme visibility');
    })()`);
    const library=await js('window.bookshelf.restore().then(value=>JSON.stringify(value))');
    if(library!==await js('window.__viewTest.library'))throw new Error('Display changes mutated library data');
    return {unchangedLayers:true,unchangedOrder:true,unchangedRelativePositions:true,unchangedAspectRatios:true,allZooms:true,windowResize:true,themeScale:true,safeViewport:true,foregroundAnchors:true,fixedForegroundScroll:true,fixedForegroundRepaint:true,fixedForegroundAnimation:true,moreThanTwelve:true,compositionPreview:true,foregroundPreviewOutline:true,accurateCroppedForeground:true,isolatedTabPreviews:true,clickFade:true,restoreAll:true,fadeClickThrough:true};
  } finally {
    const dir=new URL('../.smoke-artifacts/',import.meta.url);await mkdir(dir,{recursive:true});
    await writeFile(new URL(`shelf-view-${Date.now()}.json`,dir),JSON.stringify({raw:process.env.BOOKSHELF_RAW_GEOMETRY==='1',stage,diagnostics,savedState:await js('(async()=>({settings:await window.bookshelf.getSettings(),theme:window.__bookshelfDev.getTheme(),library:await window.bookshelf.restore()}))()').catch(()=>null)},null,2));
    win.setSize(...size);
    await js(`(async()=>{const s=window.__viewTest;document.getElementById('theme-close').click();await window.bookshelf.themePreferences(s.prefs);await window.bookshelf.themeDelete(s.id);await window.__bookshelfDev.themeEditor.reload();window.__bookshelfDev.setZoomIndex(s.settings.zoomIndex??2);delete window.__viewTest;})()`);
    await new Promise(r=>setTimeout(r,180));
  }
}
