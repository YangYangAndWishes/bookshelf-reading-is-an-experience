import {placeholderTitle,placeholderBook,placeholderKey,formatRenderingTitles,parseRenderingTitles,parseRenderingStyles} from './placeholder-spines.mjs';
import { themeObjectArt, updateArtwork } from './scene-art.mjs';
import { normalizeArtwork, cropFromPoints, moveCrop } from './artwork-model.mjs';
import { decorationBackgroundLayers, backgroundLayerSelection, backgroundSpinePlan } from './decoration-background.mjs';

export function mountBackgroundLayerSelect(host,resource,span,change,disabled=false,title='作用于') {
  const layers=decorationBackgroundLayers(resource,span),label=document.createElement('label');label.className='theme-field';label.append(title);
  const select=document.createElement('select');select.setAttribute('aria-label',title);select.disabled=disabled;
  for(const [value,title]of [['0','不绘制'],...(span>1?[['all','每一层']]:[]),...Array.from({length:span},(_,i)=>[String(i+1),`第 ${i+1} 层`]),...(layers.length>1&&layers.length<span?[['custom',`已选第 ${layers.join('、')} 层`]]:[])])select.add(new Option(title,value));
  select.value=backgroundLayerSelection(layers,span);select.onchange=()=>change(select.value==='all'?Array.from({length:span},(_,i)=>i+1):select.value==='0'?[]:select.value==='custom'?layers:[Number(select.value)]);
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
export function mountArtworkControls(host, resource, initial, change, disabled=false) {
  let value=normalizeArtwork(initial),drag,mode='move',imageBounds;
  host.classList.add('artwork-controls');
  const toolbar=document.createElement('div');toolbar.className='artwork-toolbar';
  const stage=document.createElement('div');stage.className='artwork-stage';stage.tabIndex=0;
  const controls=document.createElement('div');controls.className='artwork-inputs';host.append(toolbar,stage,controls);
  const buttons={};
  for(const [key,label] of [['move','移动 / 缩放'],['crop','裁剪']]) {
    const button=document.createElement('button');button.type='button';button.className='btn';button.textContent=label;button.disabled=disabled;button.dataset.mode=key;
    button.onclick=()=>{mode=key;paint();};toolbar.append(button);buttons[key]=button;
  }
  const reset=document.createElement('button');reset.type='button';reset.className='btn';reset.textContent='还原';reset.disabled=disabled;
  reset.onclick=()=>update({...value,left:0,top:0,right:0,bottom:0});toolbar.append(reset);
  const hint=document.createElement('p');hint.className='muted';hint.textContent='裁剪时拖动框选保留区域；可拖动选框或四角调整。虚线表示图片和裁剪边界。';toolbar.append(hint);
  const inputs={};
  const art=themeObjectArt({...resource,artwork:undefined,useBuiltinInteraction:false,animation:undefined});
  const border=document.createElement('div');border.className='artwork-image-boundary';border.setAttribute('aria-label','图片边界');
  const selection=document.createElement('div');selection.className='artwork-crop-box';selection.setAttribute('aria-label','裁剪选框');
  for(const corner of ['nw','ne','sw','se']) {const handle=document.createElement('button');handle.type='button';handle.className='artwork-crop-handle '+corner;handle.dataset.corner=corner;handle.disabled=disabled;handle.setAttribute('aria-label','裁剪角 '+corner);selection.append(handle);}
  const handle=document.createElement('button');handle.className='artwork-resize';handle.type='button';handle.disabled=disabled;handle.setAttribute('aria-label','等比缩放图片');
  stage.append(art,border,selection,handle);
  const setBox=(el,rect)=>Object.assign(el.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});
  const paint=()=>{
    buttons.move.classList.toggle('active',mode==='move');buttons.crop.classList.toggle('active',mode==='crop');stage.dataset.mode=mode;
    updateArtwork(art,mode==='crop'?undefined:value);
    art.setAttribute('preserveAspectRatio','xMidYMid meet');
    const bounds=stage.getBoundingClientRect(),view=art.viewBox.baseVal;
    const scale=Math.min(bounds.width/view.width,bounds.height/view.height),left=(bounds.width-view.width*scale)/2,top=(bounds.height-view.height*scale)/2;
    imageBounds={left,top,width:view.width*scale,height:view.height*scale};
    let boundary=imageBounds;
    if(mode==='move') {
      const [sx,sy,sw,sh]=art.dataset.sourceViewBox.split(' ').map(Number);
      boundary={left:left+(sx+sw*value.left/100-view.x)*scale,top:top+(sy+sh*value.top/100-view.y)*scale,width:sw*(100-value.left-value.right)/100*scale,height:sh*(100-value.top-value.bottom)/100*scale};
    }
    setBox(border,boundary);selection.hidden=mode!=='crop';handle.hidden=mode==='crop';
    if(mode==='crop') {
      setBox(selection,{left:left+imageBounds.width*value.left/100,top:top+imageBounds.height*value.top/100,width:imageBounds.width*(100-value.left-value.right)/100,height:imageBounds.height*(100-value.top-value.bottom)/100});
    }
    for(const [key,input] of Object.entries(inputs)) input.value=key==='scale'?Math.round(value[key]*100):Math.round(value[key]);
  };
  let paintFrame=0;
  const flush=()=>{if(paintFrame)cancelAnimationFrame(paintFrame);paintFrame=0;if(host.isConnected)paint();};
  const update=next=>{value=normalizeArtwork(next);if(!paintFrame)paintFrame=requestAnimationFrame(flush);change({...value});};
  for(const [key,title,min,max] of [['x','图片水平位置 %',-100,100],['y','图片垂直位置 %',-100,100],['scale','图片等比缩放 %',10,400]]) {
    const label=document.createElement('label');label.textContent=title;const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.disabled=disabled;input.setAttribute('aria-label',title);inputs[key]=input;
    input.oninput=()=>update({...value,[key]:Number(input.value)/(key==='scale'?100:1)});label.append(input);controls.append(label);
  }
  const point=(event,bounds,image)=>({x:(event.clientX-bounds.left-image.left)/image.width*100,y:(event.clientY-bounds.top-image.top)/image.height*100});
  stage.addEventListener('pointerdown',e=>{
    if(disabled||e.button!==0)return;e.preventDefault();stage.setPointerCapture(e.pointerId);
    const bounds=stage.getBoundingClientRect(),start=point(e,bounds,imageBounds);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,bounds,image:{...imageBounds},start,value:{...value},resize:!!e.target.closest('.artwork-resize'),corner:e.target.dataset.corner,moveBox:!!e.target.closest('.artwork-crop-box') && ['left','right','top','bottom'].some(key=>value[key]>0) && !e.altKey};
  });
  stage.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    if(mode==='crop') {
      const current=point(e,drag.bounds,drag.image),v=drag.value;
      if(drag.corner) {
        const anchor={x:drag.corner.includes('w')?100-v.right:v.left,y:drag.corner.includes('n')?100-v.bottom:v.top};
        update({...v,...cropFromPoints(anchor,current)});
      } else if(drag.moveBox) update({...v,...moveCrop(v,current.x-drag.start.x,current.y-drag.start.y)});
      else update({...v,...cropFromPoints(drag.start,current)});
      return;
    }
    const dx=(e.clientX-drag.x)/drag.bounds.width,dy=(e.clientY-drag.y)/drag.bounds.height;
    update(drag.resize?{...drag.value,scale:drag.value.scale*(1+(dx+dy)/2)}:{...drag.value,x:drag.value.x+dx*100,y:drag.value.y+dy*100});
  });
  stage.addEventListener('pointerup',()=>{drag=null;flush();});
  stage.addEventListener('pointercancel',()=>{if(drag)update(drag.value);drag=null;});
  stage.addEventListener('click',e=>e.stopPropagation(),true);
  const observer=new ResizeObserver(()=>{if(!drag && stage.isConnected)paint();});observer.observe(stage);
  // Detached editors release their observer instead of retaining uploaded images.
  const dispose=new MutationObserver(()=>{if(!host.isConnected){if(paintFrame)cancelAnimationFrame(paintFrame);observer.disconnect();dispose.disconnect();}});dispose.observe(document.body,{childList:true,subtree:true});
  paint();return ()=>({...value});
}

