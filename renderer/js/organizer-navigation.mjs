// Leave the controls clickable so a blocked action can explain how to proceed.
// The jump controls retain their existing values and event handlers.
export function guardOrganizerNavigation(header,isOrganizing,notify) {
  const allowed='#btn-exit-organize, #shelf-jump-toggle, .topbar-jump, #shelf-quick-jump';
  const blocked=event=>isOrganizing() && !event.target.closest?.(allowed) && event.target.closest?.('button, summary, input, select, label');
  const stop=event=>{if(!blocked(event))return;event.preventDefault();event.stopImmediatePropagation();notify('请先退出整理。');};
  for(const type of ['click','pointerdown','mousedown'])header.addEventListener(type,stop,true);
  header.addEventListener('wheel',stop,{capture:true,passive:false});
  header.addEventListener('keydown',event=>{
    if(['Tab','Escape','Shift','Control','Alt','Meta'].includes(event.key))return;
    stop(event);
  },true);
}
