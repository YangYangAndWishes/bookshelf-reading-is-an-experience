import { themeObjectArt } from './scene-art.mjs';

// Static thumbnails share existing asset URLs. Editing uses the shelf instance.
export function mountPlacedDecorations(host,getLayers,getItems,run) {
  const heading=document.createElement('h3'),hint=document.createElement('p'),list=document.createElement('div');
  heading.textContent='已放入书架的装饰物';hint.className='muted';list.className='theme-placed-list';host.append(heading,hint,list);
  const rows=new Map(),pending=new WeakMap();
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){const build=pending.get(entry.target);if(build){pending.delete(entry.target);observer.unobserve(entry.target);build();}}
  },{root:host.closest('.theme-workspace'),rootMargin:'100px'});
  function render(visible=true) {
    host.hidden=!visible;observer.disconnect();if(!visible)return;
    const items=getItems?.()||[],layers=getLayers?.()||[],unique=new Map();
    for(const {resource:r}of items)if(r?.image)unique.set(r.image,(r.imageWidth||260)*(r.imageHeight||620));
    const previews=items.length<=12&&[...unique.values()].reduce((a,b)=>a+b,0)<=8_000_000;
    hint.textContent=items.length?`共 ${items.length} 个，按当前预览的主题显示。${previews?'预览仅在可见时加载。':'装饰物较多或资源较大，已省略预览，仅显示位置。'}`:'尚未放入装饰物。';
    const keys=new Set(items.map(item=>item.key));
    for(const [key,entry]of rows)if(!keys.has(key)){entry.row.remove();rows.delete(key);}
    items.forEach((item,index)=>{
      let entry=rows.get(item.key);
      if(!entry) {
        const row=document.createElement('div'),thumb=document.createElement('div'),text=document.createElement('div'),name=document.createElement('strong'),location=document.createElement('div'),edit=document.createElement('button'),remove=document.createElement('button');
        row.className='theme-placed-row';row.dataset.placedId=item.id;thumb.className='theme-placed-thumb';thumb.setAttribute('aria-hidden','true');text.className='theme-placed-text';remove.className='btn';remove.textContent='从书架取下';
        edit.className='btn theme-placed-edit';edit.textContent='编辑';remove.classList.add('theme-placed-remove');
        text.append(name,location);row.append(thumb,text,edit,remove);entry={row,thumb,name,location,edit};rows.set(item.key,entry);
        edit.onclick=()=>run(async()=>{await entry.item.edit?.();});
        remove.onclick=()=>run(async()=>{await entry.item.remove();render();});
      }
      entry.item=item;
      entry.edit.disabled=typeof item.edit!=='function';
      if(list.children[index]!==entry.row)list.insertBefore(entry.row,list.children[index]||null);
      entry.name.textContent=`${item.styleId} · ${item.title||'装饰物'}`;
      const first=layers.findIndex(l=>l.id===item.layerId),last=first+(item.span||1)-1;
      const label=i=>`第 ${i+1} 层 · ${layers[i]?.name||'书架'}`;
      entry.location.textContent=`${first<0?'位置未知':last>first?`${label(first)} → ${label(last)}（跨 ${item.span} 层）`:label(first)}；左边缘约 ${Math.round((item.x||0)/1408*100)}%`;
      const r=item.resource||{},source={image:r.image,visual:r.visual,color:r.color,fit:r.fit,imageWidth:r.imageWidth,imageHeight:r.imageHeight,artwork:JSON.stringify(r.artwork||{})};
      const eligible=previews&&(!r.image||r.image.length<4*1024*1024);
      if(!entry.source||Object.keys(source).some(k=>source[k]!==entry.source[k])||entry.eligible!==eligible) {
        entry.source=source;entry.eligible=eligible;entry.loaded=false;pending.delete(entry.thumb);entry.thumb.replaceChildren();entry.thumb.style.backgroundColor='transparent';
      }
      entry.thumb.hidden=!eligible;
      if(eligible&&!entry.loaded) {
        pending.set(entry.thumb,()=>{
          entry.loaded=true;
          if(r.image||r.visual){const art=themeObjectArt({...r,useBuiltinInteraction:false,interaction:'none',animation:undefined});art.removeAttribute('tabindex');art.removeAttribute('role');entry.thumb.append(art);}
          else {entry.thumb.textContent=r.color==='transparent'?'透明占位':'';entry.thumb.style.backgroundColor=r.color||'transparent';}
        });observer.observe(entry.thumb);
      }
    });
  }
  return {render};
}
