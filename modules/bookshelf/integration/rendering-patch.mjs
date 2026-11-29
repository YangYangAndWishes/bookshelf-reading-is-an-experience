// Reversible host changes against the pinned reader source manifest.
export const renderingPatches = [
  [`  let openData = null;
  let totalPages = 0;
  let currentPage = 1;
  let fanGroups = 0;
  let fanGroupSize = 1;
  const pdfPageCache = new Map(); // pageNum -> dataUrl
`, `  let openData = null;
  let totalPages = 0;
  let currentPage = 1;
  let requestedPage = 1;
  let fanGroups = 0;
  let fanGroupSize = 1;
  const pdfPageCache = new Map(); // pageNum -> dataUrl
`],
  [`  }

  function loadSettings() {
    api
      .getSettings()
      .then((s) => {
        const sh = (s && s.shelfStyle) || {};
`, `  }

  function loadSettings() {
    return api
      .getSettings()
      .then((s) => {
        const sh = (s && s.shelfStyle) || {};
`],
  [`  }

  // --- 制作书脊（内置书脊生成器 bookspine-maker）----------------------------
  // 它整块内置在 app 里（vendor/bookspine-maker → resources/bookspine-maker），
  // 点这里就在我们进程里开一块它的窗口；它做完点「📚 上传到书架」，
  // 主进程监听共享收件箱并把结果自动设为这本书的书脊。
  async function openSpineMaker() {
`, `  }

  // --- 制作书脊（内置书脊生成器 bookspine-maker）----------------------------
  // 它整块内置在 app 里（modules/bookspine-maker → resources/bookspine-maker），
  // 点这里就在我们进程里开一块它的窗口；它做完点「📚 上传到书架」，
  // 主进程监听共享收件箱并把结果自动设为这本书的书脊。
  async function openSpineMaker() {
`],
  [`  }

  // --- cover ------------------------------------------------------------
  async function openCover(book) {
    // 记下书架滚动位置，退出二级页面后要回到这里（问题3）。
    shelfScroll = els.bookshelf ? els.bookshelf.scrollTop : 0;
    // Release the previous PDF document when switching to another book.
    if (currentBook && currentBook.id !== book.id && isPdfType(currentBook.type) && window.__pdfRender) {
      window.__pdfRender.closeDoc(currentBook.id).catch(() => {});
    }
    currentBook = book;
    pdfPageCache.clear();
    pdfTextCache.clear();
    pdfBytes = null;
    showLoading('正在取出图书…');
    try {
      openData = await api.openBook(book.id);
      if (isPdfType(book.type)) {
        const bytes = await api.getPdfFile(book.id);
        if (bytes && !bytes.error) pdfBytes = bytes;
      }
    } catch (err) {
      openData = null;
      console.error(err);
`, `  }

  // --- cover ------------------------------------------------------------
  async function prepareBook(book) {
    // Release the previous PDF document when switching to another book.
    if (currentBook && currentBook.id !== book.id && isPdfType(currentBook.type) && window.__pdfRender) {
      window.__pdfRender.closeDoc(currentBook.id).catch(() => {});
    }
    currentBook = book;
    ++pageRenderGeneration;
    pdfPageCache.clear();
    pdfTextCache.clear();
    pdfBytes = null;
    openData = await api.openBook(book.id);
    if (!openData || openData.error) throw new Error(openData?.error || '无法读取图书');
    if (isPdfType(book.type)) {
      const bytes = await api.getPdfFile(book.id);
      if (!bytes?.byteLength) throw new Error(bytes?.error || '无法读取 PDF 文件');
      pdfBytes = bytes;
      if (!(openData.pageCount || book.pageCount)) openData.pageCount = await window.__pdfRender.pageCount(book.id, bytes);
    }
    await initialSettings;
  }

  async function openCover(book) {
    shelfScroll = els.bookshelf ? els.bookshelf.scrollTop : 0;
    showLoading('正在取出图书…');
    try {
      await prepareBook(book);
    } catch (err) {
      openData = null;
      console.error(err);
`],
  [`  }

  // --- open book --------------------------------------------------------
  function openBookView() {
    currentPage = 1;
    pdfActual = false;
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
`, `  }

  // --- open book --------------------------------------------------------
  function openBookView(volumeFraction) {
    if (Number.isFinite(volumeFraction)) {
      pendingVolumeFrac = volumeFraction;
      pendingVolumeBookId = currentBook.id;
    }
    currentPage = 1;
    pdfActual = false;
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
`],
  [`    }
    pendingVolumeFrac = null;
    pendingVolumeBookId = null;
    els.fanTotal.textContent = totalPages;
    syncAnnoColor();
    buildFan();
    renderPage();
  }

  // 翻页栏：模拟真实书籍翻页时「一叠书页叠在一起」的样子。
`, `    }
    pendingVolumeFrac = null;
    pendingVolumeBookId = null;
    requestedPage = currentPage;
    els.fanTotal.textContent = totalPages;
    syncAnnoColor();
    buildFan();
    return renderPage();
  }

  // 翻页栏：模拟真实书籍翻页时「一叠书页叠在一起」的样子。
`],
  [`    }
  }

  async function renderPage() {
    if (isPdfType(currentBook.type)) {
      await Promise.all([
        renderPdfPageInto(els.pageStage, currentPage),
        renderPdfPageInto(els.pageStage2, currentPage + 1),
      ]);
    } else {
      renderEpubSpread();
    }
    decorateBookmark(els.pageStage, currentPage);
    decorateBookmark(els.pageStage2, currentPage + 1 <= totalPages ? currentPage + 1 : 0);
    decorateFanBookmarks();
    updateControls();
  }

  // PDF 高亮：把记录的文本层 span 背景涂成标记色
  function applyPdfHighlights(layer, pageNum) {
    const marks = annoOf(currentBook).highlights.filter((h) => h.page === pageNum && Array.isArray(h.spans));
    if (!marks.length) return;
    const spans = layer.querySelectorAll('span');
    for (const h of marks) {
      for (const i of h.spans) {
        const s = spans[i];
        if (s) s.style.background = annotationColor;
      }
    }
  }

  async function renderPdfPageInto(stage, pageNum) {
    if (pageNum > totalPages) {
      stage.innerHTML = '<div class="muted">本页无内容</div>';
      return;
    }
    const info = await getPdfPageInfo(pageNum);
    if (!info || !info.url) {
      stage.innerHTML = \`<div class="muted">无法渲染第 \${pageNum} 页</div>\`;
      return;
    }
    const tl = await getPdfTextLayer(pageNum);
    const wrap = document.createElement('div');
    wrap.className = 'pdf-page-wrap';

    // 情况一：字体未嵌入 + 旧编码（pdf.js 只会画出乱码字形）
    // → 用还原后的文字层直接绘制；本页若有图片，则把它作为背景保留。
    if (tl && tl.hasText && tl.legacy) {
      wrap.classList.add('pdf-page-textmode');
      if (info.hasImages) {
        const bg = document.createElement('img');
        bg.className = 'pdf-page-bg';
        bg.src = info.url;
        bg.alt = '';
        bg.draggable = false;
        wrap.appendChild(bg);
      }
      const layer = document.createElement('div');
      layer.className = 'pdf-text-layer pdf-text-visible';
      for (const it of tl.items) {
        const s = document.createElement('span');
        s.textContent = it.str;
        s.style.left = it.left + 'px';
        s.style.top = it.top + 'px';
        s.style.fontSize = it.height + 'px';
        layer.appendChild(s);
      }
      applyPdfHighlights(layer, pageNum);
      wrap.appendChild(layer);
      wrap.dataset.naturalWidth = String(Math.round(tl.width));
      wrap.dataset.naturalHeight = String(Math.round(tl.height));
    } else {
      const img = document.createElement('img');
      img.className = 'pdf-page';
      img.src = info.url;
      img.alt = \`第 \${pageNum} 页\`;
      img.draggable = false;
      wrap.appendChild(img);
      // 有文字 → 叠加透明文本层，便于选中/复制文字；没有文字 → 整页可作为图片选中。
      if (tl && tl.hasText) {
        const layer = document.createElement('div');
        layer.className = 'pdf-text-layer';
        for (const it of tl.items) {
          const s = document.createElement('span');
          s.textContent = it.str;
          s.style.left = it.left + 'px';
          s.style.top = it.top + 'px';
          s.style.fontSize = it.height + 'px';
          if (it.width > 0) s.style.width = it.width + 'px';
          layer.appendChild(s);
        }
        applyPdfHighlights(layer, pageNum);
        wrap.appendChild(layer);
      } else {
        wrap.classList.add('pdf-page-selectall');
      }
    }

    stage.innerHTML = '';
    stage.appendChild(wrap);
    fitPdfImageWhenReady(stage);
  }

  // Render a PDF page (cached): 数据 URL + 本页是否含图片。
  async function getPdfPageInfo(pageNum) {
    const cached = pdfPageCache.get(pageNum);
    if (cached) return cached;
    if (!pdfBytes || !window.__pdfRender) return null;
    try {
      const r = await window.__pdfRender.renderPage(currentBook.id, pdfBytes, pageNum, PDF_RENDER_SCALE);
      if (r && r.dataUrl) {
        const info = { url: r.dataUrl, hasImages: !!r.hasImages, width: r.width, height: r.height };
        pdfPageCache.set(pageNum, info);
        return info;
      }
    } catch (err) {
      console.error(err);
`, `    }
  }

  let pageRenderGeneration = 0;
  async function renderPage() {
    const generation = ++pageRenderGeneration;
    if (!isPdfType(currentBook.type)) syncEpubLayout();
    const bookId = currentBook.id, page = requestedPage;
    if (isPdfType(currentBook.type)) {
      const stages = [els.pageStage, els.pageStage2];
      const pages = await Promise.all(stages.map((_,i)=>preparePdfPage(page+i,generation)));
      if (generation !== pageRenderGeneration) return { stale: true };
      stages.forEach((stage,i)=>{
        const content=pages[i];
        if(content.matches('.pdf-page-wrap'))fitPdfImage(stage,content);
        stage.replaceChildren(content);
        stage.dataset.pdfPage=String(page+i);
        stage.dataset.pdfGeneration=String(generation);
      });
    } else {
      renderEpubPageInto(els.pageStage, epubPages[page - 1]);
      renderEpubPageInto(els.pageStage2, epubPages[page]);
    }
    currentPage = page;
    decorateBookmark(els.pageStage, currentPage);
    decorateBookmark(els.pageStage2, currentPage + 1 <= totalPages ? currentPage + 1 : 0);
    decorateFanBookmarks();
    updateControls();
    return { generation, bookId, page, totalPages };
  }

  // PDF ink is in the image beneath the selectable spans.
  function applyPdfHighlights(layer, pageNum) {
    const marks = annoOf(currentBook).highlights.filter((h) => h.page === pageNum && Array.isArray(h.spans));
    if (!marks.length) return;
    const tint = \`color-mix(in srgb, \${annotationColor} 35%, transparent)\`;
    const spans = layer.querySelectorAll('span');
    for (const h of marks) {
      for (const i of h.spans) {
        const s = spans[i];
        if (s) s.style.backgroundColor = tint;
      }
    }
  }

  async function preparePdfPage(pageNum, generation) {
    const active = () => generation === pageRenderGeneration;
    const message=text=>{const node=document.createElement('div');node.className='muted';node.textContent=text;return node;};
    if (pageNum > totalPages) return message('本页无内容');
    const url = await getPdfPageUrl(pageNum);
    if (!active()) return;
    if (!url) {
      return message(\`无法渲染第 \${pageNum} 页\`);
    }
    const tl = await getPdfTextLayer(pageNum);
    if (!active()) return;
    const wrap = document.createElement('div');
    wrap.className = 'pdf-page-wrap';
    wrap.dataset.pdfPage = String(pageNum);
    wrap.dataset.pdfGeneration = String(generation);

    const img = document.createElement('img');
    img.className = 'pdf-page';
    img.src = url;
    img.alt = \`第 \${pageNum} 页\`;
    img.draggable = false;
    wrap.appendChild(img);
    if (tl?.hasText) {
      const layer = document.createElement('div');
      layer.className = 'pdf-text-layer';
      for (const it of tl.items) {
        const span = document.createElement('span');
        span.textContent = it.str;
        Object.assign(span.style, {
          left: it.left + 'px', top: it.top + 'px', fontSize: it.height + 'px',
          fontFamily: it.fontFamily, width: it.naturalWidth + 'px', height: it.height + 'px',
          transform: \`rotate(\${it.angle}rad) scaleX(\${it.scaleX})\`,
        });
        layer.appendChild(span);
      }
      applyPdfHighlights(layer, pageNum);
      wrap.appendChild(layer);
    } else {
      wrap.classList.add('pdf-page-selectall');
    }

    try { await img.decode(); }
    catch { return message(\`无法渲染第 \${pageNum} 页\`); }
    return wrap;
  }

  // Cache the painted page for the spread and actual-size views.
  async function getPdfPageUrl(pageNum) {
    const cached = pdfPageCache.get(pageNum);
    if (cached) return cached;
    if (!pdfBytes || !window.__pdfRender) return null;
    try {
      const bookId=currentBook.id, bytes=pdfBytes;
      const r = await window.__pdfRender.renderPage(bookId, bytes, pageNum, PDF_RENDER_SCALE);
      if (r?.dataUrl) {
        if(currentBook?.id===bookId&&pdfBytes===bytes)pdfPageCache.set(pageNum, r.dataUrl);
        return r.dataUrl;
      }
    } catch (err) {
      console.error(err);
`],
  [`    if (pdfTextCache.has(pageNum)) return pdfTextCache.get(pageNum);
    if (!pdfBytes || !window.__pdfRender || !window.__pdfRender.renderTextLayer) return null;
    try {
      const r = await window.__pdfRender.renderTextLayer(
        currentBook.id,
        pdfBytes,
        pageNum,
        PDF_RENDER_SCALE,
      );
      if (r) {
        pdfTextCache.set(pageNum, r);
        return r;
      }
    } catch (err) {
`, `    if (pdfTextCache.has(pageNum)) return pdfTextCache.get(pageNum);
    if (!pdfBytes || !window.__pdfRender || !window.__pdfRender.renderTextLayer) return null;
    try {
      const bookId=currentBook.id, bytes=pdfBytes;
      const r = await window.__pdfRender.renderTextLayer(
        bookId,
        bytes,
        pageNum,
        PDF_RENDER_SCALE,
      );
      if (r) {
        if(currentBook?.id===bookId&&pdfBytes===bytes)pdfTextCache.set(pageNum, r);
        return r;
      }
    } catch (err) {
`],
  [`
  // Size a PDF page image proportionally so that one edge reaches the stage's
  // available size (contain). Actual-size is a separate scrollable view.
  function fitPdfImage(stage) {
    const wrap = stage && stage.querySelector('.pdf-page-wrap');
    if (!wrap) return;
    const img = wrap.querySelector('img.pdf-page');
    const natW = img ? img.naturalWidth : Number(wrap.dataset.naturalWidth) || 0;
    const natH = img ? img.naturalHeight : Number(wrap.dataset.naturalHeight) || 0;
    if (!natW || !natH) return;
    const cs = getComputedStyle(stage);
    const availW = Math.max(40, stage.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0));
`, `
  // Size a PDF page image proportionally so that one edge reaches the stage's
  // available size (contain). Actual-size is a separate scrollable view.
  function fitPdfImage(stage, wrap=stage.querySelector('.pdf-page-wrap')) {
    if (!wrap) return;
    const img = wrap.querySelector('img.pdf-page');
    const natW = img?.naturalWidth;
    const natH = img?.naturalHeight;
    if (!natW || !natH) return;
    const cs = getComputedStyle(stage);
    const availW = Math.max(40, stage.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0));
`],
  [`    const scale = Math.min(availW / natW, availH / natH);
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    if (img) {
      img.style.width = w + 'px';
      img.style.height = h + 'px';
    }
    // 文本层与页面同尺寸缩放（span 坐标基于渲染分辨率）。
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
`, `    const scale = Math.min(availW / natW, availH / natH);
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    img.style.width = w + 'px';
    img.style.height = h + 'px';
    // 文本层与页面同尺寸缩放（span 坐标基于渲染分辨率）。
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
`],
  [`      tl.style.width = natW + 'px';
      tl.style.height = natH + 'px';
      tl.style.transform = \`scale(\${w / natW})\`;
    }
  }

  function fitPdfImageWhenReady(stage) {
    const wrap = stage && stage.querySelector('.pdf-page-wrap');
    if (!wrap) return;
    const img = wrap.querySelector('img.pdf-page');
    if (!img) {
      // 文字模式（无图片）：直接按文字层尺寸适配
      fitPdfImage(stage);
      return;
    }
    if (img.complete && img.naturalWidth) {
      fitPdfImage(stage);
    } else {
      img.addEventListener('load', () => fitPdfImage(stage));
    }
  }

`, `      tl.style.width = natW + 'px';
      tl.style.height = natH + 'px';
      tl.style.transform = \`scale(\${w / natW})\`;
    }
  }

`],
  [`    els.actualLabel.textContent =
      pages.length === 2 ? \`实际大小 · 第 \${pages[0]}–\${pages[1]} 页\` : \`实际大小 · 第 \${pages[0]} 页\`;
    for (const p of pages) {
      const pinfo = await getPdfPageInfo(p);
      if (!pinfo || !pinfo.url) continue;
      const wrap = document.createElement('div');
      wrap.className = 'actual-page-wrap';
      const img = document.createElement('img');
      img.className = 'actual-page-img';
      img.src = pinfo.url;
      img.alt = \`第 \${p} 页\`;
      img.addEventListener('load', () => {
        img.style.width = Math.round(img.naturalWidth * PDF_ACTUAL_FACTOR) + 'px';
`, `    els.actualLabel.textContent =
      pages.length === 2 ? \`实际大小 · 第 \${pages[0]}–\${pages[1]} 页\` : \`实际大小 · 第 \${pages[0]} 页\`;
    for (const p of pages) {
      const url = await getPdfPageUrl(p);
      if (!url) continue;
      const wrap = document.createElement('div');
      wrap.className = 'actual-page-wrap';
      const img = document.createElement('img');
      img.className = 'actual-page-img';
      img.src = url;
      img.alt = \`第 \${p} 页\`;
      img.addEventListener('load', () => {
        img.style.width = Math.round(img.naturalWidth * PDF_ACTUAL_FACTOR) + 'px';
`],
  [`  function closeActualView() {
    els.actualOverlay.classList.add('hidden');
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
  }

  function renderEpubSpread() {
    renderEpubPageInto(els.pageStage, epubPages[currentPage - 1]);
    renderEpubPageInto(els.pageStage2, epubPages[currentPage]);
  }

  function renderEpubPageInto(stage, page) {
`, `  function closeActualView() {
    els.actualOverlay.classList.add('hidden');
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
  }

  function renderEpubPageInto(stage, page) {
`],
  [`    return preferPageBoundary(text, lo);
  }

  function repaginateEpub() {
    epubPages = [];
    const flows = openData && Array.isArray(openData.flows) ? openData.flows : [];
    if (!flows.length) return;
    const { w, h } = pageContentBox();
    const m = getEpubMeasure(w);
    m.style.fontSize = epubFontPx() + 'px';
    const maxH = Math.max(60, h - 8);
    let idx = 0;
`, `    return preferPageBoundary(text, lo);
  }

  let epubLayoutKey;
  function epubLayout(){
    const {w,h}=pageContentBox();
    return {w,h,key:[w,h,epubFontPx()].join('/')};
  }
  function repaginateEpub({w,h,key}=epubLayout()) {
    epubLayoutKey=key;
    epubPages = [];
    const flows = openData && Array.isArray(openData.flows) ? openData.flows : [];
    if (!flows.length) return;
    const m = getEpubMeasure(w);
    m.style.paddingRight='4px'; // Match the text body's inset when finding line breaks.
    m.style.fontSize = epubFontPx() + 'px';
    const maxH = Math.max(60, h - 8);
    let idx = 0;
`],
  [`    epubFontIndex = clamp(i, 0, EPUB_FONT_FACTORS.length - 1);
    if (els.epubFontSlider) els.epubFontSlider.value = epubFontIndex;
    if (els.epubFontLabel) els.epubFontLabel.textContent = EPUB_FONT_LABELS[epubFontIndex];
    if (!els.bookOverlay.classList.contains('hidden') && !isPdfType(currentBook?.type)) {
      repaginateEpub();
      totalPages = epubPages.length || 1;
      currentPage = clamp(currentPage, 1, Math.max(1, totalPages));
      els.fanTotal.textContent = totalPages;
      buildFan();
      renderPage();
    }
  }

  function refitEpub() {
    if (!isPdfType(currentBook?.type) && !els.bookOverlay.classList.contains('hidden')) {
      repaginateEpub();
      totalPages = epubPages.length || 1;
      currentPage = clamp(currentPage, 1, Math.max(1, totalPages));
      els.fanTotal.textContent = totalPages;
      buildFan();
      renderPage();
    }
  }

  function updateControls() {
`, `    epubFontIndex = clamp(i, 0, EPUB_FONT_FACTORS.length - 1);
    if (els.epubFontSlider) els.epubFontSlider.value = epubFontIndex;
    if (els.epubFontLabel) els.epubFontLabel.textContent = EPUB_FONT_LABELS[epubFontIndex];
    refitEpub();
  }

  function syncEpubLayout() {
    const layout=epubLayout();
    if(layout.key!==epubLayoutKey){
      repaginateEpub(layout);
      totalPages = epubPages.length || 1;
      requestedPage = spreadAnchor(requestedPage);
      els.fanTotal.textContent = totalPages;
      buildFan();
      return true;
    }
  }
  function refitEpub() {
    if (!isPdfType(currentBook?.type) && !els.bookOverlay.classList.contains('hidden') && syncEpubLayout())renderPage();
  }

  function updateControls() {
`],
  [`      right > currentPage
        ? \`第 \${currentPage}–\${right} 页 / 共 \${totalPages} 页\`
        : \`第 \${currentPage} / \${totalPages} 页\`;
    els.btnPrev.disabled = currentPage <= 1;
    els.btnNext.disabled = currentPage + 2 > totalPages;
    updateFan();
  }

  function spreadAnchor(page) {
`, `      right > currentPage
        ? \`第 \${currentPage}–\${right} 页 / 共 \${totalPages} 页\`
        : \`第 \${currentPage} / \${totalPages} 页\`;
    updateFlipButtons();
    updateFan();
  }
  function updateFlipButtons(){
    els.btnPrev.disabled=requestedPage<=1;
    els.btnNext.disabled=requestedPage+2>totalPages;
  }

  function spreadAnchor(page) {
`],
  [`
  function jumpTo(page) {
    if (!totalPages) return;
    currentPage = spreadAnchor(page);
    renderPage();
  }

  function flip(delta) {
    jumpTo(currentPage + 2 * delta);
  }

  // =========================================================================
`, `
  function jumpTo(page) {
    if (!totalPages) return;
    requestedPage = spreadAnchor(page);
    updateFlipButtons();
    return renderPage();
  }

  function flip(delta) {
    const page=spreadAnchor(requestedPage+2*delta);
    if(page!==requestedPage)return jumpTo(page);
  }

  // Chromium exposes wheel detents as multiples of 120. Precision scrolling
  // arrives as a burst of pixel deltas, including its decaying momentum.
  let lastSmoothWheel=-Infinity;
  function turnReadingWheel(event){
    if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||
       !event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY)||
       !els.actualOverlay.classList.contains('hidden'))return;
    event.preventDefault();
    const ticks=Math.abs(event.wheelDeltaY||0)/120;
    const wholeTicks=Number.isInteger(ticks)?ticks:0;
    if(event.deltaMode===0&&!wholeTicks){
      const continuing=event.timeStamp-lastSmoothWheel<200;
      lastSmoothWheel=event.timeStamp;
      if(continuing)return;
    }
    flip(Math.sign(event.deltaY)*(wholeTicks||1));
  }

  // =========================================================================
`],
  [`  }

  function backToCover() {
    els.bookOverlay.classList.add('hidden');
  }

  function closeBook() {
    els.bookOverlay.classList.add('hidden');
    els.coverOverlay.classList.add('hidden');
    pendingVolumeFrac = null;
`, `  }

  function backToCover() {
    if (api.leaveReader) return api.leaveReader();
    ++pageRenderGeneration;
    els.bookOverlay.classList.add('hidden');
  }

  function closeBook() {
    if (api.leaveReader) return backToCover();
    ++pageRenderGeneration;
    els.bookOverlay.classList.add('hidden');
    els.coverOverlay.classList.add('hidden');
    pendingVolumeFrac = null;
`],
  [`    $('btn-back-cover').addEventListener('click', backToCover);

    els.btnPrev.addEventListener('click', () => flip(-1));
    els.btnNext.addEventListener('click', () => flip(1));

    els.pageFan.addEventListener('click', (e) => {
`, `    $('btn-back-cover').addEventListener('click', backToCover);

    els.btnPrev.addEventListener('click', () => flip(-1));
    els.readingPane.closest('.book-body').addEventListener('wheel',turnReadingWheel,{passive:false});
    els.btnNext.addEventListener('click', () => flip(1));

    els.pageFan.addEventListener('click', (e) => {
`],
  [`    });

    window.addEventListener('keydown', (e) => {
      const typing =
        document.activeElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
`, `    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.repeat) return;
      const typing =
        document.activeElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
`],
  [`  }

  bind();
  restoreBookshelf();
  loadSettings();
  refreshExcerpt();

  // Minimal dev/test hook (also handy via DevTools). Harmless in production.
`, `  }

  bind();
  if (!api.mountState) restoreBookshelf();
  const initialSettings = loadSettings();
  refreshExcerpt();

  // Minimal dev/test hook (also handy via DevTools). Harmless in production.
`],
  [`    refreshExcerpt,
    // 重新从主进程拉一次状态并重渲染（自检用）
    refreshShelf: async () => applyShelf(await api.restore()),
    openCover,
    openBookView,
    jumpTo,
`, `    refreshExcerpt,
    // 重新从主进程拉一次状态并重渲染（自检用）
    refreshShelf: async () => applyShelf(await api.restore()),
    prepareBook,
    openCover,
    openBookView,
    jumpTo,
`],
];

