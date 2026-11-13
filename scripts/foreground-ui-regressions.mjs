export async function runForegroundUiRegressions(win) {
  const js = code => win.webContents.executeJavaScript(code);
  const previous = await js('window.bookshelf.themeState()');
  const fixture=await js(`(async()=>{const t=await window.bookshelf.themeView(${JSON.stringify(previous.theme.id)});t.name='景片编辑测试';t.foreground[0].x=98;const created=await window.bookshelf.themeSave(t,true);await window.bookshelf.themePreferences({activeId:created.id,showForeground:true});await window.__bookshelfDev.themeEditor.reload();return created;})()`);
  const box = () => js(`(()=>{const r=document.querySelector('.theme-foreground-object').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
  const open = () => js(`(()=>{const object=document.querySelector('.theme-foreground-object'); const r=object.getBoundingClientRect();object.querySelector('image').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+30,clientY:r.y+30}));const button=[...document.querySelectorAll('.cursor-menu-item')].find(b=>b.textContent==='编辑模式');if(!button)throw new Error('No foreground edit context action');button.click();if(document.getElementById('foreground-edit-toolbar').hidden)throw new Error('Editor did not open');})()`);
  const drag = async (from,to) => {
    win.focus();
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',modifiers:['leftButtonDown'],clickCount:1,x:Math.round(from.x),y:Math.round(from.y)});
    win.webContents.sendInputEvent({type:'mouseMove',modifiers:['leftButtonDown'],x:Math.round(to.x),y:Math.round(to.y)});
    win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:Math.round(to.x),y:Math.round(to.y)});
    await new Promise(r=>setTimeout(r,70));
  };
  const confirm = async () => {
    await js("document.querySelector('#foreground-edit-toolbar [data-action=confirm]').click()");
    for(let i=0;i<100;i++) {
      if(await js("document.getElementById('foreground-edit-toolbar').hidden"))return;
      await new Promise(r=>setTimeout(r,20));
    }
    throw new Error('Foreground save did not finish: '+await js("document.querySelector('.foreground-edit-error').textContent"));
  };
  await open();
  const before=await box();
  await drag({x:before.x+before.width/2,y:before.y+before.height/2},{x:5,y:20});
  const moved=await box();
  if(Math.abs(moved.x)>2 || Math.abs(moved.y-66)>2)throw new Error('Foreground could not reach screen edge or crossed title bar');
  const handle=await js(`(()=>{const r=document.querySelector('.foreground-resize-handle').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await drag(handle,{x:handle.x+90,y:handle.y+90});
  const resized=await box();
  if(resized.width<=moved.width || Math.abs(resized.width/resized.height-before.width/before.height)>.002 || Math.abs(resized.x-moved.x)>2 || Math.abs(resized.y-moved.y)>2)throw new Error('Resize lost aspect ratio or moved its fixed corner');
  const untouched=await js(`window.bookshelf.themeView(${JSON.stringify(fixture.id)})`);
  if(untouched.foreground[0].x!==98)throw new Error('Dragging committed changes before confirmation');
  await confirm();
  const saved=await js('window.bookshelf.themeState()');
  if(saved.theme.id!==fixture.id)throw new Error('Foreground editing changed the selected theme');
  await js('window.__bookshelfDev.themeEditor.reload()');
  const restored=await box();
  if(Math.abs(restored.x-resized.x)>2 || Math.abs(restored.y-resized.y)>2 || Math.abs(restored.width-resized.width)>2)throw new Error('Foreground geometry did not persist');
  await open();
  await drag({x:restored.x+80,y:restored.y+100},{x:restored.x+130,y:restored.y+150});
  await confirm();
  const updated=await js('window.bookshelf.themeState()');
  if(updated.theme.id!==saved.theme.id || updated.theme.foreground[0].x===saved.theme.foreground[0].x)throw new Error('Editing custom theme failed to update existing theme');
  await open();
  const last=await box();
  await drag({x:last.x+80,y:last.y+100},{x:last.x+130,y:last.y+150});
  await js("document.querySelector('#foreground-edit-toolbar [data-action=cancel]').click()");
  const cancelled=await box();
  if(Math.abs(cancelled.x-last.x)>2 || Math.abs(cancelled.y-last.y)>2)throw new Error('Cancel kept unconfirmed placement');
  await js(`window.bookshelf.themeDelete(${JSON.stringify(saved.theme.id)})`);
  await js(`window.bookshelf.themePreferences(${JSON.stringify(previous.preferences)}).then(()=>window.__bookshelfDev.themeEditor.reload())`);
  return {contextMenu:true,move:true,proportionalResize:true,titleBarBoundary:true,save:true,customPersistence:true,cancel:true};
}
