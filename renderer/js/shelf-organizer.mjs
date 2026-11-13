import {organizingSpines} from '../../src/organizer-state.mjs';

export function mountShelfOrganizer({entry,exit,container,frame,readBooks,scale,makeSpine,dragIds,beginDrag,endDrag,acceptDrop,clearPick,beginBooks,stageBooks,finishBooks,apply,onError}) {
  let active=false,savedPadding='',layoutFrame=0,busy=false,closing=false,queue=Promise.resolve();
  const staged=new Set(),slots=new Map();
  const bar=document.createElement('section');bar.id='shelf-organizer';bar.hidden=true;bar.setAttribute('aria-label','整理栏');
  const lane=document.createElement('div');lane.className='organizer-books';bar.append(lane);document.body.append(bar);
  function run(action) {
    busy=true;bar.setAttribute('aria-busy','true');
    const task=queue.then(action);
    queue=task.catch(error=>onError(error)).finally(()=>{if(queue===settled){busy=false;bar.removeAttribute('aria-busy');}});
    const settled=queue;return queue;
  }
  function layout() {
    if(!active)return;
    const rect=frame.getBoundingClientRect(),q=scale()/2;
    const shelf=frame.querySelector('.shelf');
    const height=(shelf?.offsetHeight||425)*q;
    Object.assign(bar.style,{left:`${rect.left}px`,width:`${rect.width}px`,height:`${height}px`});
    lane.style.gap=`${3*q}px`;lane.style.paddingInline=`${16*q}px`;
    for(const {slot,spine}of slots.values()) {
      slot.style.width=`${parseFloat(spine.style.width)*q}px`;
      slot.style.height=`${parseFloat(spine.style.height)*q}px`;
      spine.style.transform=`scale(${q})`;
    }
    // Allow the final shelf to scroll above the fixed tray without repacking its books.
    container.style.paddingBottom=`${40+height}px`;
  }
  function refresh() {
    const books=new Map(readBooks().map(book=>[book.id,book]));
    const pending=organizingSpines([...books.values()]);
    staged.clear();for(const book of pending)staged.add(book.id);
    if(staged.size&&!active)setActive(true,false);
    for(const [id,entry]of slots)if(!staged.has(id)){entry.slot.remove();slots.delete(id);}
    if(active)for(const id of staged) {
      const book=books.get(id);
      let item=slots.get(id);
      if(!item) {
        const slot=document.createElement('div');slot.className='organizer-slot';slot.dataset.organizeId=id;slot.draggable=true;
        slot.addEventListener('dragstart',event=>{event.stopPropagation();if(busy||closing){event.preventDefault();return;}beginDrag(id,event);slot.classList.add('dragging');});
        slot.addEventListener('dragend',()=>{slot.classList.remove('dragging');endDrag();});
        lane.append(slot);item={slot};slots.set(id,item);
      }
      // Reuse the complete real spine drawing, including sleeves and image slices.
      const spine=makeSpine(book);spine.classList.remove('picked','dragging','organizer-placeholder');spine.draggable=false;
      item.slot.title=book.title||book.fileName||'书脊';item.slot.replaceChildren(spine);item.spine=spine;
    }
    layout();
  }
  function stage(ids) {
    if(!active||closing)return;
    return run(async()=>{apply(await stageBooks(ids));clearPick();refresh();});
  }
  function setActive(value,loadUnfinished=true) {
    if(active===value)return;
    if(!value){
      if(closing)return;
      closing=true;entry.disabled=exit.disabled=true;
      return run(async()=>{
        try {
          apply(await finishBooks());active=false;bar.hidden=true;exit.hidden=true;entry.setAttribute('aria-checked','false');
          staged.clear();slots.clear();lane.replaceChildren();container.style.paddingBottom=savedPadding;bar.classList.remove('drop-target');
        } finally {closing=false;entry.disabled=exit.disabled=false;}
      });
    }
    active=true;bar.hidden=false;exit.hidden=false;entry.setAttribute('aria-checked','true');
    document.querySelectorAll('.app-menus details[open]').forEach(menu=>{menu.open=false;});
    savedPadding=container.style.paddingBottom;clearPick();refresh();
    if(loadUnfinished)return run(async()=>{apply(await beginBooks());refresh();});
  }
  entry.addEventListener('click',()=>setActive(!active));exit.addEventListener('click',()=>setActive(false));
  bar.addEventListener('dragover',event=>{
    if(!dragIds().length||closing)return;
    event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';bar.classList.add('drop-target');
  });
  bar.addEventListener('dragleave',event=>{if(!bar.contains(event.relatedTarget))bar.classList.remove('drop-target');});
  bar.addEventListener('drop',event=>{
    if(!dragIds().length||closing)return;
    event.preventDefault();event.stopPropagation();const ids=dragIds().slice();acceptDrop();bar.classList.remove('drop-target');stage(ids);
  });
  // The tray stays pinned while the wheel continues scrolling the real shelves.
  bar.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    event.preventDefault();event.stopPropagation();
    const forwarded=new WheelEvent('wheel',{deltaX:event.deltaX,deltaY:event.deltaY,deltaMode:event.deltaMode,cancelable:true});
    container.dispatchEvent(forwarded);
    if(!forwarded.defaultPrevented)container.scrollBy({top:event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?container.clientHeight:1),behavior:'instant'});
  },{passive:false});
  container.addEventListener('scroll',()=>{
    if(!active||layoutFrame)return;
    layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;layout();});
  },{passive:true});
  document.addEventListener('click',event=>{
    if(active&&event.target.closest?.('#shelves .spine, #layer-zoom-body .spine, #shelf-organizer .spine')){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  let lastScroll=0;
  document.addEventListener('dragover',event=>{
    if(!active||!dragIds().length||bar.contains(event.target)||Date.now()-lastScroll<50)return;
    const shelf=container.getBoundingClientRect(),bottom=Math.min(shelf.bottom,bar.getBoundingClientRect().top);
    if(event.clientX<shelf.left||event.clientX>shelf.right)return;
    const direction=event.clientY>=shelf.top&&event.clientY<shelf.top+40?-1:event.clientY>bottom-40&&event.clientY<bottom?1:0;
    if(direction){container.scrollTop+=direction*24;lastScroll=Date.now();}
  },true);
  return {get active(){return active;},get busy(){return busy||closing;},has:id=>staged.has(id),stage,refresh,layout,setActive};
}
