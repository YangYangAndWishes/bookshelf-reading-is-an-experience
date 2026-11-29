/* global window, document */
(() => {
  'use strict';

  const api = window.bookshelf;
  if (!api) {
    document.body.innerHTML =
      '<div style="padding:40px;font-family:monospace">请通过 Electron 启动（npm start），而不是直接打开此文件。</div>';
    return;
  }

  // --- element refs -----------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const els = {
    main: $('main'),
    empty: $('empty-state'),
    bookshelf: $('bookshelf'),
    shelves: $('shelves'),
    shelfFrame: $('shelf-frame'),
    folderLabel: $('folder-label'),
    coverOverlay: $('cover-overlay'),
    cover: $('cover'),
    coverContent: $('cover-content'),
    coverTitle: $('cover-title'),
    coverAuthor: $('cover-author'),
    coverPublisher: $('cover-publisher'),
    bookOverlay: $('book-overlay'),
    bookTitle: $('book-title'),
    bookAuthor: $('book-author'),
    pageIndicator: $('page-indicator'),
    pageFan: $('page-fan'),
    fanTotal: $('fan-total'),
    pageStage: $('page-stage'),
    pageStage2: $('page-stage-2'),
    readingPane: $('reading-pane'),
    fanWrap: $('fan-wrap'),
    fanHotzone: $('fan-hotzone'),
    fanLoupe: $('fan-loupe'),
    fanLoupeRange: $('fan-loupe-range'),
    fanLoupeCells: $('fan-loupe-cells'),
    btnPrev: $('btn-prev'),
    btnNext: $('btn-next'),
    loading: $('loading'),
    loadingText: $('loading-text'),
    toast: $('toast'),
    settingsOverlay: $('settings-overlay'),
    volumesOverlay: $('volumes-overlay'),
    volPreview: $('vol-preview'),
    spinePreview: $('spine-preview'),
    spineImageName: $('spine-image-name'),
    spineUploadRow: $('spine-upload-row'),
    spineImageInput: $('spine-image-input'),
    settingsHint: $('settings-hint'),
    spineHeightSlider: $('spine-height-slider'),
    spineHeightValue: $('spine-height-value'),
    zoomSlider: $('zoom-slider'),
    zoomLabel: $('zoom-label'),
    pdfActualWrap: $('pdf-actual-wrap'),
    pdfActualCheckbox: $('pdf-actual-checkbox'),
    actualOverlay: $('actual-overlay'),
    actualPages: $('actual-pages'),
    actualLabel: $('actual-label'),
    btnActualClose: $('btn-actual-close'),
    epubFontWrap: $('epub-font-wrap'),
    epubFontSlider: $('epub-font-slider'),
    epubFontLabel: $('epub-font-label'),
    bgImageName: $('bg-image-name'),
    bgImageInput: $('bg-image-input'),
    putKindOverlay: $('put-kind-overlay'),
    layerPickOverlay: $('layer-pick-overlay'),
    layerPickList: $('layer-pick-list'),
    removePickOverlay: $('remove-pick-overlay'),
    removePickList: $('remove-pick-list'),
    cursorMenu: $('cursor-menu'),
    layerZoomOverlay: $('layer-zoom-overlay'),
    layerZoomBody: $('layer-zoom-body'),
    layerZoomView: $('layer-zoom-view'),
    layerZoomTitle: $('layer-zoom-title'),
    confirmOverlay: $('confirm-overlay'),
    confirmTitle: $('confirm-title'),
    confirmText: $('confirm-text'),
    spineColorRow: $('spine-color-row'),
    spineColorList: $('spine-color-list'),
    spineColorPicker: $('spine-color-picker'),
    spineWidthSlider: $('spine-width-slider'),
    spineWidthValue: $('spine-width-value'),
    spinePagesInput: $('spine-pages-input'),
    spineSettingsTitle: $('spine-settings-title'),
    shelfSettingsTitle: $('shelf-settings-title'),
    platePosSlider: $('plate-pos-slider'),
    platePosLabel: $('plate-pos-label'),
    shelfBgColorRow: $('shelf-bg-color-row'),
    shelfBgImageRow: $('shelf-bg-image-row'),
    newFilesOverlay: $('new-files-overlay'),
    newFilesList: $('new-files-list'),
    newFilesCount: $('new-files-count'),
    newFilesToggle: $('btn-newfiles-toggle'),
    excerptName: $('excerpt-name'),
    annoColorChip: $('anno-color-chip'),
    annoColorOverlay: $('anno-color-overlay'),
    annoColorList: $('anno-color-list'),
    annoColorPicker: $('anno-color-picker'),
    excerptOverlay: $('excerpt-overlay'),
    excerptDir: $('excerpt-dir'),
    excerptList: $('excerpt-list'),
    excerptNewName: $('excerpt-new-name'),
    cropOverlay: $('crop-overlay'),
    cropStage: $('crop-stage'),
    cropImage: $('crop-image'),
    cropBox: $('crop-box'),
  };

  // --- state ------------------------------------------------------------
  let books = [];
  let layers = []; // 每层书架 [{ id, name, style }]（自上而下）
  let currentFolders = []; // 已放入书架的文件夹列表
  // 标记（书签/高亮）：颜色按书存，改色作用于本书全部标记。
  let annotationColor = '#faead3';
  const ANNO_DEFAULT_COLOR = '#faead3';
  // 摘抄簿状态
  let excerptState = { dir: '', current: null, list: [] };
  // 截图书页
  let cropSrc = null;
  let cropRect = null; // 显示坐标下的 {x,y,w,h}
  let currentBook = null;
  let openData = null;
  let totalPages = 0;
  let currentPage = 1;
  let requestedPage = 1;
  let fanGroups = 0;
  let fanGroupSize = 1;
  const pdfPageCache = new Map(); // pageNum -> dataUrl
  const pdfTextCache = new Map(); // pageNum -> { items, hasText, width, height }
  let pdfBytes = null; // current book's PDF file bytes (Uint8Array)
  let resizeTimer = null; // debounce timer for shelf re-pack on resize
  let shelfScroll = 0; // 打开二级页面前书架滚动位置（退出后要回到原位，问题3）
  // 分卷：从某根子书脊进入时记下它的"左侧位置比例"，进阅读界面时按它跳到该卷起始页。
  // 只是派生值，不写进书签列表、不影响封面显示（封面仍是整本封面）。
  let pendingVolumeFrac = null;
  let pendingVolumeBookId = null;
  let shelfStyle = { background: '#fdf9ee', shelf: '#656565', backgroundImage: null }; // shelf frame style
  let zoomIndex = 2; // 0=极小 1=小 2=正常 3=大 4=特大
  const ZOOM_LEVELS = [0.6, 0.8, 1.0, 1.25, 1.5];
  const ZOOM_LABELS = ['极小', '小', '正常', '大', '特大'];
  function currentZoom() {
    return ZOOM_LEVELS[zoomIndex] || 1;
  }

  // Reading-view states.
  let pdfActual = false; // PDF "actual size" toggle
  let epubFontIndex = 3; // EPUB font level 0..6, default "正常"
  let epubPages = []; // current EPUB pagination (depends on font + size)
  const EPUB_FONT_FACTORS = [0.72, 0.85, 0.95, 1.0, 1.15, 1.3, 1.5];
  const EPUB_FONT_LABELS = ['极小', '小', '偏小', '正常', '偏大', '大', '特大'];
  const EPUB_BASE_FONT = 17;
  const PDF_RENDER_SCALE = 1.6; // must match the scale used when rendering pages
  const PDF_ACTUAL_FACTOR = 96 / 72 / PDF_RENDER_SCALE; // 1 PDF pt = 96/72 px at actual size

  function epubFontPx() {
    return Math.round(EPUB_BASE_FONT * EPUB_FONT_FACTORS[epubFontIndex] * 100) / 100;
  }

  // --- small utilities --------------------------------------------------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function isPdfType(type) {
    return type === 'pdf';
  }

  function typeLabel(type) {
    return String(type || '').toUpperCase();
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colorFor(seed) {
    let h = 0;
    const s = String(seed || 'unknown');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const hue = h % 360;
    const sat = 34 + (h % 22);
    const light = 24 + (h % 14);
    return {
      light: `hsl(${hue}, ${sat}%, ${light + 9}%)`,
      base: `hsl(${hue}, ${sat}%, ${light}%)`,
      dark: `hsl(${hue}, ${sat}%, ${Math.max(8, light - 10)}%)`,
    };
  }

  // Fixed palette the spine colors are picked from.
  const SPINE_PALETTE = [
    '#c1cbd7', '#afb0b2', '#939391', '#bfbfbf', '#e0e5df', '#b5c4b1',
    '#8696a7', '#9ca8b8', '#ececea', '#fffff4', '#96a48b', '#7b8b6f',
    '#dfd7d7', '#656565', '#d8caaf', '#c5b8a5', '#fdf9ee', '#f0ebe5',
    '#d3d4cc', '#e0cdcf', '#b7b1a5', '#a29988', '#dadad8', '#f8ebd8',
    '#965454', '#6b5152', '#f0ebe5', '#cac3bb', '#a6a6a8', '#7a7281',
    '#a27e7e', '#ead0d1', '#faead3', '#c7b8a1', '#c9c0d3', '#eee5f8',
  ];

  function spineColor(seed) {
    let h = 0;
    const s = String(seed || 'unknown');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return SPINE_PALETTE[h % SPINE_PALETTE.length];
  }

  // 「全透明」色值（装饰物用）：背景完全透明，但书脊仍占位、仍可交互（要求4）。
  const TRANSPARENT_COLOR = 'transparent';
  function isClearColor(c) {
    return String(c || '').toLowerCase() === TRANSPARENT_COLOR;
  }

  // Pick a readable text color (dark or light) for a given background hex.
  function spineTextColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return '#ffffff';
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.62 ? '#3a3428' : '#ffffff';
  }

  // 书脊宽度规则：宽度永远按页数换算（用户设定优先、上限 1000 真实宽度）。
  // 数值由主进程算好下发（metrics + 每根书脊的 spineRealWidth），渲染层只乘「缩放档 × 窗口比例」，
  // 不再自己算一遍公式，避免两边漂移；也绝不因为一排挤不下而压缩宽度（放不下由架组流动新建层）。
  let spineMetrics = {
    shelfWidth: 1408,
    minBase: 30,
    perPage: 0.21,
    scale: 0.6,
    maxWidth: 1000,
    gap: 3,
  };

  function spineWidth(pageCount) {
    const n = Number(pageCount) || 0;
    const capBase = spineMetrics.maxWidth / spineMetrics.scale;
    const base = Math.max(
      spineMetrics.minBase,
      Math.min(capBase, spineMetrics.minBase + n * spineMetrics.perPage),
    );
    return Math.round(base * spineMetrics.scale);
  }

  // 一本书脊的页数（用户设定优先）
  function spinePagesOfBook(book) {
    const set = Number(book && book.spinePages) > 0 ? Number(book.spinePages) : 0;
    return set || Number(book && book.pageCount) || 0;
  }

  // --- 固定比例（要求2b）------------------------------------------------
  // 以 1920×1080 全屏时「书架内容宽度 : 书脊单位宽度」为基准，窗口变化时按同一
  // 比例缩放书脊与间距，使单层书架显示的书脊数量恒定。
  const BASELINE_SHELF_WIDTH = 1408;
  const SPINE_GAP_BASE = 3; // 书脊间距（要求2g：由 6px 减半为 3px）

  function measureLayoutScale() {
    const w = Math.max(360, els.shelfFrame.clientWidth - SHELF_HORIZONTAL_INSET);
    return w / BASELINE_SHELF_WIDTH;
  }

  // 一次重渲染里只量一次宽度比例（见 pinLayoutScale）。逐根书脊去量的话，重建 DOM 的
  // 过程中只要内容变多出现滚动条（约 8px），同一层里先渲染的书脊就会比后渲染的宽 ~0.8%。
  let pinnedLayoutScale = null;

  function layoutScale() {
    return pinnedLayoutScale != null ? pinnedLayoutScale : measureLayoutScale();
  }

  function pinLayoutScale() {
    pinnedLayoutScale = measureLayoutScale();
    return pinnedLayoutScale;
  }

  function unpinLayoutScale() {
    pinnedLayoutScale = null;
  }

  function spineGapPx() {
    return SPINE_GAP_BASE * currentZoom() * layoutScale();
  }

  // 单个书脊的「真实宽度」：主进程已算好下发，缺失时按页数兜底算一次。
  function spineBaseWidth(book) {
    const given = Number(book && book.spineRealWidth);
    if (given > 0) return given;
    const pages =
      Number(book && book.spinePages) > 0
        ? Number(book && book.spinePages)
        : Number(book && book.pageCount) || 0;
    return spineWidth(pages);
  }

  // 单个书脊的渲染宽度 = 真实宽度 × 缩放档 × 窗口比例（不再有任何压缩）。
  function spineRenderWidth(book, extraScale = 1) {
    return Math.max(6, Math.round(spineBaseWidth(book) * currentZoom() * layoutScale() * extraScale));
  }

  // Shrink the vertical title so the whole file name fits on the spine.
  // 10% of the spine height is reserved as empty space above the text.
  function spineFontSize(nameLength, spineHeight) {
    const avail = (Number(spineHeight) || BOOK_DEFAULT_SPINE_HEIGHT) * 0.9;
    return Math.max(9, Math.min(30, Math.floor(avail / 1.15 / Math.max(1, nameLength))));
  }

  // Apply a single book's spine style (per-book image, or palette color).
  // Image is stretched to exactly the spine dimensions (要求7). Returns the
  // background color used (or null for image mode).
  function styleSpineElement(el, book) {
    const seed = book ? book.title || book.fileName : 'unknown';
    const isImg = book && book.spineMode === 'image' && book.spineDataUrl;
    if (isImg) {
      el.classList.remove('spine-clear');
      el.style.backgroundColor = '';
      el.style.backgroundImage = `url("${book.spineDataUrl}")`;
      el.style.backgroundSize = '100% 100%'; // 变形拉伸到书脊尺寸
      el.style.backgroundPosition = 'center';
      return null;
    }
    // 全透明：连书脊自带的阴影和左侧暗条一起去掉，做到真正看不见（要求4）。
    if (book && isClearColor(book.spineColor)) {
      el.classList.add('spine-clear');
      el.style.backgroundColor = 'transparent';
      el.style.backgroundImage = 'none';
      el.style.backgroundSize = '';
      el.style.backgroundPosition = '';
      return TRANSPARENT_COLOR;
    }
    el.classList.remove('spine-clear');
    const color = book && book.spineColor ? book.spineColor : spineColor(seed);
    el.style.backgroundColor = color;
    el.style.backgroundImage = 'none';
    el.style.backgroundSize = '';
    el.style.backgroundPosition = '';
    return color;
  }

  // Set a readable text color/shadow on a spine label for a given background.
  function styleSpineLabel(el, bgColor) {
    const dark = spineTextColor(bgColor) === '#3a3428';
    el.style.color = dark ? '#3a3428' : '#ffffff';
    el.style.textShadow = dark ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.6)';
  }

  function showLoading(text) {
    els.loadingText.textContent = text || '读取中…';
    els.loading.classList.remove('hidden');
  }

  function hideLoading() {
    els.loading.classList.add('hidden');
  }

  // 右下角小提示条（不挡操作，几秒后自己消失）。
  let toastTimer = null;
  function showToast(text, ms = 3200) {
    if (!els.toast || !text) return;
    els.toast.textContent = text;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
      toastTimer = null;
    }, ms);
  }

  // 从资源管理器拖进来的外部文件（types 里带 Files）：一律不让它触发默认的
  // 「导航到该文件」行为——那会把整个界面顶掉，改提示用界面里的「上传图片」。
  function isExternalFileDrag(e) {
    const types = e.dataTransfer && e.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') >= 0;
  }

  // --- folder management -----------------------------------------------
  function folderLabelText(folders) {
    if (!folders || !folders.length) return '未选择文件夹';
    if (folders.length === 1) return folders[0];
    return `${folders.length} 个文件夹`;
  }

  // Apply a { folders, books } result and re-render the shelf.
  function applyShelf(result) {
    if (!result) return;
    // 主进程下发的宽度度量（真实宽度规则）：书脊宽度只按它算，不随一排挤不下而变。
    if (result.metrics) spineMetrics = { ...spineMetrics, ...result.metrics };
    books = result.books || [];
    layers = result.layers || [];
    currentFolders = result.folders || [];
    els.folderLabel.textContent = folderLabelText(result.folders);
    // 有书、有用户新建的层、或已放入过文件夹 → 显示书架（允许空层存在，要求2f）
    const used = books.length > 0 || layers.length > 1 || (result.folders || []).length > 0;
    if (used) {
      els.empty.classList.add('hidden');
      els.bookshelf.classList.remove('hidden');
      renderShelf();
    } else {
      els.bookshelf.classList.add('hidden');
      els.empty.classList.remove('hidden');
    }
    // 启动校验发现的新文件 → 弹二级菜单勾选
    if (Array.isArray(result.pendingNew) && result.pendingNew.length) {
      openNewFilesDialog(result.pendingNew);
    }
  }

  // --- 放入书架 / 取下书架 ----------------------------------------------
  function openPutKind() {
    els.putKindOverlay.classList.remove('hidden');
  }

  function closePutKind() {
    els.putKindOverlay.classList.add('hidden');
  }

  // 让用户选择放到哪一层：显示各层标牌名；标牌同名时只显示最下方那层（要求c2）。
  // 返回层 id；用户取消返回 false；没有层返回 null（由主进程自动建第一层）。
  function pickLayer() {
    return new Promise((resolve) => {
      const seen = new Set();
      const options = [];
      for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i];
        const nm = l.name || '书架';
        if (seen.has(nm)) continue;
        seen.add(nm);
        options.unshift(l);
      }
      if (!options.length) {
        resolve(null);
        return;
      }
      const list = els.layerPickList;
      list.innerHTML = '';
      for (const l of options) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-light btn-block pick-item';
        btn.textContent = l.name || '书架';
        btn.addEventListener('click', () => {
          els.layerPickOverlay.classList.add('hidden');
          els.layerPickOverlay._resolve = null;
          resolve(l.id);
        });
        list.appendChild(btn);
      }
      els.layerPickOverlay._resolve = () => resolve(false);
      els.layerPickOverlay.classList.remove('hidden');
    });
  }

  async function putOnShelf(kind) {
    closePutKind();
    // 选文件夹：不再问「放入哪一层」——主进程会按「文件所在目录」自动分成多个架组
    if (kind === 'folder') {
      const folder = await api.selectFolder();
      if (!folder) return;
      showLoading('正在放入书架…');
      try {
        const result = await api.scan(folder);
        applyShelf(result);
        const info = result && result.addInfo;
        if (info) {
          if (info.files > 0) {
            showToast(
              `已放入 ${info.files} 个文件，按目录分成 ${info.groups} 个架组。` +
                (info.readd ? '（这个文件夹以前取下过的书也一并放回了）' : ''),
            );
          } else if (info.empty) {
            showToast('这个文件夹里没有支持的电子书文件（PDF、EPUB、TXT、MOBI、MD）。已记住它，以后新增文件会提示你。');
          } else {
            showToast('这个文件夹里的文件都已经在书架上了。');
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        hideLoading();
      }
      return;
    }
    const files = await api.selectFiles();
    if (!files || !files.length) return;
    const layerId = await pickLayer();
    if (layerId === false) return; // 用户取消选层
    showLoading('正在放入书架…');
    try {
      // 单个/多个文件仍由用户选层；主进程写盘前已按「架组流动」排好书脊
      applyShelf(await api.addFiles(files, layerId));
    } catch (err) {
      console.error(err);
    } finally {
      hideLoading();
    }
  }

  // --- 启动时发现的新文件 -----------------------------------------------
  let newFileGroups = []; // 当前弹窗里的 [{ folder, files }]
  let newFilesAllChecked = true;

  // 二级菜单：勾选要加入书架的新文件。
  // 勾选的 → 加入书架（按所在目录归入对应架组）；
  // 未勾选的 → 点「添加所选」后记入黑名单，以后不再询问；
  // 点「取消」→ 本次不作任何改动，下次启动仍会询问。
  function openNewFilesDialog(groups) {
    newFileGroups = groups;
    newFilesAllChecked = true;
    const list = els.newFilesList;
    list.innerHTML = '';
    let total = 0;
    for (const g of groups) {
      const head = document.createElement('div');
      head.className = 'newfiles-group';
      head.textContent = `📁 ${g.folder}`;
      list.appendChild(head);
      for (const file of g.files) {
        total += 1;
        const label = document.createElement('label');
        label.className = 'pick-item pick-check newfiles-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        cb.value = file;
        const span = document.createElement('span');
        // 显示相对这个文件夹的路径：带子目录层级，能看出它会归到哪个架组
        span.textContent = file.startsWith(g.folder)
          ? file.slice(g.folder.length).replace(/^[\\/]+/, '')
          : file;
        span.title = file;
        label.appendChild(cb);
        label.appendChild(span);
        list.appendChild(label);
      }
    }
    els.newFilesCount.textContent = `（共 ${total} 个）`;
    els.newFilesToggle.textContent = '全不选';
    els.newFilesOverlay.classList.remove('hidden');
  }

  function newFilesSelection() {
    const add = [];
    const ignore = [];
    els.newFilesList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      if (cb.checked) add.push(cb.value);
      else ignore.push(cb.value);
    });
    return { add, ignore };
  }

  function toggleNewFilesChecks() {
    newFilesAllChecked = !newFilesAllChecked;
    els.newFilesList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.checked = newFilesAllChecked;
    });
    els.newFilesToggle.textContent = newFilesAllChecked ? '全不选' : '全选';
  }

  async function confirmNewFiles() {
    const { add, ignore } = newFilesSelection();
    if (!add.length && !ignore.length) return;
    showLoading('正在加入书架…');
    try {
      const result = await api.addNewFiles({ add, ignore });
      els.newFilesOverlay.classList.add('hidden');
      newFileGroups = [];
      applyShelf(result);
      showToast(
        `已加入 ${add.length} 个文件` +
          (ignore.length ? `；未勾选的 ${ignore.length} 个已记入黑名单，以后不再询问。` : '。'),
      );
    } catch (err) {
      console.error(err);
    } finally {
      hideLoading();
    }
  }

  // 取消：主进程什么都不改，这些文件下次启动仍会询问。
  function cancelNewFiles() {
    els.newFilesOverlay.classList.add('hidden');
    newFileGroups = [];
    showToast('本次没有改动，下次启动仍会询问这些新文件。');
  }

  // 取下书架：勾选文件 / 文件夹的弹窗（要求d）。
  function pickRemoveItems() {
    return new Promise((resolve) => {
      const list = els.removePickList;
      list.innerHTML = '';
      const groups = [];
      for (const f of currentFolders) groups.push({ kind: 'folder', value: f, label: f });
      for (const b of books) {
        groups.push({ kind: 'file', value: b.path, label: b.title || b.fileName });
      }
      if (!groups.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = '书架是空的。';
        list.appendChild(p);
      }
      for (const g of groups) {
        const label = document.createElement('label');
        label.className = 'pick-item pick-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.dataset.kind = g.kind;
        cb.value = g.value;
        const span = document.createElement('span');
        span.textContent = (g.kind === 'folder' ? '📁 ' : '📄 ') + g.label;
        label.appendChild(cb);
        label.appendChild(span);
        list.appendChild(label);
      }
      const confirm = $('btn-remove-confirm');
      const cancel = $('btn-remove-cancel');
      const cleanup = () => {
        confirm.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        els.removePickOverlay.classList.add('hidden');
      };
      const onOk = () => {
        const folders = [];
        const files = [];
        list.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
          if (!cb.checked) return;
          if (cb.dataset.kind === 'folder') folders.push(cb.value);
          else files.push(cb.value);
        });
        cleanup();
        resolve(folders.length || files.length ? { folders, files } : null);
      };
      const onCancel = () => {
        cleanup();
        resolve(null);
      };
      confirm.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      els.removePickOverlay.classList.remove('hidden');
    });
  }

  async function takeOffShelf() {
    const payload = await pickRemoveItems();
    if (!payload) return;
    showLoading('正在取下书架…');
    try {
      applyShelf(await api.removeItems(payload));
    } catch (err) {
      console.error(err);
    } finally {
      hideLoading();
    }
  }

  // 增加一层空书架（要求2d）。
  async function addLayer() {
    try {
      applyShelf(await api.createLayer());
    } catch (err) {
      console.error(err);
    }
  }

  // 单击标牌 → 就地改名（上限 6 字，要求2c）。
  function renameLayer(layer) {
    const plate = els.shelves.querySelector(
      `.shelf[data-layer-id="${layer.id}"] .shelf-plate`,
    );
    if (!plate) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'shelf-plate-input';
    input.maxLength = 6;
    input.value = layer.name || '书架';
    // 保持与铭牌相同的水平位置和长度（钉在搁板上的同一处）
    input.style.left = plate.style.left;
    input.style.transform = plate.style.transform;
    const plateWidth = plate.getBoundingClientRect().width;
    if (plateWidth > 0) input.style.width = Math.round(plateWidth) + 'px';
    plate.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = async () => {
      if (done) return;
      done = true;
      const name = (input.value || '').trim().slice(0, 6) || '书架';
      try {
        applyShelf(await api.updateLayer(layer.id, { name }));
      } catch (err) {
        console.error(err);
        renderShelf();
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        done = true;
        renderShelf();
      }
    });
    input.addEventListener('blur', commit);
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  // Restore the shelf rendered on the previous launch (persisted rendered
  // data, not the files themselves), so no folder needs to be re-selected.
  async function restoreBookshelf() {
    try {
      applyShelf(await api.restore());
    } catch (err) {
      console.error(err);
    }
  }

  // --- settings (spine style + shelf style) ----------------------------
  let pendingImage = null; // image chosen in the spine-settings dialog
  let pendingImageExt = null; // image file extension (e.g. '.png')
  let pendingHeight = 353; // spine height being edited in the dialog
  let pendingColor = null; // 书脊颜色（null = 自动配色板）
  let pendingPages = 0; // 书脊宽度换算用的页数
  let pendingDecorationLayer = null; // 非空 = 正在添加装饰物到该层
  let pendingTargetBook = null; // 正在编辑样式的那根书脊（点封面 ⚙ 或点装饰物打开时记下）
  let targetLayerId = null; // 书架样式窗的目标层（null = 全局）
  const SHELF_PITCH = 419; // matches .shelf-books min-height (381 * 1.1)
  const SPINE_HEIGHT_MIN = Math.round(SHELF_PITCH * 0.3);
  const SPINE_HEIGHT_MAX = Math.round(SHELF_PITCH * 0.95);
  const BOOK_DEFAULT_SPINE_HEIGHT = 353; // 110% of old default 321

  function applyShelfStyle(style) {
    const s = style || {};
    document.documentElement.style.setProperty('--bg', s.background || '#fdf9ee');
    document.documentElement.style.setProperty('--shelf', s.shelf || '#656565');
    document.documentElement.style.setProperty(
      '--bg-img',
      s.backgroundImage ? `url("${s.backgroundImage}")` : 'none',
    );
  }

  function applyZoom() {
    document.documentElement.style.setProperty('--zoom', currentZoom());
    if (els.zoomSlider) els.zoomSlider.value = zoomIndex;
    if (els.zoomLabel) els.zoomLabel.textContent = ZOOM_LABELS[zoomIndex] || '正常';
  }

  function currentSettings() {
    return { shelfStyle, zoomIndex, epubFontIndex };
  }

  async function persistSettings() {
    try {
      await api.setSettings(currentSettings());
    } catch (err) {
      console.error(err);
    }
  }

  function setZoomIndex(i) {
    zoomIndex = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, Math.round(Number(i))));
    applyZoom();
    if (books.length) renderShelf(books);
    persistSettings();
  }

  function loadSettings() {
    return api
      .getSettings()
      .then((s) => {
        const sh = (s && s.shelfStyle) || {};
        shelfStyle = {
          background: sh.background || '#fdf9ee',
          shelf: sh.shelf || '#656565',
          backgroundImage: sh.backgroundImage || null,
          platePos: Math.max(0, Math.min(6, Number(sh.platePos) || 0)),
          align: sh.align || 'center',
        };
        zoomIndex = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, Number(s && s.zoomIndex) || 2));
        epubFontIndex = clamp(Number((s && s.epubFontIndex) != null ? s.epubFontIndex : 3), 0, EPUB_FONT_FACTORS.length - 1);
        if (els.epubFontSlider) els.epubFontSlider.value = epubFontIndex;
        if (els.epubFontLabel) els.epubFontLabel.textContent = EPUB_FONT_LABELS[epubFontIndex];
        applyShelfStyle(shelfStyle);
        applyZoom();
        if (books.length) renderShelf(books);
      })
      .catch(() => {});
  }

  // 书脊宽度 <-> 页数 互算（要求2h：可改宽度，也可输入页数换算宽度）
  const SPINE_WIDTH_MIN_BASE = spineWidth(0);
  const SPINE_WIDTH_MAX_BASE = spineWidth(99999);
  function pagesFromWidth(baseW) {
    const raw = (Number(baseW) / spineMetrics.scale - spineMetrics.minBase) / spineMetrics.perPage;
    return Math.max(0, Math.min(99999, Math.round(raw)));
  }
  function widthFromPages(pages) {
    return spineWidth(pages);
  }

  function buildColorList() {
    if (!els.spineColorList || els.spineColorList.childElementCount) return;
    SPINE_PALETTE.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = c;
      b.dataset.color = c;
      b.title = c;
      b.addEventListener('click', () => setPendingColor(c));
      els.spineColorList.appendChild(b);
    });
    // 「全透明」色块：和颜色一样以方形给出，书脊样式和装饰物样式里都一直显示（要求4）。
    const clear = document.createElement('button');
    clear.className = 'swatch swatch-clear';
    clear.dataset.color = TRANSPARENT_COLOR;
    clear.title = '全透明';
    clear.addEventListener('click', () => setPendingColor(TRANSPARENT_COLOR));
    els.spineColorList.appendChild(clear);
  }

  function setPendingColor(c) {
    pendingColor = c || null;
    // input[type=color] 不接受 transparent，只有十六进制色才写回取色器。
    if (els.spineColorPicker && /^#[0-9a-f]{6}$/i.test(String(c || ''))) {
      els.spineColorPicker.value = c;
    }
    els.spineColorList.querySelectorAll('.swatch').forEach((s) => {
      s.classList.toggle('active', !!c && s.dataset.color.toLowerCase() === String(c).toLowerCase());
    });
    updateSpinePreview();
  }

  function updateSpinePreview() {
    const mode = document.querySelector('input[name="spine-mode"]:checked')?.value || 'color';
    const useImage = mode === 'image' && pendingImage;
    // 宽度上限放宽后，预览可能很宽：高度和宽度同用一个缩放比，保证两边都塞得进面板。
    const previewWidthPx = widthFromPages(pendingPages);
    const previewScale = Math.min(220 / SPINE_HEIGHT_MAX, 150 / Math.max(1, previewWidthPx));
    const previewH = Math.round(pendingHeight * previewScale);
    els.spinePreview.style.height = previewH + 'px';
    els.spinePreview.style.width = Math.max(10, Math.round(previewWidthPx * previewScale)) + 'px';
    els.spinePreview.innerHTML = '';
    const bgColor = styleSpineElement(els.spinePreview, {
      spineMode: useImage ? 'image' : 'color',
      spineDataUrl: useImage ? pendingImage : null,
      spineColor: pendingColor,
      title: '示例书名',
      fileName: '示例书名',
    });
    if (!useImage) {
      const t = document.createElement('div');
      t.className = 'spine-title';
      t.textContent = '示例书名';
      t.style.fontSize = Math.max(11, Math.round(previewH * 0.06)) + 'px';
      t.style.paddingTop = Math.round(previewH * 0.1) + 'px';
      styleSpineLabel(t, bgColor);
      els.spinePreview.appendChild(t);
    }
    els.spineUploadRow.style.display = mode === 'image' ? 'flex' : 'none';
    if (els.spineColorRow) els.spineColorRow.style.display = mode === 'image' ? 'none' : 'flex';
    // 预览要是全透明就看不见了，用虚线框提示一下。
    els.spinePreview.classList.toggle('preview-clear', !useImage && isClearColor(pendingColor));
    if (els.spineWidthValue) els.spineWidthValue.textContent = widthFromPages(pendingPages) + 'px';
  }

  // 打开书脊样式窗（要求2h）；传 decorationLayerId 时为「新增装饰物样式」，
  // 传 targetBook 可编辑一个已经存在的书脊/装饰物。
  function openSettings(decorationLayerId, targetBook) {
    buildColorList();
    pendingDecorationLayer =
      decorationLayerId && typeof decorationLayerId === 'string' ? decorationLayerId : null;
    const book = targetBook
      ? targetBook
      : pendingDecorationLayer
        ? {}
        : currentBook || {};
    pendingTargetBook = targetBook || null;
    const isDeco = !!pendingDecorationLayer || !!book.decoration;
    pendingImage = book.spineMode === 'image' ? book.spineDataUrl || null : null;
    pendingImageExt = null;
    pendingHeight = book.spineHeight || BOOK_DEFAULT_SPINE_HEIGHT;
    pendingColor = book.spineColor || null;
    pendingPages =
      Number(book.spinePages) > 0 ? Number(book.spinePages) : Number(book.pageCount) || 0;
    const mode = book.spineMode === 'image' ? 'image' : 'color';
    document.querySelectorAll('input[name="spine-mode"]').forEach((r) => {
      r.checked = r.value === mode;
    });
    if (els.spineSettingsTitle) {
      els.spineSettingsTitle.textContent = isDeco ? '装饰物样式设置' : '书脊样式设置';
    }
    els.spineImageName.textContent = pendingImage ? '已选择图片' : '未选择图片';
    els.settingsHint.textContent = '';
    if (els.spineHeightSlider) {
      els.spineHeightSlider.min = SPINE_HEIGHT_MIN;
      els.spineHeightSlider.max = SPINE_HEIGHT_MAX;
      els.spineHeightSlider.value = pendingHeight;
      if (els.spineHeightValue) els.spineHeightValue.textContent = pendingHeight + 'px';
    }
    if (els.spineWidthSlider) {
      els.spineWidthSlider.min = SPINE_WIDTH_MIN_BASE;
      els.spineWidthSlider.max = SPINE_WIDTH_MAX_BASE;
      els.spineWidthSlider.value = widthFromPages(pendingPages);
    }
    if (els.spinePagesInput) els.spinePagesInput.value = pendingPages;
    pendingVolumes = null; // 分卷设置只在打开二级页面后才提交（避免带上一本书的设置）
    pendingVolumeImages = null;
    pendingVolumeImageIndex = -1;
    updateVolumesStateLabel();
    if (els.spineColorPicker && /^#[0-9a-f]{6}$/i.test(String(pendingColor || ''))) {
      els.spineColorPicker.value = pendingColor;
    }
    setPendingColor(pendingColor);
    els.settingsOverlay.classList.remove('hidden');
  }

  function closeSettings() {
    els.settingsOverlay.classList.add('hidden');
    pendingDecorationLayer = null;
    pendingTargetBook = null;
  }

  // 分卷那一行的状态文字：未启用 / 已分 N 卷（含刚在二级页面里改过但还没「应用」的状态）
  function updateVolumesStateLabel() {
    const el = $('spine-volumes-state');
    if (!el) return;
    const v = pendingVolumes || (pendingTargetBook || currentBook || {}).volumes || null;
    if (v && v.enabled) {
      el.textContent = `已分 ${v.count} 卷`;
      el.classList.remove('muted');
    } else {
      el.textContent = '未启用';
      el.classList.add('muted');
    }
  }

  // --- 分卷（书脊样式设置的二级页面）--------------------------------------
  const VOLUME_COUNT_MAX = 12;
  let pendingVolumes = null; // { enabled, count, items:[{w,color,imageFile}] }
  let pendingVolumeImages = null; // 每卷新上传的图片 {dataUrl, ext} / null(清除) / undefined(不变)
  let pendingVolumeImageIndex = -1; // 正在等图片文件选择的卷

  function cloneVolumes(v, count, fallbackColor) {
    const src = v && Array.isArray(v.items) ? v.items : [];
    const items = [];
    for (let i = 0; i < count; i += 1) {
      const it = src[i] || {};
      items.push({
        w: Number(it.w) > 0 ? Number(it.w) : 40,
        color: it.color || fallbackColor || null,
        imageFile: it.imageFile || null,
      });
    }
    return { enabled: !!(v && v.enabled), count, items };
  }

  function openVolumes() {
    const book = pendingTargetBook || currentBook || {};
    const target = pendingDecorationLayer ? {} : book;
    const color = target.spineColor || spineColor(target.title || target.fileName || 'x');
    pendingVolumes = cloneVolumes(target.volumes, target.volumes?.count || 2, color);
    pendingVolumeImages = [];
    const countEl = $('vol-count');
    const enabledEl = $('vol-enabled');
    if (countEl) {
      countEl.max = String(VOLUME_COUNT_MAX);
      countEl.value = String(Math.max(1, Math.min(VOLUME_COUNT_MAX, pendingVolumes.count || 2)));
    }
    if (enabledEl) enabledEl.checked = !!pendingVolumes.enabled;
    renderVolumeList();
    els.volumesOverlay.classList.remove('hidden');
  }

  // discard = true 时丢弃本次修改（「取消」按钮）；「确定」/✕/背景点击都保留，
  // 等样式窗点「应用」时才真正落盘。
  function closeVolumes(discard) {
    els.volumesOverlay.classList.add('hidden');
    if (discard) {
      pendingVolumes = null;
      pendingVolumeImages = null;
    }
    pendingVolumeImageIndex = -1;
  }

  function renderVolumeList() {
    const host = $('vol-list');
    if (!host || !pendingVolumes) return;
    const countEl = $('vol-count');
    const count = Math.max(1, Math.min(VOLUME_COUNT_MAX, Number(countEl?.value) || 1));
    // 卷数变化时保留已有设置（多出来的补默认）
    pendingVolumes = cloneVolumes(pendingVolumes, count, pendingVolumes.items[0]?.color || null);
    if ($('vol-count-value')) $('vol-count-value').textContent = count + ' 卷';
    host.innerHTML = '';
    const images = pendingVolumeImages || [];
    const totalW = pendingVolumes.items.reduce((a, it) => a + (Number(it.w) > 0 ? Number(it.w) : 40), 0) || 1;
    const book0 = pendingTargetBook || currentBook || {};
    const realW = Number(book0.spineRealWidth) > 0 ? Number(book0.spineRealWidth) : spineWidth(spinePagesOfBook(book0));
    for (let i = 0; i < count; i += 1) {
      const it = pendingVolumes.items[i];
      const row = document.createElement('div');
      row.className = 'vol-row';
      row.dataset.index = String(i);

      const label = document.createElement('span');
      label.className = 'vol-row-label';
      label.textContent = `第 ${i + 1} 卷`;
      row.appendChild(label);

      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'vol-width';
      range.min = '4';
      range.max = '200';
      range.step = '1';
      range.value = String(Math.round(Number(it.w) || 40));
      const value = document.createElement('span');
      value.className = 'vol-width-value muted';
      const px = Math.max(1, Math.round((realW * (Number(it.w) || 40)) / totalW));
      value.textContent = `≈${px}px`;
      range.addEventListener('input', () => {
        it.w = Number(range.value) || 40;
        renderVolumeList();
      });
      row.appendChild(range);
      row.appendChild(value);

      const color = document.createElement('input');
      color.type = 'color';
      color.className = 'vol-color';
      color.value = /^#[0-9a-f]{6}$/i.test(String(it.color || ''))
        ? it.color
        : (pendingVolumes.items[0].color || '#c5b8a5');
      color.addEventListener('input', () => {
        it.color = color.value;
        renderVolumePreview();
      });
      row.appendChild(color);

      const imgBtn = document.createElement('button');
      imgBtn.type = 'button';
      imgBtn.className = 'btn btn-secondary vol-image';
      imgBtn.textContent = '图片…';
      const imgName = document.createElement('span');
      imgName.className = 'vol-image-name muted';
      const pendingImg = images[i];
      imgName.textContent = pendingImg && pendingImg.dataUrl
        ? '已选新图片'
        : it.imageFile
          ? '有图片'
          : '无';
      imgBtn.addEventListener('click', () => {
        pendingVolumeImageIndex = i;
        $('vol-image-input').click();
      });
      row.appendChild(imgBtn);
      row.appendChild(imgName);

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn btn-ghost vol-clear';
      clearBtn.textContent = '清除图片';
      clearBtn.addEventListener('click', () => {
        pendingVolumeImages[i] = null; // 明确清除
        it.imageFile = null;
        renderVolumeList();
      });
      row.appendChild(clearBtn);

      host.appendChild(row);
    }
    renderVolumePreview();
  }

  // --- 制作书脊（内置书脊生成器 bookspine-maker）----------------------------
  // 它整块内置在 app 里（modules/bookspine-maker → resources/bookspine-maker），
  // 点这里就在我们进程里开一块它的窗口；它做完点「📚 上传到书架」，
  // 主进程监听共享收件箱并把结果自动设为这本书的书脊。
  async function openSpineMaker() {
    const target = pendingTargetBook || currentBook || null;
    if (!target || !target.id) {
      showToast('请先打开一本书的书脊样式设置，再点「制作书脊」。');
      return;
    }
    try {
      const res = await api.openSpineMaker(target.id);
      if (res && res.ok) {
        showToast(
          res.reused
            ? '书脊生成器已在打开：在它里面点「📚 上传到书架」，这里会自动收下。'
            : '已打开书脊生成器：在它里面点「📚 上传到书架」，这里会自动设为本书书脊。',
        );
      } else {
        showToast(`打不开书脊生成器：${(res && res.error) || '未知错误'}`);
      }
    } catch (err) {
      showToast('打不开书脊生成器：' + (err?.message || err));
    }
  }

  // 二级页面里为某一卷选图片（先记下 dataURL，点「应用」时才落盘）
  function onVolumeImagePicked(file) {
    if (!file || pendingVolumeImageIndex < 0) return;
    if (!file.type.startsWith('image/')) {
      $('vol-hint').textContent = '请选择图片文件（png / jpg / gif / webp）。';
      return;
    }
    const ext = file.name ? '.' + file.name.split('.').pop().toLowerCase() : '.png';
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
      $('vol-hint').textContent = '仅支持 png / jpg / gif / webp 图片。';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!pendingVolumeImages) pendingVolumeImages = [];
      pendingVolumeImages[pendingVolumeImageIndex] = { dataUrl: reader.result, ext };
      renderVolumeList();
    };
    reader.readAsDataURL(file);
  }

  function renderVolumePreview() {    const host = $('vol-preview');
    if (!host || !pendingVolumes) return;
    const book0 = pendingTargetBook || currentBook || {};
    const href = 160;
    const realW = Number(book0.spineRealWidth) > 0 ? Number(book0.spineRealWidth) : 60;
    const height = 220;
    host.innerHTML = '';
    host.className = 'spine vol-preview';
    host.style.height = height + 'px';
    host.style.width = Math.max(24, Math.min(220, Math.round((href * realW) / Math.max(1, book0.spineHeight || 353)))) + 'px';
    const enabled = $('vol-enabled')?.checked;
    const color = book0.spineColor || spineColor(book0.title || book0.fileName || 'x');
    if (!enabled) {
      host.style.border = 'none';
      host.style.background = color;
      const t = document.createElement('div');
      t.className = 'spine-title';
      t.textContent = '示例书名';
      t.style.fontSize = '12px';
      styleSpineLabel(t, color);
      host.appendChild(t);
      return;
    }
    const images = pendingVolumeImages || [];
    const preview = {
      spineMode: book0.spineMode === 'image' ? 'image' : 'color',
      spineDataUrl: book0.spineDataUrl || null,
      volumes: { ...pendingVolumes, enabled: true, frame: VOLUME_FRAME_PX },
      spineColor: color,
      title: book0.title || '示例书名',
      fileName: book0.fileName || '',
      volumeDataUrls: pendingVolumes.items.map((it, i) => {
        const p = images[i];
        if (p && p.dataUrl) return p.dataUrl;
        return null; // 预览里不显示原图切片，保持轻量
      }),
    };
    const w = parseInt(host.style.width, 10) || 40;
    renderSplitSpine(host, preview, w, height, color);
  }

  async function saveSettings() {
    const mode = document.querySelector('input[name="spine-mode"]:checked')?.value || 'color';
    if (mode === 'image' && !pendingImage) {
      els.settingsHint.textContent = '请先上传一张图片，或改选「彩色书脊」。';
      return;
    }
    const height = Math.max(
      SPINE_HEIGHT_MIN,
      Math.min(SPINE_HEIGHT_MAX, Number(pendingHeight) || BOOK_DEFAULT_SPINE_HEIGHT),
    );
    const style = {
      mode: mode === 'image' ? 'image' : 'color',
      imageDataUrl: mode === 'image' ? pendingImage : null,
      imageExt: pendingImageExt,
      height,
      color: mode === 'color' ? pendingColor : null,
      pages: Number(pendingPages) > 0 ? Math.round(Number(pendingPages)) : null,
    };
    // 只有在二级页面里动过分卷，才把分卷设置一起提交
    if (pendingVolumes) {
      style.volumes = {
        ...pendingVolumes,
        enabled: !!$('vol-enabled')?.checked || !!pendingVolumes.enabled,
      };
      style.volumeImages = (pendingVolumeImages || []).map((v) => v || null);
    }
    try {
      if (pendingDecorationLayer) {
        // 主进程已按架组流动排好层
        applyShelf(await api.createDecoration(pendingDecorationLayer, style));
      } else {
        // 正在编辑的书脊：优先用打开设置时记下的目标，避免误改到别的书。
        const target = pendingTargetBook || currentBook;
        if (!target) return;
        const result = await api.setSpineStyle(target.id, style);
        target.spineHeight = height;
        target.spineMode = style.mode;
        if (result && result.books) applyShelf(result);
        else renderShelf();
      }
      closeSettings();
    } catch (err) {
      console.error(err);
    }
  }

  // 「上传图片」与「制作书脊」收到图片后走**同一套逻辑**：
  // 记下图片与其扩展名 → 切到「使用图片」模式 → 更新状态文字与预览。
  // 这样两条路径后续「应用」的行为完全一致（否则「应用」会因为 pendingImage 为空而报
  // 「请先上传一张图片」）。
  function acceptSpineImage(dataUrl, ext) {
    if (!dataUrl) return false;
    pendingImage = dataUrl;
    pendingImageExt = ext || '.png';
    const radio = document.querySelector('input[name="spine-mode"][value="image"]');
    if (radio && !radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true })); // change → updateSpinePreview
    }
    els.spineImageName.textContent = '已选择图片';
    els.settingsHint.textContent = '';
    updateSpinePreview();
    return true;
  }

  function onSpineImagePicked(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      els.settingsHint.textContent = '请选择图片文件（png / jpg / gif / webp）。';
      return;
    }
    const ext = file.name ? ('.' + file.name.split('.').pop().toLowerCase()) : '.png';
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
      els.settingsHint.textContent = '仅支持 png / jpg / gif / webp 图片。';
      return;
    }
    pendingImageExt = ext;
    const reader = new FileReader();
    reader.onload = () => {
      acceptSpineImage(reader.result, ext);
    };
    reader.onerror = () => {
      els.settingsHint.textContent = '读取图片失败，请重试。';
    };
    reader.readAsDataURL(file);
  }

  // --- shelf style settings (colors + background image) ------------------
  const SHELF_STYLE_DEFAULTS = {
    background: '#fdf9ee',
    shelf: '#656565',
    backgroundImage: null,
  };
  let pendingBgImage = null; // background image chosen in the dialog

  function setBgImageLabel() {
    els.bgImageName.textContent = pendingBgImage ? '已选择图片' : '未使用图片';
  }

  function syncColorInputs(colorInput, hexInput) {
    colorInput.addEventListener('input', () => {
      hexInput.value = colorInput.value;
    });
    hexInput.addEventListener('input', () => {
      const v = hexInput.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) {
        colorInput.value = v.startsWith('#') ? v : '#' + v;
      }
    });
    hexInput.addEventListener('change', () => {
      const v = hexInput.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) {
        hexInput.value = v.startsWith('#') ? v : '#' + v;
        colorInput.value = hexInput.value;
      }
    });
  }

  const PLATE_POS_LABELS = ['居左', '偏左', '左中', '居中', '右中', '偏右', '居右'];

  // 书架样式窗：layerId 为空 = 全局（顶栏按钮）；有值 = 单层（右键），
  // 单层模式隐藏「背景颜色 / 背景图片」（要求2e1）。
  function openShelfStyleSettings(layerId) {
    // 传进来的必须是层 id 字符串：把事件对象当成 layerId 传进来会让这个窗口
    // 误判成「本层书架样式」（隐藏背景颜色/图片），所以这里再兜一层。
    targetLayerId = typeof layerId === 'string' && layerId ? layerId : null;
    const layer = targetLayerId ? layers.find((l) => l.id === targetLayerId) : null;
    const ls = layer ? effectiveLayerStyle(layer) : shelfStyle;
    const bgColor = $('shelf-bg-color');
    const bgHex = $('shelf-bg-hex');
    const shelfColor = $('shelf-color-picker');
    const shelfHex = $('shelf-color-hex');
    bgColor.value = shelfStyle.background;
    bgHex.value = shelfStyle.background;
    shelfColor.value = ls.shelf || SHELF_STYLE_DEFAULTS.shelf;
    shelfHex.value = ls.shelf || SHELF_STYLE_DEFAULTS.shelf;
    pendingBgImage = shelfStyle.backgroundImage || null;
    setBgImageLabel();
    if (els.shelfSettingsTitle) {
      els.shelfSettingsTitle.textContent = targetLayerId ? '本层书架样式' : '书架样式设置';
    }
    els.shelfBgColorRow.classList.toggle('hidden', !!targetLayerId);
    els.shelfBgImageRow.classList.toggle('hidden', !!targetLayerId);
    $('btn-reset-shelf-style').classList.toggle('hidden', !!targetLayerId);
    const pos = Math.max(0, Math.min(6, Number(ls.platePos) || 0));
    els.platePosSlider.value = pos;
    els.platePosLabel.textContent = PLATE_POS_LABELS[pos];
    setAlignIcon(ls.align || 'center');
    $('shelf-settings-overlay').classList.remove('hidden');
  }

  function setAlignIcon(align) {
    document.querySelectorAll('.align-icon').forEach((b) => {
      b.classList.toggle('active', b.dataset.align === align);
    });
  }

  function currentAlign() {
    const active = document.querySelector('.align-icon.active');
    return active ? active.dataset.align : 'center';
  }

  function closeShelfStyleSettings() {
    $('shelf-settings-overlay').classList.add('hidden');
    targetLayerId = null;
  }

  function resetShelfStyle() {
    shelfStyle = { ...SHELF_STYLE_DEFAULTS, backgroundImage: null };
    pendingBgImage = null;
    $('shelf-bg-color').value = shelfStyle.background;
    $('shelf-bg-hex').value = shelfStyle.background;
    $('shelf-color-picker').value = shelfStyle.shelf;
    $('shelf-color-hex').value = shelfStyle.shelf;
    els.platePosSlider.value = 0;
    els.platePosLabel.textContent = PLATE_POS_LABELS[0];
    setAlignIcon('center');
    setBgImageLabel();
  }

  async function saveShelfStyle() {
    const read = (colorInput, hexInput, fallback) => {
      const v = hexInput.value.trim();
      return /^#?[0-9a-fA-F]{6}$/.test(v) ? (v.startsWith('#') ? v : '#' + v) : colorInput.value || fallback;
    };
    const shelfColor = read($('shelf-color-picker'), $('shelf-color-hex'), SHELF_STYLE_DEFAULTS.shelf);
    const platePos = Math.max(0, Math.min(6, Number(els.platePosSlider.value) || 0));
    const align = currentAlign();
    try {
      if (targetLayerId) {
        // 只改这一层的渲染信息文件（要求2e1）
        applyShelf(await api.updateLayer(targetLayerId, { style: { shelf: shelfColor, platePos, align } }));
      } else {
        shelfStyle = {
          background: read($('shelf-bg-color'), $('shelf-bg-hex'), SHELF_STYLE_DEFAULTS.background),
          shelf: shelfColor,
          backgroundImage: pendingBgImage || null,
          platePos,
          align,
        };
        applyShelfStyle(shelfStyle);
        await persistSettings();
        renderShelf();
      }
      closeShelfStyleSettings();
    } catch (err) {
      console.error(err);
    }
  }

  function onBgImagePicked(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      pendingBgImage = reader.result;
      setBgImageLabel();
    };
    reader.readAsDataURL(file);
  }

  // Horizontal insets between the shelf frame edge and the spines:
  // Shelves padding (10×2) + shelf-books padding (6×2).
  const SHELF_HORIZONTAL_INSET = 32;

  // No placeholder (fake) books any more: each shelf only holds real spines,
  // and rows are centered within the shelf width (要求8 / 要求9).

  // 生效的层样式 = 全局书架样式 叠加 本层样式（右键单层优先级更高）。
  function effectiveLayerStyle(layer) {
    const s = shelfStyle || {};
    const l = (layer && layer.style) || {};
    return {
      shelf: l.shelf || s.shelf || '#656565',
      platePos: Number.isFinite(l.platePos) ? l.platePos : Number(s.platePos) || 0,
      align: l.align || s.align || 'center',
    };
  }

  const ALIGN_CSS = { left: 'flex-start', center: 'center', right: 'flex-end' };

  // 铭牌水平位置：7 档（0=居左 … 6=居右），最左/最右各留出搁板总长的 5% 余量。
  // left 定位 + translateX（按自身宽度百分比）即可让两端都不越界。
  const PLATE_MARGIN_PCT = 5;
  function applyPlatePosition(el, platePos) {
    const p = Math.max(0, Math.min(6, Number(platePos) || 0)) / 6;
    const span = 100 - PLATE_MARGIN_PCT * 2; // 90
    el.style.left = (PLATE_MARGIN_PCT + p * span).toFixed(3) + '%';
    el.style.transform = `translateX(-${(p * 100).toFixed(3)}%)`;
  }

  // 新建装饰物的默认样子：宽度按页数换算到接近上限（更像一块装饰），颜色随机取色板。
  const DECO_DEFAULT_PAGES = 400;
  function randomPaletteColor() {
    return SPINE_PALETTE[Math.floor(Math.random() * SPINE_PALETTE.length)] || '#c5b8a5';
  }

  // 当前屏幕（视口）里最上面那一层书架：新装饰物加到这一层。
  // 层整体在视口上方（bottom 已经滚过去）时跳过，第一个还有露出的层就是答案。
  function topVisibleLayerId() {
    const shelves = [...els.shelves.querySelectorAll('.shelf')];
    if (!shelves.length) return layers.length ? layers[0].id : null;
    if (!els.bookshelf) return shelves[0].dataset.layerId;
    const top = els.bookshelf.getBoundingClientRect().top;
    for (const el of shelves) {
      if (el.getBoundingClientRect().bottom > top + 1) return el.dataset.layerId;
    }
    return shelves[shelves.length - 1].dataset.layerId;
  }

  // 按「层」渲染书架：每层一个标牌 + 一行书脊；所有层下方一个圆形「＋」按钮。
  function renderShelf() {
    // 重渲染不能把书架的滚动位置清掉（问题3）：先记住，末尾再放回去。
    const keepScroll = els.bookshelf ? els.bookshelf.scrollTop : 0;
    // 整趟渲染共用同一个宽度比例（先量、再重建 DOM），保证同层书脊宽度完全一致。
    pinLayoutScale();
    els.shelves.innerHTML = '';
    els.shelves.style.setProperty('--spine-gap', spineGapPx() + 'px');
    for (const layer of layers) {
      const ls = effectiveLayerStyle(layer);
      const shelf = document.createElement('div');
      shelf.className = 'shelf';
      shelf.dataset.layerId = layer.id;

      // 铭牌：钉在搁板（灰色长条）上方的一层，必须始终显示文字（含默认名）。
      const plate = document.createElement('div');
      plate.className = 'shelf-plate';
      plate.textContent = String(layer.name || '').trim() || '书架';
      plate.title = '单击可修改本层名称（最多 6 个字）';
      applyPlatePosition(plate, ls.platePos);
      plate.addEventListener('click', (e) => {
        e.stopPropagation();
        renameLayer(layer);
      });
      shelf.appendChild(plate);

      const board = document.createElement('div');
      board.className = 'shelf-board';
      board.style.background = ls.shelf;
      const booksRow = document.createElement('div');
      booksRow.className = 'shelf-books';
      booksRow.style.justifyContent = ALIGN_CSS[ls.align] || 'center';
      for (const book of books) {
        if (book.layer !== layer.id) continue;
        booksRow.appendChild(makeSpine(book));
      }
      shelf.appendChild(booksRow);
      shelf.appendChild(board);

      // 右键：书架样式 / 删除书架
      shelf.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        showCursorMenu(e.clientX, e.clientY, [
          { label: '书架样式', onClick: () => openShelfStyleSettings(layer.id) },
          { label: '删除书架', onClick: () => deleteLayerConfirmed(layer) },
        ]);
      });
      // 左键空白：拖动=框选；单击=放大显示同标牌层
      shelf.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.spine') || e.target.closest('.shelf-plate')) return;
        startLayerGesture(e, layer);
      });
      // 拖拽落点：拖到本层（含空层）的空白处 → 整组放到本层末尾（交互1/2）
      shelf.addEventListener('dragover', (e) => {
        if (!dragBookIds.length) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        shelf.classList.add('drop-target');
      });
      shelf.addEventListener('dragleave', (e) => {
        if (e.target === shelf) shelf.classList.remove('drop-target');
      });
      shelf.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        shelf.classList.remove('drop-target');
        if (!dragBookIds.length) return;
        const ids = dragBookIds.slice();
        dragBookIds = [];
        dropHandled = true;
        clearDropHints();
        moveBooksToLayerEnd(ids, layer.id);
      });

      els.shelves.appendChild(shelf);
    }

    // 所有书架下方的「增加一层书架」圆形按钮
    const addBtn = document.createElement('button');
    addBtn.id = 'btn-add-layer';
    addBtn.className = 'shelf-add-layer';
    addBtn.textContent = '＋';
    addBtn.title = '增加一层书架';
    addBtn.addEventListener('click', () => addLayer());
    els.shelves.appendChild(addBtn);

    // 标牌长度增加一倍、文字仍居中（要求6）。
    for (const plate of els.shelves.querySelectorAll('.shelf-plate')) {
      plate.style.width = 'auto';
      const natural = plate.getBoundingClientRect().width;
      if (natural > 0) plate.style.width = Math.round(natural * 2) + 'px';
    }

    if (els.bookshelf && keepScroll > 0) els.bookshelf.scrollTop = keepScroll;
    unpinLayoutScale();
  }

  // --- 光标菜单 / 确认框 -------------------------------------------------
  function showCursorMenu(x, y, items) {
    const menu = els.cursorMenu;
    menu.innerHTML = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.className = 'cursor-menu-item';
      b.textContent = it.label;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        hideCursorMenu();
        it.onClick();
      });
      menu.appendChild(b);
    }
    menu.style.left = Math.min(x, window.innerWidth - 180) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - 100) + 'px';
    menu.classList.remove('hidden');
  }

  function hideCursorMenu() {
    els.cursorMenu.classList.add('hidden');
  }

  function confirmDialog(title, text, okLabel) {
    return new Promise((resolve) => {
      els.confirmTitle.textContent = title;
      els.confirmText.textContent = text;
      const ok = $('btn-confirm-ok');
      const cancel = $('btn-confirm-cancel');
      ok.textContent = okLabel || '确定';
      const cleanup = () => {
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        els.confirmOverlay.classList.add('hidden');
      };
      const onOk = () => {
        cleanup();
        resolve(true);
      };
      const onCancel = () => {
        cleanup();
        resolve(false);
      };
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      els.confirmOverlay.classList.remove('hidden');
    });
  }

  // 删除一层书架：二次确认后才删除（要求2e2）。
  async function deleteLayerConfirmed(layer) {
    const ok1 = await confirmDialog(
      '删除书架',
      `即将删除本层书架，本层书籍将全部取下书架。是否继续？`,
      '继续',
    );
    if (!ok1) return;
    const ok2 = await confirmDialog('再次确认', '删除后无法恢复，确认删除本层书架吗？', '确认删除');
    if (!ok2) return;
    try {
      applyShelf(await api.deleteLayer(layer.id));
    } catch (err) {
      console.error(err);
    }
  }

  // --- 单击某层 → 放大显示所有同标牌书架（要求2j）------------------------
  // 单击某层 → 放大视图：铺满窗口（两侧留 ZOOM_SIDE 余量），书架宽度 = 可用宽度，
  // 书脊按**同一比例**等比放大。这里用固定的一套尺寸：以 BASELINE_SHELF_WIDTH 为基准、
  // 把「整个可用宽度」当作一层书架来算，因此**不受主界面缩放档影响**（视觉调整，不动数据）。
  const ZOOM_SIDE = 12; // 放大视图两侧余量（px）
  function openLayerZoom(layer) {
    const name = layer.name || '书架';
    const same = layers.filter((l) => (l.name || '书架') === name);
    els.layerZoomTitle.textContent = `「${name}」共 ${same.length} 层书架`;
    const body = els.layerZoomBody;
    body.innerHTML = '';
    // 两侧余量统一由 CSS 变量给（与 JS 里的 ZOOM_SIDE 一致）
    if (els.layerZoomView) els.layerZoomView.style.setProperty('--zoom-side', ZOOM_SIDE + 'px');
    // 先显示出来再量宽度：需要真实的可用宽度（此时 body 是空的，不会有可见闪烁）
    els.layerZoomOverlay.classList.remove('hidden');
    const avail = body.clientWidth;
    const shelfW = Math.max(240, avail); // 行宽 = 可用宽度（行的左右不再额外缩进）
    const viewScale = shelfW / BASELINE_SHELF_WIDTH; // 放大视图自己的固定比例
    // 整趟放大视图共用同一个宽度比例：下面 baseScale 与每根书脊的 spineRenderWidth 里
    // 都含 layoutScale()，一旦中途量到不同的值，两者就抵消不干净（书脊宽度会漂）。
    pinLayoutScale();
    for (const l of same) {
      const ls = effectiveLayerStyle(l);
      // 放大视图同样渲染「书架本身」（搁板 + 标牌），只是整层等比放大。
      const row = document.createElement('div');
      row.className = 'shelf zoom-shelf';
      row.style.setProperty('--zoom', String(viewScale));
      row.style.setProperty('--spine-gap', SPINE_GAP_BASE * viewScale + 'px');

      const plate = document.createElement('div');
      plate.className = 'shelf-plate';
      plate.textContent = String(name || '').trim() || '书架';
      applyPlatePosition(plate, ls.platePos);
      row.appendChild(plate);

      const booksRow = document.createElement('div');
      booksRow.className = 'shelf-books';
      booksRow.style.justifyContent = ALIGN_CSS[ls.align] || 'center';
      // makeSpine 内部会再乘「当前缩放档 × 窗口比例」，这里除掉它们，
      // 让最终宽度只取决于 viewScale（= 书架宽度 ÷ 基准宽度）。
      const baseScale = currentZoom() * layoutScale();
      const extraScale = baseScale > 0 ? viewScale / baseScale : 1;
      for (const b of books) {
        if (b.layer !== l.id) continue;
        booksRow.appendChild(makeSpine(b, extraScale, true)); // 只读展示
      }
      const board = document.createElement('div');
      board.className = 'shelf-board';
      board.style.background = ls.shelf;
      row.appendChild(booksRow);
      row.appendChild(board);
      body.appendChild(row);
    }
    unpinLayoutScale();
  }

  // --- 框选（要求1e / 交互要求2、3）-------------------------------------
  let marqueeInProgress = false;
  let suppressClickUntil = 0; // 框选结束后短时间内忽略书脊单击
  let pickedIds = []; // 框选后持续高亮的多选；被移动/取下/取消前一直亮着（要求3）
  let dragBookIds = []; // 本次拖拽涉及的书脊；多选被选中时整组一起拖（要求2）
  let dropHandled = false; // 本次拖拽是否落在了某一层书架上
  function marqueeActive() {
    return marqueeInProgress || Date.now() < suppressClickUntil;
  }

  function pickedList() {
    return els.shelves
      ? [...els.shelves.querySelectorAll('.spine.picked')].map((el) => el.dataset.spineId).filter(Boolean)
      : [];
  }

  // 固定一组框选并持续高亮（要求3）；传空数组等于取消框选。
  function setPick(ids) {
    pickedIds = [...new Set((ids || []).filter(Boolean))];
    if (!els.shelves) return;
    for (const el of els.shelves.querySelectorAll('.spine')) {
      el.classList.toggle('picked', pickedIds.includes(el.dataset.spineId));
    }
  }

  function clearPick() {
    if (!pickedIds.length) return;
    setPick([]);
  }

  function startLayerGesture(e, layer) {
    const frame = els.shelfFrame.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    let box = null;

    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      if (!moved) {
        moved = true;
        marqueeInProgress = true;
        box = document.createElement('div');
        box.className = 'marquee-box';
        els.shelfFrame.appendChild(box);
      }
      const x1 = Math.min(sx, ev.clientX);
      const y1 = Math.min(sy, ev.clientY);
      const x2 = Math.max(sx, ev.clientX);
      const y2 = Math.max(sy, ev.clientY);
      box.style.left = x1 - frame.left + 'px';
      box.style.top = y1 - frame.top + 'px';
      box.style.width = x2 - x1 + 'px';
      box.style.height = y2 - y1 + 'px';
      for (const el of els.shelves.querySelectorAll('.spine')) {
        const r = el.getBoundingClientRect();
        const hit = !(r.right < x1 || r.left > x2 || r.bottom < y1 || r.top > y2);
        el.classList.toggle('picked', hit);
      }
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (box) box.remove();
      marqueeInProgress = false;
      if (!moved) {
        // 有框选时，单击空白处先取消框选；没有框选才进入「放大显示同标牌层」（要求3）
        if (pickedIds.length) {
          clearPick();
          return;
        }
        openLayerZoom(layer);
        return;
      }
      suppressClickUntil = Date.now() + 400;
      // 框选结束不再弹菜单（交互要求2）：选中的书脊保持高亮，直接可以整组拖动
      setPick(pickedList());
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // 取下书架：先确认再执行；成功后框选高亮一起消失（要求3）。
  async function removeSelectedSpines(ids) {
    const n = ids.length;
    const text = n === 1 ? '确定要把这本书取下书架吗？' : `确定要把这 ${n} 根书脊取下书架吗？`;
    const ok = await confirmDialog('取下书架', text, '取下');
    if (!ok) return;
    try {
      applyShelf(await api.removeSpines(ids));
      clearPick();
    } catch (err) {
      console.error(err);
    }
  }


  function packShelves(list, maxWidth) {
    const rows = [];
    let row = [];
    let used = 0;
    const gap = 6;
    const zoom = currentZoom();
    for (const book of list) {
      const w = Math.round(spineWidth(book.pageCount) * zoom);
      if (row.length && used + w + gap > maxWidth) {
        rows.push({ books: row, fill: Math.max(0, maxWidth - used) });
        row = [];
        used = 0;
      }
      row.push(book);
      used += w + gap;
    }
    if (row.length) rows.push({ books: row, fill: Math.max(0, maxWidth - used) });
    return rows;
  }

  // 分卷（书脊渲染的一种）：把这一根书脊画成一个函套 + N 根子书脊。
  // 尺寸预算严格守「子书脊 + 间隙 + 函套 = 原宽度，高度 = 原高度」。
  const VOLUME_FRAME_PX = 3; // 函套细边厚度（渲染 px，固定细边）
  const VOLUME_GAP_PX = 2; // 子书脊之间的间隙

  function volumesOf(book) {
    const v = book && book.volumes;
    return v && v.enabled && v.count > 0 && Array.isArray(v.items) && v.items.length ? v : null;
  }

  function renderSplitSpine(el, book, w, h, bgColor) {
    const v = volumesOf(book);
    const n = Math.max(1, Math.min(12, v.items.length));
    el.classList.add('spine-split');
    el.style.setProperty('--vol-frame', VOLUME_FRAME_PX + 'px');
    el.style.borderColor = bgColor || '#8a6c38'; // 函套边框 = 原书脊颜色
    el.style.backgroundColor = bgColor || '#8a6c38'; // 函套内壁（只在子书脊间隙处露出）
    const inner = document.createElement('div');
    inner.className = 'vol-inner';
    el.appendChild(inner);
    // 可用宽度 = 原宽度 - 函套左右边；再扣掉子书脊间隙
    const avail = Math.max(n, w - VOLUME_FRAME_PX * 2);
    const gaps = Math.max(0, Math.min(n - 1, Math.floor((avail - n) / Math.max(1, VOLUME_GAP_PX))));
    const gapTotal = gaps * VOLUME_GAP_PX;
    const bodyWidth = Math.max(n, avail - gapTotal);
    const weights = v.items.map((it) => {
      const val = Number(it && it.w);
      return Number.isFinite(val) && val > 0 ? val : 40;
    });
    const sum = weights.reduce((a, b) => a + b, 0) || 1;
    // 按权重分配（最后一根吃掉取整误差，保证合计精确等于 bodyWidth）
    const widths = weights.map((val, i) => {
      if (i === n - 1) {
        const used = weights
          .slice(0, n - 1)
          .reduce((acc, x, k) => acc + Math.max(1, Math.round((bodyWidth * x) / sum)), 0);
        return Math.max(1, bodyWidth - used);
      }
      return Math.max(1, Math.round((bodyWidth * val) / sum));
    });
    const title = book.title || book.fileName;
    const fontSize = spineFontSize(String(title).length, h);
    const images = Array.isArray(book.volumeDataUrls) ? book.volumeDataUrls : [];
    let offset = 0;
    for (let i = 0; i < n; i += 1) {
      const item = v.items[i] || {};
      const sub = document.createElement('div');
      sub.className = 'sub-spine';
      sub.dataset.volumeIndex = String(i);
      sub.style.width = widths[i] + 'px';
      sub.style.height = '100%';
      if (i) sub.style.marginLeft = VOLUME_GAP_PX + 'px';
      // 颜色：本卷设定 > 原书脊颜色；图片：本卷图片 > 原书脊图片的对应切片
      const subColor = item.color || bgColor || '#8a6c38';
      const ownImage = images[i] || null;
      if (ownImage) {
        sub.style.backgroundImage = `url("${ownImage}")`;
        sub.style.backgroundSize = '100% 100%';
      } else if (book.spineMode === 'image' && book.spineDataUrl) {
        // 图片书脊分卷：每卷显示整张图的一段（按本卷在原宽度里的位置切片）
        sub.style.backgroundImage = `url("${book.spineDataUrl}")`;
        sub.style.backgroundSize = `${w}px ${h}px`;
        sub.style.backgroundPosition = `-${offset}px 0`;
        sub.style.backgroundColor = subColor;
      } else {
        sub.style.backgroundColor = subColor;
      }
      offset += widths[i] + VOLUME_GAP_PX;
      // 子书脊渲染和原书脊一样的名称（原书脊自身不再显示文件名）
      const label = document.createElement('div');
      label.className = 'spine-title';
      label.textContent = title;
      label.style.fontSize = fontSize + 'px';
      label.style.paddingTop = Math.round(h * 0.1) + 'px';
      styleSpineLabel(label, ownImage || book.spineMode === 'image' ? null : subColor);
      sub.appendChild(label);
      sub.title = el.title;
      inner.appendChild(sub);
    }
    return el;
  }

  // passive = true 时只做展示：不参与拖拽、不挂右键菜单（放大显示视图用，
  // 保证「点击放大」这类查看操作只产生视觉变化，不会改到顺序或层归属）。
  function makeSpine(book, extraScale = 1, passive = false) {
    const name = book.title || book.fileName;
    const h = Math.round((book.spineHeight || BOOK_DEFAULT_SPINE_HEIGHT) * currentZoom() * extraScale);
    const w = spineRenderWidth(book, extraScale);
    const el = document.createElement('div');
    el.className = 'spine';
    if (book.decoration) el.classList.add('spine-decoration');
    if (pickedIds.includes(book.id)) el.classList.add('picked'); // 重渲染后框选高亮仍在（要求3）
    el.dataset.spineId = book.id;
    el.style.height = h + 'px';
    el.style.width = w + 'px';
    const split = volumesOf(book);
    const bgColor = split ? spineColor(name) : styleSpineElement(el, book);
    if (split && book.spineColor) {
      // 分卷时函套/子书脊沿用用户设定的颜色
      renderSplitSpine(el, book, w, h, book.spineColor);
    } else if (split) {
      renderSplitSpine(el, book, w, h, bgColor);
    }
    el.title = book.decoration
      ? '装饰物 · 单击进入样式设置'
      : `${name}\n${typeLabel(book.type)} · ${book.pageCount || 0} 页${split ? ` · 分 ${split.items.length} 卷` : ''}`;

    // 装饰物永远不显示任何文字（要求4）；有图片书脊时也不显示文件名与扩展名。
    // 分卷时原书脊自身不再显示文件名 —— 文字由每根子书脊渲染（要求7）。
    if (!split && book.spineMode !== 'image' && !book.decoration) {
      const title = document.createElement('div');
      title.className = 'spine-title';
      title.textContent = name;
      title.style.fontSize = spineFontSize(name.length, h) + 'px';
      title.style.paddingTop = Math.round(h * 0.1) + 'px';
      styleSpineLabel(title, bgColor);
      el.appendChild(title);

      const tag = document.createElement('div');
      tag.className = 'type-tag';
      tag.textContent = typeLabel(book.type);
      styleSpineLabel(tag, bgColor);
      el.appendChild(tag);
    }

    // 装饰物单击直接进入样式设置（要求2i2）；书籍单击打开封面。
    el.addEventListener('click', (e) => {
      if (marqueeActive()) return;
      // 单击「已被框选」的书脊：先取消框选，不打开封面（交互要求3）
      if (pickedIds.length && pickedIds.includes(book.id)) {
        e.stopPropagation();
        clearPick();
        return;
      }
      if (pickedIds.length) clearPick(); // 点别的书脊/装饰物 = 开始新操作，旧框选作废
      // 分卷：记住点的是第几卷（左侧位置占整体宽度的比例），
      // 进封面时不影响封面显示，等进入阅读界面再按它跳到该卷起始页。
      const sub = split && e.target.closest ? e.target.closest('.sub-spine') : null;
      if (sub) {
        const hostRect = el.getBoundingClientRect();
        const subRect = sub.getBoundingClientRect();
        pendingVolumeFrac =
          hostRect.width > 0 ? Math.max(0, Math.min(1, (subRect.left - hostRect.left) / hostRect.width)) : null;
        pendingVolumeBookId = book.id;
      } else {
        pendingVolumeFrac = null;
        pendingVolumeBookId = null;
      }
      if (book.decoration) {
        e.stopPropagation();
        currentBook = book;
        openSettings(null, book);
      } else {
        openCover(book);
      }
    });

    // 右键「已被框选」的书脊：只给「取下书架（N 个）」这一项（交互要求2）。
    el.addEventListener('contextmenu', (e) => {
      if (!pickedIds.length || !pickedIds.includes(book.id)) return; // 未选中 → 交给本层菜单
      e.preventDefault();
      e.stopPropagation();
      showCursorMenu(e.clientX, e.clientY, [
        {
          label: `取下书架（${pickedIds.length} 个）`,
          onClick: () => removeSelectedSpines(pickedIds.slice()),
        },
      ]);
    });

    if (passive) return el; // 只读展示：不挂拖拽/右键，保证查看视图不动数据

    // Drag to reorder: click-hold a book and drop it between two others.
    // 多选（框选）时整组一起拖（交互要求2）；拖一根没被选中的书脊则先取消旧框选。
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      dropHandled = false;
      if (pickedIds.length && pickedIds.includes(book.id)) {
        dragBookIds = pickedIds.slice();
      } else {
        if (pickedIds.length) clearPick();
        dragBookIds = [book.id];
      }
      for (const s of els.shelves.querySelectorAll('.spine')) {
        if (dragBookIds.includes(s.dataset.spineId)) s.classList.add('dragging');
      }
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', book.id);
      } catch {
        /* ignore */
      }
    });
    el.addEventListener('dragend', () => {
      dragBookIds = [];
      dropHandled = false;
      for (const s of els.shelves.querySelectorAll('.spine.dragging')) s.classList.remove('dragging');
      clearDropHints();
    });
    el.addEventListener('dragover', (e) => {
      if (!dragBookIds.length || dragBookIds.includes(book.id)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      const rect = el.getBoundingClientRect();
      const before = e.clientX - rect.left < rect.width / 2;
      el.classList.toggle('drop-before', before);
      el.classList.toggle('drop-after', !before);
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove('drop-before', 'drop-after');
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      // 不让事件冒泡到所在层的「拖到本层末尾」处理器，否则会被移动两次。
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const before = e.clientX - rect.left < rect.width / 2;
      el.classList.remove('drop-before', 'drop-after');
      if (!dragBookIds.length || dragBookIds.includes(book.id)) return;
      const ids = dragBookIds.slice();
      dragBookIds = [];
      dropHandled = true;
      clearDropHints();
      // 拖到另一层的书脊上：连层归属一起改（交互1/2）。
      moveBooks(ids, book.id, before, book.layer);
    });

    return el;
  }

  // 清掉所有拖拽落点提示（书脊上的插入线 + 层的落点高亮）。
  function clearDropHints() {
    for (const el of document.querySelectorAll('.spine.drop-before, .spine.drop-after')) {
      el.classList.remove('drop-before', 'drop-after');
    }
    for (const el of document.querySelectorAll('.shelf.drop-target')) {
      el.classList.remove('drop-target');
    }
  }

  // 把一组书脊移到目标书脊之前/之后，目标层非空时连层归属一起改
  // （单个书脊就是长度 1 的特例；交互要求2：多选整组一起动）。
  function moveBooks(dragIds, targetId, insertBefore, targetLayerId) {
    const ids = (dragIds || []).filter((id) => id && id !== targetId);
    if (!ids.length) return;
    const moving = [];
    for (const id of ids) {
      const i = books.findIndex((b) => b.id === id);
      if (i >= 0) moving.push(books.splice(i, 1)[0]);
    }
    if (!moving.length) return;
    if (targetLayerId) for (const b of moving) b.layer = targetLayerId;
    let to = books.findIndex((b) => b.id === targetId);
    if (to === -1) {
      books.push(...moving);
    } else {
      if (!insertBefore) to += 1;
      books.splice(to, 0, ...moving);
    }
    renderShelf(books);
    persistMove(ids, targetLayerId);
  }

  // 拖到某层空白处：整组放到该层末尾（目标层为空层时也能用，交互要求1/2）。
  function moveBooksToLayerEnd(dragIds, layerId) {
    if (!layerId) return;
    const moving = [];
    for (const id of dragIds || []) {
      const i = books.findIndex((b) => b.id === id);
      if (i >= 0) moving.push(books.splice(i, 1)[0]);
    }
    if (!moving.length) return;
    for (const b of moving) b.layer = layerId;
    books.push(...moving);
    renderShelf(books);
    persistMove(dragIds, layerId);
  }

  // 顺序与层归属都要落盘：先改层归属，再存整份顺序；移动完成后取消框选高亮。
  async function persistMove(movedIds, layerId) {
    try {
      const ids = (movedIds || []).filter((id) => books.some((b) => b.id === id));
      if (layerId && ids.length) await api.moveSpines(ids, layerId);
      const result = await api.reorder(books.map((b) => b.id));
      clearPick();
      if (result && result.books) applyShelf(result);
    } catch (err) {
      console.error(err);
    }
  }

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
    }
    hideLoading();

    els.coverTitle.textContent = book.title || book.fileName;
    els.coverAuthor.textContent = isPdfType(book.type) ? 'PDF 文档' : `${typeLabel(book.type)} 电子书`;
    els.coverPublisher.textContent = book.pageCount ? `共 ${book.pageCount} 页` : '';

    // Prepare the cover content.
    els.coverContent.className = 'cover-content';
    els.coverContent.innerHTML = '';
    els.coverContent.style.background = '';

    let imageSet = false;
    if (isPdfType(book.type)) {
      try {
        if (pdfBytes && window.__pdfRender) {
          const r = await window.__pdfRender.renderPage(book.id, pdfBytes, 1, 1.2);
          if (r && r.dataUrl) imageSet = setCoverImage(r.dataUrl);
        }
      } catch (err) {
        console.error(err);
      }
    } else if (openData && openData.coverDataUrl) {
      imageSet = setCoverImage(openData.coverDataUrl);
    }

    if (!imageSet) setCoverImage(generateCoverImage(book));

    els.coverOverlay.classList.remove('hidden');
  }

  function setCoverImage(dataUrl) {
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = '封面';
    els.coverContent.appendChild(img);
    appendCoverHint();
    return true;
  }

  function appendCoverHint() {
    const hint = document.createElement('div');
    hint.className = 'cover-hint-overlay';
    hint.textContent = '点击打开书籍';
    els.cover.appendChild(hint);
  }

  // Generate a simple image cover (PNG) that displays the file name, used when
  // the real cover cannot be read from the file.
  function generateCoverImage(book) {
    const name = book.title || book.fileName;
    const c = colorFor(name);
    const W = 600;
    const H = 852; // A5 ratio ≈ 0.704
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, c.light);
    grad.addColorStop(0.5, c.base);
    grad.addColorStop(1, c.dark);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 5;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxWidth = W - 140;
    let fs = Math.max(30, Math.min(64, Math.floor((maxWidth / Math.max(1, name.length)) * 1.9)));
    const lines = wrapCanvasText(ctx, name, maxWidth, fs);
    const lineHeight = fs * 1.28;
    const startY = H / 2 - ((lines.length - 1) * lineHeight) / 2;
    ctx.font = `700 ${fs}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    lines.forEach((line, i) => ctx.fillText(line, W / 2, startY + i * lineHeight));

    ctx.font = '400 26px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(`${typeLabel(book.type)} · ${book.pageCount || '?'} 页`, W / 2, H - 80);

    return canvas.toDataURL('image/png');
  }

  function wrapCanvasText(ctx, text, maxWidth, fs) {
    ctx.font = `700 ${fs}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    const words = text.split(' ').filter(Boolean);
    const lines = [];
    let current = '';
    for (const word of words) {
      let part = word;
      while (part && ctx.measureText(part).width > maxWidth) {
        let i = part.length;
        while (i > 1 && ctx.measureText(part.slice(0, i)).width > maxWidth) i--;
        const seg = part.slice(0, i);
        const candidate = current ? current + ' ' + seg : seg;
        if (current && ctx.measureText(candidate).width > maxWidth) {
          lines.push(current);
          current = seg;
        } else {
          current = candidate;
        }
        part = part.slice(i);
      }
      const candidate = current ? current + ' ' + part : part;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = part;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [text];
  }

  // --- open book --------------------------------------------------------
  function openBookView(volumeFraction) {
    if (Number.isFinite(volumeFraction)) {
      pendingVolumeFrac = volumeFraction;
      pendingVolumeBookId = currentBook.id;
    }
    currentPage = 1;
    pdfActual = false;
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
    els.bookTitle.textContent = currentBook.title || currentBook.fileName;
    els.bookAuthor.textContent = `${typeLabel(currentBook.type)} · ${currentBook.fileName}`;

    // Two-page spread (left + right) for both PDF and text books.
    els.readingPane.classList.add('spread');
    els.fanWrap.classList.remove('open'); // each book opens with the fan hidden
    hideFanLoupe();

    els.pdfActualWrap.classList.toggle('hidden', !isPdfType(currentBook.type));
    els.epubFontWrap.classList.toggle('hidden', isPdfType(currentBook.type));

    // Show the overlay first so the reading stages have measurable sizes.
    els.bookOverlay.classList.remove('hidden');

    if (!isPdfType(currentBook.type)) {
      repaginateEpub();
      totalPages = epubPages.length || 1;
    } else {
      totalPages = openData?.pageCount || currentBook.pageCount || 0;
    }
    // 分卷：如果是通过某一根子书脊进来的，就跳到那一卷的起始页。
    // 比例 × 当前总页数（实时算，文字书换字号也不会失准）；封面不受影响。
    if (pendingVolumeFrac != null && pendingVolumeBookId === currentBook.id && totalPages > 0) {
      const page = clamp(Math.round(pendingVolumeFrac * totalPages) + 1, 1, totalPages);
      currentPage = spreadAnchor(page);
    }
    pendingVolumeFrac = null;
    pendingVolumeBookId = null;
    requestedPage = currentPage;
    els.fanTotal.textContent = totalPages;
    syncAnnoColor();
    buildFan();
    return renderPage();
  }

  // 翻页栏：模拟真实书籍翻页时「一叠书页叠在一起」的样子。
  // 每一页就是一个格子，整排铺满屏幕宽度、格宽自适应；**只有一行**（页数多时格子自然变细，
  // 就像真书侧面的页边），高度由 CSS 统一给（`--fan-height`）。
  function buildFan() {
    const host = els.pageFan;
    const n = Math.max(1, totalPages || 1);
    host.innerHTML = '';
    const avail = Math.max(80, Math.round(host.clientWidth || host.getBoundingClientRect().width));
    const cellW = Math.max(0.4, avail / n);
    host.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    host.style.setProperty('--fan-cell', cellW.toFixed(3) + 'px');
    // 页框边框的透明度跟着格宽走：格子宽就画清楚，格子细（几百上千页）就淡下去，
    // 密集处自然叠成「一摞书页的边缘」，而不是糊成一块深色。
    host.style.setProperty('--fan-edge-alpha', Math.max(0.1, Math.min(0.55, (cellW / 6) * 0.55)).toFixed(2));
    const frag = document.createDocumentFragment();
    for (let p = 1; p <= n; p += 1) {
      const cell = document.createElement('div');
      cell.className = 'page-edge';
      cell.dataset.page = String(p);
      cell.title = `第 ${p} 页 / 共 ${n} 页`;
      frag.appendChild(cell);
    }
    host.appendChild(frag);
    fanGroupSize = n;
    fanGroups = 1;
    updateFan();
    decorateFanBookmarks();
  }

  function updateFan() {
    const right = Math.min(currentPage + 1, totalPages);
    for (const cell of els.pageFan.children) {
      const p = Number(cell.dataset.page);
      cell.classList.toggle('current', p >= currentPage && p <= right);
    }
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
    const tint = `color-mix(in srgb, ${annotationColor} 35%, transparent)`;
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
      return message(`无法渲染第 ${pageNum} 页`);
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
    img.alt = `第 ${pageNum} 页`;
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
          transform: `rotate(${it.angle}rad) scaleX(${it.scaleX})`,
        });
        layer.appendChild(span);
      }
      applyPdfHighlights(layer, pageNum);
      wrap.appendChild(layer);
    } else {
      wrap.classList.add('pdf-page-selectall');
    }

    try { await img.decode(); }
    catch { return message(`无法渲染第 ${pageNum} 页`); }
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
    }
    return null;
  }

  // 文本层（cached）：文字可选中复制；无文字页返回 hasText=false。
  async function getPdfTextLayer(pageNum) {
    if (pdfTextCache.has(pageNum)) return pdfTextCache.get(pageNum);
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
      console.error(err);
    }
    return null;
  }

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
    const availH = Math.max(40, stage.clientHeight - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0));
    const scale = Math.min(availW / natW, availH / natH);
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    img.style.width = w + 'px';
    img.style.height = h + 'px';
    // 文本层与页面同尺寸缩放（span 坐标基于渲染分辨率）。
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
    const tl = wrap.querySelector('.pdf-text-layer');
    if (tl) {
      tl.style.width = natW + 'px';
      tl.style.height = natH + 'px';
      tl.style.transform = `scale(${w / natW})`;
    }
  }

  function refitPdf() {
    fitPdfImage(els.pageStage);
    fitPdfImage(els.pageStage2);
  }

  // --- PDF actual-size view --------------------------------------------
  // Shows the current left/right pages at physical size (1 pt = 96/72 px),
  // stacked in reading order, scrollable. If it exceeds the app's display
  // area the scale stays unchanged (it simply scrolls).
  async function openActualView() {
    if (currentBook?.type !== 'pdf') return;
    els.actualPages.innerHTML = '';
    const pages = [];
    for (const p of [currentPage, currentPage + 1]) {
      if (p <= totalPages) pages.push(p);
    }
    els.actualLabel.textContent =
      pages.length === 2 ? `实际大小 · 第 ${pages[0]}–${pages[1]} 页` : `实际大小 · 第 ${pages[0]} 页`;
    for (const p of pages) {
      const url = await getPdfPageUrl(p);
      if (!url) continue;
      const wrap = document.createElement('div');
      wrap.className = 'actual-page-wrap';
      const img = document.createElement('img');
      img.className = 'actual-page-img';
      img.src = url;
      img.alt = `第 ${p} 页`;
      img.addEventListener('load', () => {
        img.style.width = Math.round(img.naturalWidth * PDF_ACTUAL_FACTOR) + 'px';
        img.style.height = 'auto';
      });
      wrap.appendChild(img);
      els.actualPages.appendChild(wrap);
    }
    els.actualOverlay.classList.remove('hidden');
  }

  function closeActualView() {
    els.actualOverlay.classList.add('hidden');
    if (els.pdfActualCheckbox) els.pdfActualCheckbox.checked = false;
  }

  function renderEpubPageInto(stage, page) {
    if (page && page.text) {
      const fontPx = epubFontPx();
      const body = pageTextWithMarks(page.text, highlightsForPage(page));
      const html =
        `<div class="epub-page" style="font-size:${fontPx}px">` +
        (page.chapterTitle ? `<h3>${escapeHtml(page.chapterTitle)}</h3>` : '') +
        `<p>${body}</p>` +
        `</div>`;
      stage.innerHTML = html;
    } else {
      stage.innerHTML = '<div class="muted">本页无内容</div>';
    }
  }

  // --- EPUB dynamic pagination -----------------------------------------
  // Re-chunks the book's flowing text into pages that fit the current stage
  // size at the current font level, so changing the font re-flows the pages.
  function pageContentBox() {
    const stage = els.pageStage;
    const cs = getComputedStyle(stage);
    return {
      w: Math.max(140, stage.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0)),
      h: Math.max(100, stage.clientHeight - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0)),
    };
  }

  function getEpubMeasure(width) {
    let m = document.getElementById('epub-measure');
    if (!m) {
      m = document.createElement('div');
      m.id = 'epub-measure';
      document.body.appendChild(m);
    }
    m.style.width = width + 'px';
    return m;
  }

  function epubPageHTML(title, chunk) {
    const body = escapeHtml(chunk);
    return title ? `<h3>${escapeHtml(title)}</h3><p>${body}</p>` : `<p>${body}</p>`;
  }

  // Largest n (>=0) such that title + text[0..n] fits within maxH.
  function findPageCut(m, maxH, title, text) {
    if (!text) return 0;
    const measure = (n) => {
      m.innerHTML = epubPageHTML(title, text.slice(0, n));
      return m.scrollHeight <= maxH;
    };
    // Fast path only for small texts: measuring the whole remaining text is
    // cheap then. For large texts this measurement would re-render the entire
    // (possibly multi-megabyte) remaining text on every page, which is O(n^2);
    // skip it and let the bounded doubling search below find the cut instead.
    if (text.length <= 2000 && measure(text.length)) return text.length;
    let lo = 0;
    let probe = 96;
    while (probe < text.length && measure(probe)) {
      lo = probe;
      probe *= 2;
    }
    let hi = Math.min(text.length, probe);
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (measure(mid)) lo = mid;
      else hi = mid;
    }
    return preferPageBoundary(text, lo);
  }

  // Prefer a paragraph/word boundary so text is not cut mid-word (only shrinks).
  function preferPageBoundary(text, n) {
    if (n < text.length) {
      const from = Math.max(0, n - 60);
      const seg = text.slice(from, n);
      const br = Math.max(seg.lastIndexOf('\n'), seg.lastIndexOf(' '));
      if (br > 0) n = from + br + 1;
    }
    return Math.max(1, n);
  }

  // Fast pagination for pages after the first: the previous page's character
  // count is usually a good estimate, so measure once and only refine when the
  // estimate overflows. This keeps very large books (e.g. a 5M-char MOBI) at
  // roughly one layout pass per page instead of a full binary search per page.
  function pageCutByBudget(m, maxH, title, text, budget) {
    const measure = (n) => {
      m.innerHTML = epubPageHTML(title, text.slice(0, n));
      return m.scrollHeight;
    };
    const len = text.length;
    const cut = Math.min(len, budget);
    const hh = measure(cut);
    if (hh <= maxH) {
      // Fits. Refill a little when the estimate left obvious room, so the
      // budget does not slowly shrink across a long, variable text.
      if (cut < len && hh < maxH * 0.82) {
        let lo = cut;
        let probe = Math.min(len, cut + Math.max(24, Math.floor(budget / 4)));
        while (probe < len && measure(probe) <= maxH) {
          lo = probe;
          probe = Math.min(len, probe + Math.max(24, Math.floor(budget / 4)));
        }
        if (lo > cut) {
          let hi = Math.min(len, probe);
          while (lo + 1 < hi) {
            const mid = (lo + hi) >> 1;
            if (measure(mid) <= maxH) lo = mid;
            else hi = mid;
          }
          return preferPageBoundary(text, lo);
        }
      }
      return preferPageBoundary(text, cut);
    }
    // Overflow: binary search down within [0, cut].
    let lo = 0;
    let hi = cut;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (measure(mid) <= maxH) lo = mid;
      else hi = mid;
    }
    return preferPageBoundary(text, lo);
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
    let budget = 0; // chars-per-page learned from the previous page
    for (const [flowIndex, flow] of flows.entries()) {
      let rest = flow.text;
      let offset = 0; // 相对该 flow 正文的字符偏移（用于高亮定位）
      let first = true;
      while (rest) {
        const title = first ? flow.chapterTitle : '';
        const cut = budget
          ? pageCutByBudget(m, maxH, title, rest, budget)
          : findPageCut(m, maxH, title, rest);
        if (cut <= 0) {
          rest = rest.slice(1);
          offset += 1;
          continue;
        }
        budget = Math.max(64, cut);
        epubPages.push({
          index: idx++,
          chapterTitle: title,
          text: rest.slice(0, cut),
          flow: flowIndex,
          start: offset,
        });
        rest = rest.slice(cut);
        offset += cut;
        first = false;
      }
    }
    if (!epubPages.length) epubPages.push({ index: 0, chapterTitle: '', text: '', flow: 0, start: 0 });
  }

  function setEpubFontIndex(i) {
    epubFontIndex = clamp(i, 0, EPUB_FONT_FACTORS.length - 1);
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
    const right = Math.min(currentPage + 1, totalPages);
    els.pageIndicator.textContent =
      right > currentPage
        ? `第 ${currentPage}–${right} 页 / 共 ${totalPages} 页`
        : `第 ${currentPage} / ${totalPages} 页`;
    updateFlipButtons();
    updateFan();
  }
  function updateFlipButtons(){
    els.btnPrev.disabled=requestedPage<=1;
    els.btnNext.disabled=requestedPage+2>totalPages;
  }

  function spreadAnchor(page) {
    const p = clamp(Math.round(page), 1, totalPages);
    if (p % 2 === 0) return Math.max(1, p - 1);
    return p;
  }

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
  // 标记（书签 / 高亮）与摘抄簿
  // =========================================================================

  function annoOf(book) {
    const b = book || {};
    return {
      bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks : [],
      highlights: Array.isArray(b.highlights) ? b.highlights : [],
      color: b.annoColor || ANNO_DEFAULT_COLOR,
    };
  }

  function syncAnnoColor() {
    annotationColor = annoOf(currentBook).color;
    if (els.annoColorChip) els.annoColorChip.style.background = annotationColor;
  }

  // 保存标记（书签/高亮/颜色）—— 写入总文件里该书描述符，随书架持久化。
  async function saveAnnotations(patch) {
    if (!currentBook) return;
    const id = currentBook.id;
    try {
      const result = await api.setAnnotations(id, patch);
      if (result && result.books) {
        applyShelf(result);
        currentBook = books.find((b) => b.id === id) || currentBook;
      }
      syncAnnoColor();
      renderPage();
      buildFan();
    } catch (err) {
      console.error(err);
    }
  }

  // --- 选中文字 → 定位（文字书按 flow+偏移；PDF 按文本层 span）------------
  function offsetInElement(root, node, offset) {
    try {
      const r = document.createRange();
      r.selectNodeContents(root);
      r.setEnd(node, offset);
      return r.toString().length;
    } catch {
      return 0;
    }
  }

  function currentSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const text = String(range.toString() || '');
    if (!text.trim()) return null;
    return { range, text };
  }

  function textSelectionInfo() {
    const cs = currentSelection();
    if (!cs || isPdfType(currentBook?.type)) return null;
    const pairs = [
      [els.pageStage, epubPages[currentPage - 1], currentPage],
      [els.pageStage2, epubPages[currentPage], currentPage + 1],
    ];
    for (const [stage, page, pageNum] of pairs) {
      if (!stage || !page) continue;
      if (!stage.contains(cs.range.startContainer) || !stage.contains(cs.range.endContainer)) continue;
      const p = stage.querySelector('.epub-page p');
      if (!p) continue;
      const from = offsetInElement(p, cs.range.startContainer, cs.range.startOffset);
      const to = offsetInElement(p, cs.range.endContainer, cs.range.endOffset);
      if (to <= from) continue;
      return {
        kind: 'text',
        flow: Number(page.flow) || 0,
        start: (Number(page.start) || 0) + from,
        end: (Number(page.start) || 0) + to,
        text: cs.text,
        page: pageNum,
      };
    }
    return null;
  }

  function pdfSelectionInfo() {
    const cs = currentSelection();
    if (!cs || !isPdfType(currentBook?.type)) return null;
    const pairs = [
      [els.pageStage, currentPage],
      [els.pageStage2, currentPage + 1],
    ];
    for (const [stage, pageNum] of pairs) {
      const layer = stage.querySelector('.pdf-text-layer');
      if (!layer || !layer.contains(cs.range.startContainer)) continue;
      const spans = [...layer.querySelectorAll('span')];
      const idx = [];
      spans.forEach((s, i) => {
        try {
          if (cs.range.intersectsNode(s)) idx.push(i);
        } catch {
          /* ignore */
        }
      });
      if (!idx.length) continue;
      return { kind: 'pdf', page: pageNum, spans: idx, text: cs.text };
    }
    return null;
  }

  function selectionInfo() {
    return isPdfType(currentBook?.type) ? pdfSelectionInfo() : textSelectionInfo();
  }

  // --- 书签 / 高亮 --------------------------------------------------------
  // 书签标记「用户点击的那一侧页面」
  function pageUnderCursor(e) {
    const r2 = els.pageStage2.getBoundingClientRect();
    if (r2.width && e.clientX >= r2.left) return Math.min(currentPage + 1, Math.max(1, totalPages));
    return currentPage;
  }

  async function toggleBookmark(page) {
    const a = annoOf(currentBook);
    const has = a.bookmarks.some((b) => b.page === page);
    const bookmarks = has
      ? a.bookmarks.filter((b) => b.page !== page)
      : [...a.bookmarks, { page }];
    await saveAnnotations({ bookmarks });
  }

  async function addHighlight(info) {
    const a = annoOf(currentBook);
    const rec = { page: info.page, text: info.text };
    if (info.kind === 'pdf') rec.spans = info.spans;
    else {
      rec.flow = info.flow;
      rec.start = info.start;
      rec.end = info.end;
    }
    await saveAnnotations({ highlights: [...a.highlights, rec] });
    window.getSelection()?.removeAllRanges();
  }

  function highlightIndexFor(info) {
    const a = annoOf(currentBook);
    return a.highlights.findIndex((h) => {
      if (info.kind === 'pdf') {
        if (!Array.isArray(h.spans) || !h.spans.length) return false;
        return h.spans.some((s) => info.spans.includes(s));
      }
      return h.flow === info.flow && h.start < info.end && h.end > info.start;
    });
  }

  async function removeHighlight(info) {
    const idx = highlightIndexFor(info);
    if (idx < 0) return;
    const a = annoOf(currentBook);
    await saveAnnotations({ highlights: a.highlights.filter((_, i) => i !== idx) });
    window.getSelection()?.removeAllRanges();
  }

  // 把本页涉及的高亮范围套进正文（文字书）
  function highlightsForPage(page) {
    if (!page) return [];
    const a = annoOf(currentBook);
    return a.highlights
      .filter((h) => Number(h.flow) === Number(page.flow))
      .map((h) => ({ from: h.start - page.start, to: h.end - page.start }))
      .filter((r) => r.to > 0 && r.from < page.text.length)
      .sort((x, y) => x.from - y.from);
  }

  function pageTextWithMarks(text, ranges) {
    if (!ranges.length) return escapeHtml(text);
    let out = '';
    let pos = 0;
    for (const r of ranges) {
      const from = Math.max(pos, r.from);
      const to = Math.min(text.length, r.to);
      if (to <= from) continue;
      out += escapeHtml(text.slice(pos, from));
      out += `<mark style="background:${annotationColor}">${escapeHtml(text.slice(from, to))}</mark>`;
      pos = to;
    }
    out += escapeHtml(text.slice(pos));
    return out;
  }

  // --- 颜色 --------------------------------------------------------------
  function buildAnnoColorList() {
    if (!els.annoColorList || els.annoColorList.childElementCount) return;
    SPINE_PALETTE.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = c;
      b.dataset.color = c;
      b.title = c;
      b.addEventListener('click', () => setAnnoColor(c));
      els.annoColorList.appendChild(b);
    });
  }

  function openAnnoColor() {
    buildAnnoColorList();
    if (els.annoColorPicker) els.annoColorPicker.value = annotationColor;
    els.annoColorList.querySelectorAll('.swatch').forEach((s) => {
      s.classList.toggle('active', s.dataset.color.toLowerCase() === String(annotationColor).toLowerCase());
    });
    els.annoColorOverlay.classList.remove('hidden');
  }

  // 改色：作用于本书全部标记（颜色存在书上，标记不带颜色）
  async function setAnnoColor(color) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color || ''))) return;
    annotationColor = color;
    if (els.annoColorChip) els.annoColorChip.style.background = color;
    els.annoColorList.querySelectorAll('.swatch').forEach((s) => {
      s.classList.toggle('active', s.dataset.color.toLowerCase() === String(color).toLowerCase());
    });
    if (!currentBook) return;
    currentBook.annoColor = color;
    await saveAnnotations({ annoColor: color });
  }

  // --- 摘抄簿 ------------------------------------------------------------
  function excerptLabel() {
    const cur = excerptState.current;
    const name = cur ? String(cur).replace(/\\/g, '/').split('/').pop().replace(/\.md$/i, '') : '';
    if (els.excerptName) els.excerptName.textContent = name || '摘抄簿';
  }

  async function refreshExcerpt() {
    try {
      excerptState = await api.excerptsState();
    } catch {
      excerptState = { dir: '', current: null, list: [] };
    }
    excerptLabel();
    return excerptState;
  }

  async function openExcerptDialog() {
    await refreshExcerpt();
    if (els.excerptDir) els.excerptDir.textContent = excerptState.dir ? '目录：' + excerptState.dir : '';
    const list = els.excerptList;
    list.innerHTML = '';
    if (!excerptState.list.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = '还没有摘抄簿，输入名称新建一个。';
      list.appendChild(p);
    }
    for (const e of excerptState.list) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-light btn-block pick-item' + (e.path === excerptState.current ? ' current' : '');
      btn.textContent = (e.path === excerptState.current ? '✓ ' : '') + e.name;
      btn.addEventListener('click', async () => {
        excerptState = await api.excerptsSelect(e.path);
        excerptLabel();
        els.excerptOverlay.classList.add('hidden');
      });
      list.appendChild(btn);
    }
    els.excerptOverlay.classList.remove('hidden');
  }

  async function createExcerptFromDialog() {
    const name = (els.excerptNewName.value || '').trim();
    if (!name) {
      els.excerptNewName.focus();
      return;
    }
    excerptState = await api.excerptsCreate(name);
    els.excerptNewName.value = '';
    excerptLabel();
    els.excerptOverlay.classList.add('hidden');
  }

  // 追加一段到当前摘抄簿（没有则自动新建）；末尾自动加一行空行
  async function appendExcerpt(text) {
    try {
      const res = await api.excerptsAppendText(text);
      if (res && res.path) await refreshExcerpt();
      return true;
    } catch (err) {
      console.error(err);
      return false;
    }
  }

  function pageLabelText() {
    const right = Math.min(currentPage + 1, totalPages);
    return right > currentPage ? `第 ${currentPage}–${right} 页` : `第 ${currentPage} 页`;
  }

  // 发送选中文字到摘抄簿（带出处引用）
  async function sendTextToExcerpt(info) {
    const title = currentBook?.title || currentBook?.fileName || '';
    const quoted = String(info.text || '')
      .trim()
      .replace(/\n{2,}/g, '\n')
      .replace(/\n/g, '\n> ');
    const block = `> ${quoted}\n—— 《${title}》${pageLabelText()}`;
    if (await appendExcerpt(block)) window.getSelection()?.removeAllRanges();
  }

  // --- 截取书页 → 裁剪 → 存入摘抄簿 --------------------------------------
  async function startCapture() {
    hideCursorMenu();
    const rect = els.readingPane.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    showLoading('正在截取书页…');
    try {
      const dataUrl = await api.captureArea({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      if (dataUrl) openCrop(dataUrl);
    } finally {
      hideLoading();
    }
  }

  function openCrop(dataUrl) {
    cropSrc = dataUrl;
    cropRect = null;
    els.cropImage.src = dataUrl;
    els.cropOverlay.classList.remove('hidden');
    const setAll = () => setCropRect(0, 0, els.cropImage.clientWidth, els.cropImage.clientHeight);
    if (els.cropImage.complete && els.cropImage.clientWidth) setAll();
    else els.cropImage.onload = setAll;
  }

  function setCropRect(x, y, w, h) {
    const iw = els.cropImage.clientWidth;
    const ih = els.cropImage.clientHeight;
    if (!iw || !ih) return;
    const rx = Math.max(0, Math.min(iw - 8, x));
    const ry = Math.max(0, Math.min(ih - 8, y));
    cropRect = {
      x: rx,
      y: ry,
      w: Math.max(8, Math.min(iw - rx, w)),
      h: Math.max(8, Math.min(ih - ry, h)),
    };
    els.cropBox.style.left = cropRect.x + 'px';
    els.cropBox.style.top = cropRect.y + 'px';
    els.cropBox.style.width = cropRect.w + 'px';
    els.cropBox.style.height = cropRect.h + 'px';
  }

  function bindCropDrag() {
    let dragging = false;
    let start = { x: 0, y: 0 };
    els.cropStage.addEventListener('mousedown', (e) => {
      const imgRect = els.cropImage.getBoundingClientRect();
      dragging = true;
      start = { x: e.clientX - imgRect.left, y: e.clientY - imgRect.top };
      setCropRect(start.x, start.y, 8, 8);
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const imgRect = els.cropImage.getBoundingClientRect();
      const cx = e.clientX - imgRect.left;
      const cy = e.clientY - imgRect.top;
      setCropRect(
        Math.min(start.x, cx),
        Math.min(start.y, cy),
        Math.abs(cx - start.x),
        Math.abs(cy - start.y),
      );
    });
    document.addEventListener('mouseup', () => {
      dragging = false;
    });
  }

  async function saveCrop() {
    const img = els.cropImage;
    if (!img.naturalWidth || !cropRect) return;
    const sx = img.naturalWidth / img.clientWidth;
    const sy = img.naturalHeight / img.clientHeight;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(cropRect.w * sx));
    c.height = Math.max(1, Math.round(cropRect.h * sy));
    const ctx = c.getContext('2d');
    ctx.drawImage(
      img,
      cropRect.x * sx,
      cropRect.y * sy,
      cropRect.w * sx,
      cropRect.h * sy,
      0,
      0,
      c.width,
      c.height,
    );
    showLoading('正在保存到摘抄簿…');
    try {
      const res = await api.excerptsSaveImage(c.toDataURL('image/png'), '.png');
      if (res && res.path) {
        excerptState.current = res.path;
        excerptLabel();
      }
      els.cropOverlay.classList.add('hidden');
      cropSrc = null;
    } catch (err) {
      console.error(err);
    } finally {
      hideLoading();
    }
  }

  // 阅读界面右键菜单
  function openReadingMenu(e) {
    if (!currentBook) return;
    const info = selectionInfo();
    const page = pageUnderCursor(e);
    const a = annoOf(currentBook);
    const items = [];
    if (info) {
      items.push({ label: '高亮选中文字', onClick: () => addHighlight(info) });
      if (highlightIndexFor(info) >= 0) {
        items.push({ label: '取消高亮', onClick: () => removeHighlight(info) });
      }
      items.push({ label: '发送到摘抄簿', onClick: () => sendTextToExcerpt(info) });
    } else {
      items.push({ label: '发送到摘抄簿（截取书页）', onClick: () => startCapture() });
    }
    const marked = a.bookmarks.some((b) => b.page === page);
    items.push({
      label: marked ? `取消书签（第 ${page} 页）` : `添加书签（第 ${page} 页）`,
      onClick: () => toggleBookmark(page),
    });
    showCursorMenu(e.clientX, e.clientY, items);
  }

  // 书签：书页上方的小书签 + 翻页栏上该页改成书签颜色
  function decorateBookmark(stage, pageNum) {
    const old = stage.querySelector('.bookmark-ribbon');
    if (old) old.remove();
    if (!pageNum || !annoOf(currentBook).bookmarks.some((b) => b.page === pageNum)) return;
    const ribbon = document.createElement('div');
    ribbon.className = 'bookmark-ribbon';
    // 用 backgroundColor（不要用 background 简写），否则会清掉 CSS 里的缎带渐变
    ribbon.style.backgroundColor = annotationColor;
    ribbon.title = `第 ${pageNum} 页书签`;
    stage.appendChild(ribbon);
  }

  // 有书签的页 → 那一格直接以书签颜色显示（要求2）；当前页用描边高亮，两者可以同时成立。
  function decorateFanBookmarks() {
    const pages = new Set(annoOf(currentBook).bookmarks.map((b) => Number(b.page)));
    for (const cell of els.pageFan.children) {
      const p = Number(cell.dataset.page);
      const marked = pages.has(p);
      cell.classList.toggle('bookmarked', marked);
      cell.style.background = marked ? annotationColor : '';
    }
  }

  // --- 放大镜：鼠标移到书页堆叠上时，把光标附近的书页放大成可点的格子 ---
  const FAN_LOUPE_CELL = 26; // 放大镜里每格宽度（含 1px 页框）
  const FAN_LOUPE_MAX = 760; // 放大镜最大宽度
  let fanLoupeX = null; // 最近一次的鼠标横坐标（点了放大镜后要按同位置重画）
  let fanLoupeDrawnAt = 0;

  function hideFanLoupe() {
    fanLoupeX = null;
    if (els.fanLoupe) els.fanLoupe.classList.add('hidden');
  }

  // 同步绘制，只按时间戳做节流：不用 requestAnimationFrame，免得窗口不可见时
  // （例如无窗口冒烟测试）回调根本不触发，放大镜就永远不出现。
  function updateFanLoupe(clientX) {
    fanLoupeX = clientX;
    const now = performance.now();
    if (now - fanLoupeDrawnAt < 16) return;
    fanLoupeDrawnAt = now;
    drawFanLoupe();
  }

  function drawFanLoupe() {
    if (!els.fanLoupe || fanLoupeX == null || !totalPages || !currentBook) return;
    if (els.bookOverlay.classList.contains('hidden')) return;
    const strip = els.pageFan.getBoundingClientRect();
    const wrap = els.fanWrap.getBoundingClientRect();
    if (!strip.width || !wrap.width) return;
    const ratio = clamp((fanLoupeX - strip.left) / strip.width, 0, 1);
    const page = clamp(Math.floor(ratio * totalPages) + 1, 1, totalPages);
    const loupeW = Math.max(FAN_LOUPE_CELL * 3, Math.min(FAN_LOUPE_MAX, Math.round(strip.width * 0.92)));
    const perView = Math.max(3, Math.floor((loupeW - 18) / (FAN_LOUPE_CELL + 2)));
    const half = Math.floor(perView / 2);
    const from = clamp(page - half, 1, Math.max(1, totalPages - perView + 1));
    const to = Math.min(totalPages, from + perView - 1);

    const marked = new Set(annoOf(currentBook).bookmarks.map((b) => Number(b.page)));
    const right = Math.min(currentPage + 1, totalPages);
    const host = els.fanLoupeCells;
    host.innerHTML = '';
    for (let p = from; p <= to; p += 1) {
      const cell = document.createElement('div');
      cell.className = 'fan-loupe-cell';
      if (p >= currentPage && p <= right) cell.classList.add('current');
      if (p === page) cell.classList.add('hover');
      if (marked.has(p)) {
        cell.classList.add('bookmarked');
        cell.style.background = annotationColor;
      }
      cell.dataset.page = String(p);
      cell.textContent = String(p);
      host.appendChild(cell);
    }
    const isMarked = marked.has(page) ? ' · 已加书签' : '';
    els.fanLoupeRange.textContent = `第 ${from}–${to} 页 · 光标处第 ${page} 页${isMarked}`;
    els.fanLoupe.style.width = loupeW + 'px';
    const minCenter = loupeW / 2 + 2;
    const maxCenter = Math.max(minCenter, wrap.width - loupeW / 2 - 2);
    const center = clamp(fanLoupeX - wrap.left, minCenter, maxCenter);
    els.fanLoupe.style.left = Math.round(center) + 'px';
    els.fanLoupe.classList.remove('hidden');
  }

  // --- overlay open/close ----------------------------------------------
  // 退出一级页面时，把书架滚动位置放回原位（问题3）。
  function restoreShelfScroll() {
    if (!els.bookshelf) return;
    const y = shelfScroll;
    els.bookshelf.scrollTop = y;
    // 重排可能晚一帧才生效，再补一次。
    requestAnimationFrame(() => {
      if (els.bookshelf) els.bookshelf.scrollTop = y;
    });
  }

  function closeCover() {
    els.coverOverlay.classList.add('hidden');
    const hint = els.cover.querySelector('.cover-hint-overlay');
    if (hint) hint.remove();
    // 没进阅读界面就退出封面 → 丢掉「子书脊起始页」（下次正常进入仍从第 1 页开始）
    pendingVolumeFrac = null;
    pendingVolumeBookId = null;
    restoreShelfScroll();
  }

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
    pendingVolumeBookId = null;
    const hint = els.cover.querySelector('.cover-hint-overlay');
    if (hint) hint.remove();
    if (currentBook?.id) {
      api.closeBook(currentBook.id).catch(() => {});
      if (isPdfType(currentBook.type) && window.__pdfRender) {
        window.__pdfRender.closeDoc(currentBook.id).catch(() => {});
      }
    }
    restoreShelfScroll();
  }

  // --- event wiring -----------------------------------------------------
  function bind() {
    $('btn-add').addEventListener('click', openPutKind);
    $('btn-add-2').addEventListener('click', openPutKind);
    $('btn-put-folder').addEventListener('click', () => putOnShelf('folder'));
    $('btn-put-files').addEventListener('click', () => putOnShelf('files'));
    $('btn-remove').addEventListener('click', takeOffShelf);
    els.putKindOverlay.querySelectorAll('[data-close="put-kind"]').forEach((el) => {
      el.addEventListener('click', closePutKind);
    });
    els.layerPickOverlay.querySelectorAll('[data-close="layer-pick"]').forEach((el) => {
      el.addEventListener('click', () => {
        els.layerPickOverlay.classList.add('hidden');
        if (els.layerPickOverlay._resolve) els.layerPickOverlay._resolve();
      });
    });
    els.removePickOverlay.querySelectorAll('[data-close="remove-pick"]').forEach((el) => {
      el.addEventListener('click', () => {
        els.removePickOverlay.classList.add('hidden');
        const cancel = $('btn-remove-cancel');
        if (cancel) cancel.click();
      });
    });
    // 阶段2：书脊颜色 / 宽度 / 页数 / 对齐 / 标牌位置 / 装饰物 / 放大视图 / 光标菜单
    if (els.spineColorPicker) {
      els.spineColorPicker.addEventListener('input', () => setPendingColor(els.spineColorPicker.value));
    }
    if (els.spineWidthSlider) {
      els.spineWidthSlider.addEventListener('input', () => {
        pendingPages = pagesFromWidth(els.spineWidthSlider.value);
        if (els.spinePagesInput) els.spinePagesInput.value = pendingPages;
        updateSpinePreview();
      });
    }
    if (els.spinePagesInput) {
      els.spinePagesInput.addEventListener('input', () => {
        pendingPages = Math.max(0, Math.min(99999, Number(els.spinePagesInput.value) || 0));
        if (els.spineWidthSlider) els.spineWidthSlider.value = widthFromPages(pendingPages);
        updateSpinePreview();
      });
    }
    if (els.platePosSlider) {
      els.platePosSlider.addEventListener('input', () => {
        els.platePosLabel.textContent = PLATE_POS_LABELS[Number(els.platePosSlider.value) || 0];
      });
    }
    document.querySelectorAll('.align-icon').forEach((b) => {
      b.addEventListener('click', () => setAlignIcon(b.dataset.align));
    });
    // 「添加装饰物」：立刻在「当前屏幕里最上面那一层」生成一个默认装饰物，
    // 想调样式时再单击那根装饰物，会打开「装饰物样式设置」。
    $('btn-add-decoration').addEventListener('click', async () => {
      const layerId = targetLayerId || topVisibleLayerId();
      closeShelfStyleSettings();
      try {
        // 主进程会把它归入目标层所在架组并按真实宽度排好层
        applyShelf(
          await api.createDecoration(layerId, {
            mode: 'color',
            color: randomPaletteColor(),
            height: BOOK_DEFAULT_SPINE_HEIGHT,
            pages: DECO_DEFAULT_PAGES,
          }),
        );
      } catch (err) {
        console.error(err);
      }
    });
    $('btn-layer-zoom-close').addEventListener('click', () => {
      els.layerZoomOverlay.classList.add('hidden');
    });

    // 标记（书签/高亮）与摘抄簿
    els.readingPane.addEventListener('contextmenu', (e) => {
      if (!currentBook || els.bookOverlay.classList.contains('hidden')) return;
      e.preventDefault();
      e.stopPropagation();
      openReadingMenu(e);
    });
    $('btn-excerpt').addEventListener('click', openExcerptDialog);
    $('btn-excerpt-create').addEventListener('click', createExcerptFromDialog);
    els.excerptNewName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') createExcerptFromDialog();
    });
    els.excerptOverlay.querySelectorAll('[data-close="excerpt"]').forEach((el) => {
      el.addEventListener('click', () => els.excerptOverlay.classList.add('hidden'));
    });
    els.annoColorChip.addEventListener('click', openAnnoColor);
    els.annoColorPicker.addEventListener('input', () => setAnnoColor(els.annoColorPicker.value));
    els.annoColorOverlay.querySelectorAll('[data-close="anno-color"]').forEach((el) => {
      el.addEventListener('click', () => els.annoColorOverlay.classList.add('hidden'));
    });
    $('btn-crop-all').addEventListener('click', () => {
      setCropRect(0, 0, els.cropImage.clientWidth, els.cropImage.clientHeight);
    });
    $('btn-crop-cancel').addEventListener('click', () => {
      els.cropOverlay.classList.add('hidden');
      cropSrc = null;
    });
    $('btn-crop-save').addEventListener('click', saveCrop);
    bindCropDrag();
    // 光标菜单：用 mousedown（而非 click）关闭，否则「框选结束的 mouseup 之后
    // 紧跟的 click」会在菜单刚弹出时立刻把它藏起来。
    document.addEventListener(
      'mousedown',
      (e) => {
        if (!e.target.closest('#cursor-menu')) hideCursorMenu();
      },
      true,
    );
    // 必须包一层：直接把 openSettings 当监听器会把 MouseEvent 当成 decorationLayerId 传进去，
    // 结果「应用」会去新建装饰物，而不是修改当前这本书的书脊（问题2）。
    $('btn-settings').addEventListener('click', () => openSettings());
    $('btn-settings-cancel').addEventListener('click', closeSettings);
    $('btn-settings-save').addEventListener('click', saveSettings);
    // 分卷：二级页面（打开时基于当前书脊的设置，确定后回到样式窗，「应用」才真正保存）
    $('btn-spine-volumes').addEventListener('click', () => openVolumes());
    $('btn-vol-cancel').addEventListener('click', () => closeVolumes(true));
    $('btn-vol-save').addEventListener('click', () => {
      if (pendingVolumes) {
        pendingVolumes.enabled = !!$('vol-enabled')?.checked;
        pendingVolumes.count = Math.max(1, Math.min(VOLUME_COUNT_MAX, Number($('vol-count')?.value) || 1));
      }
      updateVolumesStateLabel();
      closeVolumes(false);
    });
    $('vol-enabled').addEventListener('change', () => {
      if (pendingVolumes) pendingVolumes.enabled = !!$('vol-enabled').checked;
      renderVolumePreview();
    });
    $('vol-count').addEventListener('input', () => renderVolumeList());
    $('vol-image-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      onVolumeImagePicked(file);
    });
    $('btn-upload-spine').addEventListener('click', () => els.spineImageInput.click());
    // 「制作书脊」：打开外部书脊生成器（独立进程）；它上传后我们自动收下这本书的书脊
    $('btn-make-spine').addEventListener('click', () => openSpineMaker());
    els.spineImageInput.addEventListener('change', (e) => {
      onSpineImagePicked(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
    document.querySelectorAll('input[name="spine-mode"]').forEach((r) => {
      r.addEventListener('change', updateSpinePreview);
    });
    els.spineHeightSlider.addEventListener('input', () => {
      pendingHeight = Number(els.spineHeightSlider.value);
      els.spineHeightValue.textContent = pendingHeight + 'px';
      updateSpinePreview();
    });

    // Shelf style settings (background image + colors).
    $('btn-shelf-style').addEventListener('click', () => openShelfStyleSettings());
    $('btn-shelf-style-cancel').addEventListener('click', closeShelfStyleSettings);
    $('btn-shelf-style-save').addEventListener('click', saveShelfStyle);
    $('btn-reset-shelf-style').addEventListener('click', resetShelfStyle);
    syncColorInputs($('shelf-bg-color'), $('shelf-bg-hex'));
    syncColorInputs($('shelf-color-picker'), $('shelf-color-hex'));
    $('btn-upload-bg').addEventListener('click', () => els.bgImageInput.click());
    $('btn-remove-bg').addEventListener('click', () => {
      pendingBgImage = null;
      setBgImageLabel();
    });
    els.bgImageInput.addEventListener('change', (e) => {
      onBgImagePicked(e.target.files && e.target.files[0]);
      e.target.value = '';
    });

    // Zoom: 5-level slider, +/- buttons, and Ctrl + mouse wheel.
    els.zoomSlider.addEventListener('input', () => setZoomIndex(Number(els.zoomSlider.value)));
    $('btn-zoom-out').addEventListener('click', () => setZoomIndex(zoomIndex - 1));
    $('btn-zoom-in').addEventListener('click', () => setZoomIndex(zoomIndex + 1));
    window.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return;
        if (!els.bookOverlay.classList.contains('hidden') || !els.coverOverlay.classList.contains('hidden')) return;
        e.preventDefault();
        setZoomIndex(zoomIndex + (e.deltaY < 0 ? 1 : -1));
      },
      { passive: false },
    );

    // PDF "actual size" opens the scrollable actual-size view; the EPUB
    // font-size slider re-flows the text.
    els.pdfActualCheckbox.addEventListener('change', () => {
      if (els.pdfActualCheckbox.checked) {
        pdfActual = true;
        openActualView();
      } else {
        pdfActual = false;
      }
    });
    els.btnActualClose.addEventListener('click', closeActualView);
    els.epubFontSlider.addEventListener('input', () => setEpubFontIndex(Number(els.epubFontSlider.value)));

    // Live updates pushed by the main process (e.g. after startup sync).
    // 启动同步新增的书脊也由主进程按架组流动排好层，这里直接套用即可。
    api.onBooksUpdated((data) => applyShelf(data));
    // 主进程拦下的导航（例如拖进来的文件、外部链接）会推一条提示过来。
    if (api.onToast) api.onToast((text) => showToast(text));
    // 书脊生成器上传回来的书脊：主进程已经存好，这里按「上传图片」的同一套逻辑同步样式窗
    if (api.onSpineUploaded) {
      api.onSpineUploaded((info) => {
        showToast(`已收到书脊生成器的结果，已设为《${(info && info.title) || '本书'}》的书脊。`);
        // 样式窗正开在这本书上 → 把收到的图片当作"刚选好的图片"（与上传图片完全一致）
        const target = pendingTargetBook || currentBook;
        const dialogOpenForIt =
          !els.settingsOverlay.classList.contains('hidden') &&
          !!target &&
          !!info &&
          info.bookId === target.id;
        if (dialogOpenForIt && info.dataUrl) {
          acceptSpineImage(info.dataUrl, info.ext);
        }
      });
    }

    // 整窗口都允许 drop：松手时如果没落在任何一层书架上，就问「是否取下书架」
    // （交互要求1）。按 Esc 取消拖拽、或拖到窗口外松手都不会产生 drop 事件，
    // 因此这两种情况按「取消」处理，不会误弹询问框。
    document.addEventListener('dragover', (e) => {
      if (!dragBookIds.length) {
        // 外部文件拖入：不给浏览器「导航到该文件」的机会
        if (isExternalFileDrag(e)) e.preventDefault();
        return;
      }
      e.preventDefault(); // 允许 drop
      e.dataTransfer.dropEffect = 'move';
    });
    document.addEventListener('drop', (e) => {
      if (!dragBookIds.length) {
        if (isExternalFileDrag(e) && !e.defaultPrevented) {
          e.preventDefault();
          showToast('已阻止用这个文件替换界面。想把它当封面/书脊图片，请点界面里的「上传图片」（或把图片放进根目录的 spine/ 文件夹）。');
        }
        return;
      }
      if (dropHandled) return;
      e.preventDefault();
      const ids = dragBookIds.slice();
      dragBookIds = [];
      clearDropHints();
      removeSelectedSpines(ids);
    });

    // Backdrop / close buttons (delegation on data-close).
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-close');
        if (target === 'cover') closeCover();
        else if (target === 'book') closeBook();
        else if (target === 'new-files') cancelNewFiles();
        else if (target === 'settings') closeSettings();
        else if (target === 'shelf-settings') closeShelfStyleSettings();
        else if (target === 'volumes') closeVolumes(false);
      });
    });

    // 启动时的「发现新文件」弹窗
    $('btn-newfiles-add').addEventListener('click', confirmNewFiles);
    $('btn-newfiles-cancel').addEventListener('click', cancelNewFiles);
    $('btn-newfiles-toggle').addEventListener('click', toggleNewFilesChecks);

    els.cover.addEventListener('click', () => {
      els.cover.querySelector('.cover-hint-overlay')?.remove();
      openBookView();
    });

    $('btn-back-cover').addEventListener('click', backToCover);

    els.btnPrev.addEventListener('click', () => flip(-1));
    els.readingPane.closest('.book-body').addEventListener('wheel',turnReadingWheel,{passive:false});
    els.btnNext.addEventListener('click', () => flip(1));

    els.pageFan.addEventListener('click', (e) => {
      if (!totalPages) return;
      // 每页一格：直接点哪格就跳哪页（精确点击，要求2）
      const cell = e.target.closest ? e.target.closest('.page-edge') : null;
      if (!cell || !cell.dataset.page) return;
      jumpTo(Number(cell.dataset.page));
    });

    // 放大镜：鼠标在书页堆叠上移动时把光标附近放大；点放大镜里的格子直接跳那一页
    els.pageFan.addEventListener('mousemove', (e) => updateFanLoupe(e.clientX));
    els.pageFan.addEventListener('mouseleave', () => hideFanLoupe());
    els.fanLoupe.addEventListener('click', (e) => {
      const cell = e.target.closest ? e.target.closest('.fan-loupe-cell') : null;
      if (!cell || !cell.dataset.page) return;
      const x = fanLoupeX;
      jumpTo(Number(cell.dataset.page));
      if (x != null) updateFanLoupe(x); // 按同位置重画，让高亮跟上新页
    });

    // Auto-hide the page-fan bar: visible only while the pointer is over the
    // bottom hot-zone or over the bar itself.
    let overHotzone = false;
    let overFan = false;
    const syncFan = () => {
      const open = overHotzone || overFan;
      els.fanWrap.classList.toggle('open', open);
      if (!open) hideFanLoupe(); // 栏收起时放大镜也要收掉
    };
    els.fanHotzone.addEventListener('mouseenter', () => { overHotzone = true; syncFan(); });
    els.fanHotzone.addEventListener('mouseleave', () => { overHotzone = false; syncFan(); });
    els.fanWrap.addEventListener('mouseenter', () => { overFan = true; syncFan(); });
    els.fanWrap.addEventListener('mouseleave', () => { overFan = false; syncFan(); });

    // Re-fit PDF / re-paginate text books when the window is resized.
    window.addEventListener('resize', () => {
      if (!els.bookOverlay.classList.contains('hidden') && isPdfType(currentBook?.type)) {
        refitPdf();
      }
      if (els.bookOverlay.classList.contains('hidden') || !isPdfType(currentBook?.type) || books.length) {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!els.bookOverlay.classList.contains('hidden') && !isPdfType(currentBook?.type)) refitEpub();
          if (books.length) renderShelf(books);
        }, 140);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.repeat) return;
      const typing =
        document.activeElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (!els.actualOverlay.classList.contains('hidden')) {
        if (e.key === 'Escape') closeActualView();
      } else if (!els.bookOverlay.classList.contains('hidden')) {
        if (e.key === 'ArrowLeft') flip(-1);
        else if (e.key === 'ArrowRight') flip(1);
        else if (e.key === 'Escape') backToCover();
      } else if (!els.coverOverlay.classList.contains('hidden')) {
        if (e.key === 'Escape') closeCover();
      } else if (pickedIds.length) {
        // 框选的两种键盘交互（交互要求3）：Delete/Backspace 取下书架，Esc 取消框选。
        if (!typing && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          removeSelectedSpines(pickedIds.slice());
        } else if (e.key === 'Escape') {
          clearPick();
        }
      }
    });
  }

  bind();
  if (!api.mountState) restoreBookshelf();
  const initialSettings = loadSettings();
  refreshExcerpt();

  // Minimal dev/test hook (also handy via DevTools). Harmless in production.
  window.__bookshelfDev = {
    // 扫描一个文件夹放入书架（主进程按「文件所在目录」自动分成多个架组）
    scanPath: async (folder) => {
      showLoading('正在扫描文件夹并放入书架…');
      try {
        applyShelf(await api.scan(folder));
      } catch (err) {
        console.error(err);
      } finally {
        hideLoading();
      }
    },
    // 自检用：当前下发的宽度度量（真实宽度规则）
    metrics: () => ({ ...spineMetrics }),
    // 自检用：每层用掉多少真实宽度 / 一层容量（与缩放档无关）
    layerUsage: () => {
      const capacity = spineMetrics.shelfWidth;
      return layers.map((l) => {
        const list = books.filter((b) => b.layer === l.id);
        let used = 0;
        for (const b of list) used += spineBaseWidth(b) + (used > 0 ? spineMetrics.gap : 0);
        return { id: l.id, group: l.group, name: l.name, count: list.length, base: Math.round(used), capacity };
      });
    },
    addLayer,
    renameLayer,
    getLayers: () => layers.map((l) => ({ ...l })),
    setLayerName: async (id, name) => applyShelf(await api.updateLayer(id, { name })),
    removeItems: async (payload) => applyShelf(await api.removeItems(payload)),
    // 自检用：重新检查文件夹（返回值带 pendingNew，可直接喂给 applyShelf 触发弹窗）
    syncFolders: () => api.syncFolders(),
    applyShelf,
    confirmNewFiles,
    cancelNewFiles,
    toggleNewFilesChecks,
    // 标记与摘抄（自检用）
    annotations: () => annoOf(currentBook),
    highlightSelection: async () => {
      const info = selectionInfo();
      if (!info) return null;
      await addHighlight(info);
      return info;
    },
    removeHighlightSelection: async () => {
      const info = selectionInfo();
      if (!info) return false;
      await removeHighlight(info);
      return true;
    },
    toggleBookmark: (page) => toggleBookmark(page),
    annoColor: () => annotationColor,
    setAnnoColor: (c) => setAnnoColor(c),
    sendSelectionToExcerpt: async () => {
      const info = selectionInfo();
      if (!info) return null;
      await sendTextToExcerpt(info);
      return info.text;
    },
    excerptState: () => excerptState,
    refreshExcerpt,
    // 重新从主进程拉一次状态并重渲染（自检用）
    refreshShelf: async () => applyShelf(await api.restore()),
    prepareBook,
    openCover,
    openBookView,
    jumpTo,
    generateCoverImage,
    openSettings,
    openShelfStyleSettings,
    setZoomIndex,
    setEpubFontIndex,
    setSpineStyle: async (id, style) => {
      if (typeof id === 'object' && !style) {
        // legacy signature: setSpineStyle(style) — no-op; spine is per-book now
        return;
      }
      const st = style || {};
      const mode = st.mode === 'image' ? 'image' : 'color';
      if (mode === 'image' && !st.image) return;
      const result = await api.setSpineStyle(id, {
        mode,
        imageDataUrl: mode === 'image' ? st.image : null,
        imageExt: st.imageExt || '.png',
        height: st.height,
        color: st.color || null,
        pages: st.pages,
      });
      if (result && result.books) books = result.books;
      renderShelf(books);
    },
    getState: () => ({
      bookCount: books.length,
      currentBookId: currentBook ? currentBook.id : null,
      currentBookType: currentBook ? currentBook.type : null,
      totalPages,
      currentPage,
    }),
    getBooks: () => books.map((b) => ({ ...b })),
  };
})();
