// Executed inside the isolated shelf window by test-decoration-artwork-ui.
export async function verifyDecorationFrames() {
  const api=window.bookshelf,dev=window.__bookshelfDev;
  const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
  const {normalizeArtwork}=await import('./js/artwork-model.mjs');
  const wait=async(fn)=>{
    for(let i=0;i<200;i++){const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,20));}
    throw Error('Frame editor timed out: '+fn);
  };
  const close=(a,b,label)=>{if(!Number.isFinite(a)||Math.abs(a-b)>.12)throw Error(label+' '+a+' vs '+b);};
  const canvas=document.createElement('canvas');canvas.width=100;canvas.height=80;
  canvas.getContext('2d').fillRect(0,0,100,80);
  const baseline=normalizeArtwork({mirror:true,left:10,x:3,y:-4,scale:.9,scaleY:.8,padding:{left:6}});
  const theme=await api.themeSave({name:'装饰物边框与恢复',decorations:{D01:{image:canvas.toDataURL(),defaultX:25,artwork:baseline}}},true);
  await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
  // Leave a different saved draft. Instance reset must read the applied
  // style, while both handles and numeric fields also work in theme editing.
  await dev.themeEditor.open('decorations');
  document.querySelector('#theme-grid [data-slot="D01"]').click();
  const themeFields=document.getElementById('theme-fields'),details=themeFields.querySelector('details');
  details.open=true;const stage=details.querySelector('.artwork-stage');
  await wait(()=>stage.fit?.scale>0);
  details.querySelector('[aria-label="锁定长宽比"]').click();
  const horizontal=details.querySelector('[aria-label="图片横向缩放 %"]');horizontal.value=110;horizontal.dispatchEvent(new Event('input'));
  details.querySelector('[data-mode=frame]').click();
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const east=stage.querySelector('[data-edge=e]'),rect=east.getBoundingClientRect(),start=rect.left+rect.width/2;
  const pointer=(type,x)=>new PointerEvent(type,{bubbles:true,button:0,pointerId:1,clientX:x,clientY:rect.top+rect.height/2});
  const initialFrame=parseFloat(stage.querySelector('.artwork-image-boundary').style.width)/stage.fit.scale;
  const capture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
  try{east.dispatchEvent(pointer('pointerdown',start));stage.dispatchEvent(pointer('pointermove',start+20*stage.fit.scale));
    stage.dispatchEvent(pointer('pointerup',start+20*stage.fit.scale));}finally{stage.setPointerCapture=capture;}
  document.getElementById('theme-save').click();
  await wait(()=>!document.getElementById('theme-overlay').classList.contains('theme-busy'));
  const draft=(await api.themeView(theme.id)).decorations.D01.artwork;
  close(draft.scale,1.1,'theme width');close(draft.scaleY,.8,'theme height');close(draft.frameWidth,initialFrame+20,'theme saved frame width');
  document.getElementById('theme-close').click();await wait(()=>document.getElementById('theme-overlay').classList.contains('hidden'));
  const sceneLayer=(await api.createLayer('显示框主题入口')).layers.at(-1).id;
  const ordinaryLayer=(await api.createLayer('显示框书架入口')).layers.at(-1).id;
  await api.createDecoration(ordinaryLayer,{styleId:'D00',pages:pagesFromWidth(200)});
  const shelf=await api.createDecoration(ordinaryLayer,{styleId:'D01',height:150,pages:pagesFromWidth(108)});
  const ordinary=shelf.books.find(b=>b.layer===ordinaryLayer&&b.styleId==='D01');
  dev.applyShelf(await api.setScene({items:[...shelf.scene.items,{id:'frame-example',styleId:'D01',width:100,
    height:80,anchorHeight:80,x:400,span:1,layerId:sceneLayer,artwork:{scale:1}}]}));
  const library=await api.scan(await api.selectFolder());
  dev.applyShelf(library);
  const results=[];
  for(const [entry,layerId,selector] of [
    ['主题',sceneLayer,'[data-object-id="frame-example"]'],['书架',ordinaryLayer,'[data-spine-id="'+CSS.escape(ordinary.id)+'"]'],
  ]){
    const open=async selector=>{
      const node=document.querySelector('#shelves '+selector);node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:150}));
      [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
      const editor=document.getElementById('decoration-edit-overlay');
      await wait(()=>editor.querySelector('.artwork-stage').fit);
      return editor;
    };
    let editor=await open(selector);
    const q=s=>editor.querySelector(s),label=name=>q('[aria-label="'+name+'"]');
    const named=name=>[...editor.querySelectorAll('button')].find(b=>b.textContent===name).click();
    const field=(name,n)=>{const el=label(name);el.value=n;el.dispatchEvent(new Event('input'));};
    const settle=async()=>{
      await new Promise(resolve=>setTimeout(resolve,40));
      await wait(()=>!q('.decoration-live-preview').hasAttribute('aria-busy'));
      await new Promise(resolve=>requestAnimationFrame(resolve));
    };
    const drag=async(edge,dx,dy)=>{
      const stage=q('.artwork-stage'),scale=stage.fit.scale,handle=q('[data-edge="'+edge+'"]');
      const rect=handle.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      const event=(type,x,y)=>new PointerEvent(type,{pointerId:1,button:0,bubbles:true,clientX:x,clientY:y});
      const capture=stage.setPointerCapture;stage.setPointerCapture=()=>{};
      try{handle.dispatchEvent(event('pointerdown',x,y));stage.dispatchEvent(event('pointermove',x+dx*scale,y+dy*scale));
        stage.dispatchEvent(event('pointerup',x+dx*scale,y+dy*scale));}finally{stage.setPointerCapture=capture;}
      await settle();
    };
    const box=()=>{
      const el=q('.artwork-image-boundary'),stage=q('.artwork-stage'),fit=stage.fit;
      return {x:(parseFloat(el.style.left)-(stage.clientWidth-fit.width*fit.scale)/2)/fit.scale+fit.left,
        y:(parseFloat(el.style.top)-(stage.clientHeight-fit.height*fit.scale)/2)/fit.scale+fit.top,
        w:parseFloat(el.style.width)/fit.scale,h:parseFloat(el.style.height)/fit.scale};
    };
    const x=Number(label('书架水平位置').value);
    if(!label('锁定长宽比').checked||q('.artwork-image-boundary').childElementCount!==8)throw Error('Missing default lock or handles');
    named('重置裁剪');
    if(label('水平镜像').checked)label('水平镜像').click();
    label('锁定长宽比').click();field('图片横向缩放 %',100);field('图片纵向缩放 %',100);
    field('图片水平位置 %',0);field('图片垂直位置 %',0);label('锁定长宽比').click();
    await settle();
    const base=box();close(base.w,100,'initial width');close(base.h,80,'initial height');
    await drag('se',50,40);
    const corner=box();close(corner.w,150,'corner width');close(corner.h,120,'corner height');
    if(!q('.decoration-preview-error').hidden)throw Error('Vertical clipping blocked preview');
    close(corner.x,base.x,'fixed opposite corner x');close(corner.y,base.y,'fixed opposite corner y');
    await drag('e',10,0);
    const side=box();close(side.w,160,'locked side width');close(side.h,128,'locked side height');
    close(side.x,corner.x,'opposite edge');close(side.y+side.h/2,corner.y+corner.h/2,'opposite midpoint');
    label('锁定长宽比').click();await drag('e',8,0);close(box().h,128,'unlocked height');
    close(Number(label('图片横向缩放 %').value),168,'width input');await drag('e',-8,0);
    named('显示框');await settle();
    const original=box();await drag('w',-20,0);close(box().w,original.w+20,'left expansion');
    await drag('w',20,0);close(box().w,original.w,'left crop');
    if(label('显示范围同步变化').checked)throw Error('Narrowing kept sync enabled');
    // Set the actual view to the left edge of the artwork, then add 20 on the right.
    const imageLeft=side.x,imageRight=imageLeft+160;
    await drag('w',imageLeft-box().x,0);
    const current=box();await drag('e',imageRight+20-current.x-current.w,0);
    close(box().w,180,'fixed frame width');
    const right=q('.decoration-preview-selected > .decoration-display-frame');close(parseFloat(right.style.width),180,'shelf preview width');
    q('[data-action=save]').click();await wait(()=>!editor.isConnected);
    const item=(await api.restore()).scene.items.find(i=>i.layerId===layerId&&i.styleId==='D01');
    close(item.x,x,'saved origin');close(item.parts[0].end-item.parts[0].start,180,'full reservation');
    close(item.display.frame.width,180,'shelf frame');close(item.artwork.frameWidth,180,'saved frame');
    const placed='[data-object-id="'+item.id+'"]';
    editor=await open(placed);named('恢复主题默认');await settle();
    if(!label('水平镜像').checked||!q('.scene-art [clip-path]'))throw Error('Defaults missing from preview');
    q('[data-action=cancel]').click();await wait(()=>!document.getElementById('confirm-overlay').classList.contains('hidden'));
    document.getElementById('btn-confirm-ok').click();await wait(()=>!editor.isConnected);
    const prior=(await api.restore()).scene.items.find(i=>i.id===item.id);
    if(JSON.stringify(prior.artwork)!==JSON.stringify(item.artwork))throw Error('Cancel changed artwork');
    // The temporary spacer gave the ordinary decoration a nonzero origin.
    // Remove it before testing insertion directly against the artwork.
    if(entry==='书架'){
      const spacer=shelf.books.find(b=>b.layer===ordinaryLayer&&b.styleId==='D00');
      dev.applyShelf(await api.removeSpines([spacer.id]));
    }
    const book=library.books.find(b=>b.fileName===entry+'.txt');
    const row=document.querySelector('#shelves [data-layer-id="'+layerId+'"]');
    row.scrollIntoView({block:'center',behavior:'instant'});await settle();
    const art=document.querySelector('#shelves '+placed+' image'),mx=art.getScreenCTM();
    const edge=new DOMPoint(100,40).matrixTransform(mx);
    const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const opts={dataTransfer:new DataTransfer(),bubbles:true,cancelable:true,clientX:edge.x+24*unit,clientY:edge.y};
    document.querySelector('#shelves [data-spine-id="'+CSS.escape(book.id)+'"]').dispatchEvent(new DragEvent('dragstart',opts));
    row.dispatchEvent(new DragEvent('dragover',opts));row.dispatchEvent(new DragEvent('drop',opts));
    await wait(()=>dev.getBooks().some(b=>b.id===book.id&&b.layer===layerId));
    const bookEdge=document.querySelector('#shelves [data-spine-id="'+CSS.escape(book.id)+'"]').getBoundingClientRect().left;
    const paintedEdge=new DOMPoint(100,40).matrixTransform(document.querySelector('#shelves '+placed+' image').getScreenCTM()).x;
    close((bookEdge-paintedEdge)/unit,23,'inserted gap');
    results.push({entry,layerId,x,id:item.id,book:book.id,base,corner,side,paddedWidth:item.display.frame.width,restored:baseline});
  }
  return results;
}

