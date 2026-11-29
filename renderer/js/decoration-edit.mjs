import {coreLayers,resizeCoreLayers,SCENE_WIDTH} from './scene-model.mjs';
import {placeholderTitle,placeholderBook,placeholderKey,formatRenderingTitles,parseRenderingTitles,parseRenderingStyles} from './placeholder-spines.mjs';
import { themeObjectArt, updateArtwork } from './scene-art.mjs';
import { normalizeArtwork, cropFromPoints, moveCrop, resizeArtwork } from './artwork-model.mjs';
import { decorationBackgroundLayers, selectedBackgroundLayers, backgroundLayerSelection, backgroundSpinePlan } from './decoration-background.mjs';

export function mountBackgroundLayerSelect(host,resource,span,change,disabled=false,title='作用于') {
  const selected=selectedBackgroundLayers(resource,span),layers=decorationBackgroundLayers(resource,span);
  const core=resource.noOccupation?[]:coreLayers(resource,span);
  const label=document.createElement('label');label.className='theme-field';label.append(title);
  const select=document.createElement('select');select.setAttribute('aria-label',title);select.disabled=disabled||!core.length;
  select.add(new Option('不绘制','0'));
  if(span>1)select.add(new Option(core.length===span?'每一层':'全部核心层','all'));
  for(let n=1;n<=span;n++){
    const option=new Option(`第 ${n} 层`,String(n));option.disabled=!core.includes(n);select.add(option);
  }
  // A cross-layer style can draw on any subset of its active layers.
  for(let mask=1;mask<(1<<core.length)-1;mask++){
    const subset=core.filter((_,i)=>mask&(1<<i));
    if(subset.length>1)select.add(new Option(`第 ${subset.join('、')} 层`,subset.join(',')));
  }
  const value=backgroundLayerSelection(layers,span);
  select.value=value==='custom'?(layers.length===core.length?'all':layers.join(',')):value;
  select.onchange=()=>{
    const next=select.value==='all'?core:select.value==='0'?[]:select.value.split(',').map(Number);
    change([...selected.filter(n=>!core.includes(n)),...next].sort((a,b)=>a-b));
  };
  label.append(select);host.append(label);return select;
}

export function mountRenderTitles(host,theme,read,change,notify,disabled=false) {
  const field=title=>{
    const label=document.createElement('label');label.className='theme-field theme-field-wide';label.style.cssText='flex:0 0 100%;width:100%;display:flex;flex-direction:column;align-items:stretch;gap:6px';label.append(title);
    const input=document.createElement('textarea');input.rows=1;input.wrap='soft';input.disabled=disabled;input.setAttribute('aria-label',title);
    input.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;width:100%;box-sizing:border-box;font:inherit;height:38px;min-height:38px;resize:vertical';label.append(input);host.append(label);return input;
  };
  const stylesInput=field('渲染样式'),input=field('渲染书名');
  let entries=[],signature='',canonical='',stylesCanonical='';
  const calculate=()=>{const {resource,width,span=1}=read();const count=resource.backgroundCount??backgroundSpinePlan(width).count;
    return decorationBackgroundLayers(resource,span).flatMap(layer=>Array.from({length:count},(_,index)=>{
      const book=placeholderBook(theme,resource,index,layer),key=placeholderKey(layer,index);
      return {key,index,styleId:book.styleId,title:book.spineText??book.title};
    }));};
  const sync=(force=false)=>{const next=calculate(),key=JSON.stringify(next);if(force||key!==signature){entries=next;signature=key;canonical=formatRenderingTitles(entries);stylesCanonical=entries.map(e=>e.styleId).join(', ');input.value=canonical;stylesInput.value=stylesCanonical;}};
  const commitStyles=()=>{
    if(stylesInput.value===stylesCanonical)return;
    let styles;try{styles=parseRenderingStyles(stylesInput.value,entries.length);}catch{stylesInput.value=stylesCanonical;notify?.('渲染样式格式错误，已恢复更改前的内容');return;}
    const overrides=structuredClone(read().resource.backgroundSpines||{});
    entries.forEach((e,i)=>{if(styles[i]!==e.styleId){
      overrides[e.key]={...overrides[e.key],styleId:styles[i],styleSelection:'manual',spineText:placeholderTitle(theme,styles[i],{},e.index)};
      for(const key of ['spineMode','spineColor','spineDataUrl','volumeDataUrls'])delete overrides[e.key][key];
    }});
    change(overrides);sync(true);
  };
  const commitNames=()=>{
    if(input.value===canonical)return;
    let names;try{names=parseRenderingTitles(input.value,entries);}catch{input.value=canonical;notify?.('渲染书名格式错误，已恢复更改前的内容');return;}
    const overrides=structuredClone(read().resource.backgroundSpines||{});
    entries.forEach((e,i)=>{if(names[i].title!==e.title)overrides[e.key]={...overrides[e.key],useDefaultTitle:false,spineText:names[i].title};});
    change(overrides);sync(true);
  };
  for(const [control,commit]of [[stylesInput,commitStyles],[input,commitNames]]){
    control.addEventListener('blur',commit);control.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();commit();}});
  }
  sync();return {input,stylesInput,sync,commit:()=>{commitStyles();commitNames();},dirty:()=>input.value!==canonical||stylesInput.value!==stylesCanonical};
}