export function openDecorationEditor({theme,resource,width=260,notify,confirmExit,artwork,layers,layerId,x,size=100,span=1,canCrossLayer=true,renderPreview,onSave}) {
  const overlay=document.createElement('div');overlay.className='overlay';overlay.id='decoration-edit-overlay';
  overlay.innerHTML='<div class="overlay-backdrop"></div><section class="settings-panel theme-panel"><h2>装饰物编辑</h2><p class="decoration-edit-instructions">拖动图片移动，拖动右下角等比缩放；切换“裁剪”后拖动保留区域。</p><div class="decoration-editor-workspace"><div class="decoration-art-editor"></div><div class="decoration-shelf-column"><div class="decoration-live-preview" role="group" aria-label="装饰物在书架上的实时预览"></div><div class="decoration-placement"></div></div></div><p class="decoration-preview-error" aria-live="polite" hidden></p><div class="decoration-options"></div><p role="status"></p><div class="settings-actions"><button class="btn" data-action="cancel">取消</button><button class="btn btn-primary" data-action="save">确定</button></div></section>';
  const panel=overlay.querySelector('.decoration-placement');let transform=normalizeArtwork(artwork),busy=false;
  const previewHost=overlay.querySelector('.decoration-live-preview'),previewError=overlay.querySelector('.decoration-preview-error');let previewFrame=0;
  let namesControl;
  const paintPreview=()=>{previewFrame=0;namesControl?.sync();if(!overlay.isConnected)return;try{renderPreview?.(previewHost,collect());previewError.hidden=true;previewHost.removeAttribute('aria-invalid');}catch(error){previewError.textContent=error.message;previewError.hidden=false;previewHost.setAttribute('aria-invalid','true');}};
  const schedulePreview=()=>{if(!previewFrame)previewFrame=setTimeout(paintPreview,0);};
  const artHost=overlay.querySelector('.decoration-art-editor');
  mountArtworkControls(artHost,resource,transform,value=>{transform=value;schedulePreview();});
  overlay.querySelector('.decoration-editor-workspace').prepend(artHost.querySelector('.artwork-toolbar'));
  const select=document.createElement('select');select.setAttribute('aria-label','放置书层');layers.forEach((row,i)=>select.add(new Option(`第 ${i+1} 层`,row.id)));select.value=layerId;
  const layerLabel=document.createElement('label');layerLabel.append('放置书层',select);panel.append(layerLabel);select.onchange=schedulePreview;
  const fields={};for(const [key,label,value,min,max] of [['x','书架水平位置',x,0,1408],['size','物体等比大小 %',size,10,300]]) {
    const wrapper=document.createElement('label');wrapper.textContent=label;const input=document.createElement('input');input.type='number';input.value=value;input.min=min;input.max=max;input.setAttribute('aria-label',label);input.oninput=schedulePreview;fields[key]=input;wrapper.append(input);panel.append(wrapper);
  }
  let nextSpan=span,background=decorationBackgroundLayers(resource,span);
  const extra=overlay.querySelector('.decoration-options');extra.classList.add('decoration-instance-options');
  const backgroundPanel=document.createElement('div');
  const renderBackground=()=>{
    backgroundPanel.replaceChildren();
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=background.length>0;check.setAttribute('aria-label','绘制假书脊');label.append(check,'绘制假书脊');backgroundPanel.append(label);
    check.onchange=()=>{background=check.checked?Array.from({length:nextSpan},(_,i)=>i+1):[];renderBackground();schedulePreview();};
    if(background.length && nextSpan>1)mountBackgroundLayerSelect(backgroundPanel,{backgroundLayers:background},nextSpan,value=>{background=value;renderBackground();schedulePreview();});
  };
  if(canCrossLayer) {
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=span>1;check.setAttribute('aria-label','跨层显示');label.append(check,'跨层显示');extra.append(label);
    const countLabel=document.createElement('label');countLabel.append('跨层层数（2–4）');const count=document.createElement('input');count.type='number';count.min=2;count.max=4;count.value=span>1?span:2;count.setAttribute('aria-label','跨层层数');countLabel.append(count);extra.append(countLabel);countLabel.hidden=!check.checked;
    const updateSpan=value=>{const all=background.length===nextSpan;nextSpan=value;background=all?Array.from({length:value},(_,i)=>i+1):background.filter(n=>n<=value);renderBackground();schedulePreview();};
    check.onchange=()=>{countLabel.hidden=!check.checked;updateSpan(check.checked?Math.max(2,Math.min(4,Math.round(Number(count.value))||2)):1);};
    count.oninput=()=>{if(check.checked){const value=Math.max(2,Math.min(4,Math.round(Number(count.value))||2));count.value=value;updateSpan(value);}};
  }
  extra.append(backgroundPanel);renderBackground();
  let backgroundSpines=structuredClone(resource.backgroundSpines||{}),backgroundCount=resource.backgroundCount;
  const countLabel=document.createElement('label');countLabel.append('绘制数目');const countInput=document.createElement('input');countInput.type='number';countInput.min=1;countInput.max=67;countInput.setAttribute('aria-label','绘制数目');countInput.value=backgroundCount??backgroundSpinePlan(width).count;countLabel.append(countInput);extra.append(countLabel);
  countInput.oninput=()=>{if(countInput.value==='')return;const plan=backgroundSpinePlan(width*Number(fields.size.value)/100,Number(countInput.value));if(plan.error){notify?.('绘制数目超出可用宽度');countInput.value=backgroundCount??backgroundSpinePlan(width).count;return;}backgroundCount=plan.count;schedulePreview();};
  countInput.onchange=countInput.oninput;
  namesControl=mountRenderTitles(extra,theme,()=>({resource:{...resource,backgroundSpines,backgroundCount,backgroundLayers:background},width:width*Number(fields.size.value)/100,span:nextSpan}),value=>{backgroundSpines=value;schedulePreview();},notify);
  let useBuiltinInteraction=resource.useBuiltinInteraction??(!!resource.interaction&&resource.interaction!=='none');
  let interaction=['natural','sway','bounce'].includes(resource.interaction)?resource.interaction:'natural';
  const motionLabel=document.createElement('label'),motionCheck=document.createElement('input');motionCheck.type='checkbox';motionCheck.checked=useBuiltinInteraction;motionCheck.setAttribute('aria-label','使用内置动效');motionLabel.append(motionCheck,'使用内置动效');extra.append(motionLabel);
  const motionSelect=document.createElement('select');motionSelect.setAttribute('aria-label','单击动效');
  for(const [value,title]of [['natural','示例动作 / 图片摇摆'],['sway','整体摇摆'],['bounce','轻跳']])motionSelect.add(new Option(title,value));
  motionSelect.value=interaction;motionSelect.disabled=!useBuiltinInteraction;extra.append(motionSelect);
  motionCheck.onchange=()=>{useBuiltinInteraction=motionCheck.checked;motionSelect.disabled=!useBuiltinInteraction;schedulePreview();};motionSelect.onchange=()=>{interaction=motionSelect.value;schedulePreview();};
  const collect=()=>({artwork:transform,layerId:select.value,x:Number(fields.x.value),size:Number(fields.size.value)/100,span:nextSpan,crossLayerEnabled:true,backgroundLayers:background,backgroundSpines,backgroundCount,useBuiltinInteraction,interaction});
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
  overlay.querySelectorAll('.muted,.decoration-edit-instructions').forEach(el=>el.hidden=true);
  overlay.querySelector('[data-action=save]').title='保存并应用于书架';
  document.body.append(overlay);schedulePreview();
}