export async function verifyReopenedDecorationFrames(samples){
  const api=window.bookshelf;
  const wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Reopen timed out: '+fn);};
  for(const sample of samples){
    const item=(await api.restore()).scene.items.find(i=>i.id===sample.id);
    const node=document.querySelector('#shelves [data-object-id="'+sample.id+'"]');
    const book=document.querySelector('#shelves [data-spine-id="'+CSS.escape(sample.book)+'"]');
    const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const edge=new DOMPoint(100,40).matrixTransform(node.querySelector('image').getScreenCTM());
    sample.restartedGap=(book.getBoundingClientRect().left-edge.x)/unit;
    if(Math.abs(sample.restartedGap-23)>.08||Math.abs(item.display.frame.width-180)>.08||item.artwork.syncRange!==false)throw Error('Restart changed padding or shelf gap: '+JSON.stringify(sample));
    node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:150}));
    [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
    const editor=document.getElementById('decoration-edit-overlay'),q=selector=>editor.querySelector(selector);
    await wait(()=>q('.artwork-stage').fit);
    const zoom=q('[aria-label="图片等比缩放 %"]');zoom.value=120;zoom.dispatchEvent(new Event('input'));
    const frame=()=>parseFloat(q('.decoration-preview-selected > .decoration-display-frame')?.style.width);
    await wait(()=>Math.abs(frame()-180)<.1);
    [...editor.querySelectorAll('button')].find(b=>b.textContent==='恢复主题默认').click();
    await wait(()=>q('[aria-label="水平镜像"]').checked);
    q('[data-action=save]').click();await wait(()=>!editor.isConnected);
    const restored=(await api.restore()).scene.items.find(i=>i.id===sample.id);
    const {frameLeft,frameWidth,...appearance}=restored.artwork;
    if(JSON.stringify(appearance)!==JSON.stringify(sample.restored)||restored.layerId!==sample.layerId||restored.x!==sample.x)throw Error('Theme default or original placement changed');
    sample.restored=restored.artwork;
  }
  return samples;
}
