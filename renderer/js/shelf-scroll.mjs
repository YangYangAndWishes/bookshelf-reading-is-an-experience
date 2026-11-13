// Use rendered row positions so theme sizing, zoom and uneven rows stay aligned.
export function nextShelfScroll(offsets, current, maximum, direction) {
  const limit=Math.max(0,maximum);
  const stops=[...new Set([0,...offsets.map(value=>Math.max(0,Math.min(limit,value))),limit])].sort((a,b)=>a-b);
  return direction>0 ? stops.find(value=>value>current+1) ?? limit
    : stops.findLast(value=>value<current-1) ?? 0;
}

export function bindShelfJump(container, rows, enabled) {
  container.addEventListener('wheel',event=>{
    if(!enabled() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const shelves=[...rows()];if(!shelves.length)return;
    const first=shelves[0].getBoundingClientRect().top;
    const offsets=shelves.map(row=>row.getBoundingClientRect().top-first);
    event.preventDefault();
    container.scrollTo({top:nextShelfScroll(offsets,container.scrollTop,container.scrollHeight-container.clientHeight,event.deltaY),behavior:'instant'});
  },{passive:false});
}