// The same controls edit theme defaults and a single placed instance; callers own saving.
export function mountCoreLayers(host,settings,span,change,disabled=false){
  host.replaceChildren();
  const control=(title,checked,off,action)=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';input.checked=checked;input.disabled=off;input.setAttribute('aria-label',title);
    label.append(input,title);host.append(label);input.onchange=()=>action(input.checked);
  };
  const selected=coreLayers(settings,span);
  control('此装饰物不占位',!!settings.noOccupation,disabled,on=>change(selected,on));
  for(let i=1;i<=span;i++)control(`核心层 ${i}`,selected.includes(i),disabled||settings.noOccupation,on=>
    change(on?[...selected,i].sort((a,b)=>a-b):selected.filter(n=>n!==i),false));
}

export function mountArtworkControls(host,resource,initial,change,disabled=false,notify) {
  let value=normalizeArtwork(initial),drag,mode='move',imageBounds,moveBounds,cropBounds,region,stageScale=1;
  host.classList.add('artwork-controls');
  const toolbar=document.createElement('div');toolbar.className='artwork-toolbar';
  const stage=document.createElement('div');stage.className='artwork-stage';stage.tabIndex=0;
  // Absolute children start inside the border. clientLeft/clientTop round it
  // to integer CSS pixels, which moves the fixed resize corner on scaled screens.
  const stageOrigin=()=>{
    const box=stage.getBoundingClientRect(),style=getComputedStyle(stage);
    return {left:box.left+parseFloat(style.borderLeftWidth),top:box.top+parseFloat(style.borderTopWidth)};
  };
  const controls=document.createElement('div');controls.className='artwork-inputs';host.append(toolbar,stage,controls);
  const button=(parent,title,action)=>{
    const el=document.createElement('button');el.type='button';el.className='btn';el.textContent=title;el.disabled=disabled;
    el.onclick=action;parent.append(el);return el;
  };
  for(const [key,title] of [['move','图片'],['frame','显示框'],['crop','裁剪']]){
    button(toolbar,title,()=>{mode=key;paint();}).dataset.mode=key;
  }
  button(toolbar,'重置裁剪',()=>update({...value,left:0,top:0,right:0,bottom:0}));
  const check=(title,checked,action)=>{
    const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=checked;
    input.disabled=disabled;input.setAttribute('aria-label',title);label.append(title,input);controls.append(label);input.onchange=action;return input;
  };
  const sync=check('显示范围同步变化',value.syncRange!==false,()=>{limitReported=false;update({...value,syncRange:sync.checked});});
  let limitReported=false,edited=false;
  const reachedLimit=()=>{if(!limitReported)notify?.('已达本层右边界，可向左移动装饰物后继续加宽');limitReported=true;};
  const lock=check('锁定长宽比',true,()=>paint());
  const mirror=resource.image&&check('水平镜像',false,()=>update({...value,mirror:mirror.checked}));
  const art=themeObjectArt({...resource,artwork:undefined,useBuiltinInteraction:false,animation:undefined},620,280,{shelfViewport:true});
  const viewport=document.createElement('div');viewport.className='artwork-shelf-region';
  const content=document.createElement('div');content.className='artwork-shelf-content';content.inert=true;viewport.append(content);content.append(art);
  const border=document.createElement('div');border.className='artwork-image-boundary';
  const selection=document.createElement('div');selection.className='artwork-crop-box';selection.setAttribute('aria-label','裁剪选框');
  const names={nw:'左上',n:'上',ne:'右上',e:'右',se:'右下',s:'下',sw:'左下',w:'左'};
  for(const [edge,title] of Object.entries(names)){
    const handle=button(border,title,undefined);handle.textContent='';handle.className='artwork-edge '+edge;handle.dataset.edge=edge;handle.setAttribute('aria-label',title);
    if(edge.length===2){
      const corner=button(selection,title,undefined);corner.textContent='';corner.className='artwork-crop-handle '+edge;corner.dataset.corner=edge;corner.setAttribute('aria-label','裁剪角 '+title);
    }
  }
  stage.append(viewport,border,selection);
  const setBox=(el,rect)=>Object.assign(el.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});
  const inputs={};
  const paint=()=>{
    for(const el of toolbar.querySelectorAll('[data-mode]'))el.classList.toggle('active',el.dataset.mode===mode);
    stage.dataset.mode=mode;border.setAttribute('aria-label',mode==='frame'?'显示框边界':'图片边界');
    selection.hidden=mode!=='crop';
    sync.checked=value.syncRange!==false;
    if(mirror)mirror.checked=!!value.mirror;
    for(const [key,input] of Object.entries(inputs)){
      const n=key==='scaleY'?(value.scaleY??value.scale)*100:key==='scale'?value.scale*100:value[key];
      input.value=Number(n.toFixed(3));
    }
    inputs.scale.parentElement.firstChild.textContent=lock.checked?'图片等比缩放 %':'图片横向缩放 %';
    inputs.scale.setAttribute('aria-label',inputs.scale.parentElement.firstChild.textContent);
    inputs.scaleY.readOnly=lock.checked;
    inputs.scaleY.parentElement.hidden=lock.checked&&value.scaleY===undefined;
    if(!region||!stage.clientWidth)return;
    const frame=region.display.frame;
    const left=Math.min(0,frame.left),right=Math.max(region.width,frame.left+frame.width);
    const top=Math.min(0,frame.top),bottom=Math.max(region.height,frame.top+frame.height);
    const fit=drag?.fit||{left,top,width:right-left,height:bottom-top,scale:Math.min((stage.clientWidth-28)/(right-left),(stage.clientHeight-28)/(bottom-top))};
    stageScale=fit.scale;
    const ox=(stage.clientWidth-fit.width*stageScale)/2,oy=(stage.clientHeight-fit.height*stageScale)/2-fit.top*stageScale;
    setBox(viewport,{left:ox,top:oy,width:fit.width*stageScale,height:region.height*stageScale});
    setBox(content,{left:0,top:0,width:fit.width,height:region.height});
    content.style.transform=`scale(${stageScale})`;
    for(const {element, left,...box} of region.boards)setBox(element,{...box,left:left-fit.left});
    for(const mark of content.querySelectorAll('.decoration-range-mark'))mark.remove();
    for(const [top,height,core] of [[frame.top,frame.height,false],...(region.coreBands||[]).map(b=>[b.top,b.height,true])]){
      const mark=document.createElement('i');mark.className='decoration-range-mark'+(core?' core':'');
      setBox(mark,{left:frame.left-fit.left,top,width:frame.width,height});
      mark.style.borderWidth=(1/stageScale)+'px';content.append(mark);
    }
    setBox(art,{left:(region.artLeft??0)-fit.left,top:region.artTop,width:region.artWidth??region.width,height:region.artHeight});
    const clipStart=(frame.left-fit.left)*stageScale,clipEnd=(frame.left+frame.width-fit.left)*stageScale;
    viewport.style.clipPath=mode==='crop'?'none':`inset(0 ${viewport.offsetWidth-clipEnd}px 0 ${clipStart}px)`;
    updateArtwork(art,value,{revealCrop:mode==='crop',fixedViewBox:drag?.viewBox});
    art.setAttribute('preserveAspectRatio',region.aspect||'xMidYMid meet');
    const matrix=(art.querySelector(':scope > [data-artwork-content]')||art).getScreenCTM();
    if(!matrix||!matrix.a||!matrix.d)return;
    const origin=stageOrigin();
    const project=(x,y,w,h)=>{
      const p=new DOMPoint(x,y).matrixTransform(matrix);
      return {left:p.x-origin.left,top:p.y-origin.top,width:w*matrix.a,height:h*matrix.d};
    };
    const [sx,sy,sw,sh]=art.dataset.sourceViewBox.split(' ').map(Number);
    const cx=sx+sw*value.left/100,cy=sy+sh*value.top/100,cw=sw*(100-value.left-value.right)/100,ch=sh*(100-value.top-value.bottom)/100;
    imageBounds=project(value.mirror?2*cx+cw-sx-sw:sx,sy,sw,sh);
    cropBounds=project(cx,cy,cw,ch);
    const onStage=b=>({left:ox+(b.left-fit.left)*stageScale,top:oy+b.top*stageScale,width:b.width*stageScale,height:b.height*stageScale});
    moveBounds=region.display.image?onStage(region.display.image):cropBounds;
    setBox(border,mode==='crop'?imageBounds:mode==='frame'?onStage(frame):moveBounds);
    setBox(selection,cropBounds);
    stage.fit=fit;
  };
  let paintFrame=0;
  const flush=()=>{if(paintFrame)cancelAnimationFrame(paintFrame);paintFrame=0;if(host.isConnected)paint();};
  function update(next){
    edited=true;
    if(region?.display.image&&next.scale>value.scale){
      const maxScale=value.scale*1408/region.display.image.width;
      if(next.scale>maxScale){
        if(lock.checked)next.scaleY=(next.scaleY??next.scale)*maxScale/next.scale;
        next.scale=maxScale;
      }
    }
    value=normalizeArtwork(next);if(!paintFrame)paintFrame=requestAnimationFrame(flush);change({...value});}
  for(const [key,title,min,max] of [['x','图片水平位置 %',-100,100],['y','图片垂直位置 %',-100,100],['scale','图片等比缩放 %',.0001,10000000],['scaleY','图片纵向缩放 %',.0001,10000000]]) {
    const label=document.createElement('label');label.textContent=title;
    const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.step='any';input.disabled=disabled;input.setAttribute('aria-label',title);inputs[key]=input;
    input.onfocus=()=>{limitReported=false;};
    input.oninput=()=>{
      if(!input.value||!Number.isFinite(input.valueAsNumber))return;
      const n=input.valueAsNumber;
      if(key==='scale'){
        const sy=value.scaleY??value.scale;
        if(lock.checked){
          const ratio=Math.max(.000001,n/(100*value.scale));
          update({...value,scale:value.scale*ratio,scaleY:sy*ratio});
        }else update({...value,scale:n/100,scaleY:sy});
      }else update({...value,[key]:key==='scaleY'?n/100:n});
    };
    label.append(input);controls.append(label);
  }
  const point=(event,bounds,image,mirrored)=> {
    const x=(event.clientX-bounds.left-image.left)/image.width*100;
    return {x:mirrored?100-x:x,y:(event.clientY-bounds.top-image.top)/image.height*100};
  };
  stage.addEventListener('pointerdown',e=>{
    if(disabled||e.button!==0||!imageBounds)return;e.preventDefault();stage.setPointerCapture(e.pointerId);
    const bounds=stageOrigin();
    const start=point(e,bounds,imageBounds,value.mirror);
    limitReported=false;
    drag={frame:{...region.display.frame},id:e.pointerId,x:e.clientX,y:e.clientY,bounds,image:{...imageBounds},start,value:{...value},
      moveSize:{...moveBounds},crop:{...cropBounds},scale:stageScale,fit:stage.fit,
      viewBox:mode==='crop'?art.getAttribute('viewBox'):undefined,
      edge:e.target.closest('[data-edge]')?.dataset.edge,corner:e.target.dataset.corner,moveBox:!!e.target.closest('.artwork-crop-box') && ['left','right','top','bottom'].some(key=>value[key]>0) && !e.altKey};
  });
  stage.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    if(mode==='crop') {
      const v=drag.value,current=point(e,drag.bounds,drag.image,v.mirror);
      if(drag.corner) {
        const sourceWest=drag.corner.includes('w')!==!!v.mirror;
        const anchor={x:sourceWest?100-v.right:v.left,y:drag.corner.includes('n')?100-v.bottom:v.top};
        const start={x:sourceWest?v.left:100-v.right,y:drag.corner.includes('n')?v.top:100-v.bottom};
        update({...v,...cropFromPoints(anchor,{x:start.x+current.x-drag.start.x,y:start.y+current.y-drag.start.y})});
      } else if(drag.moveBox) update({...v,...moveCrop(v,current.x-drag.start.x,current.y-drag.start.y)});
      else update({...v,...cropFromPoints(drag.start,current)});
      return;
    }
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y,v=drag.value,edge=drag.edge;
    if(mode==='frame'){
      if(!edge)return;
      const west=edge==='w';
      if(!west&&edge!=='e')return;
      const requested=drag.frame.width+(west?-dx:dx)/drag.scale;
      const maxWidth=Math.max(1,region.maxWidth??1408);
      const width=Math.max(1,Math.min(maxWidth,requested));
      if(requested>=maxWidth-1e-7&&requested>drag.frame.width)reachedLimit();
      if(width<drag.frame.width-1e-7&&!drag.closedSync&&v.syncRange!==false){
        drag.closedSync=true;notify?.('已关闭显示范围同步，图像大小保持不变');
      }
      update({...v,padding:undefined,frameLeft:drag.frame.left+(west?drag.frame.width-width:0),frameWidth:width,
        syncRange:drag.closedSync?false:v.syncRange});
    }else if(edge)update(resizeArtwork(v,edge,dx,dy,drag.moveSize,drag.crop,lock.checked));
    else update({...v,x:v.x+dx*100/drag.crop.width,y:v.y+dy*100/drag.crop.height});

  });
  stage.addEventListener('pointerup',()=>{drag=null;flush();});
  stage.addEventListener('pointercancel',()=>{if(drag)update(drag.value);drag=null;});
  stage.addEventListener('dblclick',async e=>{
    if(disabled||mode==='crop'||!region?.display.image||e.target.closest('button'))return;
    const origin=stageOrigin(),sx=e.clientX-origin.left,sy=e.clientY-origin.top;
    const hit=rect=>sx>=rect.left&&sx<=rect.left+rect.width&&sy>=rect.top&&sy<=rect.top+rect.height;
    const frame=region.display.frame,fit=stage.fit;
    const frameOnStage={left:(stage.clientWidth-fit.width*stageScale)/2+(frame.left-fit.left)*stageScale,
      top:(stage.clientHeight-fit.height*stageScale)/2-fit.top*stageScale,width:frame.width*stageScale,height:frame.height*stageScale};
    if(!hit(moveBounds)||!hit(frameOnStage)||!hit(cropBounds))return;
    const image=art.querySelector('image');
    if(image){
      const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(image.getScreenCTM().inverse());
      const url=image.getAttribute('href'),captured=region;
      const img=new Image();img.crossOrigin='anonymous';img.src=url;
      try{await img.decode();}catch{return;}
      if(region!==captured||!host.isConnected)return;
      const w=image.width.baseVal.value,h=image.height.baseVal.value,scale=Math.min(w/img.naturalWidth,h/img.naturalHeight);
      const x=Math.floor((point.x-(w-img.naturalWidth*scale)/2)/scale),y=Math.floor((point.y-(h-img.naturalHeight*scale)/2)/scale);
      if(x<0||y<0||x>=img.naturalWidth||y>=img.naturalHeight)return;
      const probe=document.createElement('canvas');probe.width=probe.height=1;
      const ctx=probe.getContext('2d');ctx.drawImage(img,x,y,1,1,0,0,1,1);
      if(!ctx.getImageData(0,0,1,1).data[3])return;
    }
    const rx=frameOnStage.width/moveBounds.width,ry=lock.checked?rx:1;
    const anchorX=cropBounds.left+cropBounds.width/2,anchorY=cropBounds.top+cropBounds.height;
    const left=anchorX+rx*(moveBounds.left-anchorX),bottom=moveBounds.top+moveBounds.height;
    update({...value,frameLeft:frame.left,frameWidth:frame.width,scale:value.scale*rx,scaleY:(value.scaleY??value.scale)*ry,
      x:(value.x+(frameOnStage.left-left)*100/cropBounds.width)/rx,
      y:(value.y+(bottom-anchorY)*(1-ry)*100/cropBounds.height)/ry});
  });
  stage.addEventListener('click',e=>e.stopPropagation(),true);
  const observer=new ResizeObserver(()=>{if(!drag && stage.isConnected)paint();});observer.observe(stage);
  // Detached editors release their observer instead of retaining uploaded images.
  const dispose=new MutationObserver(()=>{if(!host.isConnected){if(paintFrame)cancelAnimationFrame(paintFrame);observer.disconnect();dispose.disconnect();}});dispose.observe(document.body,{childList:true,subtree:true});
  paint();
  const setRegion=next=>{
    if(!next || next===region)return;
    const previousWidth=region?.display.frame.width;
    region=next;
    const {left,width}=region.display.frame;
    const measuredScale=region.display.scale;
    const settled=value.frameWidth!==width||value.frameLeft!==left||(measuredScale!==undefined&&value.scale!==measuredScale);
    if(measuredScale!==undefined)value={...value,scale:measuredScale,scaleY:region.display.scaleY};
    value={...value,frameWidth:width,frameLeft:left};
    if(edited&&settled)change({...value});
    if(edited&&(region.display.limited||(width>=region.maxWidth-1e-7&&width>previousWidth)))reachedLimit();
    if(region.imageSize){
      const {imageWidth:w,imageHeight:h}=region.imageSize,image=art.querySelector('image');
      if(image){art.dataset.sourceViewBox=`0 0 ${w} ${h}`;image.setAttribute('width',w);image.setAttribute('height',h);}
    }
    for(const child of [...content.children])if(child!==art)child.remove();
    for(const {element,...box} of region.boards){setBox(element,box);content.insertBefore(element,art);}
    paint();
  };
  return {setRegion,reset:defaults=>{
    const next={...defaults};
    if(next.frameWidth>region?.maxWidth){next.frameWidth=region.maxWidth;reachedLimit();}
    update(next);
  }};
}

