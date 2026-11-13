// Fade is temporary viewing state, separate from the theme's persistent hidden flag.
export function mountForegroundInteractions(button, isEditing) {
  const faded=new Set();let key;
  const updateButton=()=>{button.hidden=faded.size===0;};
  const setFaded=(object,hidden)=>{
    object.classList.toggle('foreground-faded',hidden);object.inert=hidden;
    if(hidden)object.setAttribute('aria-hidden','true');else object.removeAttribute('aria-hidden');
  };
  const restore=()=>{
    faded.clear();
    for(const object of document.querySelectorAll('#theme-foreground > .foreground-faded'))setFaded(object,false);
    updateButton();
  };
  button.addEventListener('click',restore);
  return {
    begin(theme) {
      const next=JSON.stringify([theme.id,theme.foreground]);
      if(next!==key || isEditing())restore();
      key=next;
    },
    bind(object,index) {
      setFaded(object,faded.has(index));
      object.addEventListener('foreground-fade',event=>{
        event.stopPropagation();if(isEditing() || faded.has(index))return;
        faded.add(index);setFaded(object,true);updateButton();
      });
    },
  };
}
