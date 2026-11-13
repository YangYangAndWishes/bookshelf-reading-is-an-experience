const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const foregroundRatio = item => item.visual === 'chair-cat' ? 360 / 500 : (item.imageWidth || 260) / (item.imageHeight || 620);

export function foregroundPlacement(rect, stage, ratio, bounds={left:0,top:0,width:stage.width,height:stage.height}) {
  const width = clamp(rect.width, Math.min(20, stage.width, bounds.height * ratio), Math.min(stage.width, bounds.width, bounds.height * ratio));
  const height = width / ratio;
  const left = clamp(rect.left, bounds.left, bounds.left+Math.max(0,bounds.width-width));
  const top = clamp(rect.top, bounds.top, bounds.top+Math.max(0,bounds.height-height));
  return {width:width/stage.width*100, x:Math.abs(stage.width-width)>0.01 ? left/(stage.width-width)*100 : 0, y:Math.abs(stage.height-height)>0.01 ? top/(stage.height-height)*100 : 0};
}

export function resizeForeground(start, dx, dy, stage, ratio, bounds={left:0,top:0,width:stage.width,height:stage.height}) {
  const max = Math.min(stage.width,bounds.left+bounds.width-start.left, (bounds.top+bounds.height-start.top)*ratio);
  const width = clamp(start.width+(dx+dy/ratio)/(1+1/(ratio*ratio)), Math.min(20,max), max);
  return foregroundPlacement({...start,width},stage,ratio,bounds);
}

export function mountForegroundEditor(api, getState, publish, repaint, toast, getStage, position) {
  const host=document.getElementById('theme-foreground');
  const toolbar=document.createElement('div'); toolbar.id='foreground-edit-toolbar'; toolbar.hidden=true;
  toolbar.innerHTML='<span>前景编辑 · 拖动景片移动，拖动右下角等比例缩放</span><button class="btn" data-action="cancel">取消</button><button class="btn btn-primary" data-action="confirm">确定</button><span role="status" class="foreground-edit-error"></span>';
  document.body.append(toolbar);
  let session=null, saving=false;
  const movementBounds=stage=>{const box=host.getBoundingClientRect();return {left:box.left-stage.left,top:box.top-stage.top,width:box.width,height:box.height};};
  const exit=()=>{session=null;toolbar.hidden=true;host.classList.remove('foreground-editing');};
  const fit=()=>{
    if(!session)return;
    for(const [index,item] of session.items.entries()) {
      if(index!==session.selected)continue;
      const stage=getStage?.(item)||host.getBoundingClientRect();
      const ratio=foregroundRatio(item), width=stage.width*item.width/100;
      Object.assign(item,foregroundPlacement({left:(stage.width-width)*item.x/100,top:(stage.height-width/ratio)*item.y/100,width},stage,ratio,movementBounds(stage)));
    }
  };
  const cancel=()=>{if(saving)return;exit();repaint();};
  toolbar.querySelector('[data-action="cancel"]').onclick=cancel;
  toolbar.querySelector('[data-action="confirm"]').onclick=async()=>{
    if(!session || saving)return;
    saving=true; toolbar.querySelectorAll('button').forEach(button=>button.disabled=true);
    toolbar.querySelector('[role="status"]').textContent='';
    try {
      const builtin=session.themeId==='simple';
      const state=await api.themeForeground(session.items,session.themeId,true);
      exit(); publish(state); toast(builtin?'前景已保存为自定义主题并使用':'前景位置和大小已保存');
    } catch(error) {toolbar.querySelector('[role="status"]').textContent=error.message;}
    finally {saving=false;toolbar.querySelectorAll('button').forEach(button=>button.disabled=false);}
  };
  document.addEventListener('keydown',event=>{if(session && event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel();}},true);
  window.addEventListener('resize',()=>{if(session&&!saving){fit();repaint();}});
  return {
    isEditing:()=>!!session,
    open(index) {
      if(saving)return;
      const {theme}=getState();
      session={themeId:theme.id,items:structuredClone(theme.foreground),selected:index};
      toolbar.hidden=false;toolbar.querySelector('[role="status"]').textContent='';host.classList.add('foreground-editing');fit();repaint();
    },
    items(theme) {
      if(session && session.themeId!==theme.id)exit();
      return session?.items || theme.foreground;
    },
    bind(object,index) {
      object.dataset.foregroundIndex=index;
      if(!session)return;
      const item=session.items[index]; object.classList.add('foreground-editable');
      object.classList.toggle('selected',index===session.selected);
      const handle=document.createElement('button'); handle.type='button';handle.className='foreground-resize-handle';handle.setAttribute('aria-label','等比例缩放景片');object.append(handle);
      object.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
      object.addEventListener('dragstart',e=>e.preventDefault());
      let drag=null;
      object.addEventListener('pointerdown',e=>{
        if(e.button!==0||saving)return;
        e.preventDefault();e.stopPropagation();session.selected=index;
        host.querySelectorAll('.foreground-editable').forEach(el=>el.classList.toggle('selected',el===object));
        const stage=getStage?.(item)||host.getBoundingClientRect(),rect=object.getBoundingClientRect();
        drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,stage,bounds:movementBounds(stage),start:{left:rect.left-stage.left,top:rect.top-stage.top,width:rect.width},resize:e.target===handle,before:{x:item.x,y:item.y,width:item.width}};
        object.setPointerCapture(e.pointerId);
      });
      object.addEventListener('pointermove',e=>{
        if(!drag||e.pointerId!==drag.pointer)return;
        const dx=e.clientX-drag.x,dy=e.clientY-drag.y,ratio=foregroundRatio(item);
        const next=drag.resize ? resizeForeground(drag.start,dx,dy,drag.stage,ratio,drag.bounds) : foregroundPlacement({...drag.start,left:drag.start.left+dx,top:drag.start.top+dy},drag.stage,ratio,drag.bounds);
        Object.assign(item,next);
        if(position)position(object,item);
        else Object.assign(object.style,{left:item.x+'%',top:item.y+'%',width:item.width+'%',transform:`translate(-${item.x}%,-${item.y}%)`});
      });
      object.addEventListener('pointerup',()=>{drag=null;});
      object.addEventListener('pointercancel',()=>{if(drag)Object.assign(item,drag.before);drag=null;repaint();});
      object.addEventListener('lostpointercapture',()=>{drag=null;});
    },
  };
}