export function openDecorationEditor({theme,resource,width=260,notify,confirmExit,artwork,defaultResource={},layers,layerId,x,size=100,span=1,canCrossLayer=true,renderPreview,onSave}) {
  const overlay=document.createElement('div');overlay.className='overlay';overlay.id='decoration-edit-overlay';
  overlay.innerHTML='<div class="overlay-backdrop"></div><section class="settings-panel theme-panel"><h2>装饰物编辑</h2><div class="decoration-editor-workspace"><div class="decoration-art-editor"></div><div class="decoration-shelf-column"><div class="decoration-live-preview" role="group" aria-label="装饰物在书架上的实时预览"></div><div class="decoration-placement"></div></div></div><p class="decoration-preview-error" aria-live="polite" hidden></p><div class="decoration-options"></div><p role="status"></p><div class="settings-actions"><button class="btn" data-action="cancel">取消</button><button class="btn btn-primary" data-action="save">确定</button></div></section>';
  const panel=overlay.querySelector('.decoration-placement');let transform=normalizeArtwork(artwork),busy=false;
  const previewHost=overlay.querySelector('.decoration-live-preview'),previewError=overlay.querySelector('.decoration-preview-error');let previewFrame=0;
  let namesControl;
  const paintPreview=()=>{
    previewFrame=0;namesControl?.sync();if(!overlay.isConnected)return;
    try{
      const region=renderPreview?.(previewHost,collect(),schedulePreview);
      artControls.setRegion(region);
      if(region?.display)syncPosition(region.display.frame.width);
      if(region?.error)throw Error(region.error);
      previewError.hidden=true;previewHost.removeAttribute('aria-invalid');
    }catch(error){previewError.textContent=error.message;previewError.hidden=false;previewHost.setAttribute('aria-invalid','true');}
  };
  const schedulePreview=()=>{if(!previewFrame)previewFrame=setTimeout(paintPreview,0);};
  const artHost=overlay.querySelector('.decoration-art-editor');
  const artControls=mountArtworkControls(artHost,resource,transform,value=>{transform=value;schedulePreview();},false,notify);
  const defaults=document.createElement('button');defaults.type='button';defaults.className='btn';defaults.textContent='恢复主题默认';
  defaults.onclick=()=>{
    const span=canCrossLayer?defaultResource.span||1:1;
    nextSpan=span;selectedCore=coreLayers(defaultResource,span);noOccupation=!!defaultResource.noOccupation;
    if(spanToggle){spanToggle.checked=span>1;spanInput.value=Math.max(2,span);spanInput.parentElement.hidden=span===1;}
    background=selectedBackgroundLayers(defaultResource,span);
    renderCore();renderBackground();artControls.reset(defaultResource.artwork);
  };artHost.querySelector('.artwork-toolbar').append(defaults);
  overlay.querySelector('.decoration-editor-workspace').prepend(artHost.querySelector('.artwork-toolbar'));
  const select=document.createElement('select');select.setAttribute('aria-label','放置书层');layers.forEach((row,i)=>select.add(new Option(`第 ${i+1} 层`,row.id)));select.value=layerId;
  const layerLabel=document.createElement('label');layerLabel.append('放置书层',select);panel.append(layerLabel);select.onchange=schedulePreview;
  const fields={};for(const [key,label,value,min,max] of [['x','书架水平位置',x,-1408,1408],['size','物体等比大小 %',size,10,300]]) {
    const wrapper=document.createElement('label');wrapper.textContent=label;const input=document.createElement('input');input.type='number';input.value=value;input.min=min;input.max=max;input.setAttribute('aria-label',label);input.oninput=schedulePreview;fields[key]=input;wrapper.append(input);panel.append(wrapper);
  }
  const position=document.createElement('div'),slider=document.createElement('input');
  position.className='decoration-position';
  const numberLabel=fields.x.parentElement;
  numberLabel.replaceWith(position);position.append(numberLabel,slider);
  slider.type='range';slider.min='0';slider.step='any';slider.setAttribute('aria-label','书架水平位置滑块');
  function syncPosition(frameWidth){
    if(frameWidth!==undefined)slider.max=String(Math.max(0,SCENE_WIDTH-frameWidth));
    slider.value=String(Number(fields.x.value));
  }
  syncPosition(transform.frameWidth??width);
  fields.x.oninput=()=>{syncPosition();schedulePreview();};
  slider.oninput=()=>{fields.x.value=slider.value;fields.x.oninput();};
  let nextSpan=span,background=selectedBackgroundLayers(resource,span);
  const extra=overlay.querySelector('.decoration-options');extra.classList.add('decoration-instance-options');
  const corePanel=document.createElement('div');
  let selectedCore=coreLayers(resource,span),noOccupation=!!resource.noOccupation,spanToggle,spanInput;
  const renderCore=()=>mountCoreLayers(corePanel,{coreLayers:selectedCore,noOccupation},nextSpan,(selection,off)=>{
    selectedCore=selection;noOccupation=off;renderCore();renderBackground();schedulePreview();
  });
  extra.append(corePanel);renderCore();
  const backgroundPanel=document.createElement('div');
  const renderBackground=()=>{
    backgroundPanel.replaceChildren();
    const core=noOccupation?[]:selectedCore;
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=background.some(n=>core.includes(n));check.disabled=!core.length;check.setAttribute('aria-label','绘制假书脊');label.append(check,'绘制假书脊');backgroundPanel.append(label);
    check.onchange=()=>{background=[...background.filter(n=>!core.includes(n)),...(check.checked?core:[])].sort((a,b)=>a-b);renderBackground();schedulePreview();};
    if((background.length||!core.length) && nextSpan>1)mountBackgroundLayerSelect(backgroundPanel,{backgroundLayers:background,coreLayers:selectedCore,noOccupation},nextSpan,value=>{background=value;renderBackground();schedulePreview();});
  };
  if(canCrossLayer) {
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=span>1;check.setAttribute('aria-label','跨层显示');label.append(check,'跨层显示');extra.append(label);
    const countLabel=document.createElement('label');countLabel.append('跨层层数（2–4）');const count=document.createElement('input');count.type='number';count.min=2;count.max=4;count.value=span>1?span:2;count.setAttribute('aria-label','跨层层数');countLabel.append(count);extra.append(countLabel);countLabel.hidden=!check.checked;
    spanToggle=check;spanInput=count;
    const updateSpan=value=>{selectedCore=resizeCoreLayers(selectedCore,nextSpan,value);const all=background.length===nextSpan;nextSpan=value;background=all?Array.from({length:value},(_,i)=>i+1):background.filter(n=>n<=value);renderCore();renderBackground();schedulePreview();};
    check.onchange=()=>{countLabel.hidden=!check.checked;updateSpan(check.checked?Math.max(2,Math.min(4,Math.round(Number(count.value))||2)):1);};
    count.oninput=()=>{if(check.checked){const value=Math.max(2,Math.min(4,Math.round(Number(count.value))||2));count.value=value;updateSpan(value);}};
  }
  extra.append(backgroundPanel);renderBackground();
  let backgroundSpines=structuredClone(resource.backgroundSpines||{}),backgroundCount=resource.backgroundCount;
  const countLabel=document.createElement('label');countLabel.append('绘制数目');const countInput=document.createElement('input');countInput.type='number';countInput.min=1;countInput.max=67;countInput.setAttribute('aria-label','绘制数目');countInput.value=backgroundCount??backgroundSpinePlan(width).count;countLabel.append(countInput);extra.append(countLabel);
  countInput.oninput=()=>{if(countInput.value==='')return;const plan=backgroundSpinePlan(width*Number(fields.size.value)/100,Number(countInput.value));if(plan.error){notify?.('绘制数目超出可用宽度');countInput.value=backgroundCount??backgroundSpinePlan(width).count;return;}backgroundCount=plan.count;schedulePreview();};
  countInput.onchange=countInput.oninput;
  namesControl=mountRenderTitles(extra,theme,()=>({resource:{...resource,coreLayers:selectedCore,noOccupation,backgroundSpines,backgroundCount,backgroundLayers:background},width:width*Number(fields.size.value)/100,span:nextSpan}),value=>{backgroundSpines=value;schedulePreview();},notify);
  let useBuiltinInteraction=resource.useBuiltinInteraction??(!!resource.interaction&&resource.interaction!=='none');
  let interaction=['natural','sway','bounce'].includes(resource.interaction)?resource.interaction:'natural';
  const motionLabel=document.createElement('label'),motionCheck=document.createElement('input');motionCheck.type='checkbox';motionCheck.checked=useBuiltinInteraction;motionCheck.setAttribute('aria-label','使用内置动效');motionLabel.append(motionCheck,'使用内置动效');extra.append(motionLabel);
  const motionSelect=document.createElement('select');motionSelect.setAttribute('aria-label','单击动效');
  for(const [value,title]of [['natural','图片摇摆'],['sway','整体摇摆'],['bounce','轻跳']])motionSelect.add(new Option(title,value));
  motionSelect.value=interaction;motionSelect.disabled=!useBuiltinInteraction;extra.append(motionSelect);
  motionCheck.onchange=()=>{useBuiltinInteraction=motionCheck.checked;motionSelect.disabled=!useBuiltinInteraction;schedulePreview();};motionSelect.onchange=()=>{interaction=motionSelect.value;schedulePreview();};
  const collect=()=>({coreLayers:selectedCore,noOccupation,artwork:transform,layerId:select.value,x:Number(fields.x.value),size:Number(fields.size.value)/100,span:nextSpan,crossLayerEnabled:true,backgroundLayers:background,backgroundSpines,backgroundCount,useBuiltinInteraction,interaction});
  const resize=new ResizeObserver(schedulePreview);resize.observe(previewHost);
  const dispose=()=>{if(previewFrame)clearTimeout(previewFrame);resize.disconnect();removed.disconnect();};
  const removed=new MutationObserver(()=>{if(!overlay.isConnected)dispose();});removed.observe(document.body,{childList:true});
  const initialState=JSON.stringify(collect());
  let closing=false;
  const close=async()=>{if(busy||closing)return;closing=true;try{namesControl.commit();if(JSON.stringify(collect())!==initialState && !await confirmExit?.())return;dispose();overlay.remove();}finally{closing=false;}};overlay.querySelector('[data-action="cancel"]').onclick=close;
  overlay.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Escape')close();});
  overlay.querySelector('[data-action="save"]').onclick=async()=>{
    if(busy)return;namesControl.commit();busy=true;overlay.querySelector('[data-action="save"]').disabled=true;
    try {await onSave(collect());dispose();overlay.remove();}
    catch(error){overlay.querySelector('[role="status"]').textContent=error.message;}
    finally {busy=false;overlay.querySelector('[data-action="save"]').disabled=false;}
  };
  overlay.querySelector('[data-action=save]').title='保存并应用于书架';
  document.body.append(overlay);schedulePreview();
}
