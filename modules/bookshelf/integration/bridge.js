// Host connection. The app's small completion/generation patch is recorded in
// rendering-patch.mjs; original HTML, CSS, PDF engine and quality stay intact.
(async()=>{
  window.__mountedReaderReady=false;
  window.__mountedReaderStage='mount data';
  const api=window.bookshelf,dev=window.__bookshelfDev;
  if(!dev?.openCover||!dev?.openBookView||!window.__pdfRender?.renderTextLayer)throw new Error('阅读器文件不完整');
  // Host copy overrides keep the original reader sources and operations intact.
  const setChoiceCopy=(selector,text)=>{
    const span=document.querySelector(selector)?.closest('label')?.querySelector('span');
    if(span)span.textContent=text;
  };
  setChoiceCopy('#settings-overlay input[name="spine-mode"][value="color"]','主题书脊将显示文件名');
  setChoiceCopy('#settings-overlay input[name="spine-mode"][value="image"]','自定义书脊将不显示文件名');
  setChoiceCopy('#vol-enabled','展示为函套分卷样式');
  const newFilesHint=document.querySelector('#new-files-overlay .pick-hint');
  if(newFilesHint)newFilesHint.textContent='请选择要上架的书籍；未勾选的书籍将录入黑名单，不再重复提醒。后续需手动上架。';
  const colorHint=document.querySelector('#anno-color-overlay .pick-hint');
  if(colorHint)colorHint.textContent='作用于全部书签和高亮';
  const cursorMenu=document.getElementById('cursor-menu');
  const updateMenuCopy=()=>{
    for(const item of cursorMenu.querySelectorAll('.cursor-menu-item'))if(item.textContent==='高亮选中文字')item.textContent='高亮';
  };
  new MutationObserver(updateMenuCopy).observe(cursorMenu,{childList:true});
  const state=await api.mountState();
  window.__mountedReaderStage='shelf';
  await dev.refreshShelf();
  window.__mountedReaderStage='cover';
  await dev.openCover(state.book);
  window.__mountedReaderStage='book view';
  // Start directly at the target spread. Await this render's own completion,
  // rather than mistaking an older spread's DOM for the requested pages.
  window.__mountedReaderStage='initial pages';
  const rendered=await dev.openBookView(state.volumeFraction);
  if(rendered?.stale)throw new Error('阅读目标页已变化，请重新打开');
  if(state.book.type==='pdf'&&[...document.querySelectorAll('#page-stage .muted,#page-stage-2 .muted')].some(node=>node.textContent.includes('无法渲染')))throw new Error('PDF 初始页面渲染失败');
  window.__mountedReaderRender=rendered;
  // The original back/close/Escape handlers run first. Return to the host only
  // when the original reader has actually finished that transition.
  let leaving=false;
  new MutationObserver(()=>{
    if(leaving||!document.getElementById('book-overlay').classList.contains('hidden'))return;
    leaving=true;
    api.leaveReader(document.getElementById('cover-overlay').classList.contains('hidden')?'shelf':'cover').catch(()=>{});
  }).observe(document.getElementById('book-overlay'),{attributes:true,attributeFilter:['class']});
  window.__mountedReaderReady=true;
  window.__mountedReaderStage='ready';
})()
