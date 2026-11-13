export async function runDecorationSlotsUiRegressions(win) {
 return win.webContents.executeJavaScript(`(${async function(){
  const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id);
  const assert=(v,m)=>{if(!v)throw Error('Decoration slots: '+m);},sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async fn=>{for(let n=0;n<200;n++){if(await fn())return;await sleep(25);}throw Error('Decoration slots timeout: '+$('theme-error').textContent);};
  const initial=await api.restore(),prefs=(await api.themeState()).preferences;
  let ordinary;
  try {
   let state=initial;if(!state.layers.length)state=await api.createLayer('槽位测试');
   const png=color=>{const c=document.createElement('canvas');c.width=24;c.height=48;c.getContext('2d').fillStyle=color;c.getContext('2d').fillRect(0,0,24,48);return c.toDataURL();};
   const make=(name,d,x)=>api.themeSave({name,decorations:{D01:{image:png(d),span:1}},crossLayer:{X01:{image:png(x),span:1}}},true);
   const a=await make('槽位预览甲','#cc2233','#2244cc'),b=await make('槽位预览乙','#22aa44','#cc9933');
   await api.themePreferences({activeId:a.id});await dev.themeEditor.reload();
   dev.applyShelf(await api.setScene({items:[{id:'repeat-x',styleId:'X12',layerId:state.layers[0].id,x:1200,width:80,height:160,anchorHeight:160,span:1}]}));
   state=await api.createDecoration(state.layers[0].id,{styleId:'D36',pages:300,height:200,title:'补齐槽位'});ordinary=state.books.find(v=>v.title==='补齐槽位');dev.applyShelf(state);
   const snapshot=JSON.stringify(await api.restore());await dev.themeEditor.open('decorations');
   assert(document.querySelectorAll('#theme-grid .theme-slot').length===49,'not all D/X slots visible');
   const thumb=id=>document.querySelector('#theme-placed-decorations [data-placed-id="'+id+'"] .theme-placed-thumb');
   const source=id=>thumb(id)?.querySelector('image')?.getAttribute('href');
   const reveal=async(id,url)=>{thumb(id).scrollIntoView();await wait(()=>source(id)===url);};
   await reveal('repeat-x',a.crossLayer.X12.image);await reveal(ordinary.id,a.decorations.D36.image);
   $('theme-list').value=b.id;$('theme-list').dispatchEvent(new Event('change'));await wait(()=>!$('theme-overlay').classList.contains('theme-busy')&&$('theme-name').value===b.name);
   await reveal('repeat-x',b.crossLayer.X12.image);await reveal(ordinary.id,b.decorations.D36.image);
   assert(dev.getTheme().theme.id===a.id,'preview applied a theme');assert(JSON.stringify(await api.restore())===snapshot,'preview changed placed instances');
   document.querySelector('#theme-grid [data-slot="D36"]').click();const color=document.querySelector('#theme-fields input[type="color"]');
   assert(color,'repeated slot cannot be edited');color.value='#665544';color.dispatchEvent(new Event('input'));$('theme-save').click();await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));
   const saved=await api.themeView(b.id);assert(saved.decorations.D36.color==='#665544'&&saved.decorations.D01.color!=='#665544','repeated slot not independently editable');
   $('theme-use').click();await wait(()=>!$('theme-overlay').classList.contains('theme-busy')&&dev.getTheme().theme.id===b.id);
   assert(document.querySelector('#shelves [data-object-id="repeat-x"] image')?.getAttribute('href')===b.crossLayer.X12.image,'applied X slot blank or stale');
   assert(document.querySelector('#shelves [data-spine-id="'+ordinary.id+'"] image')?.getAttribute('href')===b.decorations.D36.image,'applied D slot blank or stale');
   $('theme-close').click();await wait(()=>$('theme-overlay').classList.contains('hidden'));
   return {passed:true,allSlots:true,separateFamilies:true,draftPreview:true,previewDoesNotApply:true,independentEdits:true};
  }finally{
   if(ordinary)await api.removeSpines([ordinary.id]);dev.applyShelf(await api.setScene(initial.scene));await api.themePreferences(prefs);await dev.themeEditor.reload();
  }
 }})()`);
}
