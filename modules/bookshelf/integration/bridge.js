// Prepare the requested spread before the native reader is brought over the host cover.
(async()=>{
  window.__mountedReaderReady=false;
  window.__mountedReaderStage='mount data';
  const api=window.bookshelf,dev=window.__bookshelfDev;
  if(!dev?.prepareBook||!dev?.openBookView||!window.__pdfRender?.renderTextLayer)throw new Error('阅读器文件不完整');
  const colorHint=document.querySelector('#anno-color-overlay .pick-hint');
  if(colorHint)colorHint.textContent='作用于全部书签和高亮';
  const cursorMenu=document.getElementById('cursor-menu');
  const updateMenuCopy=()=>{
    for(const item of cursorMenu.querySelectorAll('.cursor-menu-item'))if(item.textContent==='高亮选中文字')item.textContent='高亮';
  };
  new MutationObserver(updateMenuCopy).observe(cursorMenu,{childList:true});
  const state=await api.mountState();
  window.__mountedReaderStage='book data';
  await dev.prepareBook(state.book);
  // Start directly at the target spread. Await this render's own completion,
  // rather than mistaking an older spread's DOM for the requested pages.
  window.__prepareMountedSpread=async()=>{
    window.__mountedReaderStage='initial pages';
    const rendered=await dev.openBookView(state.volumeFraction);
    if(rendered?.stale)throw new Error('阅读目标页已变化，请重新打开');
    if(state.book.type==='pdf'&&[...document.querySelectorAll('#page-stage .muted,#page-stage-2 .muted')].some(node=>node.textContent.includes('无法渲染')))throw new Error('PDF 初始页面渲染失败');
    window.__mountedReaderRender=rendered;
  };
  await window.__prepareMountedSpread();
})()
