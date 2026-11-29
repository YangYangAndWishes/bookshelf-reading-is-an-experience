// Run in the isolated Electron fixture, once before and once after restart.
export async function checkOrdinaryFirstEdit(saved) {
  const api=window.bookshelf,dev=window.__bookshelfDev;
  const {pagesFromWidth}=await import('./js/spine-metrics.mjs');
  const wait=async test=>{
    for(let i=0;i<200;i++){const v=test();if(v)return v;await new Promise(r=>setTimeout(r,25));}
    throw Error('First edit timed out: '+test);
  };
  const near=(actual,expected,description)=>{
    if(!Number.isFinite(actual)||Math.abs(actual-expected)>.09)throw Error(description+' '+actual+' vs '+expected);
  };
  const svgBox=(node,origin,unit)=>{
    const m=node.querySelector('image').getScreenCTM();
    const a=new DOMPoint(0,0).matrixTransform(m),b=new DOMPoint(100,80).matrixTransform(m);
    return {x:(a.x-origin.left)/unit,y:(a.y-origin.top)/unit,w:(b.x-a.x)/unit,h:(b.y-a.y)/unit};
  };
  const compare=(a,b,label)=>{for(const k of ['x','y','w','h'])near(a[k],b[k],label+' '+k);};
  const shelfBox=(selector,layer)=>{
    const row=document.querySelector('#shelves [data-layer-id="'+layer+'"] .shelf-books');
    const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    return svgBox(document.querySelector('#shelves '+selector),row.getBoundingClientRect(),unit);
  };
  const selector=id=>'[data-object-id="'+id+'"]';
  const spine=id=>'[data-spine-id="'+CSS.escape(id)+'"]';
  const gap=(s,book)=>{
    const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    const image=document.querySelector('#shelves '+s+' image'),right=new DOMPoint(100,40).matrixTransform(image.getScreenCTM()).x;
    return (document.querySelector('#shelves '+spine(book)).getBoundingClientRect().left-right)/unit;
  };
  if(saved){
    const shelf=await api.restore();
    for(const sample of saved){
      const item=shelf.scene.items.find(i=>i.id===sample.id);
      sample.reopened=shelfBox(selector(item.id),sample.layer);sample.reopenedFrame=item.display.frame.width;
      compare(sample.reopened,sample.beforeRestart,'restart');
      near(item.display.frame.width,92+sample.padding,'reopened frame');
      near(item.artwork.frameWidth,92+sample.padding,'saved display width');
      if(sample.book){sample.restartedGap=gap(selector(item.id),sample.book);near(sample.restartedGap,23,'reopened gap');}
    }
    return saved;
  }
  const pic=document.createElement('canvas');pic.width=100;pic.height=80;pic.getContext('2d').fillRect(0,0,100,80);
  const theme=await api.themeSave({name:'普通装饰首次编辑',decorations:{D01:{image:pic.toDataURL()},D02:{image:pic.toDataURL(),backgroundLayers:[1],backgroundCount:2,backgroundSpines:{'1:0':{spinePages:100,spineHeight:120}}}}},true);
  await api.themePreferences({activeId:theme.id});await dev.themeEditor.reload();
  const library=await api.scan(await api.selectFolder());dev.applyShelf(library);
  const samples=[];
  for(const preceding of [false,true])for(const padding of [0,20]){
    const layer=(await api.createLayer('首次编辑 '+preceding+' '+padding)).layers.at(-1).id;
    if(preceding)await api.createDecoration(layer,{styleId:'D00',pages:pagesFromWidth(200)});
    const shelf=await api.createDecoration(layer,{styleId:'D01',height:150,pages:pagesFromWidth(100)});
    dev.applyShelf(shelf);
    const book=shelf.books.find(b=>b.layer===layer&&b.styleId==='D01');
    const before=shelfBox(spine(book.id),layer);
    near(before.w,92,'original width');near(before.h,73.6,'original height');
    document.querySelector('#shelves '+spine(book.id)).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:330,clientY:150}));
    [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
    const editor=document.getElementById('decoration-edit-overlay'),q=s=>editor.querySelector(s);
    await wait(()=>q('.artwork-stage').fit&&!q('.decoration-live-preview').hasAttribute('aria-busy'));
    const accurate={...before,x:book.flowX};
    const measurePreview=()=>{
      const stage=q('.artwork-stage'),content=q('.artwork-shelf-content');
      const left=svgBox(content,content.getBoundingClientRect(),stage.fit.scale);
      left.x+=stage.fit.left+Number(q('[aria-label="书架水平位置"]').value);
      const placed=q('.decoration-preview-selected'),rect=placed.getBoundingClientRect();
      const unit=rect.width/parseFloat(placed.style.width);
      const row=q('.decoration-live-preview [data-layer-id="'+layer+'"] .shelf-books').getBoundingClientRect();
      const right=svgBox(placed,{left:rect.left,top:row.top},unit);
      right.x+=Number(placed.dataset.previewX);
      compare(left,accurate,'editor image');compare(right,accurate,'shelf preview image');
      if(!q('.decoration-preview-error').hidden)throw Error(q('.decoration-preview-error').textContent);
      return {left,right};
    };
    near(Number(q('[aria-label="书架水平位置"]').value),accurate.x,'first edit placement');
    const preview=measurePreview();
    if(!preceding&&!padding){
      const position=q('[aria-label="书架水平位置"]');
      position.value='-1';position.dispatchEvent(new Event('input'));
      await wait(()=>!q('.decoration-preview-error').hidden);
      q('[data-action=save]').click();
      await wait(()=>q('[role=status]').textContent.includes('超出书架'));
      if(!(await api.restore()).books.some(b=>b.id===book.id))throw Error('Rejected position removed the original decoration');
      position.value='0';position.dispatchEvent(new Event('input'));
      await wait(()=>q('.decoration-preview-error').hidden);
    }
    if(padding){
      q('[data-mode=frame]').click();
      const stage=q('.artwork-stage'),east=stage.querySelector('[data-edge=e]'),r=east.getBoundingClientRect();
      const x=r.left+r.width/2,y=r.top+r.height/2,capture=stage.setPointerCapture;
      const pointer=(type,delta)=>new PointerEvent(type,{bubbles:true,button:0,pointerId:1,clientX:x+delta,clientY:y});
      stage.setPointerCapture=()=>{};
      try{east.dispatchEvent(pointer('pointerdown',0));stage.dispatchEvent(pointer('pointermove',padding*stage.fit.scale));
        stage.dispatchEvent(pointer('pointerup',padding*stage.fit.scale));}finally{stage.setPointerCapture=capture;}
      await wait(()=>Math.abs(parseFloat(q('.decoration-preview-selected .decoration-display-frame').style.width)-112)<.09);
      measurePreview();
    }
    q('[data-action=save]').click();await wait(()=>!editor.isConnected);
    const item=(await api.restore()).scene.items.find(i=>i.layerId===layer);
    const placed=selector(item.id),after=shelfBox(placed,layer);
    compare(after,before,'unchanged shelf art');near(item.x+item.display.image.left,accurate.x,'saved logical left');
    near(item.display.frame.width,92+padding,'saved frame');
    const sample={preceding,padding,layer,id:item.id,before,preview,after,x:item.x,frameWidth:item.display.frame.width};
    if(padding){
      const real=library.books.find(b=>b.fileName===(preceding?'前有占位':'空层首件')+'.txt');
      const row=document.querySelector('#shelves [data-layer-id="'+layer+'"]');
      row.scrollIntoView({block:'center',behavior:'instant'});
      const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
      const image=document.querySelector('#shelves '+placed+' image'),edge=new DOMPoint(100,40).matrixTransform(image.getScreenCTM());
      const opts={bubbles:true,cancelable:true,dataTransfer:new DataTransfer(),clientX:edge.x+(padding+4)*unit,clientY:edge.y};
      document.querySelector('#shelves '+spine(real.id)).dispatchEvent(new DragEvent('dragstart',opts));
      row.dispatchEvent(new DragEvent('dragover',opts));row.dispatchEvent(new DragEvent('drop',opts));
      await wait(()=>dev.getBooks().find(b=>b.id===real.id)?.layer===layer);
      sample.book=real.id;sample.insertedGap=gap(placed,real.id);near(sample.insertedGap,23,'inserted gap');
    }
    sample.beforeRestart=shelfBox(placed,layer);samples.push(sample);
  }
  // A background can extend past the inset image on either side. Preserve
  // the original column geometry as well as the foreground on conversion.
  const layer=(await api.createLayer('首次编辑带背景')).layers.at(-1).id;
  const shelf=await api.createDecoration(layer,{styleId:'D02',height:150,pages:pagesFromWidth(100)});
  dev.applyShelf(shelf);
  const book=shelf.books.find(b=>b.layer===layer&&b.styleId==='D02');
  const node=document.querySelector('#shelves '+spine(book.id));
  const columns=object=>{
    const board=document.querySelector('#shelves [data-layer-id="'+layer+'"] .shelf-board').getBoundingClientRect();
    const unit=document.querySelector('.shelf-frame').getBoundingClientRect().width/1440;
    return [...object.querySelectorAll('.scene-painted-background > .decorative-spine')].map(col=>{
      const r=col.getBoundingClientRect();return {x:(r.left-board.left)/unit,y:(r.top-board.top)/unit,w:r.width/unit,h:r.height/unit};
    });
  };
  const before=columns(node),imageBefore=shelfBox(spine(book.id),layer);
  if(before.length!==2)throw Error('Missing ordinary background columns');
  node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:330,clientY:150}));
  [...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式').click();
  const editor=document.getElementById('decoration-edit-overlay');await wait(()=>editor.querySelector('.artwork-stage').fit);
  editor.querySelector('[data-action=save]').click();await wait(()=>!editor.isConnected);
  const item=(await api.restore()).scene.items.find(i=>i.layerId===layer);
  compare(shelfBox(selector(item.id),layer),imageBefore,'background case image');
  const after=columns(document.querySelector('#shelves '+selector(item.id)));
  if(after.length!==before.length)throw Error('Missing converted background columns');
  before.forEach((r,i)=>compare(after[i],r,'background column '+i));
  return samples;
}
