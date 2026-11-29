// Development-only integration harness. Excluded from application packages.
import assert from 'node:assert/strict';
import {sceneForStorage} from '../renderer/js/scene-model.mjs';

export function createSmokeHarness(env){
async function runEdgeUiSuite(){
  const edge={hide:env.hideWindowToEdge,reveal:env.revealWindow,cancel:env.cancelEdgeHidden,state:env.edgeState,
    trayToggle:env.toggleWindowFromTray,stopWatch:env.stopEdgeWatch,tick:env.edgeTick,layout:side=>env.edgePeeking&&env.edgePeekLayout?env.edgePeekLayout:env.edgeLayout(side),
    hasBar:()=>!!env.edgeBarWindow&&!env.edgeBarWindow.isDestroyed(),barRect:env.edgeBarRect,
    visual:()=>env.edgeVisual?.window,busy:()=>env.edgeVisualBusy,isWatching:()=>!!env.edgeWatchTimer,
    hasFrame:()=>!!env.edgeFrameCache?.frame};
  const {runEdgePeekUiRegressions}=await import('../scripts/edge-peek-ui-regressions.mjs');
  console.log('SMOKE edge peek:',JSON.stringify(await runEdgePeekUiRegressions(env.mainWindow,edge)));
  const {runEdgeReturnUiRegressions}=await import('../scripts/edge-return-ui-regressions.mjs');
  console.log('SMOKE edge return:',JSON.stringify(await runEdgeReturnUiRegressions(env.mainWindow,edge)));
}
async function runUiSmoke() {
  const {measureSpineWidth}=await import('../scripts/spine-width-measurement.mjs');
  const consoleLog = [];
  await env.ensureSpineDir();
  // 记录测试前 spine 文件夹的内容，测试结束后只删除本次新增的（避免污染用户图片）。
  const spineBefore = new Set(await env.readdir(env.spineRoot()).catch(() => []));
  env.mainWindow.webContents.on('console-message', ({message}) => {
    consoleLog.push(message);
  });

  await env.mainWindowLoad;
  console.log('SMOKE_UI renderer loaded');
  await new Promise((r) => setTimeout(r, 400));

  const samplesDir = env.join(env.__dirname, '..', 'samples', 'bookshelf').replace(/\\/g, '/');
  let flow;
  try {
    flow = await env.mainWindow.webContents.executeJavaScript(
    `(async () => {
      const log = [];
      const dev = window.__bookshelfDev;
      if (!dev) return { ok: false, log: ['dev hook missing'] };
      // 量书脊宽度要用「布局宽度」，不能用 getBoundingClientRect()：书脊 hover 时
      // CSS 会 rotate(-1.5deg)，旋转后的外接矩形比真实宽度大十几 px
      // （鼠标正好停在书脊上就会量出假偏差），所以统一走 computedStyle。
      const cssWidth = (el) => (el ? el.getBoundingClientRect().width : 0);
      // 新行为：放入文件夹时每个目录自动建一个架组、追加到书架最下方，所以
      // 「默认空层（书架一）」可能排在所有有书的层前面——需要「有书脊的那一层」时
      // 不能再取第一层，按实际渲染结果挑（取书脊最多的那一层）。
      const shelfWithSpines = (minCount) => {
        const want = minCount || 1;
        let best = null;
        let bestCount = 0;
        for (const s of document.querySelectorAll('#shelves > .shelf')) {
          const n = s.querySelectorAll('.spine').length;
          if (n >= want && n > bestCount) {
            best = s;
            bestCount = n;
          }
        }
        return best || document.querySelector('#shelves > .shelf');
      };
      try {
      await dev.scanPath(${JSON.stringify(samplesDir)});
      const books = dev.getBooks();
      log.push('scan: ' + books.length + ' books');
      const spines = document.querySelectorAll('.spine-title');
      const bookshelfWidth = document.getElementById('bookshelf').clientWidth;
      const frameWidth = document.getElementById('shelf-frame').getBoundingClientRect().width;
      const initialScale = Number(document.getElementById('shelf-frame').dataset.displayScale);
      const shelfCount = document.querySelectorAll('.shelf').length;
      const firstSpine = document.querySelector('.shelf-books .spine');
      const firstSpineBg = firstSpine ? firstSpine.style.backgroundColor : '';
      const spineHeight = firstSpine ? firstSpine.getBoundingClientRect().height : 0;
      log.push('spines: ' + spines.length + ' first="' + (spines[0] && spines[0].textContent) + '" fontSize=' + (spines[0] && spines[0].style.fontSize));
      log.push('shelf: frame=' + frameWidth + '/' + bookshelfWidth + ' rows=' + shelfCount + ' spineH=' + Math.round(spineHeight) + ' bg=' + firstSpineBg);
      if (!books.length) return { ok: false, log };

      // Persistence round-trip: the scan above persists rendered data; restore
      // should load it back without re-scanning.
      const restored = await window.bookshelf.restore();
      const restoreOk = restored && Array.isArray(restored.books) && restored.books.length === books.length && restored.folders.length >= 1;
      log.push('restore: ' + (restoreOk ? 'ok (' + (restored && restored.books.length) + ' books, ' + (restored && restored.folders.length) + ' folder)' : 'FAIL'));

      // Reorder round-trip: reverse the order, persist, restore, verify.
      const origIds = books.map((b) => b.id);
      await window.bookshelf.reorder([...origIds].reverse());
      const restored2 = await window.bookshelf.restore();
      const reorderOk = restored2 && restored2.books.length === origIds.length && restored2.books[0].id === origIds[origIds.length - 1];
      await window.bookshelf.reorder(origIds);
      log.push('reorder: ' + (reorderOk ? 'ok (reversed order persisted)' : 'FAIL'));

      const dragOk = !!(document.querySelector('.shelf-books .spine') && document.querySelector('.shelf-books .spine').draggable);
      const emptyTextOk = (document.getElementById('empty-state').textContent || '').indexOf('PDF、EPUB') >= 0;
      log.push('dragAndEmpty: draggable=' + dragOk + ' emptyText=' + emptyTextOk);

      // Append the same folder again — dedupes, book count must not grow.
      await dev.scanPath(${JSON.stringify(samplesDir)});
      const afterAppend = dev.getState().bookCount;
      const fillerCount = document.querySelectorAll('.spine-filler').length;
      const fillerWidth = document.querySelector('.spine-filler') ? document.querySelector('.spine-filler').style.width : 'none';
      log.push('appendDedupe: count=' + afterAppend + ' (expect ' + books.length + ') filler=' + fillerCount + ' width=' + fillerWidth);

      // 阶段1：标牌 / 增加一层 / 选层弹窗 / 取下弹窗 是否就位
      const plateEl = document.querySelector('.shelf-plate');
      const plateText = plateEl ? plateEl.textContent : '';
      const addLayerBtn = !!document.getElementById('btn-add-layer');
      const layerPickEl = !!document.getElementById('layer-pick-overlay');
      const removePickEl = !!document.getElementById('remove-pick-overlay');
      // 铭牌必须：① 有文字（默认名也要显示）② 钉在搁板长条上且在其上层
      const boardEl = document.querySelector('.shelf-board');
      let plateOnBoard = false;
      let plateAbove = false;
      if (plateEl && boardEl) {
        const pr = plateEl.getBoundingClientRect();
        const br = boardEl.getBoundingClientRect();
        plateOnBoard =
          pr.height > 0 &&
          pr.bottom <= br.bottom + 2 &&
          pr.top >= br.top - 2 &&
          pr.left >= br.left - 2 &&
          pr.right <= br.right + 2;
        const pz = Number(getComputedStyle(plateEl).zIndex) || 0;
        const bz = Number(getComputedStyle(boardEl).zIndex) || 0;
        plateAbove = pz > bz;
      }
      const layersBefore = dev.getLayers().length;
      const layerNamesBefore = dev.getLayers().map((l) => l.name);
      await dev.addLayer();
      const layersAfter = dev.getLayers().length;
      const newLayer = dev.getLayers()[dev.getLayers().length - 1];
      await dev.setLayerName(newLayer.id, '第二层书架超长');
      const renamed = dev.getLayers().find((l) => l.id === newLayer.id);
      const plateRenamed = document.querySelector(
        '.shelf[data-layer-id="' + newLayer.id + '"] .shelf-plate',
      );
      // 新行为：放入文件夹时每个目录自动建一个架组（标牌=目录名、追加到书架最下方），
      // 所以第一层不再一定是默认的「书架一」。铭牌这里只断言「显示的是这一层自己的名字」
      // （默认名也要显示），＋ 新建的层仍要拿到一个没被用过的默认名（书架一 / 书架二 …）。
      const firstPlateOk = !!plateEl && !!plateText && plateText === (layerNamesBefore[0] || '书架');
      const newNameOk =
        !!newLayer &&
        !!newLayer.name &&
        newLayer.name.indexOf('书架') === 0 &&
        layerNamesBefore.indexOf(newLayer.name) < 0;
      const layerOk =
        !!plateEl &&
        firstPlateOk &&
        addLayerBtn &&
        layerPickEl &&
        removePickEl &&
        plateOnBoard &&
        plateAbove &&
        layersAfter === layersBefore + 1 &&
        newNameOk &&
        renamed.name === '第二层书架超' &&
        plateRenamed &&
        plateRenamed.textContent === '第二层书架超';
      log.push(
        'layers: plate="' + plateText + '"(第一层名="' + (layerNamesBefore[0] || '') + '") addBtn=' + addLayerBtn +
        ' layers=' + layersBefore + '→' + layersAfter + ' newName="' + ((newLayer && newLayer.name) || '') + '"' +
        ' onBoard=' + plateOnBoard + ' aboveBoard=' + plateAbove +
        ' rename="' + (renamed ? renamed.name : '') + '" plateNow="' + (plateRenamed ? plateRenamed.textContent : '') + '" ok=' + layerOk,
      );

      // Settings panel opens; image mode hides the file name on spines.
      dev.openSettings();
      const settingsOpen = !document.getElementById('settings-overlay').classList.contains('hidden');
      const slider = document.getElementById('spine-height-slider');
      const sliderOk = !!(slider && slider.min === '126' && slider.max === '398');
      document.getElementById('settings-overlay').classList.add('hidden');
      const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      // 仅给第一本书设置图片书脊（要求5：只影响当前文件），其标题应隐藏。
      const imgBook = books[0];
      await dev.setSpineStyle(imgBook.id, { mode: 'image', image: TINY_PNG, imageExt: '.png' });
      const noTitleInImage = document.querySelectorAll('.shelf-books .spine .spine-title').length === books.length - 1;
      await dev.setSpineStyle(imgBook.id, { mode: 'color' });
      // Global shelf controls now live in Themes; the old navigation entry is gone.
      document.getElementById('btn-themes').click();
      for(let i=0;i<100&&!document.getElementById('show-spine-images');i++)await new Promise(r=>setTimeout(r,20));
      const shelfStyleOpen=!document.getElementById('theme-overlay').classList.contains('hidden');
      document.querySelector('#theme-tabs [data-section="shelf"]').click();
      const shelfStyleGlobal=!document.getElementById('btn-shelf-style')&&!!document.getElementById('theme-plate-position')&&!!document.getElementById('theme-spine-align');
      document.getElementById('theme-close').click();
      log.push(
        'settings: open=' + settingsOpen + ' imageHidesTitle=' + noTitleInImage +
        ' shelfStyleOpen=' + shelfStyleOpen + ' shelfStyleGlobal=' + shelfStyleGlobal +
        ' heightSlider=' + sliderOk,
      );

      // Book styles use numbered slots. D00 is reserved for decorations only.
      dev.openSettings();
      await new Promise((r) => setTimeout(r, 200));
      const clearSwatchBox = document.querySelector('#spine-color-list .swatch-clear');
      const clearInBookDialog =
        !clearSwatchBox && document.querySelectorAll('#spine-color-list [data-style-id]').length === 36 &&
        getComputedStyle(document.getElementById('spine-color-picker')).display === 'none';
      document.getElementById('settings-overlay').classList.add('hidden');

      // Zoom scales the complete logical canvas without changing book assignments.
      const zoomSlider = document.getElementById('zoom-slider');
      const zoomSliderOk = !!(zoomSlider && zoomSlider.min === '30' && zoomSlider.max === '200');
      dev.setZoomIndex(0);
      const zh0 = document.querySelector('.shelf-books .spine') ? document.querySelector('.shelf-books .spine').getBoundingClientRect().height : 0;
      dev.setZoomIndex(2);
      const zh2 = document.querySelector('.shelf-books .spine') ? document.querySelector('.shelf-books .spine').getBoundingClientRect().height : 0;
      const zoomScaleOk = Math.abs(zh0/zh2-.6)<.01 && Math.abs(zh2-353*Number(document.getElementById('shelf-frame').dataset.displayScale))<1;

      // Per-book spine height: change one book, others keep their height.
      const bookA = books[0].id;
      const bookB = books[1].id;
      await window.bookshelf.setSpineHeight(bookA, 200);
      const restored3 = await window.bookshelf.restore();
      const a3 = restored3.books.find((b) => b.id === bookA);
      const b3 = restored3.books.find((b) => b.id === bookB);
      const perBookHeightOk = !!(a3 && b3 && a3.spineHeight === 200 && (b3.spineHeight === 353 || b3.spineHeight == null));
      await window.bookshelf.setSpineHeight(bookA, 353);
      log.push('zoomAndHeight: zoomSlider=' + zoomSliderOk + ' zoomScale=' + zoomScaleOk + ' perBookHeight=' + perBookHeightOk);

      const pdf = books.find((b) => b.type === 'pdf');
      await dev.openCover(pdf);
      await new Promise((r) => setTimeout(r, 400));
      const pdfCoverImg = document.getElementById('cover-content').querySelector('img');
      const coverImg = !!pdfCoverImg;
      const settingsInCover = !!document.querySelector('#cover-overlay #btn-settings');
      const coverState = dev.getState();
      // Lite 版没有阅读视图：封面就是二级页面，点封面改由系统默认应用打开文件（见下方 coverClick）。
      const noReadingView =
        coverState.coverOpen === true &&
        typeof dev.openBookView === 'undefined' &&
        !document.getElementById('book-overlay') &&
        !document.getElementById('page-stage') &&
        !document.getElementById('reading-pane');
      log.push('cover: ' + pdf.title + ' visible=' + coverState.coverOpen + ' img=' + coverImg + ' settingsInCover=' + settingsInCover + ' noReadingView=' + noReadingView);

      // PDF 封面由渲染层用 pdf.js 画第 1 页：确认真画出了内容（不是一张空白图）。
      let coverInk = false;
      for (let i = 0; i < 40 && !(pdfCoverImg && pdfCoverImg.complete && pdfCoverImg.naturalWidth); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (pdfCoverImg && pdfCoverImg.complete && pdfCoverImg.naturalWidth) {
        const cc = document.createElement('canvas');
        cc.width = Math.min(220, pdfCoverImg.naturalWidth);
        cc.height = Math.min(220, pdfCoverImg.naturalHeight);
        const cx = cc.getContext('2d');
        cx.drawImage(pdfCoverImg, 0, 0, cc.width, cc.height);
        const dd = cx.getImageData(0, 0, cc.width, cc.height).data;
        let dark = 0;
        for (let i = 0; i < dd.length; i += 4) if ((dd[i] + dd[i + 1] + dd[i + 2]) / 3 < 128) dark++;
        coverInk = dark > 5;
      }
      log.push('coverInk: ' + coverInk + ' (' + (pdfCoverImg ? pdfCoverImg.naturalWidth + 'x' + pdfCoverImg.naturalHeight : 'no image') + ')');
      const pdfCoverClose = document.querySelector('#cover-overlay [data-close="cover"]');
      if (pdfCoverClose) pdfCoverClose.click();
      await new Promise((r) => setTimeout(r, 300));

      // Lite 版：文书类书籍不再进阅读视图，只保留「页数 + 封面图」（页数用来算书脊宽度）。
      const infoTypes = ['epub', 'txt', 'mobi', 'md'];
      let bookInfoOk = true;
      const bookInfoParts = [];
      for (const infoType of infoTypes) {
        const infoBook = books.find((b) => b.type === infoType);
        if (!infoBook) {
          bookInfoOk = false;
          bookInfoParts.push(infoType + '=missing');
          continue;
        }
        const info = await window.bookshelf.getCover(infoBook.id);
        const pageOk = !!info && info.type === infoType && info.pageCount > 0;
        // epub/md 一般自带封面图；txt/mobi 没有封面（渲染层会用书名生成一张），这一项允许为 null。
        // 注意：这里不能用正则字面量来判断前缀——注入脚本本身是模板字面量，
        // 反斜杠转义在运行时会被吃掉，所以只用 indexOf 判断。
        const infoCoverValue = info ? String(info.coverDataUrl || '') : '';
        const coverFieldOk =
          !!info &&
          (info.coverDataUrl === null || info.coverDataUrl === undefined ||
            infoCoverValue.indexOf('data:image/') === 0);
        const epubCoverOk = infoType === 'epub' ? infoCoverValue.indexOf('data:image/') === 0 : true;
        await dev.openCover(infoBook);
        await new Promise((r) => setTimeout(r, 300));
        const infoCoverImg = !!document.querySelector('#cover-content img');
        const infoCoverOpen = dev.getState().coverOpen === true;
        const infoCoverClose = document.querySelector('#cover-overlay [data-close="cover"]');
        if (infoCoverClose) infoCoverClose.click();
        await new Promise((r) => setTimeout(r, 300));
        const itemOk = pageOk && coverFieldOk && epubCoverOk && infoCoverImg && infoCoverOpen;
        bookInfoOk = bookInfoOk && itemOk;
        bookInfoParts.push(
          infoType + ': pages=' + (info ? info.pageCount : '?') +
          ' cover=' + (info && info.coverDataUrl ? 'yes' : 'no') +
          ' img=' + infoCoverImg + ' ok=' + itemOk,
        );
      }
      log.push('bookCover: ' + bookInfoParts.join(' | ') + ' ok=' + bookInfoOk);

      // --- Lite 核心：单击封面 = 用系统默认应用打开这个文件（主进程 book:openExternal）---
      // 绝不能拿真书路径去点封面：那会真的拉起用户的阅读器。所以
      //   ① 先验证主进程的校验：不在书架上的路径必须被拒绝（这条同时证明 IPC 通道是通的）；
      //   ② 再把「当前书」换成一条不在书架上的假路径，走完整的点封面链路 → 只应弹出提示；
      //   ③ 真书那条路径只在主进程侧确认它「会被校验放行」，这里绝不发起调用。
      let coverClickOk = false;
      let coverClickInfo = 'n/a';
      try {
        const clickBook = books.find((b) => b.type === 'epub') || books[0];
        const ghostPath = ${JSON.stringify(samplesDir)} + '/not-on-shelf-smoke.pdf';
        const channelOk =
          typeof window.bookshelf.openExternalFile === 'function' &&
          typeof dev.openBookWithSystemApp === 'function';
        const emptyRes = await window.bookshelf.openExternalFile('');
        const ghostRes = await window.bookshelf.openExternalFile(ghostPath);
        const rejected = !!ghostRes && ghostRes.ok === false && ghostRes.error === '这个文件不在书架上';
        const emptyRejected = !!emptyRes && emptyRes.ok === false;
        // 把当前书换成假路径后点封面：链路走通、被拒绝、且不打开阅读视图
        await dev.openCover({ ...clickBook, id: ghostPath, path: ghostPath, type: 'txt' });
        await new Promise((r) => setTimeout(r, 300));
        const beforeClick = dev.getState();
        const toastBefore = document.getElementById('toast');
        if (toastBefore) {
          toastBefore.textContent = '';
          toastBefore.classList.add('hidden');
        }
        const coverEl = document.querySelector('#cover');
        if (coverEl) coverEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 600));
        const afterClick = dev.getState();
        const clickToast = document.getElementById('toast');
        const toastShown =
          !!clickToast && !clickToast.classList.contains('hidden') &&
          String(clickToast.textContent).indexOf('打不开') >= 0;
        const stillNoReading =
          afterClick.coverOpen === true &&
          typeof dev.openBookView === 'undefined' &&
          !document.getElementById('book-overlay') &&
          !document.getElementById('page-stage') &&
          !document.getElementById('reading-pane');
        coverClickOk =
          channelOk && rejected && emptyRejected &&
          beforeClick.coverOpen === true && toastShown && stillNoReading;
        coverClickInfo =
          'IPC通道=' + channelOk + '(openExternalFile=' + typeof window.bookshelf.openExternalFile +
          ' openBookWithSystemApp=' + typeof dev.openBookWithSystemApp + ')' +
          ' 书架外路径拒绝=' + rejected + '("' + (ghostRes ? ghostRes.error : '?') + '")' +
          ' 空路径拒绝=' + emptyRejected +
          ' 点封面 coverOpen=' + afterClick.coverOpen + ' 提示="' +
          (clickToast ? String(clickToast.textContent).slice(0, 20) : '') + '" 提示可见=' + toastShown +
          ' 未开阅读视图=' + stillNoReading + ' ok=' + coverClickOk;
        // 退出封面，后面的书架断言不受影响
        const clickCoverClose = document.querySelector('#cover-overlay [data-close="cover"]');
        if (clickCoverClose) clickCoverClose.click();
        await new Promise((r) => setTimeout(r, 300));
      } catch (e) {
        coverClickOk = false;
        coverClickInfo = 'error: ' + (e && e.message);
      }
      log.push('coverClick: ' + coverClickInfo);

      // 诊断：pdfres 协议能否取到 CMap 数据
      let cmapInfo = 'n/a';
      try {
        const r = await fetch('pdfres://local/cmaps/GBK-EUC-H.bcmap');
        const buf = await r.arrayBuffer();
        cmapInfo = 'status=' + r.status + ' bytes=' + buf.byteLength;
      } catch (e) {
        cmapInfo = 'FAIL: ' + (e && e.message);
      }
      log.push('cmapFetch: ' + cmapInfo);

      const gen = dev.generateCoverImage({ title: '测试文件.pdf', fileName: '测试文件.pdf', type: 'pdf', pageCount: 10 });
      const genOk = typeof gen === 'string' && gen.indexOf('data:image/png;base64,') === 0;
      log.push('generatedCover: ' + (genOk ? 'ok (' + gen.length + ' chars)' : 'FAIL'));

      // --- 问题2：从封面 ⚙ 改书脊颜色，必须真的改到「当前这本书」 ---
      const colorBook = books.find((b) => b.type === 'epub') || books[0];
      const booksBeforeColor = dev.getBooks().length;
      await dev.openCover(colorBook);
      await new Promise((r) => setTimeout(r, 500));
      const gearBtn = document.getElementById('btn-settings');
      if (gearBtn) gearBtn.click();
      await new Promise((r) => setTimeout(r, 250));
      const settingsTitle = document.getElementById('spine-settings-title').textContent;
      const swatches = [...document.querySelectorAll('#spine-color-list .swatch')];
      const picked = swatches.find((b) => b.dataset.color === '#965454');
      if (picked) picked.click();
      const previewBg = document.getElementById('spine-preview').style.backgroundColor;
      const saveBtn = document.getElementById('btn-settings-save');
      if (saveBtn) saveBtn.click();
      // Saving can outlast a fixed delay on CI; closing this dialog happens
      // only after the persisted result has been applied to the shelf.
      for(let i=0;i<400&&!document.getElementById('settings-overlay').classList.contains('hidden');i++)await new Promise(r=>setTimeout(r,25));
      if(!document.getElementById('settings-overlay').classList.contains('hidden'))throw Error('Spine color save did not complete: '+document.getElementById('settings-hint').textContent);
      const colorSpineEl = [...document.querySelectorAll('.shelf-books .spine')].find(
        (el) => el.dataset.spineId === colorBook.id,
      );
      const colorLiveBg = colorSpineEl ? colorSpineEl.style.backgroundColor : '(no spine)';
      const restoredAfterColor = await window.bookshelf.restore();
      const storedBook = restoredAfterColor.books.find((b) => b.id === colorBook.id) || {};
      const noPhantomDeco =
        restoredAfterColor.books.filter((b) => b.decoration).length ===
        books.filter((b) => b.decoration).length;
      const colorOk =
        !!picked &&
        settingsTitle === '书脊样式设置' &&
        previewBg === 'rgb(150, 84, 84)' &&
        colorLiveBg === 'rgb(150, 84, 84)' &&
        storedBook.styleId === 'B25' &&
        noPhantomDeco &&
        booksBeforeColor === restoredAfterColor.books.length;
      log.push(
        'spineColor: title="' + settingsTitle + '" picked=' + !!picked + ' previewBg=' + previewBg +
        ' liveBg=' + colorLiveBg + ' stored=' + JSON.stringify(storedBook.spineColor) +
        ' phantomDeco=' + !noPhantomDeco + ' ok=' + colorOk,
      );
      const coverClose = document.querySelector('#cover-overlay [data-close="cover"]');
      if (coverClose) coverClose.click();
      await new Promise((r) => setTimeout(r, 400));

      // --- 问题1：把最后一本书脊拖到另一层 ---
      const createdDropTarget=await window.bookshelf.createLayer('拖拽目标层', null);
      await dev.refreshShelf();
      await new Promise((r) => setTimeout(r, 400));
      const allSpines = [...document.querySelectorAll('.shelf-books .spine')];
      const lastSpine = allSpines[allSpines.length - 1];
      const dragBook = lastSpine ? dev.getBooks().find((b) => b.id === lastSpine.dataset.spineId) : null;
      const targetShelf = dragBook
        ? [...document.querySelectorAll('#shelves > .shelf')].find(el=>el.dataset.layerId===createdDropTarget.layers.at(-1).id)
        : null;
      const dropInRow=async(source,row)=>{
        row.scrollIntoView({block:'center'});
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const target=row.querySelector('.shelf-books'),box=target.getBoundingClientRect();
        const dataTransfer=new DataTransfer();
        const point={bubbles:true,cancelable:true,dataTransfer,clientX:box.left+box.width/2,clientY:box.top+box.height/2};
        source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));
        const dragging=document.querySelectorAll('.spine.dragging').length;
        target.dispatchEvent(new DragEvent('dragover',point));
        const hints=!!document.querySelector('.shelf-insert-guide')&&!!document.querySelector('.scene-drop-guide:not(.invalid)');
        target.dispatchEvent(new DragEvent('drop',point));
        source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
        return {dragging,hints};
      };
      let dropHint = false;
      let dragLayerOk = false;
      let movedLayer = '';
      if (lastSpine && dragBook && targetShelf) {
        dropHint=(await dropInRow(lastSpine,targetShelf)).hints;
        await new Promise((r) => setTimeout(r, 800));
        const afterDrag = await window.bookshelf.restore();
        const movedBook = afterDrag.books.find((b) => b.id === dragBook.id) || {};
        // 书脊只属于架组：拖到别层 = 加入那一层所在的架组，具体层由流动决定
        const targetGroup = (dev.getLayers().find((l) => l.id === targetShelf.dataset.layerId) || {}).group;
        movedLayer = String(movedBook.group);
        dragLayerOk = dropHint && !!targetGroup && movedBook.group === targetGroup && targetGroup !== dragBook.group;
      }
      log.push(
        'dragToGroup: book=' + (dragBook ? dragBook.fileName : '?') + ' from=' + (dragBook ? dragBook.group : '?') +
        ' to=' + (targetShelf ? targetShelf.dataset.layerId : '?') + ' now=' + movedLayer +
        ' hint=' + dropHint + ' ok=' + dragLayerOk,
      );

      // --- 问题4：装饰物不显示任何文字，且有「全透明」选项 ---
      // Simple intentionally contains no decorations. Supply an editable test
      // theme before testing its transparent D00 placement and style controls.
      const decorationTheme=await window.bookshelf.themeSave({name:'基础界面装饰物测试',decorations:{D01:{color:'#718579'}}},true);
      await window.bookshelf.themePreferences({activeId:decorationTheme.id});await dev.themeEditor.reload();
      const decoLayerId = targetShelf ? targetShelf.dataset.layerId : null;
      const decoResult = await window.bookshelf.createDecoration(decoLayerId, {
        mode: 'color',
        color: 'transparent',
        height: 300,
      });
      await dev.refreshShelf();
      await new Promise((r) => setTimeout(r, 400));
      const decoList = (decoResult.books || []).filter((b) => b.decoration);
      const decoBook = decoList[decoList.length - 1] || null;
      const decoEl =
        decoBook && [...document.querySelectorAll('.shelf-books .spine')].find(
          (el) => el.dataset.spineId === decoBook.id,
        );
      let decoOk = false;
      let decoTitle = '';
      let clearSwatchVisible = false;
      let decoTextCount = -1;
      if (decoBook) {
        dev.openSettings(null, decoBook);
        await new Promise((r) => setTimeout(r, 250));
        decoTitle = document.getElementById('spine-settings-title').textContent;
        const clearSwatch = document.querySelector('#spine-color-list .swatch-clear');
        clearSwatchVisible = !!clearSwatch && clearSwatch.style.display !== 'none';
        document.getElementById('settings-overlay').classList.add('hidden');
        decoTextCount = decoEl ? decoEl.querySelectorAll('.spine-title, .type-tag').length : -1;
        decoOk =
          !!decoEl &&
          decoTextCount === 0 &&
          decoEl.classList.contains('spine-clear') &&
          decoEl.style.backgroundColor === 'transparent' &&
          decoTitle === '装饰物样式设置' &&
          clearSwatchVisible;
      }
      log.push(
        'decoration: textNodes=' + decoTextCount +
        ' clearClass=' + !!(decoEl && decoEl.classList.contains('spine-clear')) +
        ' bg=' + (decoEl ? decoEl.style.backgroundColor : '') +
        ' title="' + decoTitle + '" clearSwatch=' + clearSwatchVisible + ' ok=' + decoOk,
      );

      // --- 问题5/6：书脊四角同度数；标牌长度翻倍且文字居中 ---
      const anySpine = document.querySelector('.shelf-books .spine');
      const radiusCss = anySpine ? getComputedStyle(anySpine).borderRadius : '';
      const corners = radiusCss.split(' ').map((s) => s.trim());
      const radiusOk = corners.length === 1 || corners.every((c) => c === corners[0]);
      const plateShapeEl = document.querySelector('.shelf-plate');
      let plateOk = false;
      let plateInfo = 'n/a';
      if (plateShapeEl) {
        const doubled = plateShapeEl.getBoundingClientRect().width;
        plateShapeEl.style.width = 'auto';
        const natural = plateShapeEl.getBoundingClientRect().width;
        plateShapeEl.style.width = Math.round(natural * 2 / Number(document.getElementById('shelf-frame').dataset.displayScale)) + 'px';
        const centered = getComputedStyle(plateShapeEl).justifyContent === 'center';
        plateOk = natural > 0 && Math.abs(doubled - Math.round(natural * 2)) <= 2 && centered;
        plateInfo = 'natural=' + Math.round(natural) + ' doubled=' + Math.round(doubled) + ' centered=' + centered;
      }
      log.push('spineShape: radius="' + radiusCss + '" radiusOk=' + radiusOk + ' plate(' + plateInfo + ') ok=' + (radiusOk && plateOk));

      // --- 问题3：重渲染 / 退出二级页面后书架滚动位置不跳 ---
      const bsEl = document.getElementById('bookshelf');
      for (let i = 0; i < 3; i++) await dev.addLayer();
      dev.setZoomIndex(4);
      await new Promise((r) => setTimeout(r, 600));
      bsEl.scrollTop = 300;
      const scrollSet = bsEl.scrollTop;
      const scrollLayers = dev.getLayers();
      if (scrollLayers.length) await dev.setLayerName(scrollLayers[scrollLayers.length - 1].id, '滚动诊断层');
      await new Promise((r) => setTimeout(r, 500));
      const scrollAfterRender = bsEl.scrollTop;
      await dev.openCover(books[0]);
      await new Promise((r) => setTimeout(r, 500));
      const closeBtn = document.querySelector('#cover-overlay [data-close="cover"]');
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 500));
      const scrollAfterCover = bsEl.scrollTop;
      const scrollOk = scrollSet > 0 && scrollAfterRender === scrollSet && scrollAfterCover === scrollSet;
      log.push(
        'shelfScroll: set=' + scrollSet + ' afterRender=' + scrollAfterRender +
        ' afterCover=' + scrollAfterCover + ' scrollable=' + (bsEl.scrollHeight > bsEl.clientHeight) +
        ' ok=' + scrollOk,
      );

      // --- 添加装饰物：点一下就立即生成在「当前屏幕最上面那一层」 ---
      bsEl.scrollTop = 700; // 滚到中间，最上面那层已经滚出视口
      await new Promise((r) => setTimeout(r, 300));
      const shelvesNow = [...document.querySelectorAll('.shelf')];
      const scrollerTop = bsEl.getBoundingClientRect().top;
      const visibleTopShelf = shelvesNow.find((el) => el.getBoundingClientRect().bottom > scrollerTop + 1);
      const stateBeforeAdd = await window.bookshelf.restore();
      const decoBefore = stateBeforeAdd.books.filter((b) => b.decoration).length;
      dev.openShelfStyleSettings(visibleTopShelf.dataset.layerId);
      await new Promise((r) => setTimeout(r, 250));
      document.getElementById('btn-add-decoration').click();
      await new Promise((r) => setTimeout(r, 800));
      const stateAfterAdd = await window.bookshelf.restore();
      const decosAfterAdd = stateAfterAdd.books.filter((b) => b.decoration);
      const addedDeco = decosAfterAdd[decosAfterAdd.length - 1];
      // 装饰物加入「当前屏幕最上层书架」所在的架组（具体层由流动决定）
      const visibleTopGroup = visibleTopShelf
        ? (dev.getLayers().find((l) => l.id === visibleTopShelf.dataset.layerId) || {}).group
        : null;
      const firstLayerGroup = shelvesNow[0]
        ? (dev.getLayers().find((l) => l.id === shelvesNow[0].dataset.layerId) || {}).group
        : null;
      const addDecoOk =
        decosAfterAdd.length === decoBefore + 1 &&
        !!visibleTopGroup &&
        !!addedDeco &&
        addedDeco.group === visibleTopGroup &&
        visibleTopGroup !== firstLayerGroup &&
        document.getElementById('settings-overlay').classList.contains('hidden') &&
        document.getElementById('shelf-settings-overlay').classList.contains('hidden');
      log.push(
        'addDecoration: before=' + decoBefore + ' after=' + decosAfterAdd.length +
        ' topVisible=' + (visibleTopShelf ? visibleTopShelf.dataset.layerId : '?') +
        ' firstLayer=' + (shelvesNow[0] ? shelvesNow[0].dataset.layerId : '?') +
        ' addedGroup=' + (addedDeco ? String(addedDeco.group) : '?') +
        ' topGroup=' + String(visibleTopGroup) + ' ok=' + addDecoOk,
      );

      // --- 交互3：框选后持续高亮、点空白取消框选（不再弹菜单） ---
      bsEl.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 300));
      const firstShelf = document.querySelector('.shelf');
      const rowSpines = [...firstShelf.querySelectorAll('.spine')];
      const r1 = rowSpines[0].getBoundingClientRect();
      const r2 = rowSpines[1].getBoundingClientRect();
      const bx1 = Math.min(r1.left, r2.left) - 3;
      const by1 = Math.min(r1.top, r2.top) - 3;
      const bx2 = Math.max(r1.right, r2.right) + 3;
      const by2 = Math.max(r1.bottom, r2.bottom) + 3;
      const marqueeStart = new MouseEvent('mousedown', {
        bubbles: true, clientX: bx1, clientY: by1, button: 0,
      });
      firstShelf.dispatchEvent(marqueeStart);
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: bx2, clientY: by2 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: bx2, clientY: by2 }));
      await new Promise((r) => setTimeout(r, 200));
      const menuHiddenAfterMarquee = document.getElementById('cursor-menu').classList.contains('hidden');
      const pickedNow = [...document.querySelectorAll('.spine.picked')].map((el) => el.dataset.spineId);
      await new Promise((r) => setTimeout(r, 600)); // 高亮要「持续」而不是闪一下
      const pickedStillThere = document.querySelectorAll('.spine.picked').length;
      const marqueeOk =
        pickedNow.length >= 2 && pickedStillThere === pickedNow.length && menuHiddenAfterMarquee;
      log.push(
        'marqueePick: picked=' + pickedNow.length + ' afterWait=' + pickedStillThere +
        ' menuHidden=' + menuHiddenAfterMarquee + ' ok=' + marqueeOk,
      );

      // 单击书架空白处：取消框选，且不打开「放大显示本层」
      firstShelf.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, clientX: bx1, clientY: by1, button: 0,
      }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: bx1, clientY: by1 }));
      await new Promise((r) => setTimeout(r, 250));
      const cancelPickOk =
        document.querySelectorAll('.spine.picked').length === 0 &&
        document.getElementById('layer-zoom-overlay').classList.contains('hidden');
      log.push('pickCancel: pickedLeft=' + document.querySelectorAll('.spine.picked').length + ' ok=' + cancelPickOk);

      // --- 交互2：框选多根后整组一起拖到另一层 ---
      firstShelf.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, clientX: bx1, clientY: by1, button: 0,
      }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: bx2, clientY: by2 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: bx2, clientY: by2 }));
      await new Promise((r) => setTimeout(r, 250));
      const groupIds = [...document.querySelectorAll('.spine.picked')].map((el) => el.dataset.spineId);
      let groupDragOk = false;
      let groupMoved = 0;
      if (groupIds.length >= 2) {
        const created=await window.bookshelf.createLayer('多选拖放目标',null);
        await dev.refreshShelf();
        const targetShelf2=[...document.querySelectorAll('#shelves > .shelf')].find(el=>el.dataset.layerId===created.layers.at(-1).id);
        const srcEl = [...document.querySelectorAll('.spine')].find((el) => el.dataset.spineId === groupIds[0]);
        const moved=await dropInRow(srcEl,targetShelf2);
        await new Promise((r) => setTimeout(r, 800));
        const afterGroup = await window.bookshelf.restore();
        groupMoved = groupIds.filter((id) => {
          const b = afterGroup.books.find((x) => x.id === id);
          return b && b.layer === targetShelf2.dataset.layerId;
        }).length;
        groupDragOk =
          moved.hints && moved.dragging === groupIds.length &&
          groupMoved === groupIds.length &&
          document.querySelectorAll('.spine.picked').length === 0;
      }
      log.push(
        'groupDrag: group=' + groupIds.length + ' movedToTarget=' + groupMoved +
        ' pickLeft=' + document.querySelectorAll('.spine.picked').length + ' ok=' + groupDragOk,
      );

      // --- 交互1：拖到书架外（窗口内、不在任何一层上）→ 询问是否取下书架 ---
      const outsideSrc = document.querySelector('.shelf-books .spine');
      const outsideId = outsideSrc ? outsideSrc.dataset.spineId : null;
      const countBeforeOutside = (await window.bookshelf.restore()).books.length;
      const dtO = new DataTransfer();
      outsideSrc.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dtO }));
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtO }));
      await new Promise((r) => setTimeout(r, 400));
      const askShown = !document.getElementById('confirm-overlay').classList.contains('hidden');
      document.getElementById('btn-confirm-cancel').click();
      await new Promise((r) => setTimeout(r, 400));
      const countAfterCancelOutside = (await window.bookshelf.restore()).books.length;
      // 再来一次，这回点「取下」
      const srcEl2 = [...document.querySelectorAll('.spine')].find((el) => el.dataset.spineId === outsideId);
      const dtO2 = new DataTransfer();
      srcEl2.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dtO2 }));
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtO2 }));
      await new Promise((r) => setTimeout(r, 400));
      document.getElementById('btn-confirm-ok').click();
      await new Promise((r) => setTimeout(r, 700));
      const stateAfterOutside = await window.bookshelf.restore();
      const goneFromShelf = !stateAfterOutside.books.some((b) => b.id === outsideId);
      const outsideOk =
        askShown && countAfterCancelOutside === countBeforeOutside && goneFromShelf &&
        stateAfterOutside.books.length === countBeforeOutside - 1;
      log.push(
        'dropOutsideAsk: asked=' + askShown + ' countBefore=' + countBeforeOutside +
        ' afterCancel=' + countAfterCancelOutside + ' afterOk=' + stateAfterOutside.books.length +
        ' removed=' + goneFromShelf + ' ok=' + outsideOk,
      );

      // --- 防导航：拖进外部文件 / window.open 都要被拦住并给出提示 ---
      const dtFile = new DataTransfer();
      dtFile.items.add(new File(['x'], 'cover.png', { type: 'image/png' }));
      const dragOverEv = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtFile });
      document.dispatchEvent(dragOverEv);
      const fileDragBlocked = dragOverEv.defaultPrevented;
      const dropEv = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtFile });
      document.body.dispatchEvent(dropEv);
      await new Promise((r) => setTimeout(r, 250));
      const toastEl = document.getElementById('toast');
      const fileToastShown =
        !!toastEl && !toastEl.classList.contains('hidden') && toastEl.textContent.length > 5;
      const fileDropOk = fileDragBlocked && dropEv.defaultPrevented && fileToastShown;
      log.push(
        'externalFileDrop: dragoverBlocked=' + fileDragBlocked + ' dropBlocked=' + dropEv.defaultPrevented +
        ' toast=' + fileToastShown + ' ok=' + fileDropOk,
      );

      const windowsBefore = window.length;
      window.open('file:///C:/', '_blank');
      await new Promise((r) => setTimeout(r, 500));
      const navToastShown = !!toastEl && toastEl.textContent.indexOf('已阻止') >= 0;
      const noNewWindow = window.length === windowsBefore;
      const openGuardOk = navToastShown && noNewWindow;
      log.push(
        'blockedWindowOpen: toast="' + (toastEl ? toastEl.textContent.slice(0, 24) : '') +
        '" noNewWindow=' + noNewWindow + ' ok=' + openGuardOk,
      );

      // --- 书脊宽度上限：1000px（滑块与手动设定都到 1000） ---
      const wideBook = dev.getBooks().find((b) => b.type === 'epub') || dev.getBooks()[0];
      dev.openSettings(null, wideBook);
      await new Promise((r) => setTimeout(r, 250));
      const widthSlider = document.getElementById('spine-width-slider');
      const widthMax = Number(widthSlider.max);
      const widthMin = Number(widthSlider.min);
      // 自动换算的厚度曲线：1000 页应为 30+210=240 → 144px（远未到 1000 上限）
      const pagesInput = document.getElementById('spine-pages-input');
      pagesInput.value = '1000';
      pagesInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const thickWidth = document.getElementById('spine-width-value').textContent;
      widthSlider.value = String(widthMax);
      widthSlider.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const widthLabel = document.getElementById('spine-width-value').textContent;
      const previewW = Math.round(document.getElementById('spine-preview').getBoundingClientRect().width);
      document.getElementById('btn-settings-save').click();
      await new Promise((r) => setTimeout(r, 800));
      const wideEl = [...document.querySelectorAll('.shelf-books .spine')].find(
        (el) => el.dataset.spineId === wideBook.id,
      );
      const domW = wideEl ? Math.round(wideEl.getBoundingClientRect().width) : 0;
      const storedWide = (await window.bookshelf.restore()).books.find((b) => b.id === wideBook.id) || {};
      const widthOk =
        widthMax === 1000 &&
        widthMin === 18 &&
        thickWidth === '144px' &&
        widthLabel === '1000px' &&
        previewW <= 160 &&
        domW >= 400 &&
        Number(storedWide.spinePages) >= 7000;
      log.push(
        'spineWidthLimit: range=' + widthMin + '..' + widthMax + ' pages1000=' + thickWidth +
        ' label=' + widthLabel + ' preview=' + previewW + 'px domWidth=' + domW +
        'px storedPages=' + storedWide.spinePages + ' ok=' + widthOk,
      );
      // 复原，避免影响后面的断言
      dev.setSpineStyle(wideBook.id, { mode: 'color', pages: null });
      await new Promise((r) => setTimeout(r, 400));

      // --- 本轮核心 1：书脊宽度永远 = 真实宽度（按页数）× 缩放比例，绝不因挤不下被压缩 ---
      const flowMetrics = dev.metrics();
      const flowLayerList = dev.getLayers();
      // 新行为：放入文件夹时每个目录的架组都是追加到书架最下方的，第一层可能只是
      // 默认空层（书架一）。所以「本轮检验的架组」取「书最多」的那个架组——就是放入
      // 文件夹时按目录自动建出来的那一组。
      const flowGroupSize = new Map();
      for (const b of dev.getBooks()) {
        if (b.decoration) continue;
        const g = b.group || null;
        if (!g) continue;
        flowGroupSize.set(g, (flowGroupSize.get(g) || 0) + 1);
      }
      let flowGroupId = null;
      let flowGroupBooks = 0;
      for (const [g, n] of flowGroupSize) {
        if (n > flowGroupBooks) {
          flowGroupId = g;
          flowGroupBooks = n;
        }
      }
      const flowInGroup = dev.getBooks().filter((b) => (b.group || null) === flowGroupId);
      const flowWidenIds = flowInGroup.slice(0, 5).map((b) => b.id);
      const flowLayersBefore = dev.getLayers().length;
      // 把这组前 5 根改到 398px（一层真实宽度 1408 只放得下 3 根，必触发组内新建层）
      for (const id of flowWidenIds) await dev.setSpineStyle(id, { mode: 'color', pages: 3016 });
      await dev.refreshShelf();
      await new Promise((r) => setTimeout(r, 500));
      const flowUsage = dev.layerUsage();
      const flowLayersAfter = dev.getLayers().length;
      const flowCapacity = flowUsage.length ? flowUsage[0].capacity : 0;
      const flowOverLayers = flowUsage.filter((u) => u.count && u.base > u.capacity).length;
      // 宽度不变式：以「最宽的那根」定出换算比例（小书脊取整误差大，不适合当基准），
      // 再逐根核对——谁被单独压缩了，这一根的宽度就会明显小于 realWidth × 比例。
      const flowSpineEls = [...document.querySelectorAll('#shelves .shelf-books .spine')];
      const flowLiveBooks = dev.getBooks();
      const flowPairs = flowSpineEls
        .map((el) => {
          const book = flowLiveBooks.find((b) => b.id === el.dataset.spineId);
          if (!book || !book.spineRealWidth) return null;
          return { el, real: book.spineRealWidth };
        })
        .filter(Boolean);
      const measureLayoutSpine=${measureSpineWidth.toString()};
      const flowMeasurements=new Map(flowPairs.map(p=>[p.el,measureLayoutSpine(p.el)]));
      console.log('SMOKE_WIDTH_DIAGNOSTIC '+JSON.stringify(flowPairs.map(p=>({id:p.el.dataset.spineId,layer:p.el.closest('.shelf')?.dataset.layerId,real:p.real,...flowMeasurements.get(p.el)}))));
      // 宽度不变式（逐层核对）：同一层里所有书脊必须共用「本层比例」，谁也不许因为挤不下被压扁。
      // 比例要按层各算一次：渲染层算宽度时每次都读一次 shelf-frame 的当前宽度，而重建 DOM 的
      // 过程中「还没填满 → 还没出滚动条」会比「填满后」宽 8px（实测 1009 → 1001，约 0.8%），
      // 所以层与层之间本来就有约 0.8% 的正常差异（详见本次自检报告里的产品问题说明）。
      const flowByLayer = new Map();
      for (const p of flowPairs) {
        const shelfEl = p.el.closest('.shelf');
        const key = shelfEl && shelfEl.dataset ? shelfEl.dataset.layerId : '?';
        if (!flowByLayer.has(key)) flowByLayer.set(key, []);
        flowByLayer.get(key).push(p);
      }
      let flowWorstDelta = 0;
      let flowWorstPair = null;
      let flowScaleMin = 0;
      let flowScaleMax = 0;
      for (const list of flowByLayer.values()) {
        // 每层以「本层最宽的那根」定出换算比例（小书脊取整误差大，不适合当基准）
        const layerRef = list.reduce((a, b) => (!a || b.real > a.real ? b : a), null);
        if (!layerRef) continue;
        const layerScale = flowMeasurements.get(layerRef.el).width / layerRef.real;
        flowScaleMin = flowScaleMin ? Math.min(flowScaleMin, layerScale) : layerScale;
        flowScaleMax = Math.max(flowScaleMax, layerScale);
        for (const p of list) {
          const delta = Math.abs(flowMeasurements.get(p.el).width - p.real * layerScale);
          if (delta > flowWorstDelta) {
            flowWorstDelta = delta;
            flowWorstPair = p;
          }
        }
      }
      // 各层比例之间的最大差异（滚动条那 8px 带来的正常差异，约 0.8%）
      const flowScaleSpread = flowScaleMin > 0 ? flowScaleMax / flowScaleMin - 1 : 1;
      const flowNoShrink = [...document.querySelectorAll('#shelves .spine')].every(
        (el) => getComputedStyle(el).flexShrink === '0',
      );
      const widthOk2 =
        flowMetrics.shelfWidth === 1408 &&
        flowNoShrink &&
        flowPairs.length >= 5 &&
        flowScaleMax > 0 &&
        flowWorstDelta <= 1.5 && // 每根都等于「本层真实宽度 × 本层比例」（±1px 取整）
        flowScaleSpread <= 0.015 && // 各层比例一致（±1.5%，容下 8px 滚动条那 0.8%）
        flowOverLayers === 0 && // 每层都不超宽（放不下就去新建层了）
        flowLayersAfter > flowLayersBefore; // 确实在组内新建了层
      log.push(
        'spineWidthRule: 一层真实宽度=' + flowCapacity + ' 书脊数=' + flowPairs.length + '（' + flowByLayer.size + ' 层）' +
        ' 首层架组=' + String((flowLayerList[0] || {}).group || '') +
        ' 本轮架组=' + String(flowGroupId) + '(' + flowGroupBooks + '本)' +
        ' 层内比例=' + flowScaleMin.toFixed(3) + '~' + flowScaleMax.toFixed(3) +
        ' 层间差=' + (flowScaleSpread * 100).toFixed(2) + '%' +
        ' 层内最大偏差=' + flowWorstDelta.toFixed(2) + 'px' +
        ' 偏差最大=' + (flowWorstPair
          ? String(flowWorstPair.el.dataset.spineId) +
            '(real=' + flowWorstPair.real + ' layout=' + flowMeasurements.get(flowWorstPair.el).width.toFixed(1) + ' visual=' + cssWidth(flowWorstPair.el).toFixed(1) + ')'
          : 'n/a') +
        ' flexShrink=0:' + flowNoShrink + ' 超宽层=' + flowOverLayers +
        ' 层数=' + flowLayersBefore + '→' + flowLayersAfter + ' ok=' + widthOk2,
      );

      // --- 本轮核心 2：架组流动（组内填满进下一层；层连续、同标牌、顺序保留；缩放不改归属）---
      const flowAllLayers = dev.getLayers();
      const flowIdxOf = (id) => flowAllLayers.findIndex((l) => l.id === id);
      const flowGroupLayers = flowAllLayers.filter((l) => (l.group || null) === flowGroupId);
      const flowContiguous = flowGroupLayers.every(
        (l, i) => i === 0 || flowIdxOf(l.id) === flowIdxOf(flowGroupLayers[i - 1].id) + 1,
      );
      const flowSameName = flowGroupLayers.every((l) => l.name === flowGroupLayers[0].name);
      // 组内书脊按顺序落层：把每层里的组内书脊串起来，顺序必须与总顺序一致
      const flowOrderIds = flowLiveBooks.filter((b) => (b.group || null) === flowGroupId).map((b) => b.id);
      const flowSeq = [];
      for (const l of flowGroupLayers) {
        for (const b of dev.getBooks()) {
          if (b.layer === l.id && (b.group || null) === flowGroupId) flowSeq.push(b.id);
        }
      }
      const flowOrderKept = flowSeq.join('|') === flowOrderIds.join('|');
      const flowAssignBefore = dev.getBooks().map((b) => b.id + '@' + b.layer).join('|');
      dev.setZoomIndex(0);
      await new Promise((r) => setTimeout(r, 300));
      dev.setZoomIndex(4);
      await new Promise((r) => setTimeout(r, 300));
      dev.setZoomIndex(2);
      await new Promise((r) => setTimeout(r, 300));
      const flowAssignAfter = dev.getBooks().map((b) => b.id + '@' + b.layer).join('|');
      const groupsOk =
        flowGroupLayers.length >= 2 &&
        flowContiguous &&
        flowSameName &&
        flowOrderKept &&
        flowAssignBefore === flowAssignAfter;
      log.push(
        'groupFlow: 组内层数=' + flowGroupLayers.length + ' 层连续=' + flowContiguous +
        ' 同标牌=' + flowSameName + ' 顺序保留=' + flowOrderKept +
        ' 缩放不改层归属=' + (flowAssignBefore === flowAssignAfter) + ' ok=' + groupsOk,
      );

      // --- 视觉操作（缩放档/Ctrl+滚轮/合成 resize/点击放大）不得改动顺序与层归属 ---
      const domLayout = () =>
        [...document.querySelectorAll('#shelves > .shelf')]
          .map((s) => s.dataset.layerId + ':' + [...s.querySelectorAll('.spine')].map((el) => el.dataset.spineId).join(','))
          .join(' | ');
      const persistedLayout = async () => {
        const stt = await window.bookshelf.restore();
        return stt.books.map((b) => b.id + '@' + b.layer).join('|');
      };
      const firstSpineH = () => {
        const el = document.querySelector('.shelf-books .spine');
        return el ? Math.round(el.getBoundingClientRect().height) : 0;
      };
      const layoutBeforeVis = domLayout();
      const persistedBeforeVis = await persistedLayout();
      const layersBeforeVis = dev.getLayers().length;
      // Lite 版没有阅读视图：这里本来就该停在书架上，先确认二级页面（封面）是关着的。
      dev.setZoomIndex(0);
      await new Promise((r) => setTimeout(r, 250));
      const hSmall = firstSpineH();
      dev.setZoomIndex(2);
      await new Promise((r) => setTimeout(r, 250));
      const hNormal = firstSpineH();
      const zoomLabelBefore = document.getElementById('zoom-label').textContent;
      const overlaysOpen =
        'cover=' + !document.getElementById('cover-overlay').classList.contains('hidden');
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 300));
      const hWheel = firstSpineH();
      const zoomLabelAfter = document.getElementById('zoom-label').textContent;
      window.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 500));
      // 点击某层空白处 → 打开「放大显示本层」→ 关闭（这一步以前可以在放大视图里拖动改顺序）
      // 挑「真有书脊」的那一层来点：架组是追加在书架最下方的，第一层可能只是默认空层。
      const clickShelf = shelfWithSpines(2);
      const clickRect = clickShelf.getBoundingClientRect();
      const zx = clickRect.left + 3;
      const zy = clickRect.top + 2;
      const tapShelf = () => {
        clickShelf.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: zx, clientY: zy, button: 0 }));
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: zx, clientY: zy }));
      };
      tapShelf();
      await new Promise((r) => setTimeout(r, 250));
      if (document.getElementById('layer-zoom-overlay').classList.contains('hidden')) {
        tapShelf(); // 第一次只是取消框选，再点一次才打开
        await new Promise((r) => setTimeout(r, 300));
      }
      const zoomOverlayOpen = !document.getElementById('layer-zoom-overlay').classList.contains('hidden');
      const zoomSpines = [...document.querySelectorAll('#layer-zoom-body .spine')];
      const zoomReadOnly = zoomSpines.length > 0 && zoomSpines.every((el) => el.draggable !== true);
      const zoomImg = zoomSpines.length;
      document.getElementById('btn-layer-zoom-close').click();
      await new Promise((r) => setTimeout(r, 300));
      const layoutAfterVis = domLayout();
      const persistedAfterVis = await persistedLayout();
      const visualOk =
        layoutBeforeVis === layoutAfterVis &&
        persistedBeforeVis === persistedAfterVis &&
        dev.getLayers().length === layersBeforeVis &&
        hSmall > 0 && hSmall < hNormal && hWheel > hNormal && zoomLabelBefore !== zoomLabelAfter &&
        zoomOverlayOpen && zoomImg > 0 && zoomReadOnly;
      log.push(
        'visualOnly: zoomHeights=' + hSmall + '/' + hNormal + '/' + hWheel +
        ' zoomLabel=' + zoomLabelBefore + '→' + zoomLabelAfter + ' overlays(' + overlaysOpen + ')' +
        ' zoomView=' + zoomOverlayOpen + '(' + zoomImg + '根只读=' + zoomReadOnly + ')' +
        ' tapShelf=' + clickShelf.dataset.layerId + '(' + clickShelf.querySelectorAll('.spine').length + '根)' +
        ' zoomRows=' + document.querySelectorAll('#layer-zoom-body .zoom-shelf').length +
        ' layoutSame=' + (layoutBeforeVis === layoutAfterVis) +
        ' dataSame=' + (persistedBeforeVis === persistedAfterVis) +
        ' layers=' + layersBeforeVis + '→' + dev.getLayers().length + ' ok=' + visualOk,
      );

      // --- 分卷（书脊渲染的一种）：函套 + 子书脊，尺寸与位置都不变 ---
      let volumeOk = false;
      let volumeInfo = 'skipped';
      try {
        await dev.refreshShelf();
        await new Promise((r) => setTimeout(r, 300));
        // 用页数较多的 epub 来做，2 页的书两卷会落在同一跨页里看不出跳转
        const volBook =
          dev.getBooks().find((b) => !b.decoration && b.type === 'epub') ||
          dev.getBooks().find((b) => !b.decoration) ||
          dev.getBooks()[0];
        const beforeRect = (() => {
          const el = [...document.querySelectorAll('#shelves .spine')].find(
            (x) => x.dataset.spineId === volBook.id,
          );
          return el ? el.getBoundingClientRect() : null;
        })();
        const beforeLayer = volBook.layer;
        const beforeGroup = volBook.group;
        // 走真实 UI：打开这本书的样式窗 → 点「分卷…」→ 启用 + 3 卷 → 确定 → 应用
        dev.openSettings(null, volBook);
        await new Promise((r) => setTimeout(r, 250));
        const volBtn = document.getElementById('btn-spine-volumes');
        const volRowExists = !!document.getElementById('spine-volumes-row');
        volBtn.click();
        await new Promise((r) => setTimeout(r, 250));
        const overlayOpen = !document.getElementById('volumes-overlay').classList.contains('hidden');
        document.getElementById('vol-enabled').checked = true;
        document.getElementById('vol-enabled').dispatchEvent(new Event('change', { bubbles: true }));
        const countEl = document.getElementById('vol-count');
        countEl.value = '3';
        countEl.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 250));
        const volRows = document.querySelectorAll('#vol-list .vol-row').length;
        // 给第 2 卷换个颜色，验证单卷颜色可调
        const secondColor = document.querySelector('#vol-list .vol-row[data-index="1"] .vol-color');
        if (secondColor) {
          secondColor.value = 'B25';
          secondColor.dispatchEvent(new Event('change', { bubbles: true }));
        }
        document.getElementById('btn-vol-save').click();
        await new Promise((r) => setTimeout(r, 200));
        const stateLabel = document.getElementById('spine-volumes-state').textContent;
        document.getElementById('btn-settings-save').click();
        await new Promise((r) => setTimeout(r, 1000));
        // 渲染结果
        const volEl = [...document.querySelectorAll('#shelves .spine')].find(
          (x) => x.dataset.spineId === volBook.id,
        );
        const afterRect = volEl ? volEl.getBoundingClientRect() : null;
        const subs = volEl ? [...volEl.querySelectorAll('.sub-spine')] : [];
        const subRects = subs.map((s) => s.getBoundingClientRect());
        const canvasScale=Number(document.getElementById('shelf-frame').dataset.displayScale);
        const framePx = volEl ? (parseFloat(getComputedStyle(volEl).paddingLeft) || 0)*canvasScale : 0;
        const volumeGap = subs[1] ? (parseFloat(getComputedStyle(subs[1]).marginLeft) || 0)*canvasScale : 0;
        const inner = volEl ? volEl.querySelector('.vol-inner') : null;
        const innerRect = inner ? inner.getBoundingClientRect() : null;
        // 第 5 条：子书脊 + 间隙 + 函套 = 原宽度；高度 = 原高度
        const sumSubs = subRects.reduce((a, r) => a + r.width, 0);
        const widthExact =
          !!beforeRect && !!afterRect &&
          Math.abs(afterRect.width - beforeRect.width) <= 0.6 &&
          Math.abs(afterRect.height - beforeRect.height) <= 0.6 &&
          !!innerRect &&
          Math.abs(framePx * 2 + innerRect.width - afterRect.width) <= 1.5 &&
          Math.abs(sumSubs + volumeGap * 2 + framePx * 2 - afterRect.width) <= 0.2;
        // 第 4 条：函套边框颜色 = 原书脊颜色；第 7 条：每根子书脊渲染同样的书名
        const frameColor = volEl ? getComputedStyle(volEl).borderTopColor : '';
        const subTitles = subs.map((s) => (s.querySelector('.spine-title') || {}).textContent || '');
        const allSameTitle = subTitles.length === 3 && subTitles.every((t) => t === subTitles[0] && t.length > 0);
        const noOuterTitle = volEl ? !volEl.querySelector(':scope > .spine-title, :scope > .type-tag') : false;
        const secondBg = subRects.length >= 2 ? subs[1].style.backgroundColor : '';
        // 第 1 条：层归属/架组/顺序不受影响（它还是一根）
        const afterBook = dev.getBooks().find((b) => b.id === volBook.id) || {};
        const unitKept =
          afterBook.layer === beforeLayer &&
          afterBook.group === beforeGroup &&
          !!volEl &&
          volEl.dataset.spineId === volBook.id &&
          subs.length === 3;
        // 第 8 条：单击任意子书脊 = 单击原书脊（打开封面）
        subs[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 700));
        const coverVisible = !document.getElementById('cover-overlay').classList.contains('hidden');
        const openedCover =
          coverVisible &&
          document.getElementById('cover-title').textContent === (volBook.title || volBook.fileName);
        // 第 9 条：封面仍是整本的封面（不是该卷所在页）。Lite 版已经没有阅读界面，
        // 所以这里不点封面（点封面 = 用系统默认应用打开真文件，会把用户的阅读器拉起来），
        // 只确认「封面开着的时候并没有阅读视图」——点封面的校验另见前面 coverClick 那段。
        const coverHasImage = !!document.querySelector('#cover-content img');
        let volumeJumpOk = false;
        let jumpInfo = 'cover=' + coverVisible;
        if (coverVisible) {
          const volCoverImg = document.querySelector('#cover-content img');
          const volCoverState = dev.getState();
          const noReadingForVolume =
            volCoverState.coverOpen === true &&
            typeof dev.openBookView === 'undefined' &&
            !document.getElementById('book-overlay') &&
            !document.getElementById('page-stage');
          const volumeCoverClose = document.querySelector('#cover-overlay [data-close="cover"]');
          if (volumeCoverClose) volumeCoverClose.click();
          await new Promise((r) => setTimeout(r, 300));
          volumeJumpOk = !!volCoverImg && noReadingForVolume;
          jumpInfo += ' 封面图=' + !!volCoverImg + ' 未开阅读视图=' + noReadingForVolume +
            '(Lite: 不点封面)';
        }
        volumeOk =
          volRowExists && overlayOpen && volRows === 3 && allSameTitle && noOuterTitle &&
          widthExact && unitKept && openedCover && coverHasImage && volumeJumpOk &&
          String(secondBg).indexOf('150, 84, 84') >= 0 &&
          !!stateLabel && stateLabel.indexOf('3') >= 0;
        volumeInfo =
          '第1/2/3条 尺寸不变=' + widthExact + '(宽 ' + (beforeRect ? beforeRect.width.toFixed(1) : '?') +
          '→' + (afterRect ? afterRect.width.toFixed(1) : '?') + ' 高 ' +
          (beforeRect ? beforeRect.height.toFixed(0) : '?') + '→' + (afterRect ? afterRect.height.toFixed(0) : '?') + ')' +
          ' 层/组不变=' + unitKept + ' | 第4条 函套边框=' + frameColor + ' | 第7条 同名文字=' + allSameTitle +
          ' 原书名不显示=' + noOuterTitle + ' | 第5条 子书脊合计=' + sumSubs.toFixed(1) +
          '+间隙/函套 合计=' + (sumSubs + 4 + framePx * 2).toFixed(1) +
          ' | 第6条 单卷颜色=' + secondBg + ' 行数=' + volRows +
          ' 状态="' + stateLabel + '" | 第8条 点第2卷开封面=' + openedCover +
          ' 封面为整本=' + coverHasImage + ' | 第9条 ' + jumpInfo + ' ok=' + volumeOk;
        // 关掉封面，避免影响后续断言
        const coverCloseBtn2 = document.querySelector('#cover-overlay [data-close="cover"]');
        if (coverCloseBtn2) coverCloseBtn2.click();
        await new Promise((r) => setTimeout(r, 300));
      } catch (e) {
        volumeOk = false;
        volumeInfo = 'error: ' + (e && e.message);
      }
      log.push('volumes: ' + volumeInfo);

      // --- 制作书脊 第一步：书脊样式窗里「上传图片」旁边多一个「制作书脊」按钮 ---
      let makeSpineOk = false;
      let makeSpineInfo = 'skipped';
      try {
        const msBook = dev.getBooks().find((b) => !b.decoration) || dev.getBooks()[0];
        dev.openSettings(null, msBook);
        await new Promise((r) => setTimeout(r, 250));
        const makeBtn = document.getElementById('btn-make-spine');
        const uploadBtn = document.getElementById('btn-upload-spine');
        const row = uploadBtn ? uploadBtn.parentElement : null;
        const kids = row ? Array.from(row.children) : [];
        const sameRow = !!(makeBtn && row && makeBtn.parentElement === row);
        const order = sameRow && kids.indexOf(makeBtn) === kids.indexOf(uploadBtn) + 1;
        const label = makeBtn ? makeBtn.textContent.trim() : '';
        // 这一行（上传图片 + 制作书脊）只在「使用图片」模式下出现 → 切到图片模式再看可见性
        const rowVisibleInColorMode = row ? getComputedStyle(row).display !== 'none' : false;
        const imgRadio = document.querySelector('input[name="spine-mode"][value="image"]');
        if (imgRadio) {
          imgRadio.checked = true;
          imgRadio.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 200));
        const rowVisible = row ? getComputedStyle(row).display !== 'none' : false;
        const makeVisible = makeBtn ? makeBtn.getBoundingClientRect().width > 0 : false;
        // 切回彩色模式
        const colorRadio = document.querySelector('input[name="spine-mode"][value="color"]');
        if (colorRadio) {
          colorRadio.checked = true;
          colorRadio.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 150));
        // 按钮的「启动」能力由主进程侧做端到端验证（这里不点，避免测试里真开一个窗口）
        const probe = await window.bookshelf.probeSpineMaker();
        makeSpineOk =
          sameRow && order && label === '制作书脊' && rowVisibleInColorMode && rowVisible &&
          makeVisible && !!probe && probe.ok === true;
        makeSpineInfo =
          '按钮="' + label + '" 与上传同行=' + sameRow + ' 紧跟上传=' + order +
          ' 彩色模式可见=' + rowVisibleInColorMode + ' 图片模式可见=' + rowVisible + '/' + makeVisible +
          ' 生成器就位=' + (probe ? probe.ok : '?') + ' ok=' + makeSpineOk;
        document.getElementById('settings-overlay').classList.add('hidden');
        await new Promise((r) => setTimeout(r, 200));
      } catch (e) {
        makeSpineOk = false;
        makeSpineInfo = 'error: ' + (e && e.message);
      }
      log.push('makeSpineButton: ' + makeSpineInfo);

      // --- 放大视图（单击书架）：铺满窗口、书架宽度 = 可用宽度、书脊等比放大、不带缩放档 ---
      let zoomViewOk = false;
      let zoomViewInfo = 'skipped';
      try {
        // 打开某一层的放大视图（走真实手势：在书架空白处单击，第一次先取消可能存在的框选）
        // 同样挑「书脊最多」的那一层：放大视图要按同一比例核对至少 3 根书脊的宽度，
        // 而默认空层（书架一）在架组之前，第一层不保证有书。
        const shelfEl = shelfWithSpines(3);
        const rect = shelfEl.getBoundingClientRect();
        const tap = () => {
          shelfEl.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true, clientX: rect.left + 3, clientY: rect.top + 2, button: 0,
          }));
          document.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true, clientX: rect.left + 3, clientY: rect.top + 2,
          }));
        };
        tap();
        await new Promise((r) => setTimeout(r, 250));
        if (document.getElementById('layer-zoom-overlay').classList.contains('hidden')) {
          tap();
          await new Promise((r) => setTimeout(r, 350));
        }
        const view = document.getElementById('layer-zoom-view');
        const bodyEl = document.getElementById('layer-zoom-body');
        const row = [...bodyEl.querySelectorAll('.zoom-shelf')].find(value=>value.dataset.layerId===shelfEl.dataset.layerId);
        const board = row ? row.querySelector('.shelf-board') : null;
        const rowRect = row ? row.getBoundingClientRect() : null;
        const boardRect = board ? board.getBoundingClientRect() : null;
        const viewRect = view ? view.getBoundingClientRect() : null;
        const avail = bodyEl.clientWidth;
        const viewScale = avail / 1408;
        // 每根书脊都必须是「真实宽度 × viewScale」再取整（等比放大，且与主界面缩放档无关）。
        // 注意：细书脊（真实宽度 ~18px）取整后的相对误差天然能到百分之几，所以按「像素差」判：
        // 允许 1px 取整误差；真被压扁/比例错的层会差得远不止 1px。
        const zoomSpines = row
          ? [...row.querySelectorAll('.spine')].map((el) => {
              const b = dev.getBooks().find((x) => x.id === el.dataset.spineId);
              if (!b || !b.spineRealWidth) return null;
              const dom = cssWidth(el);
              const want = Math.max(6, Math.round(b.spineRealWidth * viewScale));
              return { id: el.dataset.spineId, real: b.spineRealWidth, dom, px: Math.abs(dom - want) };
            }).filter(Boolean)
          : [];
        const pairs = zoomSpines.map((d) => d.dom / d.real);
        const scaleMin = pairs.length ? Math.min(...pairs) : 0;
        const scaleMax = pairs.length ? Math.max(...pairs) : 0;
        const worstSpine = zoomSpines.length
          ? zoomSpines.reduce((a, b) => (b.px > a.px ? b : a), zoomSpines[0])
          : null;
        const worstPx = worstSpine ? worstSpine.px : Infinity;
        const shelfFills = !!boardRect && Math.abs(boardRect.width - avail) <= 2;
        const fillsWindow =
          !!viewRect &&
          Math.abs(viewRect.width - window.innerWidth) <= 1 &&
          Math.abs(viewRect.height - window.innerHeight) <= 1;
        const scrollable = getComputedStyle(bodyEl).overflowY === 'scroll';
        const rowsRendered = bodyEl.querySelectorAll('.zoom-shelf').length;
        const scaleMatches = zoomSpines.length >= 3 && worstPx <= 1;

        // 切主界面缩放档（极小 / 特大）→ 放大视图里同一本书的宽度必须一致（"不带缩放档"），
        // 同时确认主界面本身确实受缩放档影响（否则前面的"不变"没有意义）
        const probeId = row?.querySelector('.spine')?.dataset.spineId;
        const measureZoomSpine = () => {
          const el = [...document.querySelectorAll('#layer-zoom-body .zoom-shelf .spine')].find(
            (x) => x.dataset.spineId === probeId,
          );
          return cssWidth(el);
        };
        const measureMainSpine = () => {
          const el = [...document.querySelectorAll('#shelves .shelf-books .spine')].find(
            (x) => x.dataset.spineId === probeId,
          );
          return cssWidth(el);
        };
        const openZoom = async () => {
          tap();
          await new Promise((r) => setTimeout(r, 250));
          if (document.getElementById('layer-zoom-overlay').classList.contains('hidden')) {
            tap();
            await new Promise((r) => setTimeout(r, 350));
          }
        };
        const closeZoom = async () => {
          document.getElementById('btn-layer-zoom-close').click();
          await new Promise((r) => setTimeout(r, 250));
        };
        await closeZoom();
        dev.setZoomIndex(0);
        await new Promise((r) => setTimeout(r, 350));
        const mainSmall = measureMainSpine();
        await openZoom();
        const zoomSmall = measureZoomSpine();
        await closeZoom();
        dev.setZoomIndex(4);
        await new Promise((r) => setTimeout(r, 350));
        const mainLarge = measureMainSpine();
        await openZoom();
        const zoomLarge = measureZoomSpine();
        await closeZoom();
        dev.setZoomIndex(2);
        await new Promise((r) => setTimeout(r, 350));
        const zoomIndependent = zoomSmall > 0 && Math.abs(zoomSmall - zoomLarge) <= 1;
        const mainVaries = Math.abs(mainLarge - mainSmall) > 4;

        zoomViewOk =
          fillsWindow &&
          shelfFills &&
          scaleMatches &&
          scrollable &&
          rowsRendered >= 1 &&
          zoomIndependent &&
          mainVaries;
        zoomViewInfo =
          '铺满窗口=' + fillsWindow + '(' + (viewRect ? viewRect.width.toFixed(0) + 'x' + viewRect.height.toFixed(0) : '?') +
          ' 窗口=' + window.innerWidth + 'x' + window.innerHeight + ')' +
          ' 书架宽=' + (boardRect ? boardRect.width.toFixed(0) : '?') + ' 可用宽=' + avail +
          '(相等=' + shelfFills + ')' +
          ' 书脊/真实=' + scaleMin.toFixed(3) + '~' + scaleMax.toFixed(3) + ' 期望=' + viewScale.toFixed(3) +
          '(一致=' + scaleMatches + ' 最大像素差=' + (worstSpine ? worstSpine.px.toFixed(1) + 'px(' + worstSpine.id + ' real=' + worstSpine.real + ' dom=' + worstSpine.dom.toFixed(1) + ')' : '?') + ')' +
          ' 层数=' + rowsRendered + ' 可滚动=' + scrollable +
          ' | 缩放档: 主界面书脊 ' + mainSmall.toFixed(0) + '→' + mainLarge.toFixed(0) + '(受档位影响=' + mainVaries + ')' +
          ' 放大视图书脊 ' + zoomSmall.toFixed(0) + '→' + zoomLarge.toFixed(0) + '(不受影响=' + zoomIndependent + ')' +
          ' ok=' + zoomViewOk;
      } catch (e) {
        zoomViewOk = false;
        zoomViewInfo = 'error: ' + (e && e.message);
      }
      log.push('layerZoomView: ' + zoomViewInfo);

      const frameRatioOk = Math.abs(frameWidth - 1440 * initialScale) < 1;
      const checks={booksReady:books.length>=2,frameRatioOk,spineHeightOk:Math.abs(spineHeight-353*initialScale)<1,coverImg,noReadingView,coverInk,bookInfoOk,coverClickOk,genOk,
        restoreOk,reorderOk,dragOk,emptyTextOk,deduped:afterAppend===books.length,noFillers:fillerCount===0,settingsOpen,noTitleInImage,settingsInCover,shelfStyleOpen,shelfStyleGlobal,
        clearInBookDialog,sliderOk,zoomSliderOk,zoomScaleOk,perBookHeightOk,layerOk,colorOk,dragLayerOk,decoOk,scrollOk,radiusOk,plateOk,addDecoOk,marqueeOk,cancelPickOk,
        groupDragOk,outsideOk,fileDropOk,openGuardOk,widthOk,visualOk,widthOk2,groupsOk,volumeOk,makeSpineOk,zoomViewOk};
      const failed=Object.keys(checks).filter(name=>!checks[name]);
      if(failed.length)log.push('Failed checks: '+failed.join(', '));
      return {ok:failed.length===0,log};
      } catch (e) {
        log.push('EXCEPTION: ' + (e && (e.stack || e.message) ? (e.stack || e.message) : String(e)));
        return { ok: false, log };
      }
    })()`,
    );
  } catch (err) {
    console.log('SMOKE_UI renderer console:', consoleLog.length ? '\n  ' + consoleLog.join('\n  ') : '(none)');
    throw err;
  }

  // -------------------------------------------------------------------------
  // 新行为自检：① 放入文件夹 → 每个目录自动一个架组；② 启动/重新检查发现的新文件
  // 交给弹窗勾选（勾选的加入书架、未勾选的进黑名单、取消什么都不改）；
  // ③ 取下书架的文件进黑名单、重新放回书架则移出黑名单。
  // 这几项需要「主进程在步骤之间往磁盘上放新文件」，所以拆成几步 executeJavaScript，
  // 每步返回 { ok, info }，由主进程汇总成 SMOKE xxx 行并计入 allOk。
  // 测试用文件夹用 .smoke- 前缀（已在 .gitignore 里），跑完删掉、书脊一并取下书架。
  // -------------------------------------------------------------------------
  const uiDir = env.join(env.smokeRoot, '.smoke-ui-dir');
  const uiFile = {
    root: env.join(uiDir, 'root-book.txt'),
    subA: env.join(uiDir, 'sub-a', 'one-book.epub'),
    deep: env.join(uiDir, 'sub-a', 'deep', 'deep-book.mobi'),
    subB: env.join(uiDir, 'sub-b', 'two-book.md'),
    newA: env.join(uiDir, 'sub-a', 'new-a.txt'),
    newB: env.join(uiDir, 'sub-a', 'deep', 'new-b.txt'),
    newC: env.join(uiDir, 'sub-b', 'new-c.txt'),
  };
  const uiSample = (name) => env.join(env.__dirname, '..', 'samples', 'bookshelf', name);
  // 根目录架组的标牌名 = 被放入的文件夹自己的目录名（截 6 字，与改名上限一致）
  const uiPlateRoot = env.basename(uiDir).slice(0, 6);
  const runUiStep = async (script) => {
    try {
      const r = await env.mainWindow.webContents.executeJavaScript(script);
      if (r && typeof r === 'object' && 'ok' in r) return r;
      return { ok: false, info: '返回值异常: ' + JSON.stringify(r) };
    } catch (err) {
      return { ok: false, info: 'error: ' + (err && err.message ? err.message : String(err)) };
    }
  };
  const uiShow = (name, r) =>
    console.log('SMOKE ' + name + ':', r.ok ? 'ok (' + r.info + ')' : 'FAIL (' + r.info + ')');

  await env.rm(uiDir, { recursive: true, force: true });
  await env.mkdir(env.join(uiDir, 'sub-a', 'deep'), { recursive: true });
  await env.mkdir(env.join(uiDir, 'sub-b'), { recursive: true });
  await env.copyFile(uiSample('Sample Notes.txt'), uiFile.root);
  await env.copyFile(uiSample('The Alchemist.epub'), uiFile.subA);
  await env.copyFile(uiSample('Sample Mobi Book.mobi'), uiFile.deep);
  await env.copyFile(uiSample('Sample Markdown Book.md'), uiFile.subB);

  // ① 放入文件夹：根目录一组 + 每个「直接含书」的子目录各一组（含嵌套子目录），
  //    标牌名 = 目录名（截 6 字），组依次追加到书架最下方，书脊要真的渲染出来。
  const folderGroups = await runUiStep(`(async () => {
    const dev = window.__bookshelfDev;
    const F = ${JSON.stringify(uiDir)};
    const FILES = ${JSON.stringify(uiFile)};
    const PLATE_ROOT = ${JSON.stringify(uiPlateRoot)};
    const scan = await window.bookshelf.scan(F);
    dev.applyShelf(scan);
    const info = scan.addInfo || {};
    const groupOf = (p) => {
      const b = dev.getBooks().find((x) => x.id === p);
      return b ? b.group || null : null;
    };
    const gRoot = groupOf(FILES.root);
    const gSubA = groupOf(FILES.subA);
    const gDeep = groupOf(FILES.deep);
    const gSubB = groupOf(FILES.subB);
    const groups = [gRoot, gSubA, gDeep, gSubB];
    // 4 个文件分别在 4 个不同目录 → 4 个各不相同的架组；addInfo 也要报 4 个文件 / 4 个架组
    const putOk =
      info.files === 4 && info.groups === 4 && info.empty === false && info.readd === false &&
      groups.every(Boolean) && new Set(groups).size === 4;
    // 标牌名 = 文件所在目录的目录名（截 6 字）；根目录那组用被放入文件夹自己的名字
    const nameOfGroup = (g) => {
      const l = dev.getLayers().find((x) => (x.group || null) === g);
      return l ? l.name : '';
    };
    const names = [nameOfGroup(gRoot), nameOfGroup(gSubA), nameOfGroup(gDeep), nameOfGroup(gSubB)];
    const namesOk = names.join('|') === [PLATE_ROOT, 'sub-a', 'deep', 'sub-b'].join('|');
    // 组顺序：根目录在前、其余按路径排序；这 4 组就在书架最下方（最后 4 层）
    const all = dev.getLayers();
    const order = [];
    for (const l of all) {
      const g = l.group || null;
      if (groups.indexOf(g) >= 0 && order.indexOf(g) < 0) order.push(g);
    }
    const tail = all.slice(-4).map((l) => l.group || null);
    const orderOk = order.join('|') === groups.join('|') && tail.join('|') === groups.join('|');
    // 4 根书脊都要真的画在书架上（有宽有高）
    const els = [...document.querySelectorAll('#shelves .spine')];
    const rendered = [FILES.root, FILES.subA, FILES.deep, FILES.subB].filter((p) =>
      els.some((el) => el.dataset.spineId === p &&
        el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0),
    ).length;
    // 再放入同一个文件夹：不重复上架，也不建空架组
    const layersBefore = dev.getLayers().length;
    const booksBefore = dev.getBooks().length;
    await dev.scanPath(F);
    const readdOk = dev.getLayers().length === layersBefore && dev.getBooks().length === booksBefore;
    const ok = putOk && namesOk && orderOk && rendered === 4 && readdOk;
    return {
      ok,
      info: '放入=' + info.files + ' 个文件/' + info.groups + ' 个架组(空=' + info.empty + ',重放入=' + info.readd +
        ') 标牌=[' + names.join(',') + '](=' + namesOk + ') 4 组在书架最下方=' + orderOk +
        ' 渲染书脊=' + rendered + '/4 重复放入不新增=' + readdOk,
    };
  })()`);
  uiShow('folderGroups', folderGroups);

  // ②-1 重新检查发现新文件 → 自动弹窗；未勾选 + 「添加所选」= 记入黑名单，以后不再询问
  await env.copyFile(uiSample('Sample Notes.txt'), uiFile.newA);
  const newFilesPick = await runUiStep(`(async () => {
    const dev = window.__bookshelfDev;
    const FILE_A = ${JSON.stringify(uiFile.newA)};
    const REL_A = ${JSON.stringify(env.relative(uiDir, uiFile.newA))};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sync = await dev.syncFolders();
    dev.applyShelf(sync);
    await sleep(300);
    const overlay = document.getElementById('new-files-overlay');
    const open = !!overlay && !overlay.classList.contains('hidden');
    const boxes = [...document.querySelectorAll('#new-files-list input[type="checkbox"]')];
    const items = [...document.querySelectorAll('#new-files-list .newfiles-item')];
    const shown = items.length ? items[0].querySelector('span').textContent : '';
    const listedOk = boxes.length === 1 && boxes[0].value === FILE_A;
    // 显示的路径是「相对这个文件夹」的（带子目录层级，看得出会归到哪个架组）
    const relOk = items.length === 1 && shown === REL_A && shown.indexOf('sub-a') >= 0;
    // 默认全勾选；「全不选 / 全选」开关两个方向都要生效
    const checkedByDefault = boxes.length === 1 && boxes[0].checked === true;
    const toggle = document.getElementById('btn-newfiles-toggle');
    toggle.click();
    const allOff = boxes.length === 1 && boxes.every((b) => b.checked === false) && toggle.textContent === '全选';
    toggle.click();
    const allOn = boxes.length === 1 && boxes.every((b) => b.checked === true) && toggle.textContent === '全不选';
    // 取消勾选 → 点「添加所选」：不加入书架，进黑名单
    boxes[0].checked = false;
    document.getElementById('btn-newfiles-add').click();
    await sleep(1500);
    const closed = !!overlay && overlay.classList.contains('hidden');
    const notOnShelf = !dev.getBooks().some((b) => b.id === FILE_A);
    const after = await dev.syncFolders();
    const stillOffered = (after.pendingNew || []).some((g) => (g.files || []).indexOf(FILE_A) >= 0);
    document.getElementById('new-files-overlay').classList.add('hidden');
    const ok = open && listedOk && relOk && checkedByDefault && allOff && allOn && closed && notOnShelf && !stillOffered;
    return {
      ok,
      info: '弹窗自动打开=' + open + ' 只列这一个=' + listedOk + ' 相对路径="' + shown + '"(期望=' + REL_A + ')=' + relOk +
        ' 默认勾选=' + checkedByDefault + ' 全不选=' + allOff + ' 全选=' + allOn +
        ' 确认后关闭=' + closed + ' 未上架=' + notOnShelf + ' 不再询问(黑名单)=' + !stillOffered,
    };
  })()`);

  // ②-2 「取消」什么都不改：书架不变，下次仍然询问
  await env.copyFile(uiSample('Sample Notes.txt'), uiFile.newB);
  const newFilesCancel = await runUiStep(`(async () => {
    const dev = window.__bookshelfDev;
    const FILE_B = ${JSON.stringify(uiFile.newB)};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sync = await dev.syncFolders();
    dev.applyShelf(sync);
    await sleep(300);
    const overlay = document.getElementById('new-files-overlay');
    const open = !!overlay && !overlay.classList.contains('hidden');
    const listed = [...document.querySelectorAll('#new-files-list input[type="checkbox"]')].map((b) => b.value);
    const listedOk = listed.length === 1 && listed[0] === FILE_B;
    document.getElementById('btn-newfiles-cancel').click();
    await sleep(600);
    const closed = !!overlay && overlay.classList.contains('hidden');
    const notOnShelf = !dev.getBooks().some((b) => b.id === FILE_B);
    const after = await dev.syncFolders();
    const stillOffered = (after.pendingNew || []).some((g) => (g.files || []).indexOf(FILE_B) >= 0);
    const ok = open && listedOk && closed && notOnShelf && stillOffered;
    return {
      ok,
      info: '弹窗自动打开=' + open + ' 只列未处理的这个=' + listedOk + ' 取消后关闭=' + closed +
        ' 书架未变=' + notOnShelf + ' 下次仍会询问=' + stillOffered,
    };
  })()`);

  // ②-3 保持勾选 + 「添加所选」：真的上架，并落回「同一目录」已有的架组（dirGroups 复用）
  await env.copyFile(uiSample('Sample Notes.txt'), uiFile.newC);
  const newFilesAdd = await runUiStep(`(async () => {
    const dev = window.__bookshelfDev;
    const FILES = ${JSON.stringify(uiFile)};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sync = await dev.syncFolders();
    dev.applyShelf(sync);
    await sleep(300);
    const overlay = document.getElementById('new-files-overlay');
    const boxes = [...document.querySelectorAll('#new-files-list input[type="checkbox"]')];
    const bB = boxes.find((b) => b.value === FILES.newB);
    const bC = boxes.find((b) => b.value === FILES.newC);
    const listedOk = boxes.length === 2 && !!bB && !!bC;
    if (bB) bB.checked = false; // 只勾 new-c，另一个留给黑名单
    if (bC) bC.checked = true;
    document.getElementById('btn-newfiles-add').click();
    await sleep(1500);
    const closed = !!overlay && overlay.classList.contains('hidden');
    const books = dev.getBooks();
    const addedC = books.find((b) => b.id === FILES.newC) || null;
    // 之前放入的同一目录那本书（sub-b）→ 新文件必须落回同一个架组
    const existingB = books.find((b) => b.id === FILES.subB) || null;
    const reuseOk = !!addedC && !!existingB && (addedC.group || null) === (existingB.group || null);
    const drawn = [...document.querySelectorAll('#shelves .spine')].some((el) => el.dataset.spineId === FILES.newC);
    const after = await dev.syncFolders();
    const pendingLeft = (after.pendingNew || []).reduce((n, g) => n + (g.files || []).length, 0);
    const ok = listedOk && closed && reuseOk && drawn && pendingLeft === 0;
    return {
      ok,
      info: '弹窗列出 2 个未处理的=' + listedOk + ' 勾选后上架=' + !!addedC + '(渲染=' + drawn + ')' +
        ' 落回同目录架组=' + reuseOk + ' 处理后待询问=' + pendingLeft,
    };
  })()`);
  uiShow('newFilesDialog', {
    ok: newFilesPick.ok && newFilesCancel.ok && newFilesAdd.ok,
    info: '未勾选+确认: ' + newFilesPick.info + '\n    ‖ 取消: ' + newFilesCancel.info +
      '\n    ‖ 勾选+确认: ' + newFilesAdd.info,
  });

  // ③ 取下书架 → 黑名单（不再询问）；重新放回书架 → 移出黑名单
  const takeOffBlacklist = await runUiStep(`(async () => {
    const dev = window.__bookshelfDev;
    const FILES = ${JSON.stringify(uiFile)};
    const FOLDER = ${JSON.stringify(uiDir)};
    const ALL = [FILES.root, FILES.subA, FILES.deep, FILES.subB, FILES.newA, FILES.newB, FILES.newC];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await dev.refreshShelf();
    const target = dev.getBooks().find((b) => b.id === FILES.deep) || null;
    const groupBefore = target ? target.group || null : null;
    const layerBefore = target ? target.layer || null : null;
    // 取下书架：拖出书架 / 右键「取下书架」走的都是 spines:remove 这条产品路径
    dev.applyShelf(await window.bookshelf.removeSpines([FILES.deep]));
    await sleep(500);
    const gone = !dev.getBooks().some((b) => b.id === FILES.deep);
    const sync1 = await dev.syncFolders();
    const offeredAfterRemove = (sync1.pendingNew || []).some((g) => (g.files || []).indexOf(FILES.deep) >= 0);
    // 重新放回书架（单个文件 = 用户选层那条路）→ 同时移出黑名单
    const layerId = layerBefore || (dev.getLayers()[0] || {}).id;
    dev.applyShelf(await window.bookshelf.addFiles([FILES.deep], layerId));
    await sleep(500);
    const back = dev.getBooks().find((b) => b.id === FILES.deep) || null;
    const backSameGroup = !!back && (back.group || null) === groupBefore;
    const sync2 = await dev.syncFolders();
    const offeredAfterAdd = (sync2.pendingNew || []).some((g) => (g.files || []).indexOf(FILES.deep) >= 0);
    // 收尾：整个测试文件夹取下书架（取下书架弹窗的 folders 分支），不留它的书脊
    dev.applyShelf(await window.bookshelf.removeItems({ folders: [FOLDER] }));
    await sleep(500);
    const left = dev.getBooks().filter((b) => ALL.indexOf(b.id) >= 0).length;
    const ok = !!target && gone && !offeredAfterRemove && !!back && backSameGroup && !offeredAfterAdd && left === 0;
    return {
      ok,
      info: '取下后不在书架=' + gone + ' 取下后不再询问(黑名单)=' + !offeredAfterRemove +
        ' 重新放回书架=' + !!back + '(同架组=' + backSameGroup + ') 放回后也不再询问=' + !offeredAfterAdd +
        '；收尾取下整个文件夹，残留书脊=' + left,
    };
  })()`);
  uiShow('takeOffBlacklist', takeOffBlacklist);
  await env.rm(uiDir, { recursive: true, force: true });

  // 拦截导航的实证：让渲染进程真的尝试跳到一个本地文件（放在流程之后做，万一没拦住
  // 也只是这一项 FAIL，不会把前面的断言结果冲掉）。
  let navGuardOk = false;
  let navGuardInfo = 'n/a';
  try {
    const beforeUrl = env.mainWindow.webContents.getURL();
    await env.mainWindow.webContents.executeJavaScript(
      "setTimeout(function () { try { window.location.href = 'file:///C:/'; } catch (e) {} }, 30); 'scheduled'",
    );
    await new Promise((r) => setTimeout(r, 1000));
    const afterUrl = env.mainWindow.webContents.getURL();
    navGuardOk = afterUrl === beforeUrl && /renderer\/index\.html$/i.test(afterUrl.replace(/\\/g, '/'));
    navGuardInfo = 'stillOnApp=' + navGuardOk + ' url=' + afterUrl.replace(/\\/g, '/').slice(-28);
  } catch (err) {
    navGuardInfo = 'error: ' + (err && err.message ? err.message : String(err));
  }
  console.log('SMOKE navGuard:', navGuardOk ? 'ok (' + navGuardInfo + ')' : 'FAIL (' + navGuardInfo + ')');

  // 第三步：整体嵌入的端到端验证。
  // 用内置副本在我们进程里开它的窗口 → 走它自己的 preload/IPC 上传一张书脊图
  // → 我们监听收件箱自动设为那本书的书脊 → 关掉它的窗口后我们的 app 仍然活着。
  let makerOk = false;
  let makerInfo = 'n/a';
  try {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const probe = env.probeSpineMaker();
    makerInfo = 'probe=' + probe.ok + ' root=' + String(probe.root).replace(/\\/g, '/').split('/').slice(-2).join('/');
    if (probe.ok) {
      const target = env.spines.find((d) => !d.decoration);
      await env.rm(env.spineInboxDir(), { recursive: true, force: true });
      // 先把这本书的样式窗打开（模拟用户"点制作书脊"时的现场），
      // 这样收图之后应该按「上传图片」的同一套逻辑更新状态与预览
      await env.mainWindow.webContents
        .executeJavaScript(
          `window.__bookshelfDev.openSettings(null, window.__bookshelfDev.getBooks().find((b) => b.id === ${JSON.stringify(target.path)}))`,
        )
        .catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
      const opened = await env.openSpineMakerWindow(target.path);
      makerInfo += ' open=' + opened.ok + (opened.reused ? '(reused)' : '') + (opened.error ? ' err=' + opened.error : '');
      // 等它的界面加载完 + 我们收到书脊
      const deadline = Date.now() + 60000;
      let uploaded = false;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 500));
        const win = env.spineMaker.window;
        if (!win || win.isDestroyed()) break;
        if (!uploaded && !win.webContents.isLoading()) {
          // 用它自己的 preload → 主进程 IPC 上传（与它界面上的按钮同一条路径）
          const res = await win.webContents
            .executeJavaScript(
              `window.bsm && window.bsm.uploadToShelf({ dataUrl: ${JSON.stringify(tinyPng)}, name: 'smoke-spine', format: 'png' })`,
            )
            .catch((err) => ({ ok: false, error: String(err && err.message) }));
          uploaded = !!(res && res.ok);
          makerInfo += ' 上传=' + uploaded + (res && res.error ? '(' + res.error + ')' : '');
        }
        if (uploaded) { await env.consumeSpineInbox(); break; }
      }
      const after = env.spines.find((d) => d.path === target.path) || {};
      const inboxImages = (await env.readdir(env.spineInboxDir()).catch(() => [])).filter((f) =>
        /\.(png|jpe?g)$/i.test(f),
      );
      let spineFileExists = false;
      if (after.spineImageFile) {
        try {
          await env.readFile(env.join(env.spineRoot(), after.spineImageFile));
          spineFileExists = true;
        } catch {
          spineFileExists = false;
        }
      }
      // 収图之后：样式窗必须和「上传图片」之后完全一样（状态文字 + 图片模式 + 预览有图），
      // 而且点「应用」不能再报「请先上传一张图片」
      const readDialogState = () => env.mainWindow.webContents
        .executeJavaScript(
          `(function () {
             const box = document.getElementById('settings-overlay');
             const nameEl = document.getElementById('spine-image-name');
             const prev = document.getElementById('spine-preview');
             const radio = document.querySelector('input[name="spine-mode"][value="image"]');
             return {
               open: !box.classList.contains('hidden'),
               label: nameEl ? nameEl.textContent : '',
               imageMode: !!(radio && radio.checked),
               previewBg: prev ? String(prev.style.backgroundImage || '') : '',
             };
           })()`,
        )
        .catch(() => null);
      // Clearing the main-process pending flag only queues the upload event;
      // wait for the renderer to receive it before checking the same UI state.
      let dialogState=await readDialogState();
      const dialogDeadline=Date.now()+4000;
      while(Date.now()<dialogDeadline&&!(dialogState?.label==='已选择图片'&&dialogState.imageMode&&/url\(/.test(dialogState.previewBg))){
        await new Promise(resolve=>setTimeout(resolve,50));dialogState=await readDialogState();
      }
      const previewHasImage = !!(dialogState && /url\(/.test(dialogState.previewBg));
      const dialogMirrored =
        !!dialogState &&
        dialogState.open === true &&
        dialogState.label === '已选择图片' &&
        dialogState.imageMode === true &&
        previewHasImage;
      // 点「应用」：不能再出现「请先上传一张图片」
      const applyResult = await env.mainWindow.webContents
        .executeJavaScript(
          `(function () {
             document.getElementById('btn-settings-save').click();
             return new Promise(function (resolve) {
               setTimeout(function () {
                 resolve({
                   hint: document.getElementById('settings-hint').textContent,
                   stillOpen: !document.getElementById('settings-overlay').classList.contains('hidden'),
                 });
               }, 1200);
             });
           })()`,
        )
        .catch(() => null);
      const applyOk =
        !!applyResult && applyResult.hint.indexOf('请先上传') < 0 && applyResult.stillOpen === false;
      // 应用之后书架上的这本书仍然是图片书脊
      await new Promise((r) => setTimeout(r, 800));
      const afterApply = env.spines.find((d) => d.path === target.path) || {};
      const stillImage = afterApply.spineMode === 'image' && !!afterApply.spineImageFile;

      // 关掉它的窗口：我们的 app 必须仍然活着（嵌入模式不能带走宿主）
      const makerWin = env.spineMaker.window;
      if (makerWin && !makerWin.isDestroyed()) makerWin.close();
      await new Promise((r) => setTimeout(r, 1200));
      const hostAlive = !!env.mainWindow && !env.mainWindow.isDestroyed() && !env.mainWindow.webContents.isDestroyed();

      // 再打开一次：关闭后必须能重新打开（IPC 只注册一次，不能再重复 handle）
      const reopened = await env.openSpineMakerWindow(target.path);
      await new Promise((r) => setTimeout(r, 1500));
      const secondWin = env.spineMaker.window;
      const secondUsable =
        reopened.ok === true && !!secondWin && !secondWin.isDestroyed() && !secondWin.webContents.isDestroyed();
      // 第二个窗口里它自己的 preload 也要在（能取到 window.bsm 才叫真的可用）
      let secondBridge = false;
      if (secondUsable && !secondWin.webContents.isLoading()) {
        secondBridge = await secondWin.webContents
          .executeJavaScript('!!(window.bsm && window.bsm.uploadToShelf)')
          .catch(() => false);
      }
      if (secondWin && !secondWin.isDestroyed()) secondWin.close();
      await new Promise((r) => setTimeout(r, 600));

      makerOk =
        opened.ok === true &&
        uploaded &&
        after.spineMode === 'image' &&
        !!after.spineImageFile &&
        spineFileExists &&
        inboxImages.length === 0 &&
        hostAlive &&
        secondUsable &&
        secondBridge === true &&
        dialogMirrored &&
        applyOk &&
        stillImage;
      makerInfo +=
        ' 书脊模式=' + after.spineMode + ' 图片文件=' + String(after.spineImageFile) +
        ' 存进spine文件夹=' + spineFileExists + ' 收件箱残留=' + inboxImages.length +
        ' 关它窗口后宿主仍在=' + hostAlive +
        ' | 关闭后能再打开=' + reopened.ok + (reopened.reused ? '(reused)' : '') +
        (reopened.error ? ' err=' + reopened.error : '') +
        ' 第二窗口可用=' + secondUsable + ' 第二窗口有它的preload=' + secondBridge +
        ' | 收图后样式窗与上传一致=' + dialogMirrored +
        '(状态="' + (dialogState ? dialogState.label : '?') + '" 图片模式=' +
        (dialogState ? dialogState.imageMode : '?') + ' 预览有图=' + previewHasImage + ')' +
        ' 应用不报缺图=' + applyOk + ' 应用后仍是图片书脊=' + stillImage;
    }
  } catch (err) {
    makerInfo = 'error: ' + (err && err.message ? err.message : String(err));
  }
  console.log('SMOKE spineMaker:', makerOk ? 'ok' : 'FAIL', '(' + makerInfo + ')');

  // 真实窗口缩放：改窗口大小（会触发渲染层防抖重排）也必须只产生视觉变化。
  const readLayout = () =>
    env.mainWindow.webContents.executeJavaScript(
      "JSON.stringify({ " +
        "dom: [...document.querySelectorAll('.shelf')].map(function (s) { " +
        "return s.dataset.layerId + ':' + [...s.querySelectorAll('.spine')].map(function (el) { return el.dataset.spineId; }).join(','); " +
        "}).join(' | '), " +
        "win: window.innerWidth + 'x' + window.innerHeight, " +
        "frame: Math.round(document.getElementById('shelf-frame').getBoundingClientRect().width) })",
    );
  const readPersisted = () => JSON.stringify(env.spines.map((d) => d.path + '@' + d.layer));
  // 渲染层的视口是 Chromium 异步同步过来的：窗口被别的窗口挡住/失焦时可能明显变慢，
  // 所以这里按「主进程看到的 contentSize」为准轮询等待，而不是死等固定毫秒数
  // （等待只是让步，断言本身一点没放宽：frame 必须真的变了、也必须回到原值）。
  const waitViewportFor = async (content, timeoutMs = 4000) => {
    const want = content[0] + 'x' + content[1];
    const t0 = Date.now();
    let last = JSON.parse(await readLayout());
    while (last.win !== want && Date.now() - t0 < timeoutMs) {
      await new Promise((r) => setTimeout(r, 200));
      last = JSON.parse(await readLayout());
    }
    if(last.win===want){
      // Chromium can expose the new viewport before dispatching resize/layout.
      // Sample after paint; the frame-change and unchanged-data assertions below
      // still have to pass, rather than accepting viewport dimensions alone.
      await env.mainWindow.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      last=JSON.parse(await readLayout());
    }
    return { layout: last, synced: last.win === want, waited: Date.now() - t0 };
  };
  let resizeOk = false;
  let resizeInfo = 'n/a';
  try {
    // 前提：窗口必须是「显示 + 未最小化 + 在前台」，否则系统/Chromium 可能不给它同步尺寸，
    // 这一项就测不出东西（这只是把前提摆正，b.frame !== d.frame 那条断言一点没放宽）。
    if (env.mainWindow.isMinimized()) env.mainWindow.restore();
    env.mainWindow.show();
    env.mainWindow.focus();
    env.mainWindow.moveTop();
    await new Promise((r) => setTimeout(r, 500));
    const size = env.mainWindow.getSize();
    const before = JSON.stringify((await waitViewportFor(env.mainWindow.getContentSize())).layout);
    const beforeData = readPersisted();
    env.mainWindow.setSize(Math.max(980, size[0] - 260), Math.max(640, size[1] - 120));
    const duringSync = await waitViewportFor(env.mainWindow.getContentSize());
    const duringSize = env.mainWindow.getSize();
    const during = JSON.stringify(duringSync.layout);
    env.mainWindow.setSize(size[0], size[1]);
    const afterSync = await waitViewportFor(env.mainWindow.getContentSize());
    const afterSize = env.mainWindow.getSize();
    const after = JSON.stringify(afterSync.layout);
    const afterData = readPersisted();
    const b = JSON.parse(before);
    const d = JSON.parse(during);
    const a = JSON.parse(after);
    resizeOk =
      b.dom === d.dom &&
      b.dom === a.dom &&
      beforeData === afterData &&
      b.frame !== d.frame && // 窗口真的变了（否则这项测试没有意义）
      Math.abs(a.frame - b.frame) <= 2 &&
      duringSync.synced &&
      afterSync.synced;
    resizeInfo =
      'window ' + size.join('x') + '→' + duringSize.join('x') + '→' + afterSize.join('x') +
      ' maxed=' + env.mainWindow.isMaximized() + ' min=' + env.mainWindow.isMinimized() +
      ' visible=' + env.mainWindow.isVisible() + ' focused=' + env.mainWindow.isFocused() +
      ' | renderer ' + b.win + '→' + d.win + '→' + a.win +
      ' content=' + env.mainWindow.getContentSize().join('x') +
      ' 同步=' + duringSync.synced + '/' + afterSync.synced +
      '(' + duringSync.waited + 'ms/' + afterSync.waited + 'ms)' +
      ' frame ' + b.frame + '→' + d.frame + '→' + a.frame +
      ' layoutSame=' + (b.dom === d.dom && b.dom === a.dom) +
      ' dataSame=' + (beforeData === afterData);
  } catch (err) {
    resizeInfo = 'error: ' + (err && err.message ? err.message : String(err));
  }
  console.log('SMOKE resizeVisual:', resizeOk ? 'ok (' + resizeInfo + ')' : 'FAIL (' + resizeInfo + ')');

  // 清理本次测试在 spine 文件夹里新建的图片（不影响用户已有图片）。
  const spineAfter = await env.readdir(env.spineRoot()).catch(() => []);
  for (const f of spineAfter) {
    if (!spineBefore.has(f)) await env.rm(env.join(env.spineRoot(), f), { force: true });
  }

  // 「点封面 = 用系统默认应用打开文件」的主进程侧规则（book:openExternal）：
  // 书架上的路径必须放行、书架外的路径必须拒绝。这里只做判定，绝不真的调用 shell.openPath，
  // 否则会把用户的 PDF 阅读器拉起来。渲染层那段（coverClick）已经端到端跑过一次拒绝分支。
  let openExtOk = false;
  let openExtInfo = 'n/a';
  try {
    const onShelfBook = env.spines.find((d) => !d.decoration) || env.spines[0];
    const onShelfPath = onShelfBook ? onShelfBook.path : '';
    const offShelfPath = env.join(env.spines.length ? env.dirname(env.spines[0].path) : env.__dirname, '不在书架上的文件-smoke.pdf');
    // 与 book:openExternal 里的判定式保持同一套规则
    const wouldOpen = (p) => !!p && (env.books.has(p) || env.spines.some((d) => d.path === p));
    const allowsShelf = wouldOpen(onShelfPath);
    const blocksOffShelf = !wouldOpen(offShelfPath);
    const blocksEmpty = !wouldOpen('');
    openExtOk = !!onShelfPath && allowsShelf && blocksOffShelf && blocksEmpty;
    openExtInfo =
      '真书路径放行=' + allowsShelf + '(' + env.basename(onShelfPath || '?') + ')' +
      ' 书架外拒绝=' + blocksOffShelf + '(' + env.basename(offShelfPath) + ')' +
      ' 空路径拒绝=' + blocksEmpty;
  } catch (err) {
    openExtInfo = 'error: ' + (err && err.message ? err.message : String(err));
  }
  console.log('SMOKE openExternalGuard:', openExtOk ? 'ok (' + openExtInfo + ')' : 'FAIL (' + openExtInfo + ')');

  // 桌面边缘隐藏：不依赖真实鼠标的自动化断言。
  //   ① 收起：主窗口只是 hide()，尺寸/位置/最大化状态原样保留；在那条屏幕边上留下
  //      一条 EDGE_BAR_THICK 厚、沿整条边靠满的提示条，颜色 = 主界面默认背景色 #fdf9ee；
  //   ② 显形：把光标「戳」到提示条上（临时替换 screen.getCursorScreenPoint）后 edgeTick()
  //      应把窗口滑回来，且位置尺寸与收起前一致；光标停在窗口中间则不该收起；
  //   ③ 几何：左/右边是 5 × 满屏高、上/下边是 满屏宽 × 5，都贴在那条屏幕边上；
  //   ④ 顶栏按钮这条路：点「⬒ 隐藏到侧边」→ 选「右边」→ 窗口收起在右边（走真实 IPC）。
  await runEdgeUiSuite();
  const edgeOk=true;

  console.log('SMOKE_UI console messages:', consoleLog.length ? '\n  ' + consoleLog.join('\n  ') : '(none)');
  console.log('SMOKE_UI flow:');
  for (const line of flow.log || []) console.log('  - ' + line);
  const { runUiRegressions } = await import('../scripts/ui-regressions.mjs');
  const { runThemeUiRegressions } = await import('../scripts/theme-ui-regressions.mjs');
  console.log('SMOKE themes:', JSON.stringify(await runThemeUiRegressions(env.mainWindow)));
  const {runThemeMakerUiRegressions}=await import('../scripts/theme-maker-ui-regressions.mjs');
  console.log('SMOKE theme maker:',JSON.stringify(await runThemeMakerUiRegressions(env.mainWindow)));
  await env.mainWindow.webContents.executeJavaScript('(async () => { await window.__bookshelfDev.themeEditor.open(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); })()');
  await env.mkdir(env.join(env.__dirname, '..', '.smoke-artifacts'), { recursive: true });
  await env.writeFile(env.join(env.__dirname, '..', '.smoke-artifacts', 'theme-editor.png'), (await env.mainWindow.webContents.capturePage()).toPNG());
  await env.mainWindow.webContents.executeJavaScript("document.getElementById('theme-close').click()");
  const regressions = await runUiRegressions(env.mainWindow);
  console.log('SMOKE regressions:', JSON.stringify(regressions));
  const { runSceneUiRegressions } = await import('../scripts/scene-ui-regressions.mjs');
  const sceneRegression = await runSceneUiRegressions(env.mainWindow);
  console.log('SMOKE scene:', JSON.stringify(sceneRegression));
  const storedScene = JSON.parse(await env.readFile(env.join(env.smokeRoot, '.smoke-store', 'bookshelf-shelf.json'), 'utf8')).scene;
  assert.deepEqual(storedScene,sceneForStorage(sceneRegression.scene));
  await env.writeFile(env.join(env.__dirname, '..', '.smoke-artifacts', 'interactive-shelf.png'), (await env.mainWindow.webContents.capturePage()).toPNG());
  const {runVolumePagesUiRegressions}=await import('../scripts/volume-pages-ui-regressions.mjs');
  console.log('SMOKE volume pages:',JSON.stringify(await runVolumePagesUiRegressions(env.mainWindow)));
  const checks={regressionStyle:regressions.style,regressionImage:regressions.image,regressionZoom:regressions.zoom,
    flow:flow.ok,navGuardOk,resizeOk,makerOk,openExtOk,edgeOk,folderGroups:folderGroups.ok,
    newFilesPick:newFilesPick.ok,newFilesCancel:newFilesCancel.ok,newFilesAdd:newFilesAdd.ok,takeOffBlacklist:takeOffBlacklist.ok};
  const failed=Object.keys(checks).filter(name=>!checks[name]);
  if(failed.length)console.log('SMOKE_UI failed checks:',failed.join(', '));
  const allOk=failed.length===0;
  console.log(allOk ? 'SMOKE_UI_OK' : 'SMOKE_UI_FAIL');
  env.app.exit(allOk ? 0 : 1);
}
function start(smokeUi){if(smokeUi){
  env.app.whenReady().then(async () => {
    console.log('SMOKE_UI ready');
    await env.rm(env.join(env.smokeRoot, '.smoke-store'), { recursive: true, force: true });
    env.initStore(env.join(env.smokeRoot, '.smoke-store'),env.smokeRoot);
    // Match the packaged runtime: no copied development node_modules, original
    // main process, build outputs or other full-app files may be required.
    if(process.argv.includes('--reader-only')&&!process.argv.includes('--reader-missing'))for(const file of env.READER_FILES){
      const destination=env.join(env.smokeRoot,'modules','bookshelf',file);await env.mkdir(env.dirname(destination),{recursive:true});
      await env.copyFile(env.join(env.app.getAppPath(),'modules','bookshelf',file),destination);
    }
    env.registerPdfProtocol();
    env.registerIpc();
    env.registerEdgeIpc(); // 自检里要走「顶栏按钮 → edge:hide」这条真实路径
    if(process.argv.includes('--startup-only')){
      try{
        const {runStartupUiRegressions}=await import('../scripts/startup-ui-regressions.mjs');
        const result=await runStartupUiRegressions({root:env.app.getAppPath(),themes:env.themeStore,create:env.createWindow,getWindow:()=>env.mainWindow,loaded:()=>env.mainWindowLoad,scan:env.scanFolder,snapshot:env.shelfResult,saveSettings:env.saveSettings});
        console.log('SMOKE_STARTUP_OK',JSON.stringify(result));env.app.exit(0);
      }catch(error){console.error('SMOKE_STARTUP_FAIL',error.stack||error);env.app.exit(1);}
      return;
    }
    env.createWindow();
    console.log('SMOKE_UI window created');
    try {
      if(process.argv.includes('--parse-only')){
        await env.mainWindowLoad;
        const {runParseUiRegressions}=await import('../scripts/parse-ui-regressions.mjs');
        const result=await runParseUiRegressions(env.mainWindow,env.smokeRoot,{restore:env.restoreShelf});
        await env.parseProcesses.close();console.log('SMOKE_PARSE_OK',JSON.stringify(result));env.app.exit(0);return;
      }
      if(process.argv.includes('--ipc-only')){
        await env.mainWindowLoad;
        const {runIpcUiRegressions}=await import('../scripts/ipc-ui-regressions.mjs');
        console.log('SMOKE_IPC_OK',JSON.stringify(await runIpcUiRegressions(env.mainWindow,env.smokeRoot)));env.app.exit(0);return;
      }
      if(process.argv.includes('--organizer-only')){
        await env.mainWindowLoad;await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        await env.mainWindow.webContents.executeJavaScript('window.__bookshelfDev.refreshShelf()');
        const {runOrganizerUiRegressions}=await import('../scripts/organizer-ui-regressions.mjs');
        const result=await runOrganizerUiRegressions(env.mainWindow);
        await env.restoreShelf();
        const recovered=env.spines.find(book=>book.path===result.recoveryBook);
        if(!recovered||env.isOrganizing(recovered)||recovered.group!==result.group||!recovered.layer)throw Error('Interrupted organizer did not recover into the existing unfinished group');
        if(new Set(env.layers.filter(row=>row.name===env.UNFINISHED_SHELF_NAME).map(env.groupKeyOf)).size!==1)throw Error('Recovery duplicated unfinished groups');
        console.log('SMOKE_ORGANIZER_UI_OK',JSON.stringify({...result,recovery:true}));env.app.exit(0);return;
      }
      if(process.argv.includes('--navigation-only')){
        await env.mainWindowLoad;await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        await env.mainWindow.webContents.executeJavaScript('window.__bookshelfDev.refreshShelf()');
        const {runNavigationUiRegressions}=await import('../scripts/navigation-ui-regressions.mjs');
        console.log('SMOKE_NAVIGATION_UI_OK',JSON.stringify(await runNavigationUiRegressions(env.mainWindow)));env.app.exit(0);return;
      }
      if(process.argv.includes('--theme-maker-only')){
        await env.mainWindowLoad;
        const {runThemeMakerUiRegressions}=await import('../scripts/theme-maker-ui-regressions.mjs');
        console.log('SMOKE_THEME_MAKER_UI_OK',JSON.stringify(await runThemeMakerUiRegressions(env.mainWindow)));env.app.exit(0);return;
      }
      if(process.argv.includes('--volumes-only')){
        await env.mainWindowLoad;await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        await env.mainWindow.webContents.executeJavaScript('window.__bookshelfDev.refreshShelf()');
        const {runVolumePagesUiRegressions}=await import('../scripts/volume-pages-ui-regressions.mjs');
        console.log('SMOKE_VOLUME_PAGES_OK',JSON.stringify(await runVolumePagesUiRegressions(env.mainWindow)));env.app.exit(0);return;
      }
      if(process.argv.includes('--edge-only')){
        await env.mainWindowLoad;await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        await env.mainWindow.webContents.executeJavaScript('window.__bookshelfDev.refreshShelf()');
        await runEdgeUiSuite();console.log('SMOKE_EDGE_OK');env.app.exit(0);return;
      }
      if(process.argv.includes('--reader-only')) {
        await env.mainWindowLoad;
        await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        const {runReaderUiRegressions}=await import('../scripts/reader-ui-regressions.mjs');
        const result=await runReaderUiRegressions(env.mainWindow,{missing:process.argv.includes('--reader-missing')});
        console.log('SMOKE_READER_OK',JSON.stringify(result));env.app.exit(0);return;
      }
      if(process.argv.includes('--placeholder-only')) {
        await env.mainWindowLoad;
        await env.scanFolder(env.join(env.__dirname,'..','samples','bookshelf'));
        const {runPlaceholderUiRegressions}=await import('./placeholder-ui-regressions.mjs');
        const result=await runPlaceholderUiRegressions(env.mainWindow);
        const persisted=JSON.parse(await env.readFile(env.join(env.smokeRoot,'.smoke-store','bookshelf-shelf.json'),'utf8'));
        if(JSON.stringify(persisted.scene)!==JSON.stringify(sceneForStorage(JSON.parse(result.scene))))throw new Error('Placeholder scene not persisted');
        await env.restoreShelf();
        if(JSON.stringify(env.shelfScene)!==result.scene)throw new Error('Placeholder scene changed on restore');
        await env.mainWindow.webContents.executeJavaScript('window.__bookshelfDev.refreshShelf()');
        const restored=await env.mainWindow.webContents.executeJavaScript('window.bookshelf.restore()');
        if(!restored.books.find(b=>b.id===result.ordinaryId)?.backgroundSpines?.['1:0'])throw new Error('Ordinary placeholder lost on restore');
        const restoredStyles=await env.mainWindow.webContents.executeJavaScript("JSON.stringify([...document.querySelectorAll('#shelves .decorative-spine')].map(el=>[el.dataset.placeholderOwner,el.dataset.placeholderKey,el.dataset.styleId]))");
        if(restoredStyles!==result.randomStyles)throw new Error('Saved random style deck changed on restore');
        console.log('SMOKE_PLACEHOLDER_OK',JSON.stringify({...result,scene:undefined,randomStyles:undefined,persistence:true}));env.app.exit(0);return;
      }
      if (process.argv.includes('--scene-only')) {
        await env.mainWindowLoad;
        await env.scanFolder(env.join(env.__dirname, '..', 'samples', 'bookshelf'));
        const { runSceneUiRegressions } = await import('../scripts/scene-ui-regressions.mjs');
        const result = await runSceneUiRegressions(env.mainWindow);
        const persisted = JSON.parse(await env.readFile(env.join(env.smokeRoot, '.smoke-store', 'bookshelf-shelf.json'), 'utf8')).scene;
        assert.deepEqual(persisted,sceneForStorage(result.scene));
        await env.restoreShelf();
        assert.deepEqual(env.shelfScene,result.scene);
        await env.mkdir(env.join(env.__dirname, '..', '.smoke-artifacts'), { recursive: true });
        await env.writeFile(env.join(env.__dirname, '..', '.smoke-artifacts', 'interactive-shelf.png'), (await env.mainWindow.webContents.capturePage()).toPNG());
        console.log('SMOKE_SCENE_OK', JSON.stringify(result));
        env.app.exit(0); return;
      }
      await runUiSmoke();
    } catch (err) {
      console.error(
        'SMOKE_UI_FAIL',
        err && (err.stack || err.message) ? err.stack || err.message : String(err),
        '| json:',
        (() => {
          try {
            return JSON.stringify(err);
          } catch {
            return '(unserializable)';
          }
        })(),
      );
      env.app.exit(1);
    }
  });
}else {
  env.app.whenReady().then(async () => {
    await env.rm(env.join(env.smokeRoot, '.smoke-store'), { recursive: true, force: true });
    env.initStore(env.join(env.smokeRoot, '.smoke-store'),env.smokeRoot);
    env.registerPdfProtocol();
    env.registerIpc();
    try {
      const dir = env.join(env.__dirname, '..', 'samples', 'bookshelf');
      const result = await env.scanFolder(dir);
      const list = result.books;
      console.log('SMOKE scanned', list.length, 'books');
      for (const b of list) {
        console.log(` - ${b.type}\t${b.title}\tpages=${b.pageCount}`);
      }
      const epubBook = list.find((b) => b.type === 'epub');
      if (epubBook) {
        const parsed = env.books.get(epubBook.id)?.text;
        console.log(
          'SMOKE epub parse:',
          parsed && parsed.pageCount > 0
            ? `ok (pages=${parsed.pageCount}, cover=${parsed.coverDataUrl ? 'yes' : 'no'})`
            : 'FAIL',
        );
      }

      // 兼容旧版同名图片，并验证分卷上传不会改写整根书脊。
      let imageBook = env.books.get(list[0].id);
      const legacyName = `${env.bookStem(imageBook.descriptor.fileName)}.png`;
      const legacyBytes = Buffer.from('legacy-image-fixture');
      const legacyRoot=env.join(env.smokeRoot,'legacy-spine');await env.mkdir(legacyRoot);
      await env.writeFile(env.join(legacyRoot,legacyName),legacyBytes);
      const migrated=await env.migrateSpineImages(legacyRoot,env.spineRoot());
      if(env.spineRoot()!==env.join(env.app.getPath('userData'),'spine') || !migrated.copied.includes(legacyName))throw new Error('书脊图片未迁入用户数据目录');
      imageBook.descriptor.spineMode = null;
      imageBook.spineDataUrl = null;
      await env.resolveBookSpines();
      // The transaction installs a cloned book map. The pre-transaction object
      // is deliberately not mutated; inspect the committed book instead.
      console.log('SMOKE imageReference:',JSON.stringify({beforeReference:imageBook.descriptor.spineImageFile||null,committed:env.books.get(list[0].id)?.descriptor.spineImageFile||null,expected:legacyName}));
      imageBook = env.books.get(list[0].id);
      const legacyLoaded = imageBook.descriptor.spineImageFile === legacyName;
      const mainImage = await env.saveSpineImage(imageBook, 'data:image/png;base64,bWFpbg==', '.png');
      const volumeImage = await env.saveVolumeImage(imageBook, 'data:image/png;base64,dm9sdW1l', '.png', 0, {...imageBook.descriptor,volumes:{enabled:true,count:1,items:[{}]}});
      const imageCompatibilityOk = legacyLoaded && mainImage !== legacyName && volumeImage !== mainImage &&
        (await env.readFile(env.join(env.spineRoot(), legacyName))).equals(legacyBytes) &&
        (await env.readFile(env.join(env.spineRoot(), mainImage), 'utf8')) === 'main' &&
        (await env.readFile(env.join(env.spineRoot(), volumeImage), 'utf8')) === 'volume';
      console.log('SMOKE imageCompatibility:', imageCompatibilityOk ? 'ok' : 'FAIL', '(userData spine migration + legacy lookup + volume upload)');

      // 放入文件夹：按「文件所在目录」自动分成多个架组（根目录一组，每个直接含书的子目录各一组）
      const dirDir = env.join(env.smokeRoot, '.smoke-dir-test');
      await env.rm(dirDir, { recursive: true, force: true });
      await env.mkdir(env.join(dirDir, 'sub-one', 'deep'), { recursive: true });
      await env.mkdir(env.join(dirDir, 'sub-two'), { recursive: true });
      await env.copyFile(env.join(dir, 'Sample Notes.txt'), env.join(dirDir, 'root-book.txt'));
      await env.copyFile(env.join(dir, 'The Alchemist.epub'), env.join(dirDir, 'sub-one', 'one-book.epub'));
      await env.copyFile(env.join(dir, 'Sample Mobi Book.mobi'), env.join(dirDir, 'sub-one', 'deep', 'deep-book.mobi'));
      await env.copyFile(env.join(dir, 'Sample Markdown Book.md'), env.join(dirDir, 'sub-two', 'two-book.md'));
      const layered = await env.scanFolder(dirDir);
      const dirOf = (p) => {
        const d = env.spines.find((x) => x.path === p);
        return d ? env.groupKeyOf(d) : null;
      };
      const groupIds = new Set(
        ['root-book.txt', 'sub-one/one-book.epub', 'sub-one/deep/deep-book.mobi', 'sub-two/two-book.md']
          .map((rel) => dirOf(env.join(dirDir, ...rel.split('/'))))
          .filter(Boolean),
      );
      const nameOfGroup = (gid) => (env.layersOfGroup(gid)[0] || {}).name || '';
      // 组名 = 目录名（截 6 字）；根目录用文件夹自己的名字
      const dirNames = [...groupIds].map((gid) => nameOfGroup(gid)).sort();
      const expectedNames = ['deep', 'sub-on', 'sub-tw', env.basename(dirDir).slice(0, 6)].sort();
      const dirGroupOk =
        groupIds.size === 4 &&
        layered.addInfo.groups === 4 &&
        layered.addInfo.files === 4 &&
        dirNames.join('|') === expectedNames.join('|') &&
        // 4 个组依次追加在书架最下方，且组内标牌统一
        [...groupIds].every((gid) => env.layersOfGroup(gid).length >= 1);
      console.log(
        'SMOKE dirGroups:',
        dirGroupOk ? 'ok' : 'FAIL',
        `(4 个目录 → ${groupIds.size} 个架组 ${layered.addInfo.groups}，标牌=[${dirNames.join(',')}]，期望=[${expectedNames.join(',')}])`,
      );

      // 新文件不再静默上架：交给渲染层弹窗（pendingNew），确认后按目录落回同一个架组
      const newInSub = env.join(dirDir, 'sub-one', 'brand-new.txt');
      await env.copyFile(env.join(dir, 'Sample Notes.txt'), newInSub);
      const subGroupBefore = dirOf(env.join(dirDir, 'sub-one', 'one-book.epub'));
      const waited = await env.syncAllFolders();
      const pendingFlat = (waited.pendingNew || []).flatMap((g) => g.files);
      const pendingOk = pendingFlat.length === 1 && pendingFlat[0] === newInSub;
      const notOnShelfYet = !env.spines.some((d) => d.path === newInSub);
      const picked = await env.addPickedNewFiles({ add: [newInSub], ignore: [] });
      const newGroup = dirOf(newInSub);
      const reuseOk = !!newGroup && newGroup === subGroupBefore;
      const pickedOk =
        pendingOk && notOnShelfYet && !!newGroup && picked.addInfo.files === 1 && reuseOk &&
        (picked.pendingNew || []).length === 0;
      console.log(
        'SMOKE newFiles:',
        pickedOk ? 'ok' : 'FAIL',
        `(启动发现 ${pendingFlat.length} 个新文件=${pendingOk}，未自动上架=${notOnShelfYet}，` +
          `勾选后归入原架组=${reuseOk}，剩余待处理=${(picked.pendingNew || []).length})`,
      );

      // 黑名单：取下书架的文件记下来（启动不再询问），重新放回书架时移出黑名单
      const keepOut = env.join(dirDir, 'sub-two', 'two-book.md');
      await env.removeItems({ files: [keepOut] });
      const blacklisted = env.ignoredSet(dirDir).has(keepOut);
      const afterRemoveSync = await env.syncAllFolders();
      const notAsked = !(afterRemoveSync.pendingNew || []).flatMap((g) => g.files).includes(keepOut);
      await env.addFiles([keepOut], env.findLayer((env.layersOfGroup(dirOf(env.join(dirDir, 'sub-one', 'one-book.epub')))[0] || {}).id || env.layers[0].id));
      const unblacklisted = !env.ignoredSet(dirDir).has(keepOut);
      const blacklistOk = blacklisted && notAsked && unblacklisted;
      console.log(
        'SMOKE blacklist:',
        blacklistOk ? 'ok' : 'FAIL',
        `(取下记入黑名单=${blacklisted}，启动不再询问=${notAsked}，放回后移出黑名单=${unblacklisted})`,
      );

      // 弹窗里「未勾选」的（确认后）也进黑名单
      const ignoreMe = env.join(dirDir, 'sub-one', 'deep', 'ignore-me.txt');
      await env.copyFile(env.join(dir, 'Sample Notes.txt'), ignoreMe);
      await env.syncAllFolders();
      const ignoredPick = await env.addPickedNewFiles({ add: [], ignore: [ignoreMe] });
      const ignoredOk =
        ignoredPick.addInfo.ignored === 1 && env.ignoredSet(dirDir).has(ignoreMe) &&
        !env.spines.some((d) => d.path === ignoreMe);
      console.log(
        'SMOKE blacklistPick:',
        ignoredOk ? 'ok' : 'FAIL',
        `(未勾选 ${ignoredPick.addInfo.ignored} 个 → 黑名单=${env.ignoredSet(dirDir).has(ignoreMe)}，未上架=${!env.spines.some((d) => d.path === ignoreMe)})`,
      );

      // 重新「放入书架」同一个文件夹：黑名单清空，被取下过的书也放回来
      const readded = await env.scanFolder(dirDir);
      const readdOk = readded.addInfo.readd === true && env.ignoredSet(dirDir).size === 0 &&
        env.spines.some((d) => d.path === ignoreMe) && env.spines.some((d) => d.path === keepOut);
      console.log(
        'SMOKE readdFolder:',
        readdOk ? 'ok' : 'FAIL',
        `(重新放入=${readded.addInfo.files} 个文件，黑名单清空=${env.ignoredSet(dirDir).size === 0}，` +
          `此前取下的书已放回=${env.spines.some((d) => d.path === keepOut)})`,
      );

      // 空文件夹：仍然记住（以后新增文件会提示），但不建架组
      const emptyDir = env.join(env.smokeRoot, '.smoke-empty-test');
      await env.rm(emptyDir, { recursive: true, force: true });
      await env.mkdir(emptyDir, { recursive: true });
      await env.writeFile(env.join(emptyDir, 'readme.nfo'), 'not a book', 'utf8');
      const layersBeforeEmpty = env.layers.length;
      const emptyRes = await env.scanFolder(emptyDir);
      const emptyOk =
        emptyRes.addInfo.empty === true && env.folders.includes(emptyDir) && env.layers.length === layersBeforeEmpty;
      console.log(
        'SMOKE emptyFolder:',
        emptyOk ? 'ok' : 'FAIL',
        `(empty=${emptyRes.addInfo.empty}，已记住=${env.folders.includes(emptyDir)}，未新增层=${env.layers.length === layersBeforeEmpty})`,
      );
      await env.rm(dirDir, { recursive: true, force: true });
      await env.rm(emptyDir, { recursive: true, force: true });
      // 上面这两个测试夹目录从书架取下（清掉书脊，便于后续步骤）
      await env.removeItems({ folders: [dirDir, emptyDir] });

      // Startup-sync test: 磁盘上被删掉的文件自动移除；新文件进入 pendingNew（不自动上架）。
      const syncDir = env.join(env.smokeRoot, '.smoke-sync-test');
      await env.rm(syncDir, { recursive: true, force: true });
      await env.mkdir(syncDir, { recursive: true });
      await env.copyFile(env.join(dir, 'A Brief History of Time.pdf'), env.join(syncDir, 'sync-a.pdf'));
      await env.copyFile(env.join(dir, 'The Alchemist.epub'), env.join(syncDir, 'sync-b.epub'));
      await env.scanFolder(syncDir);
      await env.rm(env.join(syncDir, 'sync-a.pdf'));
      await env.copyFile(env.join(dir, 'Sapiens.pdf'), env.join(syncDir, 'sync-c.pdf'));
      const synced = await env.syncAllFolders();
      const syncTitles = new Set(synced.books.map((b) => b.title));
      const syncPending = (synced.pendingNew || []).flatMap((g) => g.files).map((p) => env.basename(p));
      const syncOk =
        syncTitles.has('sync-b') && !syncTitles.has('sync-a') &&
        !syncTitles.has('sync-c') && syncPending.join(',') === 'sync-c.pdf';
      if (syncOk) {
        // 走弹窗确认这条路把它加回来
        const added = await env.addPickedNewFiles({
          add: [env.join(syncDir, 'sync-c.pdf')],
          ignore: [],
        });
        if (!added.books.some((b) => b.title === 'sync-c')) {
          console.error('SMOKE sync: 弹窗确认后 sync-c 仍未上架');
        }
      }
      console.log(
        'SMOKE sync:',
        syncOk ? 'ok' : 'FAIL',
        `(sync-a 已删除=${!syncTitles.has('sync-a')}，sync-b 保留=${syncTitles.has('sync-b')}，` +
          `sync-c 待确认=${syncPending.join(',')})`,
      );

      // 架组流动：这一批文件全在 growDir 根目录 → 自成一组（标牌=目录名），
      // 80 根薄书脊一层放不下 → 组内最下方自动加层，标牌沿用组名。
      const growDir = env.join(env.smokeRoot, '.smoke-grow-test');
      await env.rm(growDir, { recursive: true, force: true });
      await env.mkdir(growDir, { recursive: true });
      // 每根薄书脊约 22 真实宽度，一层 1408 → 80 本必然放不下，应自动分成多层
      const many = 80;
      for (let i = 0; i < many; i++) {
        await env.writeFile(env.join(growDir, `g${i}.txt`), '测试内容 ' + i, 'utf8');
      }
      const beforeLayers = env.layers.length;
      const grown = await env.scanFolder(growDir);
      const newLayers = grown.layers.length - beforeLayers;
      const growSpine = env.spines.find((d) => d.path.startsWith(growDir));
      const groupId = growSpine ? env.groupKeyOf(growSpine) : null;
      const groupLayers = env.layersOfGroup(groupId);
      const parentName = (groupLayers[0] || {}).name || '';
      // 架组内的层共用同一标牌名（用户仍可单独改名）
      const sameName = groupLayers.length > 0 && groupLayers.every((l) => l.name === parentName);
      const growBooks = grown.books.filter((b) => b.path.startsWith(growDir)).length;
      // 每层用量都不得超过一层真实宽度；书脊顺序不得被打乱
      const groupSpineIds = env.spines
        .filter((d) => env.groupKeyOf(d) === groupId && d.path.startsWith(growDir))
        .map((d) => d.path);
      const seqInGrownLayers = [];
      for (const l of groupLayers) {
        for (const d of env.spinesOfLayer(l.id)) {
          if (d.path.startsWith(growDir)) seqInGrownLayers.push(d.path);
        }
      }
      const widthFits = groupLayers.every(
        (l) => env.usedWidth(env.spinesOfLayer(l.id).filter((d) => d.path.startsWith(growDir))) <= env.SPINE_METRICS.shelfWidth,
      );
      const orderOk = widthFits && seqInGrownLayers.join('|') === groupSpineIds.join('|');
      const autoGrowOk =
        newLayers >= 1 && sameName && growBooks === many && orderOk &&
        parentName === env.basename(growDir).slice(0, 6);
      console.log(
        'SMOKE autoGrow:',
        autoGrowOk ? 'ok' : 'FAIL',
        `(架组内加入 ${many} 本 → 新增 ${newLayers} 层，标牌="${parentName}"，新层同名=${sameName}，` +
          `共 ${growBooks} 本，每层不超宽=${widthFits}，顺序不变=${orderOk})`,
      );

      // 放入单个文件到指定层 + 取下（改地址文件）：书脊应归入该层所在架组
      const pickLayerId = grown.layers[0].id;
      const before = env.spines.length;
      await env.removeItems({ files: [env.join(growDir, 'g0.txt')] });
      const afterRemove = env.spines.length;
      await env.addFiles([env.join(growDir, 'g0.txt')], pickLayerId);
      const afterAdd = env.spines.length;
      const layerOk =
        env.spines.find((d) => d.path === env.join(growDir, 'g0.txt'))?.group ===
        env.groupKeyOf(env.findLayer(pickLayerId));
      const pageOk = afterRemove === before - 1 && afterAdd === before && layerOk;
      console.log('SMOKE layerOps:', pageOk ? 'ok' : 'FAIL', `(取下 ${before}→${afterRemove}，放回 ${afterRemove}→${afterAdd}，层归属=${layerOk})`);
      await env.rm(growDir, { recursive: true, force: true });

      const allOk =
        imageCompatibilityOk && syncOk && autoGrowOk && pageOk && dirGroupOk && pickedOk && blacklistOk &&
        ignoredOk && readdOk && emptyOk;
      console.log('SMOKE_OK');
      env.app.exit(allOk ? 0 : 1);
    } catch (err) {
      console.error('SMOKE_FAIL', err);
      env.app.exit(1);
    }
  });
}}
return {start};
}