export const pdfEntryPatches = [
  [`const CMAP_URL = 'pdfres://local/cmaps/';
const STANDARD_FONT_URL = 'pdfres://local/standard_fonts/';

const docs = new Map(); // bookId -> PDFDocumentProxy

async function getDoc(bookId, data) {
  const cached = docs.get(bookId);
  if (cached) return cached;
  // Copy once: pdf.js may take ownership of the buffer it is handed.
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const doc = await pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
`, `const CMAP_URL = 'pdfres://local/cmaps/';
const STANDARD_FONT_URL = 'pdfres://local/standard_fonts/';

const docs = new Map(); // Both pages of a cold spread share one loading task.

async function getDoc(bookId, data) {
  const cached = docs.get(bookId);
  if (cached) return cached.promise;
  // Copy once: pdf.js may take ownership of the buffer it is handed.
  const bytes = new Uint8Array(data);
  const task = pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
`],
  [`    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  }).promise;
  docs.set(bookId, doc);
  return doc;
}

async function renderPage(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  // 判断本页是否含图片：字体缺失时，纯文字页可用「文字层」直接显示。
  let hasImages = false;
  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    hasImages = ops.fnArray.some(
      (fn) =>
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintJpegXObject,
    );
  } catch {
    hasImages = true; // 取不到就保守当作有图片
  }
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  const dataUrl = canvas.toDataURL('image/png');
  return { dataUrl, width: viewport.width, height: viewport.height, hasImages };
}

// 已知的「编码串味」：字体缺失时 pdf.js 会按别的编码表把某个高字节映射成
// Unicode（例如 0xB5 → μ），这里给出反向表做快速还原。
const REVERSE_BYTE = new Map([
  [0x03bc, 0xb5], // μ ← 0xB5（WinAnsi 的 µ）
  [0x00b5, 0xb5], // µ
]);

function buildBytes(s) {
  const bytes = [];
  const unknown = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0xff) {
      bytes.push(c);
    } else if (REVERSE_BYTE.has(c)) {
      bytes.push(REVERSE_BYTE.get(c));
    } else {
      unknown.push(bytes.length);
      bytes.push(-1); // 待定
    }
  }
  return { bytes, unknown };
}

function looseGbkBytes(input, big5) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    const b = input[i];
    if (b < 0x80) {
      out.push(b);
      i += 1;
      continue;
    }
    if (i + 1 >= input.length) {
      out.push(b);
      i += 1;
      continue;
    }
    let b2 = input[i + 1];
    const validTrail = big5
      ? b2 >= 0x40 && b2 !== 0x7f && b2 !== 0xff
      : b2 >= 0x40 && b2 !== 0x7f;
    if (!validTrail) b2 |= 0x80; // 补回丢失的最高位
    out.push(b, b2);
    i += 2;
  }
  return out;
}

function tryDecode(bytes, enc, big5) {
  try {
    const d = new TextDecoder(enc, { fatal: false }).decode(Uint8Array.from(looseGbkBytes(bytes, big5)));
    if (d && !d.includes('\\uFFFD')) return d;
  } catch {
    /* ignore */
  }
  return null;
}

function plainLatin1(bytes) {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b & 0xff);
  return out;
}

function repairLegacyText(s) {
  if (!s) return s;
  let high = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // U+00FF 以上的字符（●、˘、全角标点…）说明这段文字本来编码就是好的，不参与还原；
    // 否则一个「●」也会被硬解成汉字，把整页误判成旧编码。
    if (c > 0xff && !REVERSE_BYTE.has(c)) return s;
    if (c > 0x7f) high++;
  }
  if (!high || high / s.length < 0.4) return s;

  const { bytes, unknown } = buildBytes(s);

  if (!unknown.length) {
    for (const [enc, big5] of [['gbk', false], ['big5', true]]) {
      const out = tryDecode(bytes, enc, big5);
      if (out) return out;
    }
    return s;
  }

  // 有无法直接还原的字节：枚举候选（高字节为主），取能解出合法 GBK 的组合。
  if (unknown.length > 2) return s;
  const candidates = [];
  for (let b = 0x81; b <= 0xfe; b++) candidates.push(b);
  const work = bytes.slice();
  const search = (k) => {
    if (k === unknown.length) {
      for (const [enc, big5] of [['gbk', false], ['big5', true]]) {
        const out = tryDecode(work, enc, big5);
        if (out) return out;
      }
      return null;
    }
    for (const b of candidates) {
      work[unknown[k]] = b;
      const r = search(k + 1);
      if (r) return r;
    }
    return null;
  };
  const fixed = search(0);
  if (fixed) return fixed;
  return plainLatin1(bytes.map((b) => (b < 0 ? 0x20 : b)));
}

// 旧编码判定用「整页」高字节占比：真正的「GBK 文档被按 Latin-1 读」几乎每个字符都是高字节
// （接近 1.0），而正常英文/内嵌字体页面最高也就百分之几（偶发 ●、°、µ 之类符号）。
// 只看单个文本项会被一个符号骗到，进而把整页切成「文字模式」，看起来就是满页文字错位。
const LEGACY_PAGE_RATIO = 0.3;

function pageHighRatio(items) {
  let total = 0;
  let high = 0;
  for (const it of items) {
    const s = it && it.str;
    if (!s) continue;
    total += s.length;
    for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) > 0x7f) high += 1;
  }
  return total ? high / total : 0;
}

// 文本层：把页面文字按位置转成绝对定位的透明 span，用于选中/复制文字。
// 没有文字的页面返回 hasText=false，界面改为整页可选中（复制整页图片）。
async function renderTextLayer(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const tc = await page.getTextContent();
  const items = [];
  // 是否属于「字体缺失 + 旧编码」需要还原：按整页判断，不按单项。
  const legacy = pageHighRatio(tc.items) >= LEGACY_PAGE_RATIO;
  for (const it of tc.items) {
    const str = legacy ? repairLegacyText(it.str) : it.str;
    if (!str) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!(fontHeight > 0)) continue;
    items.push({
      str,
      left: tx[4],
      top: tx[5] - fontHeight,
      width: it.width * scale,
      height: fontHeight,
    });
  }
  page.cleanup();
  return { items, hasText: items.length > 0, legacy, width: viewport.width, height: viewport.height };
}

async function closeDoc(bookId) {
`, `    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  docs.set(bookId, task);
  try { return await task.promise; }
  catch (error) {
    if (docs.get(bookId) === task) docs.delete(bookId);
    throw error;
  }
}

async function renderPage(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  page.cleanup();
  return { dataUrl: canvas.toDataURL('image/png'), width: viewport.width, height: viewport.height };
}

// Selection and annotation geometry follows the same decoded glyphs as the raster.
async function renderTextLayer(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const tc = await page.getTextContent();
  const measure = document.createElement('canvas').getContext('2d');
  const items = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
    const height = Math.hypot(tx[2], tx[3]);
    if (!(height > 0)) continue;
    const style = tc.styles[it.fontName];
    const fontFamily = style?.fontFamily || 'sans-serif';
    measure.font = height + 'px ' + fontFamily;
    const naturalWidth = measure.measureText(it.str).width;
    const width = (style?.vertical ? it.height : it.width) * scale;
    const angle = Math.atan2(tx[1], tx[0]) + (style?.vertical ? Math.PI / 2 : 0);
    const ascent = height * (style?.ascent ?? (1 + (style?.descent ?? -0.2)));
    items.push({ str: it.str, fontFamily, height, naturalWidth,
      left: tx[4] + ascent * Math.sin(angle), top: tx[5] - ascent * Math.cos(angle),
      angle, scaleX: width > 0 && naturalWidth > 0 ? width / naturalWidth : 1 });
  }
  page.cleanup();
  return { items, hasText: items.length > 0 };
}

async function closeDoc(bookId) {
`],
  [`  }
}

window.__pdfRender = { renderPage, renderTextLayer, closeDoc };
`, `  }
}

window.__pdfRender = { renderPage, renderTextLayer, closeDoc, pageCount: async (id, data) => (await getDoc(id, data)).numPages };
`],
];

