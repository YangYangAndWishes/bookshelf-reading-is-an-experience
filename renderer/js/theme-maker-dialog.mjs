// Existing plain HTML theme chrome is the design system: white #fff panel,
// #333 text, #ddd border, #f6f6f6 buttons, inherited 20px heading/14px body.
// Hierarchy: export guidance, one Export action, secondary Close. Keep the
// existing panel spacing and place the two actions together at the center.
export function mountThemeMakerDialog(api,toast,entry) {
  const overlay=document.createElement('div');
  overlay.id='theme-maker-dialog';overlay.className='overlay hidden';
  overlay.innerHTML=`<div class="overlay-backdrop"></div><section class="settings-panel theme-maker-panel" role="dialog" aria-modal="true" aria-labelledby="theme-maker-dialog-title" aria-describedby="theme-maker-dialog-description">
    <h2 id="theme-maker-dialog-title">导出工具包</h2>
    <p id="theme-maker-dialog-description">请将工具包导出到你的工作目录，并在AI Agent中打开。和你的AI Agent对话以开始制作，推荐使用Codex，并提供数张参考图片。</p>
    <p class="theme-maker-dialog-error" role="status" hidden></p>
    <div class="settings-actions"><button class="btn btn-primary" id="theme-maker-export">导出</button><button class="btn" id="theme-maker-close">关闭</button></div>
  </section>`;
  document.body.append(overlay);
  const exportButton=overlay.querySelector('#theme-maker-export'),closeButton=overlay.querySelector('#theme-maker-close'),error=overlay.querySelector('[role="status"]');
  let busy=false;
  const close=()=>{
    if(busy)return;
    overlay.classList.add('hidden');
    (entry.closest('details')?.querySelector('summary')||entry).focus();
  };
  entry.onclick=()=>{error.hidden=true;overlay.classList.remove('hidden');exportButton.focus();};
  closeButton.onclick=close;overlay.querySelector('.overlay-backdrop').onclick=close;
  overlay.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key==='Escape'){event.preventDefault();close();}
    if(event.key==='Tab'){
      const next=event.shiftKey?exportButton:closeButton,last=event.shiftKey?closeButton:exportButton;
      if(document.activeElement===next){event.preventDefault();last.focus();}
    }
  });
  exportButton.onclick=async()=>{
    if(busy)return;
    busy=true;exportButton.disabled=true;closeButton.disabled=true;error.hidden=true;
    try {
      const result=await api.exportThemeMaker();
      if(result)toast(`主题制作工具包已导出到 ${result.directory}`,8000);
    } catch(failure){error.textContent=failure.message;error.hidden=false;}
    finally {busy=false;exportButton.disabled=false;closeButton.disabled=false;}
  };
}