export const readerStylePatches = [
  [`  display: flex;
  flex-direction: column;
  background: var(--bg-2);
  animation: book-in 0.35s ease;
}

@keyframes book-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.book-header {
`, `  display: flex;
  flex-direction: column;
  background: var(--bg-2);
}

.book-header {
`],
  [`}

.pdf-text-layer span::selection {
  background: rgba(201, 162, 75, 0.45);
}

`, `}

.pdf-text-layer span::selection {
  color: transparent;
  background: rgba(201, 162, 75, 0.45);
}

`],
  [`  cursor: cell;
}

/* 字体缺失 + 旧编码的纯文字页：直接用还原后的文字绘制（不再显示乱码字形） */
.pdf-page-wrap.pdf-page-textmode {
  background: #ffffff;
  border-radius: 2px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  overflow: hidden;
}

.pdf-text-layer.pdf-text-visible span {
  color: #1b1b1b;
  font-family: "Songti SC", SimSun, "Microsoft YaHei", serif;
  line-height: 1;
  white-space: pre;
  /* 白底：把下面画布上 pdf.js 画出的乱码字形盖住（封面等含图片页） */
  background: #ffffff;
}

.pdf-text-layer.pdf-text-visible span::selection {
  background: rgba(201, 162, 75, 0.45);
}

/* 文字模式下若有图片，则作为背景保留 */
.pdf-page-wrap.pdf-page-textmode .pdf-page-bg {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
}

.pdf-page-wrap.pdf-page-textmode .pdf-text-layer {
  z-index: 1;
}

.page-stage .epub-page {
  width: 100%;
`, `  cursor: cell;
}


.page-stage .epub-page {
  width: 100%;
`],
];

export function patchReaderSource(source, reverse = false, patches = renderingPatches) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  for (const pair of reverse ? [...patches].reverse() : patches) {
    const [before, after] = (reverse ? [...pair].reverse() : pair).map(text=>text.replaceAll('\n',eol));
    if (source.split(before).length !== 2) throw Error('Reader rendering patch no longer matches its source: '+before);
    source = source.replace(before, () => after);
  }
  return source;
}

// The rebuilt OpenJPEG decoder uses WebAssembly. Permit only that compilation;
// ordinary JavaScript eval and scripts from data/blob URLs remain disallowed.
export function patchReaderHtml(source, reverse = false) {
  const original="; style-src 'self' 'unsafe-inline'";
  const patched="; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'";
  const [before,after]=reverse?[patched,original]:[original,patched];
  if(source.split(before).length!==2)throw Error('Reader CSP patch no longer matches its source');
  return source.replace(before,after);
}
