import { SPINE_METRICS, realSpineWidth, shelfSpineWidth, widthFromPages as logicalWidthFromPages, pagesFromWidth as logicalPagesFromWidth } from './spine-metrics.mjs';
import {productName} from './product-name.mjs';
import {placeholderBook,placeholderTitle,placeholderKey,mergePlaceholderSpines} from './placeholder-spines.mjs';
import {resolveCrossSize,visibleDecorationSlots} from './theme-model.mjs';
import {spineLabel} from './spine-label.mjs';
import {createShelfRenderer} from './shelf-renderer.mjs';
const developmentBridge=window.bookshelf?.development ? await import('./development-bridge.mjs') : null;
import { openDecorationEditor } from './decoration-edit.mjs';
import {booksByLayer} from './shelf-index.mjs';
import { mountThemeMakerDialog } from './theme-maker-dialog.mjs';
import {mountFileListDialog} from './file-list-dialog.mjs';
import {mountShelfOrganizer} from './shelf-organizer.mjs';
import {guardOrganizerNavigation} from './organizer-navigation.mjs';
import { createDecorationShelfPreview } from './decoration-preview.mjs';
import { decorationBackgroundLayers, ordinaryBackgroundLayout } from './decoration-background.mjs';
import {ordinaryArtworkViewport,spineSceneGeometry,sceneSpineViewport,decorationBackgroundGeometry} from './decoration-footprint.mjs';
import { prepareShelfDrop, planShelfDrop, shelfDropSignature } from './shelf-drop.mjs';
import {planDecorationDrag} from './decoration-snap.mjs';
import {decorationStack,adjacentDecoration} from './decoration-stack.mjs';
import { bindShelfJump } from './shelf-scroll.mjs';
import { shelfView, normalizeShelfView, SHELF_CANVAS_WIDTH, foregroundStage, foregroundRect } from './shelf-view.mjs';
import { normalizeArtwork } from './artwork-model.mjs';
import { themeFont } from './theme-font.mjs';
import { prepareFirstFrame, releaseFirstFrame } from './startup-assets.mjs';
/* global window, document */
import { SPINE_PALETTE, spineColor, spineTextColor, typeLabel, generateCoverImage } from './book-appearance.mjs';
import { ZOOM_LEVELS, normalizeZoomIndex, reconcileBookReferences } from './shelf-state.mjs';
import { SIMPLE_THEME, slotIds, styleIdOf, themeStyle, bookAppearance, resolveBookStyles, manualStyle, sceneObjectResource,ordinaryDecorationResource } from './theme-model.mjs';
import { mountThemeEditor, paintResource } from './theme-editor.mjs';
import { maxVolumeCount, volumeLayout, validateVolumeCount, defaultVolumeStarts, parseVolumeStarts, volumePageRanges, volumeEntryFraction } from './volume-layout.mjs';
import { emptyScene, SCENE_WIDTH, sceneItemParts, decorationGeometry, isCrossLayerDecoration } from './scene-model.mjs';
import { mountForegroundEditor, foregroundRatio } from './foreground-editor.mjs';
import { mountForegroundInteractions } from './foreground-interactions.mjs';
import { themeObjectArt, fitCrossArtwork, clipShelfArtwork, displayShelfFrame, defaultDecorationRows } from './scene-art.mjs';
(() => {
  'use strict';
  let shelfRenderer, sceneDrag, bookGrab;
  const rendererService=()=>shelfRenderer??=createShelfRenderer({
get activeTheme(){return activeTheme;},set activeTheme(value){activeTheme=value;},
get addLayer(){return addLayer;},
get applyPlatePosition(){return applyPlatePosition;},
get books(){return books;},set books(value){books=value;},
get booksByLayer(){return booksByLayer;},
get deleteLayerConfirmed(){return deleteLayerConfirmed;},
get displayLayout(){return displayLayout;},set displayLayout(value){displayLayout=value;},
get shelfPositions(){return shelfPositions;},
get drawShelfObjects(){return drawShelfObjects;},
get effectiveLayerStyle(){return effectiveLayerStyle;},
get els(){return els;},
get layers(){return layers;},set layers(value){layers=value;},
get layerZoomTargetId(){return layerZoomTargetId;},set layerZoomTargetId(value){layerZoomTargetId=value;},
get makeSpine(){return makeSpine;},
get openLayerZoom(){return openLayerZoom;},
get openShelfStyleSettings(){return openShelfStyleSettings;},
openDecorationPage:layerId=>themeEditor.open('decorations',layerId),
get organizer(){return organizer;},set organizer(value){organizer=value;},
get paintResource(){return paintResource;},
get positionForegrounds(){return positionForegrounds;},
get renameLayer(){return renameLayer;},
get SCENE_WIDTH(){return SCENE_WIDTH;},
get shelfScene(){return shelfScene;},set shelfScene(value){shelfScene=value;},
get shelfStyle(){return shelfStyle;},set shelfStyle(value){shelfStyle=value;},
get showCursorMenu(){return showCursorMenu;},
get spineGapPx(){return spineGapPx;},
get startLayerGesture(){return startLayerGesture;},
get themePreferences(){return themePreferences;},set themePreferences(value){themePreferences=value;},
get updateDisplayLayout(){return updateDisplayLayout;},
get updateShelfStage(){return updateShelfStage;}
  });

  const api = window.bookshelf;
  const previewMode=api?.isThemePreview===true;
  if (!api) {
    document.body.innerHTML =
      '<div style="padding:40px;font-family:monospace">请通过 Electron 启动（npm start），而不是直接打开此文件。</div>';
    return;
  }
  if(previewMode) {
    document.body.classList.add('theme-preview-window');
    const actions=document.querySelector('.topbar-actions');
    actions.prepend(document.getElementById('btn-restore-foreground'));
    const close=document.createElement('button');close.id='btn-close-theme-preview';close.className='btn';close.textContent='关闭预览';
    close.onclick=()=>api.closeThemePreview();actions.append(close);
    // Keep art clicks/animations, scrolling and local zoom; prevent editing gestures.
    for(const type of ['contextmenu','dragstart','dragover','drop'])document.addEventListener(type,event=>{event.preventDefault();event.stopImmediatePropagation();},true);
    for(const type of ['pointerdown','mousedown'])document.addEventListener(type,event=>{if(event.target.closest('#shelves'))event.stopImmediatePropagation();},true);
    document.addEventListener('click',event=>{
      if(event.target.closest('.shelf-plate,.shelf-add-layer') || (event.target.closest('.spine')&&!event.target.closest('.spine-art-decoration'))){event.preventDefault();event.stopImmediatePropagation();}
    },true);
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();api.closeThemePreview();}
      if(!['Control','Shift','Alt'].includes(event.key))event.stopImmediatePropagation();
    },true);
  }

  // --- element refs -----------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const els = {
    main: $('main'),
    empty: $('empty-state'),
    bookshelf: $('bookshelf'),
    shelves: $('shelves'),
    shelfFrame: $('shelf-frame'),
    coverOverlay: $('cover-overlay'),
    cover: $('cover'),
    coverContent: $('cover-content'),
    coverTitle: $('cover-title'),
    coverAuthor: $('cover-author'),
    coverPublisher: $('cover-publisher'),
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
    newFilesOverlay: $('new-files-overlay'),
    newFilesList: $('new-files-list'),
    newFilesCount: $('new-files-count'),
    newFilesToggle: $('btn-newfiles-toggle'),
    hideSideOverlay: $('hide-side-overlay'),
  };

  // --- state ------------------------------------------------------------
  let books = [];
  let startupPending=true,pendingStartupShelf=null;
  let layers = []; // 每层书架 [{ id, name, style }]（自上而下）
  let shelfScene = emptyScene();
  let layerZoomTargetId = null;
  let currentFolders = []; // 已放入书架的文件夹列表
  let currentBook = null;
  let coverRequest = 0, preparingCover = false, openingReader = false;
  let readerEnabled=false,readerBusy=false,pendingReaderVolume=null;
  let resizeTimer = null; // debounce timer for shelf re-pack on resize
  let shelfScroll = 0; // 打开二级页面前书架滚动位置（退出后要回到原位，问题3）
  let shelfStyle = { background: '#fdf9ee', shelf: '#656565', backgroundImage: null }; // shelf frame style
  let activeTheme = structuredClone(SIMPLE_THEME);
  let themePreferences = { showImages: true, showForeground: true, activeId: 'simple' };
  let pendingStyleId = 'B01';
  let pendingStyleSelection = 'auto';
  let displayLayout={scale:1,referenceHeight:876};
  let organizer=null;
  const foregroundEditor = mountForegroundEditor(api, () => ({theme:activeTheme,preferences:themePreferences}), applyThemeState, () => applyShelfStyle(shelfStyle), showToast, stageForForeground, positionForeground);
  const foregroundInteractions=mountForegroundInteractions($('btn-restore-foreground'),()=>foregroundEditor.isEditing());
  const themeEditor = mountThemeEditor(api, applyThemeState, showToast, {
    confirmExit:()=>confirmDialog('未保存的更改','检测到有未保存的更改，是否退出？','退出'),
    layers: () => layers, items: () => shelfScene.items, placed: placedDecorations, zoom: currentZoom, flushView:flushShelfScale, paintSpine: (el,book,height,theme)=>paintPlainSpine(el,book,height,theme),
    settings:()=>({...shelfStyle}), decorationRows,
    setPlacement:async patch=>{
      const next={...shelfStyle,...patch};
      const changedAlign=next.align!==shelfStyle.align;
      await api.setSettings({...currentSettings(),shelfStyle:next});
      shelfStyle=next;
      if(changedAlign)applyShelf(await api.restore());
      else renderShelf();
    },
    place: async (styleId, layerId) => {
      const resource = await resolveCrossSize(objectResource(activeTheme,styleId));
      if(resource.enabled===false)throw new Error('此装饰槽位未启用');
      const span=resource.span||1,index=layers.findIndex(layer=>layer.id===layerId);
      if(index<0 || index+span>layers.length)throw new Error(`此装饰物需要连续 ${span} 层书架，请先增加书层`);
      const geometry=measureDecoration(resource,layerId);
      const id=crypto.randomUUID();
      const x=Math.round((SCENE_WIDTH-(resource.artwork?.frameWidth??geometry.width))*(resource.defaultX??100)/100);
      const item={id,styleId,layerId,x,...geometry,coreLayers:resource.coreLayers,noOccupation:resource.noOccupation,backgroundLayers:decorationBackgroundLayers(resource,geometry.span),stackOrder:Date.now(),artwork:normalizeArtwork(resource.artwork)};
      applyShelf(await api.setScene({items:[item]},{placeId:id}));
    },
    refresh: async () => applyShelf(await api.restore()),
    remove: async id => applyShelf(await api.setScene({...shelfScene,items:shelfScene.items.filter(item=>item.id!==id)})),
  });
  function objectResource(theme,id) {
    const category=id.startsWith('D')?'decorations':'crossLayer';
    return theme[category]?.[id] || SIMPLE_THEME[category][id];
  }
  function sceneResource(item,theme=activeTheme) {
    return sceneObjectResource(theme,item);
  }
  function placedDecorations(theme=activeTheme) {
    const entries=shelfScene.items.map(item=>({...item,key:`scene-${item.id}`,resource:sceneResource(item,theme),edit:()=>editSceneObject(item),remove:()=>removeSceneObject(item.id,false)}));
    const ordinary=books.filter(book=>book.decoration&&!book.organizerOrder);
    const positions=ordinary.length?shelfPositions().positions:null;
    for(const book of ordinary) {
      const x=positions.get(book.id)?.start??0;
      entries.push({key:`book-${book.id}`,id:book.id,title:book.title||'装饰物',styleId:styleIdOf(book),layerId:book.layer,span:1,width:book.spineRealWidth,x,resource:ordinaryDecorationResource(theme,book),edit:()=>editRegularDecoration(book),remove:async()=>applyShelf(await api.removeSpines([book.id]))});
    }
    return entries.sort((a,b)=>layers.findIndex(l=>l.id===a.layerId)-layers.findIndex(l=>l.id===b.layerId)||a.x-b.x);
  }
  function decorationRows(layerId,span) {
    const index=layers.findIndex(layer=>layer.id===layerId);
    if(index<0 || index+span>layers.length)return defaultDecorationRows(span);
    const byId=new Map([...els.shelves.querySelectorAll(':scope > .shelf')].map(row=>[row.dataset.layerId,row]));
    const rows=layers.slice(index,index+span).map(layer=>byId.get(layer.id));
    if(rows.some(row=>!row))return defaultDecorationRows(span);
    const firstTop=rows[0].querySelector('.shelf-books').getBoundingClientRect().top;
    const origin=value=>(value-firstTop)/displayLayout.scale;
    return rows.map(row=>{
      const books=row.querySelector('.shelf-books').getBoundingClientRect();
      const board=row.querySelector('.shelf-board').getBoundingClientRect();
      return {top:origin(books.top),boardTop:origin(board.top),boardBottom:origin(board.bottom)};
    });
  }
  function measureDecoration(resource,layerId) {
    const span=resource.span||1;
    const rows=decorationRows(layerId,span);
    const distance=rows.at(-1).boardTop-rows[0].boardTop;
    const art=themeObjectArt(resource); art.style.cssText='position:absolute;visibility:hidden;width:260px;height:620px';document.body.append(art);
    fitCrossArtwork(art);
    const view=art.viewBox.baseVal,ratio=view.width/view.height; art.remove();
    const geometry=decorationGeometry({...resource,span},distance,ratio);
    return geometry;
  }
  function applyThemeState(state) {
    if(scalePending&&!state.list.some(theme=>theme.id===scalePending.id)){clearTimeout(scaleTimer);scalePending=null;}
    activeTheme = state.theme;
    themePreferences = state.preferences;
    syncShelfToolbar();
    if(previewMode){document.title=`主题预览 · ${activeTheme.name}`;document.querySelector('.brand-name').textContent=document.title;}
    if(!startupPending){applyShelfStyle(shelfStyle);renderShelf();}
    themeEditor.refreshPlaced();
  }
  function currentZoom() { return 1; } // Scale is now stored once, in theme.shelf.widthScale.

  // --- small utilities --------------------------------------------------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function isPdfType(type) {
    return type === 'pdf';
  }

  // The host may supply metrics with a snapshot. Unsaved edits use the same conversion.
  let spineMetrics = { ...SPINE_METRICS };
  const BASELINE_SHELF_WIDTH = SPINE_METRICS.shelfWidth;
  const SPINE_GAP_BASE = SPINE_METRICS.gap;

  function spineGapPx() {
    return SPINE_GAP_BASE;
  }

  // 单个书脊的「真实宽度」：主进程已算好下发，缺失时按页数兜底算一次。
  function spineBaseWidth(book) {
    const given = Number(book && book.spineRealWidth);
    if (given > 0) return given;
    return realSpineWidth(book, spineMetrics);
  }

  // Child nodes use logical units; the parent canvas scales both axes together.
  function spineRenderWidth(book, extraScale = 1) {
    return Math.max(6, spineBaseWidth(book)) * extraScale;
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
  function styleSpineElement(el, book, theme=activeTheme) {
    const appearance = bookAppearance(book, theme, themePreferences.showImages);
    paintResource(el, { ...appearance.style, color: appearance.color, image: appearance.image, fit: appearance.personal ? 'stretch' : appearance.style.fit || (book.decoration ? 'contain' : 'stretch') });
    el.classList.toggle('spine-clear', !appearance.image && appearance.color === 'transparent');
    return appearance.image ? null : appearance.color;
  }

  // Shared visual renderer. Decorative background books never receive file IDs or handlers.
  function paintPlainSpine(el, book, h, theme=activeTheme) {
    const name = spineLabel(book);
    const bgColor = styleSpineElement(el, book, theme);
    const width = parseFloat(el.style.width) || 34;
    const sidePadding = Math.min(4, width * .1);
    el.style.paddingLeft = el.style.paddingRight = `${sidePadding}px`;
    if (!bookAppearance(book, theme, themePreferences.showImages).personal && !book.decoration) {
      const title = document.createElement('div');
      title.className = 'spine-title';
      title.textContent = name;
      title.style.fontSize = Math.min(spineFontSize(name.length, h), Math.max(6, width - 2 * sidePadding)) + 'px';
      title.style.paddingTop = Math.round(h * 0.1) + 'px';
      styleSpineLabel(title, bgColor, theme);
      el.appendChild(title);

      const tag = document.createElement('div');
      tag.className = 'type-tag';
      tag.textContent = typeLabel(book.type);
      styleSpineLabel(tag, bgColor, theme);
      if (book.showExtension !== false) el.appendChild(tag);
    }

    return bgColor;
  }

  // Set a readable text color/shadow on a spine label for a given background.
  function styleSpineLabel(el, bgColor, theme=activeTheme) {
    const dark = spineTextColor(bgColor) === '#3a3428';
    el.style.color = dark ? '#3a3428' : '#ffffff';
    el.style.textShadow = dark ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.6)';
    if (theme.typography.color !== 'auto') el.style.color = theme.typography.color;
    el.style.fontFamily = themeFont(theme);
  }

  let loadingOperation=null;
  const loadingCancel=$('loading-cancel');
  loadingCancel.addEventListener('click',async()=>{
    const id=loadingOperation;if(!id)return;
    loadingCancel.disabled=true;els.loadingText.textContent='正在取消，保留已完成的导入…';
    try{await api.cancelParsing(id);}catch(error){showOperationError(error);loadingCancel.disabled=false;}
  });
  function showLoading(text, cancellable=false) {
    loadingOperation=cancellable?crypto.randomUUID():null;
    loadingCancel.classList.toggle('hidden',!cancellable);loadingCancel.disabled=false;
    els.loadingText.textContent = text || '读取中…';
    els.loading.classList.remove('hidden');
    return loadingOperation;
  }

  function hideLoading() {
    loadingOperation=null;loadingCancel.classList.add('hidden');
    els.loading.classList.add('hidden');
  }
  function showImportFailures(result) {
    const failures=result?.parseFailures;if(!failures?.length)return false;
    showToast(failures.slice(0,3).join('；')+(failures.length>3?`；另有 ${failures.length-3} 个文件解析失败。`:''),8000);return true;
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
  function showOperationError(err) {
    console.error(err);
    showToast(`操作未完成：${err.message || err}，请检查后重试。`, 6000);
  }

  function isExternalFileDrag(e) {
    const types = e.dataTransfer && e.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') >= 0;
  }

  // --- folder management -----------------------------------------------
  // Apply a { folders, books } result and re-render the shelf.
  function applyShelf(result) {
    if(startupPending){pendingStartupShelf=result;return;}
    paintShelf(result);
  }

  function paintShelf(result) {
    if (!result) return;
    // 主进程下发的宽度度量（真实宽度规则）：书脊宽度只按它算，不随一排挤不下而变。
    if (result.metrics) spineMetrics = { ...spineMetrics, ...result.metrics };
    books = result.books || [];
    const placeholderTarget=pendingTargetBook?.placeholderTarget?pendingTargetBook:null;
    [currentBook, pendingTargetBook] = reconcileBookReferences(books, currentBook, placeholderTarget ? null : pendingTargetBook);
    layers = result.layers || [];
    shelfScene = result.scene || emptyScene();
    if(placeholderTarget){
      const target=placeholderTarget.placeholderTarget;
      const owner=target.kind==='scene'?shelfScene.items.find(item=>item.id===target.ownerId):books.find(item=>item.decoration&&item.id===target.ownerId);
      if(owner)pendingTargetBook=placeholderTarget;else closeSettings();
    }
    applyShelfStyle(shelfStyle);
    currentFolders = result.folders || [];
    if (result.warnings?.length) showToast(result.warnings.join('\n'), 8000);
    updateQuickJump();
    // 有书、有用户新建的层、或已放入过文件夹 → 显示书架（允许空层存在，要求2f）
    const used = previewMode || books.length > 0 || layers.length > 1 || (result.folders || []).length > 0;
    if (used) {
      els.empty.classList.add('hidden');
      els.bookshelf.classList.remove('hidden');
      renderShelf();
    } else {
      finishSceneDrag();
      els.bookshelf.classList.add('hidden');
      els.empty.classList.remove('hidden');
      organizer?.refresh();
    }
    // 启动校验发现的新文件 → 弹二级菜单勾选（要求2）
    if (Array.isArray(result.pendingNew) && result.pendingNew.length) {
      openNewFilesDialog(result.pendingNew);
    }
    themeEditor.refreshPlaced();
  }

  // --- 隐藏到侧边（顶栏按钮 → 选一条边 → 主进程把窗口收起来）------------
  function openHideSide() {
    els.hideSideOverlay.classList.remove('hidden');
  }

  function closeHideSide() {
    els.hideSideOverlay.classList.add('hidden');
  }

  function hideToSide(side) {
    closeHideSide();
    if (api.hideToSide) api.hideToSide(side);
  }

  if(!previewMode && api.edgeState) {
    const updateEdgeActions=state=>{$('edge-return-actions').hidden=state.mode!=='revealed';};
    api.onEdgeStateChanged(updateEdgeActions);
    api.edgeState().then(updateEdgeActions).catch(error=>showToast(error.message));
    $('btn-edge-restore').onclick=()=>api.cancelEdgeHidden();
    $('btn-edge-hide').onclick=()=>api.restoreEdgeHidden();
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
      const operationId=showLoading('正在放入书架…',true);
      try {
        const result = await api.scan(folder,operationId);
        applyShelf(result);
        if(result.cancelled){showToast('已取消，已完成导入的书籍已保留。');return;}
        if(showImportFailures(result))return;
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
        showOperationError(err);
      } finally {
        hideLoading();
      }
      return;
    }
    const files = await api.selectFiles();
    if (!files || !files.length) return;
    const layerId = await pickLayer();
    if (layerId === false) return; // 用户取消选层
    const operationId=showLoading('正在放入书架…',true);
    try {
      // 单个/多个文件仍由用户选层；主进程在写盘前已按「架组流动」排好书脊
      const result=await api.addFiles(files,layerId,operationId);applyShelf(result);
      if(result.cancelled)showToast('已取消，已完成导入的书籍已保留。');
      else showImportFailures(result);
    } catch (err) {
      showOperationError(err);
    } finally {
      hideLoading();
    }
  }

  // --- 启动时发现的新文件（要求2）---------------------------------------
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
    const operationId=showLoading('正在加入书架…',true);
    try {
      const result = await api.addNewFiles({ add, ignore },operationId);
      els.newFilesOverlay.classList.add('hidden');
      newFileGroups = [];
      applyShelf(result);
      if(result.cancelled){showToast('已取消，已完成导入的书籍已保留；剩余文件下次仍会询问。');return;}
      if(showImportFailures(result))return;
      showToast(
        `已加入 ${add.length} 个文件` +
          (ignore.length ? `；未勾选的 ${ignore.length} 个已记入黑名单，以后不再询问。` : '。'),
      );
    } catch (err) {
      showOperationError(err);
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
      showOperationError(err);
    } finally {
      hideLoading();
    }
  }

  // 增加一层空书架（要求2d）。
  async function addLayer() {
    try {
      applyShelf(await api.createLayer());
    } catch (err) {
      showOperationError(err);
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
      input.replaceWith(plate);
      try {
        applyShelf(await api.updateLayer(layer.id, { name }));
      } catch (err) {
        showOperationError(err);
        renderShelf();
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        done = true;
        input.replaceWith(plate);
      }
    });
    input.addEventListener('blur', commit);
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  // --- settings (spine style + shelf style) ----------------------------
  let pendingImage = null; // image chosen in the spine-settings dialog
  let pendingImageExt = null; // image file extension (e.g. '.png')
  let pendingHeight = 353; // spine height being edited in the dialog
  let pendingColor = null; // 书脊颜色（null = 自动配色板）
  let pendingPages = 0; // 书脊宽度换算用的页数
  let pendingDecorationLayer = null; // 非空 = 正在添加装饰物到该层
  let placeholderTitleEdited = false;
  let pendingTargetBook = null; // 正在编辑样式的那根书脊（点封面 ⚙ 或点装饰物打开时记下）
  let targetLayerId = null; // 右键书架设置的目标层
  const SHELF_PITCH = 419; // matches .shelf-books min-height (381 * 1.1)
  const SPINE_HEIGHT_MIN = Math.round(SHELF_PITCH * 0.3);
  const SPINE_HEIGHT_MAX = Math.round(SHELF_PITCH * 0.95);
  const BOOK_DEFAULT_SPINE_HEIGHT = 353; // 110% of old default 321

  function updateDisplayLayout() {
    const main=$('main');
    const scrollTop=els.bookshelf.scrollTop/displayLayout.scale,scrollLeft=els.bookshelf.scrollLeft/displayLayout.scale;
    displayLayout=shelfView({width:main.clientWidth||innerWidth,height:main.clientHeight||Math.max(1,innerHeight-66)},activeTheme.shelf,currentZoom());
    const {insets,width,height,scale}=displayLayout;
    Object.assign(els.bookshelf.style,{margin:`${insets.top}px ${insets.right}px ${insets.bottom}px ${insets.left}px`,width:`${width}px`,height:`${height}px`});
    Object.assign(els.shelfFrame.style,{width:`${SHELF_CANVAS_WIDTH}px`,transform:`scale(${scale})`});
    els.shelfFrame.dataset.displayScale=String(scale);
    updateShelfStage();
    els.bookshelf.scrollTop=scrollTop*scale;els.bookshelf.scrollLeft=scrollLeft*scale;
    document.documentElement.style.setProperty('--zoom','1');
    organizer?.layout();
  }
  function updateShelfStage() {
    Object.assign($('shelf-stage').style,{
      width:`${SHELF_CANVAS_WIDTH*displayLayout.scale}px`,
      height:`${Math.max(els.shelfFrame.offsetHeight,els.shelfFrame.scrollHeight)*displayLayout.scale}px`,
    });
  }
  function stageForForeground(item) {
    return foregroundStage(item,$('theme-foreground').getBoundingClientRect(),els.shelfFrame.getBoundingClientRect(),displayLayout.scale,displayLayout.referenceHeight,{left:els.bookshelf.scrollLeft,top:els.bookshelf.scrollTop});
  }
  function positionForeground(object,item) {
    const host=$('theme-foreground').getBoundingClientRect(),rect=foregroundRect(item,stageForForeground(item),foregroundRatio(item));
    Object.assign(object.style,{position:'absolute',left:`${rect.left-host.left}px`,top:`${rect.top-host.top}px`,width:`${rect.width}px`,height:`${rect.height}px`,opacity:String(item.opacity),transform:'none'});
  }
  function positionForegrounds() {
    const items=foregroundEditor.items(activeTheme);
    for(const object of $('theme-foreground').children) {
      const item=items[Number(object.dataset.foregroundIndex)];if(item)positionForeground(object,item);
    }
  }
  function applyShelfStyle(style) {
    const s = { background: activeTheme.background.color, shelf: activeTheme.shelf.color, backgroundImage: activeTheme.background.image };
    document.documentElement.style.setProperty('--bg', s.background || '#fdf9ee');
    document.documentElement.style.setProperty('--shelf', s.shelf || '#656565');
    document.documentElement.style.setProperty(
      '--bg-img',
      s.backgroundImage ? `url("${s.backgroundImage}")` : 'none',
    );
    document.body.style.backgroundSize = activeTheme.background.fit === 'tile' ? 'auto' : activeTheme.background.fit === 'stretch' ? '100% 100%' : activeTheme.background.fit || 'cover';
    document.body.style.backgroundRepeat = activeTheme.background.fit === 'tile' ? 'repeat' : 'no-repeat';
    updateDisplayLayout();
    document.documentElement.style.setProperty('--theme-font',themeFont(activeTheme));
    const foreground = $('theme-foreground');
    foregroundInteractions.begin(activeTheme);
    foreground.replaceChildren();
    const foregroundItems = foregroundEditor.items(activeTheme);
    if (themePreferences.showForeground) for (const [index,item] of foregroundItems.entries()) {
      if(item.hidden)continue;
      const object = document.createElement('div'); object.className = 'theme-foreground-object';
      positionForeground(object,item);
      object.append(themeObjectArt(item,620,280,{fixedPlacement:true})); foreground.append(object);
      if(!previewMode)foregroundEditor.bind(object,index);
      foregroundInteractions.bind(object,index);
      object.addEventListener('contextmenu', event => {
        event.preventDefault(); event.stopPropagation();
        if (!previewMode && !foregroundEditor.isEditing()) showCursorMenu(event.clientX,event.clientY,[{label:'编辑模式',onClick:()=>foregroundEditor.open(index)},{label:'关闭景片',onClick:()=>hideForeground(index)}]);
      });
    }
  }

  async function hideForeground(index) {
    try {
      const foreground=structuredClone(activeTheme.foreground);
      foreground[index].hidden=true;
      applyThemeState(await api.themeForeground(foreground,activeTheme.id));
    } catch(error){showToast(error.message);}
  }

  function applyZoom() {updateDisplayLayout();syncShelfToolbar();}
  function currentSettings() {return {shelfStyle,scaleUnified:true};}
  async function persistSettings() {await api.setSettings(currentSettings());}
  let scaleTimer,scalePending,scaleTask=Promise.resolve();
  function flushShelfScale() {
    clearTimeout(scaleTimer);
    if(scalePending){
      const {id,value}=scalePending;scalePending=null;
      scaleTask=scaleTask.catch(()=>{}).then(()=>api.themeShelfView({widthScale:value},id));
    }
    return scaleTask;
  }
  function setShelfScale(percent) {
    if(previewMode)return;
    const value=Math.max(30,Math.min(200,Math.round(Number(percent)||100)))/100;
    activeTheme.shelf.widthScale=value;themeEditor.syncShelfScale(activeTheme.id,value);applyZoom();positionForegrounds();
    scalePending={id:activeTheme.id,value};clearTimeout(scaleTimer);
    scaleTimer=setTimeout(()=>flushShelfScale().catch(error=>showToast(`缩放保存失败：${error.message}`)),120);
  }
  // Compatibility hook for existing development checks; no separate multiplier.
  function setZoomIndex(index) {setShelfScale((ZOOM_LEVELS[normalizeZoomIndex(index)]||1)*100);}
  function syncShelfToolbar() {
    if(els.zoomSlider)els.zoomSlider.value=String(Math.round(normalizeShelfView(activeTheme.shelf).widthScale*100));
    if(els.zoomLabel)els.zoomLabel.textContent=els.zoomSlider.value+'%';
    $('main-scale-control').hidden=!themePreferences.showShelfScale||previewMode;
    $('shelf-jump-toggle').checked=activeTheme.shelf.jumpScroll===true;
  }
  let jumpSignature='';
  function updateQuickJump() {
    const select=$('shelf-quick-jump'),signature=JSON.stringify(layers.map(layer=>[layer.id,layer.name]));
    if(signature===jumpSignature)return;jumpSignature=signature;
    const previous=select.value;select.replaceChildren(new Option('快速跳转',''));
    layers.forEach((layer,index)=>select.add(new Option(`第 ${index+1} 层 · ${layer.name||'书架'}`,layer.id)));
    if(layers.some(layer=>layer.id===previous))select.value=previous;
    select.disabled=!layers.length;
  }
  function quickJump(id) {
    const row=[...els.shelves.querySelectorAll(':scope > .shelf')].find(row=>row.dataset.layerId===id);
    if(!row)return;
    const top=row.getBoundingClientRect().top-els.bookshelf.getBoundingClientRect().top+els.bookshelf.scrollTop;
    els.bookshelf.scrollTo({top:Math.max(0,top),behavior:'instant'});
  }

  function applySettings(s) {
    const sh = s?.shelfStyle || {};
    shelfStyle = {
      background: sh.background || '#fdf9ee',
      shelf: sh.shelf || '#656565',
      backgroundImage: sh.backgroundImage || null,
      platePos: Math.max(0, Math.min(6, Number(sh.platePos) || 0)),
      align: sh.align || 'center',
    };
    if(!startupPending){applyShelfStyle(shelfStyle);applyZoom();if(layers.length)renderShelf();}
    else syncShelfToolbar();
  }

  // 书脊宽度 <-> 页数 互算（要求2h：可改宽度，也可输入页数换算宽度）
  const pagesFromWidth = width => logicalPagesFromWidth(width, spineMetrics);
  const widthFromPages = pages => logicalWidthFromPages(pages, spineMetrics);

  function buildColorList() {
    if (!els.spineColorList) return;
    els.spineColorList.replaceChildren();
    const deco = !!pendingDecorationLayer || !!(pendingTargetBook || currentBook)?.decoration;
    const styles = deco ? activeTheme.decorations : activeTheme.spines;
    Object.entries(styles).filter(([,resource])=>resource.enabled!==false).forEach(([id, resource]) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      paintResource(b, resource);
      b.dataset.styleId = id;
      b.dataset.color = resource.color || '';
      b.title = id === 'D00' ? 'D00 · 全透明' : id;
      b.textContent = id;
      if (id === 'D00') b.classList.add('swatch-clear');
      b.addEventListener('click', () => { pendingStyleId = id; pendingStyleSelection = 'manual'; setPendingColor(resource.color); });
      els.spineColorList.appendChild(b);
    });
  }

  function setPendingColor(c) {
    pendingColor = c || null;
    // input[type=color] 不接受 transparent，只有十六进制色才写回取色器。
    if (els.spineColorPicker && /^#[0-9a-f]{6}$/i.test(String(c || ''))) {
      els.spineColorPicker.value = c;
    }
    els.spineColorList.querySelectorAll('.swatch').forEach((s) => {
      s.classList.toggle('active', s.dataset.styleId === pendingStyleId);
    });
    updateSpinePreview();
  }

  function updateSpinePreview() {
    const target = pendingTargetBook || currentBook || {};
    if (pendingStyleSelection === 'auto') {
      pendingStyleId = styleIdOf(resolveBookStyles({
        ...target, styleId: pendingStyleId, styleSelection: 'auto',
        decoration: pendingStyleId.startsWith('D'), spineRealWidth: widthFromPages(pendingPages),
        spineHeight: pendingHeight, volumes: pendingVolumes || target.volumes,
      }, activeTheme, themePreferences.matchSpineWidth));
    }
    if(target.placeholderTarget && !placeholderTitleEdited) $('spine-text-input').value=placeholderTitle(activeTheme,pendingStyleId,{},target.placeholderIndex);
    $('btn-auto-spine-style').hidden = pendingStyleId.startsWith('D');
    els.spineColorList.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.styleId === pendingStyleId));
    const mode = document.querySelector('input[name="spine-mode"]:checked')?.value || 'color';
    renderSettingsSpine(els.spinePreview,pendingSpineBook());
    els.spineUploadRow.style.display = mode === 'image' ? 'flex' : 'none';
    if (els.spineColorRow) els.spineColorRow.style.display = mode === 'image' ? 'none' : 'flex';
    if (els.spineWidthValue) els.spineWidthValue.textContent = widthFromPages(pendingPages) + 'px';
  }

  function pendingSpineBook(volumes=pendingVolumes||(pendingTargetBook||currentBook||{}).volumes) {
    const target=pendingTargetBook||currentBook||{};
    const mode=document.querySelector('input[name="spine-mode"]:checked')?.value||'color';
    return {...target,spineText:$('spine-text-input').value,showExtension:$('spine-show-extension').checked,spineMode:mode,spineDataUrl:pendingImage,spineColor:pendingColor,styleId:pendingStyleId,styleSelection:pendingStyleSelection,decoration:pendingStyleId.startsWith('D'),spinePages:pendingPages,spineRealWidth:widthFromPages(pendingPages),spineHeight:pendingHeight,volumes,title:target.title||target.fileName||'示例书名',
      volumeDataUrls:volumes?.items?.map((item,i)=>pendingVolumeImages?.[i]?.dataUrl||(pendingVolumeImages?.[i]===null?null:target.volumeDataUrls?.[i]))};
  }
  function renderSettingsSpine(host,book) {
    const rendered=makeSpine(book,1,true),width=spineBaseWidth(book),height=book.spineHeight;
    // The actual shelf renderer supplies all details at logical size. Only a
    // uniform outer scale changes, so the sleeve, text and images stay accurate.
    host.className=rendered.className;
    host.style.cssText=rendered.style.cssText;
    host.style.transform=`translateX(-50%) scale(${Math.min(220/height,150/width,1)})`;
    host.replaceChildren(...rendered.childNodes);
    host.classList.toggle('preview-clear',book.styleId==='D00');
  }

  // 打开书脊样式窗（要求2h）；传 decorationLayerId 时为「新增装饰物样式」，
  // 传 targetBook 可编辑一个已经存在的书脊/装饰物。
  function openSettings(decorationLayerId, targetBook) {
    pendingDecorationLayer =
      decorationLayerId && typeof decorationLayerId === 'string' ? decorationLayerId : null;
    const book = targetBook
      ? targetBook
      : pendingDecorationLayer
        ? {}
        : currentBook || {};
    pendingTargetBook = targetBook || null;
    pendingStyleSelection = manualStyle(book) ? 'manual' : 'auto';
    const isDeco = !!pendingDecorationLayer || !!book.decoration;
    $('spine-text-row').hidden = isDeco;
    $('spine-text-input').value = spineLabel(book);
    placeholderTitleEdited = !!book.placeholderTarget && Object.hasOwn(book,'spineText');
    let defaults=$('placeholder-default-title');
    if(!defaults){
      const label=document.createElement('label');label.id='placeholder-default-title-row';
      defaults=document.createElement('input');defaults.id='placeholder-default-title';defaults.type='checkbox';
      label.append(defaults,'使用样式默认书名');$('spine-text-row').after(label);
      defaults.addEventListener('change',()=>{placeholderTitleEdited=!defaults.checked;updateSpinePreview();});
    }
    $('placeholder-default-title-row').hidden=!book.placeholderTarget;
    defaults.checked=!placeholderTitleEdited;
    // The external generator writes into a real file's spine inbox. Decorative
    // books can upload their own image here without creating a file identity.
    $('btn-make-spine').hidden=!!book.placeholderTarget;
    $('spine-show-extension').checked = book.showExtension !== false;
    pendingStyleId = pendingDecorationLayer ? visibleDecorationSlots(activeTheme).find(id=>id!=='D00') || 'D00' : styleIdOf({ ...book, decoration: isDeco });
    buildColorList();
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
      els.spineWidthSlider.min = widthFromPages(0);
      els.spineWidthSlider.max = widthFromPages(99999);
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
  const pendingPageTotal = () => Math.max(0,Math.round(Number(pendingPages)||0));
  const pendingVolumeLimit = () => Math.min(maxVolumeCount(widthFromPages(pendingPages)),pendingPageTotal()||Infinity);
  let pendingVolumes = null; // { enabled, count, startPages, items:[{w,color,imageFile}] }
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
        styleId: it.styleId || pendingStyleId,
        styleSelection: it.styleSelection || (it.styleId && it.styleId !== styleIdOf(pendingTargetBook || currentBook || {}) ? 'manual' : 'auto'),
        imageFile: it.imageFile || null,
      });
    }
    let startPages;
    if(v?.startPages?.length===count)try{volumePageRanges(pendingPageTotal(),v.startPages);startPages=[...v.startPages];}catch{/* Rebuild stale/legacy page boundaries. */}
    startPages ||= defaultVolumeStarts(pendingPageTotal(),count,src.length===count?items.map(item=>item.w):[]);
    if(startPages&&src.length!==count){
      const widths=volumeLayout(widthFromPages(pendingPages),volumePageRanges(pendingPageTotal(),startPages).map(range=>range.pages)).widths;
      widths.forEach((width,i)=>{items[i].w=width;});
    }
    return { enabled: !!(v && v.enabled), count, items, ...(startPages?{startPages}:{}) };
  }

  function openVolumes() {
    const book = pendingTargetBook || currentBook || {};
    const target = pendingDecorationLayer ? {} : book;
    const color = target.spineColor || spineColor(target.title || target.fileName || 'x');
    const previous=pendingVolumes||target.volumes;
    pendingVolumes = cloneVolumes(previous, previous?.count || 2, color);
    pendingVolumeImages ||= [];
    const countEl = $('vol-count');
    const enabledEl = $('vol-enabled');
    if (countEl) {
      countEl.max = String(pendingVolumeLimit());
      countEl.value = String(Math.max(1, Math.min(pendingVolumeLimit(), pendingVolumes.count || 2)));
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
    updateSpinePreview();
  }

  function syncVolumeStartInput(starts=pendingVolumes?.startPages) {
    const input=$('vol-start-pages'),total=pendingPageTotal(),count=pendingVolumes?.count||1;
    input.value=starts?starts.slice(1).join('，'):'';
    input.disabled=!$('vol-enabled').checked||!total||count===1;
    $('btn-vol-start-confirm').disabled=input.disabled;
    input.placeholder=total?'':'请先设置书脊页数';
    $('vol-start-hint').textContent=!total?'请先在书脊设置中填写页数。':count===1?`共 ${total} 页，只有一卷，无需填写。`:`共 ${total} 页；填写其余 ${count-1} 卷的起始页（2–${total}），用中文或英文逗号分隔，不可重复。`;
  }

  function confirmVolumeStarts() {
    if(!pendingVolumes||!$('vol-enabled').checked||!pendingPageTotal())return true;
    try{
      const starts=parseVolumeStarts($('vol-start-pages').value,pendingPageTotal(),pendingVolumes.count);
      const changed=starts.some((page,i)=>page!==pendingVolumes.startPages?.[i]);
      pendingVolumes.startPages=starts;
      if(changed){
        const widths=volumeLayout(widthFromPages(pendingPages),volumePageRanges(pendingPageTotal(),starts).map(range=>range.pages)).widths;
        widths.forEach((width,i)=>{pendingVolumes.items[i].w=width;});
      }
      renderVolumeList();return true;
    }catch{
      syncVolumeStartInput(defaultVolumeStarts(pendingPageTotal(),pendingVolumes.count));
      showToast('请按正确格式输入');return false;
    }
  }

  function renderVolumeList() {
    const host = $('vol-list');
    if (!host || !pendingVolumes) return;
    const countEl = $('vol-count');
    const count = Math.max(1, Math.min(pendingVolumeLimit(), Number(countEl?.value) || 1));
    if(countEl)countEl.value=String(count);
    $('vol-count-number').max = String(pendingVolumeLimit());
    $('vol-count-number').value = String(count);
    // 卷数变化时保留已有设置（多出来的补默认）
    pendingVolumes = cloneVolumes(pendingVolumes, count, pendingVolumes.items[0]?.color || null);
    syncVolumeStartInput();
    if ($('vol-count-value')) $('vol-count-value').textContent = `最多 ${pendingVolumeLimit()} 卷`;
    $('vol-hint').textContent = '页码以书脊设置中的页数为准，按各卷页数分配宽度；每卷至少与一侧函套边等宽，函套、间隙和子书脊合计保持原宽度。';
    host.innerHTML = '';
    const images = pendingVolumeImages || [];
    const ranges=pendingVolumes.startPages?volumePageRanges(pendingPageTotal(),pendingVolumes.startPages):null;
    for (let i = 0; i < count; i += 1) {
      const it = pendingVolumes.items[i];
      const row = document.createElement('div');
      row.className = 'vol-row';
      row.dataset.index = String(i);

      const label = document.createElement('span');
      label.className = 'vol-row-label';
      label.textContent = `第 ${i + 1} 卷`;
      row.appendChild(label);

      const value = document.createElement('span');
      value.className = 'vol-page-range muted';
      value.textContent = ranges?`第 ${ranges[i].start}–${ranges[i].end} 页`:'页数未设置';
      row.appendChild(value);

      const color = document.createElement('select');
      color.className = 'vol-color';
      color.add(new Option('自动（同套样式）', 'auto'));
      for (const id of slotIds(pendingStyleId.startsWith('D'))) color.add(new Option(id, id));
      color.value = it.styleSelection === 'auto' ? 'auto' : it.styleId;
      color.addEventListener('change', () => {
        it.styleSelection = color.value === 'auto' ? 'auto' : 'manual';
        it.styleId = color.value === 'auto' ? pendingStyleId : color.value;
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

  function renderVolumePreview() {
    if(!pendingVolumes)return;
    renderSettingsSpine($('vol-preview'),pendingSpineBook({...pendingVolumes,enabled:!!$('vol-enabled')?.checked}));
  }

  $('spine-text-input').addEventListener('input',()=>{if(pendingTargetBook?.placeholderTarget){placeholderTitleEdited=true;$('placeholder-default-title').checked=false;}});
  async function saveSettings() {
    const mode = document.querySelector('input[name="spine-mode"]:checked')?.value || 'color';
    if (mode === 'image' && !pendingImage) {
      els.settingsHint.textContent = '请先上传一张图片，或改选「主题书脊」。';
      return;
    }
    const height = Math.max(
      SPINE_HEIGHT_MIN,
      Math.min(SPINE_HEIGHT_MAX, Number(pendingHeight) || BOOK_DEFAULT_SPINE_HEIGHT),
    );
    const style = {
      mode: mode === 'image' ? 'image' : 'color',
      imageDataUrl: mode === 'image' && pendingImage?.startsWith('data:') ? pendingImage : null,
      imageExt: pendingImageExt,
      height,
      color: mode === 'color' ? pendingColor : null,
      styleId: pendingStyleId,
      styleSelection: pendingStyleSelection,
      pages: Number(pendingPages) > 0 ? Math.round(Number(pendingPages)) : null,
    };
    if (!pendingDecorationLayer && !(pendingTargetBook || currentBook)?.decoration) {
      style.spineText = $('spine-text-input').value;
      style.showExtension = $('spine-show-extension').checked;
    }
    // 只有在二级页面里动过分卷，才把分卷设置一起提交
    if (pendingVolumes) {
      style.volumes = {
        ...pendingVolumes,
        enabled: !!$('vol-enabled')?.checked || !!pendingVolumes.enabled,
      };
      style.volumeImages = (pendingVolumeImages || []).map((v) => v || null);
    }
    try { validateVolumeCount(style.volumes || (pendingTargetBook || currentBook)?.volumes, widthFromPages(pendingPages)); }
    catch (error) { els.settingsHint.textContent = error.message; return; }
    try {
      if (pendingDecorationLayer) {
        // 主进程已按架组流动排好层
        applyShelf(await api.createDecoration(pendingDecorationLayer, style));
      } else {
        // 正在编辑的书脊：优先用打开设置时记下的目标，避免误改到别的书。
        const target = pendingTargetBook || currentBook;
        if (!target) return;
        if(target.placeholderTarget)style.useDefaultTitle=!placeholderTitleEdited;
        const result = target.placeholderTarget ? await api.setPlaceholderStyle(target.placeholderTarget,style) : await api.setSpineStyle(target.id, style);
        if (result && result.books) applyShelf(result);
        else renderShelf();
      }
      closeSettings();
    } catch (err) {
      console.error(err);
      els.settingsHint.textContent = `保存失败：${err.message}，请重试。`;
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

  // --- Per-layer placement settings; global controls live in Themes. ---
  const PLATE_POS_LABELS = ['居左', '偏左', '左中', '居中', '右中', '偏右', '居右'];

  function openShelfStyleSettings(layerId) {
    const layer=layers.find(value=>value.id===layerId);
    if(!layer)return;
    targetLayerId=layer.id;
    const ls=effectiveLayerStyle(layer);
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

  async function saveShelfStyle() {
    const platePos=Math.max(0,Math.min(6,Number(els.platePosSlider.value)||0));
    try {
      if(targetLayerId)applyShelf(await api.updateLayer(targetLayerId,{style:{platePos,align:currentAlign()}}));
      closeShelfStyleSettings();
    } catch(error){showToast(`书架样式保存失败：${error.message}`);}
  }

  // No placeholder (fake) books any more: each shelf only holds real spines,
  // and rows are centered within the shelf width (要求8 / 要求9).

  // 生效的层样式 = 全局书架样式 叠加 本层样式（右键单层优先级更高）。
  function effectiveLayerStyle(layer) {
    const s = shelfStyle || {};
    const l = (layer && layer.style) || {};
    return {
      shelf: activeTheme.shelf.color,
      platePos: Number.isFinite(l.platePos) ? l.platePos : Number(s.platePos) || 0,
      align: l.align || s.align || 'center',
    };
  }


  function fillShelfRow(...args){return rendererService().fillShelfRow(...args);}

  function updateDecorationHover(event){
    if(event.target?.closest('.scene-dragging'))return;
    for(const object of els.shelves.querySelectorAll('.scene-cross-object[data-pass-through]')){
      const rect=object.getBoundingClientRect(),unit=rect.width/parseFloat(object.style.width);
      const frame=object.hoverFrame;
      const x=(event.clientX-rect.left)/unit,y=(event.clientY-rect.top)/unit;
      const band=x>=frame.left&&x<=frame.left+frame.width&&object.passThroughRows.find(r=>y>=r.top&&y<=r.bottom);
      if(band===object.hoverBand)continue;
      object.hoverBand=band;
      if(!band){object.style.removeProperty('mask');continue;}
      const top=band.top-frame.top,bottom=band.bottom-frame.top;
      object.style.mask=`linear-gradient(to bottom,#000 0 ${top}px,rgba(0,0,0,.7) ${top}px ${bottom}px,#000 ${bottom}px) ${frame.left}px ${frame.top}px / ${frame.width}px ${frame.height}px no-repeat no-clip`;
    }
  }
  function decorationMenu(event,id,edit,remove){
    event.preventDefault();event.stopImmediatePropagation();
    const stack=decorationStack(layers,books,shelfScene.items);
    const moves=[1,-1].map(direction=>{
      const neighbor=adjacentDecoration(stack,id,direction);
      return {label:direction===1?'上移一层':'下移一层',disabled:!neighbor,onClick:async()=>{
        try{applyShelf(await api.reorderDecoration(id,direction,neighbor));}catch(error){showToast(error.message);}
      }};
    });
    showCursorMenu(event.clientX,event.clientY,[{label:'编辑模式',onClick:edit},...moves,{label:'删除装饰物',onClick:remove}]);
  }
  function hitShelfDecoration(node,x,y){
    const box=node.getBoundingClientRect();
    if(node.contextFrame){
      const unit=box.width/parseFloat(node.style.width),f=node.contextFrame;
      return x>=box.left+f.left*unit&&x<=box.left+(f.left+f.width)*unit&&
        y>=box.top+f.top*unit&&y<=box.top+(f.top+f.height)*unit;
    }
    const row=node.closest('.shelf');
    return x>=box.left&&x<=box.right&&y>=row.querySelector('.shelf-books').getBoundingClientRect().top&&
      y<=row.querySelector('.shelf-board').getBoundingClientRect().bottom;
  }
  function frontDecorationAt(x,y){
    const objects=els.shelves.querySelectorAll(':scope > .scene-cross-object,.shelf-books > .spine-decoration');
    let front;
    for(const node of objects){
      if(node.openDecorationMenu&&(!front||Number(node.style.zIndex)>=Number(front.style.zIndex))&&
        hitShelfDecoration(node,x,y))front=node;
    }
    return front;
  }
  els.shelves.addEventListener('contextmenu',event=>{
    if(previewMode||organizer?.active||(event.button!==2&&!event.ctrlKey))return;
    frontDecorationAt(event.clientX,event.clientY)?.openDecorationMenu(event);
  },true);
  els.shelves.addEventListener('pointerdown',event=>{
    els.shelves.toggleAttribute('data-pointer-focus',true);
    if(previewMode||organizer?.active||event.button!==0)return;
    // Core hits, real books and exposed placeholders keep their native click and drag.
    if(event.target.closest('.spine,.decorative-spine,.scene-cross-object,input,button'))return;
    const object=frontDecorationAt(event.clientX,event.clientY);
    if(!object?.startDecorationDrag)return;
    event.preventDefault();
    object.startDecorationDrag(event,event.target.closest('.shelf-plate'));
  },true);
  els.shelves.addEventListener('pointermove',updateDecorationHover);
  window.addEventListener('keydown',event=>{
    if(event.key==='Tab')els.shelves.removeAttribute('data-pointer-focus');
  },true);
  els.shelves.addEventListener('pointerleave',()=>updateDecorationHover({clientX:-Infinity,clientY:-Infinity}));

  function drawShelfObjects(host, scale, projection={}) {
    const canvasZoom=projection.canvasZoom??(host===els.shelves?displayLayout.scale:1),objectLayers=projection.layers||layers;
    const hostRect = host.getBoundingClientRect();
    const rows = new Map([...host.querySelectorAll(':scope > .shelf')].map(row => [row.dataset.layerId, row]));
    const items=projection.items||shelfScene.items;
    const stack=decorationStack(objectLayers,projection.books||books,items);
    const order=new Map(stack.map(({item},i)=>[item.id,i+5]));
    host.style.setProperty('--above-decorations',String(order.size+6));
    for(const node of host.querySelectorAll('.shelf-books > .spine-decoration'))node.style.zIndex=order.get(node.dataset.spineId);
    for (const item of items) {
      const index = objectLayers.findIndex(layer => layer.id === item.layerId);
      const first = rows.get(item.layerId), last = rows.get(objectLayers[index + item.span - 1]?.id);
      if (!first || !last) continue;
      const board = first.querySelector('.shelf-board').getBoundingClientRect();
      const lower = last.querySelector('.shelf-board').getBoundingClientRect();
      const row = first.querySelector('.shelf-books').getBoundingClientRect();
      const height = item.height || 180 + (lower.top - board.top) / (scale*canvasZoom);
      const anchorHeight=item.anchorHeight ?? 180;
      const displayX=item.x-(item.display?.frame.left??0);
      const object = document.createElement('div'); object.className = 'scene-cross-object'; object.dataset.objectId = item.id;
      object.style.cssText = `left:${(row.left - hostRect.left + row.width / 2)/canvasZoom + (displayX - SCENE_WIDTH / 2) * scale}px;top:${(board.top - hostRect.top)/canvasZoom + host.scrollTop - anchorHeight * scale}px;width:${item.width * scale}px;height:${height * scale}px;`;
      object.style.zIndex=order.get(item.id);
      // The SVG keeps its existing anchor and transform. The reservation owns clipping.
      const artTop=board.top/canvasZoom-anchorHeight*scale;
      clipShelfArtwork(object,artTop,height*scale,row.top/canvasZoom,lower.bottom/canvasZoom);
      if(item.display)displayShelfFrame(object,item.display.frame,item.width,(board.top-row.top)/(canvasZoom*scale)-anchorHeight,scale,!!projection.items);
      if(item.span===1) object.classList.add('scene-single-cross');
      const lowerRow = last.querySelector('.shelf-books');
      const bookHeight = (lowerRow.getBoundingClientRect().height/canvasZoom - parseFloat(getComputedStyle(lowerRow).paddingBottom)) * .84 / scale;
      const resource = (projection.resourceOf||sceneResource)(item);
      const art = themeObjectArt(resource, item.height ? 620 : height, bookHeight, {shelfViewport:true});
      const viewport=sceneSpineViewport(item,resource);
      if(viewport)Object.assign(art.style,{position:'absolute',top:'0',left:`${viewport.left*scale}px`,width:`${viewport.width*scale}px`,height:`${viewport.height*scale}px`});
      if(item.display){
        object.contextFrame={left:item.display.frame.left*scale,width:item.display.frame.width*scale,
          top:row.top/canvasZoom-artTop,height:(lower.bottom-row.top)/canvasZoom};
      }
      if(item.parts) {
        object.classList.add('scene-object-effective');
        sceneItemParts(item).forEach((part,i)=>{
          const covered=rows.get(objectLayers[index+i].id);
          if(!part){
            object.dataset.passThrough='';
            const top=covered.querySelector('.shelf-books').getBoundingClientRect().top/canvasZoom-artTop;
            const bottom=covered.querySelector('.shelf-board').getBoundingClientRect().bottom/canvasZoom-artTop;
            (object.passThroughRows??=[]).push({top,bottom});
            object.hoverFrame=object.contextFrame;
            return;
          }
          const hit=document.createElement('div');hit.className='scene-object-hit';
          const rowTop=covered.querySelector('.shelf-books').getBoundingClientRect().top/canvasZoom-artTop;
          hit.style.cssText=`left:${(part.start+(item.display?.frame.left??0))*scale}px;top:${rowTop+part.top*scale}px;width:${(part.end-part.start)*scale}px;height:${(part.bottom-part.top)*scale}px`;
          object.append(hit);
        });
      }
      const backgroundLayers=decorationBackgroundLayers(resource,item.span);
      if (backgroundLayers.length) {
        for (const part of backgroundLayers.map(n=>n-1)) {
          const base = rows.get(objectLayers[index + part].id).querySelector('.shelf-board').getBoundingClientRect();
          const backdrop = document.createElement('div'); backdrop.className = 'scene-painted-background'; backdrop.dataset.backgroundLayer=part+1;backdrop.setAttribute('aria-label', '装饰物背景书脊');
          const layout=decorationBackgroundGeometry(item,resource,part+1);
          backdrop.style.cssText = `top:${(base.top - board.top)/canvasZoom + (anchorHeight+layout.boardOffset) * scale}px;gap:${layout.gap * scale}px;`;
          backdrop.style.left = `${layout.inset*scale}px`;
          backdrop.style.width = `${(layout.widths.reduce((total,w)=>total+w,0)+(layout.widths.length-1)*layout.gap)*scale}px`;
          const widths=layout.widths;
          for (let i=0;i<widths.length;i++) {
            const height=layout.heights[i];
            const fake=makePlaceholder(item,resource,i,part+1,widths[i],height,scale,'scene',host!==els.shelves || previewMode);
            backdrop.append(fake);
          }
          const rowTop=rows.get(objectLayers[index+part].id).querySelector('.shelf-books').getBoundingClientRect().top;
          backdrop.style.clipPath=`inset(-${(base.top-rowTop)/canvasZoom+layout.boardOffset*scale}px 0 0)`;
          object.append(backdrop);
        }
      }
      if(!sceneItemParts(item).some(Boolean))art.setAttribute('tabindex','-1');
      object.append(art);
      object.title = item.styleId;
      object.tabIndex = (host===els.shelves&&!previewMode)||sceneItemParts(item).some(Boolean)?0:-1;
      if (host === els.shelves && !previewMode) bindCrossDrag(object, item, scale*canvasZoom, rows);
      else object.classList.add('scene-passive');
      host.append(object);
      fitCrossArtwork(art);
      if(item.height) art.setAttribute('preserveAspectRatio','xMidYMid meet');
    }
  }

  async function removeSceneObject(id,ask=true) {
    if(ask && !await confirmDialog('取下装饰物','是否从书架取下这个装饰物？','取下'))return;
    try{applyShelf(await api.setScene({...shelfScene,items:shelfScene.items.filter(item=>item.id!==id)}));}catch(error){showToast(error.message);}
  }
  async function editSceneObject(item) {
    const defaults=objectResource(activeTheme,item.styleId);
    if(defaults.crossSizePending)try{await resolveCrossSize(defaults);}catch(error){showToast(error.message);return;}
    const resource=sceneResource(item);
    // The main shelf draws in logical units. Measuring its scaled pixels can round
    // a legacy single-row height below the 180-unit anchor.
    const height=item.height??parseFloat(els.shelves.querySelector(`:scope > [data-object-id="${CSS.escape(item.id)}"]`).style.height);
    const anchorHeight=item.anchorHeight??180;
    const makeItem=edit=>{
      const geometry=editedDecorationGeometry(resource,{...item,height,anchorHeight},edit);
      return {...item,...geometry,sourceSpine:edit.span===1?item.sourceSpine:undefined,span:edit.span,crossLayerEnabled:edit.crossLayerEnabled,layerId:edit.layerId,x:edit.x,coreLayers:edit.coreLayers,noOccupation:edit.noOccupation,backgroundLayers:edit.backgroundLayers,backgroundCount:edit.backgroundCount,backgroundSpines:edit.backgroundSpines,artwork:edit.artwork,useBuiltinInteraction:edit.useBuiltinInteraction,interaction:edit.interaction};
    };
    openDecorationEditor({theme:activeTheme,notify:showToast,confirmExit:()=>confirmDialog('未保存的更改','检测到有未保存的更改，是否退出？','退出'),resource,width:item.width,defaultResource:objectResource(activeTheme,item.styleId),artwork:item.artwork,layers,layerId:item.layerId,x:item.x,span:item.span,canCrossLayer:item.styleId!=='D00',renderPreview:decorationEditorPreview(resource,makeItem,item.id),onSave:async edit=>{
      const next=makeItem(edit);
      applyShelf(await api.setScene({...shelfScene,items:shelfScene.items.map(value=>value.id===item.id?next:value)},{editId:item.id}));
    }});
  }
  function editedDecorationGeometry(resource,item,edit) {
    if(edit.span===item.span&&edit.crossLayerEnabled===isCrossLayerDecoration(item))return {width:item.width*edit.size,height:item.height*edit.size,anchorHeight:item.anchorHeight*edit.size};
    const before=measureDecoration({...resource,span:item.span,crossLayerEnabled:isCrossLayerDecoration(item),defaultSize:1},item.layerId),after=measureDecoration({...resource,span:edit.span,crossLayerEnabled:edit.crossLayerEnabled,defaultSize:1},edit.layerId),factor=after.height/before.height*edit.size;
    return {width:item.width*factor,height:item.height*factor,anchorHeight:item.height*factor*after.anchorHeight/after.height};
  }
  function editRegularDecoration(book) {
    const width=book.spineRealWidth,spineHeight=book.spineHeight||BOOK_DEFAULT_SPINE_HEIGHT;
    const original=spineSceneGeometry(width,spineHeight);
    const layer=layers.find(value=>value.id===book.layer);
    if(!layer){showToast('装饰物已被取下');return;}
    const paintedStart=shelfPositions().positions.get(book.id)?.start??0;
    const resource=ordinaryDecorationResource(activeTheme,book);
    const styleId=styleIdOf(book);
    const hasSpineBackground=decorationBackgroundLayers(resource,1).length>0;
    const sourceSpine=styleId!=='D00'&&(resource.image||hasSpineBackground)
      ?{height:spineHeight,originX:book.decorationBounds?.start??0,...(hasSpineBackground?{background:true}:{})}:undefined;
    const backgroundSpines=mergePlaceholderSpines(resource.backgroundSpines,book.backgroundSpines);
    // The ordinary shelf draws column widths from the book's overrides.
    // Keep theme titles and heights without introducing new width overrides.
    if(hasSpineBackground)for(const [key,spine] of Object.entries(backgroundSpines)){
      if(book.backgroundSpines?.[key]?.spinePages==null)delete spine.spinePages;
    }
    const id=crypto.randomUUID(),makeItem=edit=>{
      const geometry=editedDecorationGeometry(resource,{...original,span:1,layerId:book.layer},edit);
      return {id,paintOrder:book.paintOrder,stackOrder:book.stackOrder??Number.parseInt(book.id.split(':').pop().split('-')[0],36),placeholderSeed:book.id,styleId,layerId:edit.layerId,x:edit.x,...geometry,
        sourceSpine:edit.span===1?sourceSpine:undefined,span:edit.span,crossLayerEnabled:edit.crossLayerEnabled,coreLayers:edit.coreLayers,noOccupation:edit.noOccupation,backgroundLayers:edit.backgroundLayers,backgroundCount:edit.backgroundCount,backgroundSpines:edit.backgroundSpines,artwork:edit.artwork,useBuiltinInteraction:edit.useBuiltinInteraction,interaction:edit.interaction};
    };
    openDecorationEditor({theme:activeTheme,notify:showToast,confirmExit:()=>confirmDialog('未保存的更改','检测到有未保存的更改，是否退出？','退出'),resource:{...resource,placeholderSeed:book.id,backgroundSpines},width,defaultResource:objectResource(activeTheme,styleId),artwork:book.artwork,layers,layerId:book.layer,x:paintedStart,span:1,canCrossLayer:styleId!=='D00',renderPreview:decorationEditorPreview(resource,makeItem,id,book.id),onSave:async edit=>{
      applyShelf(await api.placeEditedDecoration(book.id,makeItem(edit)));
    }});
  }
  function decorationEditorPreview(resource,makeItem,id,excludeBookId) {
    const resourceOf=item=>item.id===id?{...resource,...item,...item.imageSize}:sceneResource(item);
    return createDecorationShelfPreview({
      read:()=>({layers,books,scene:shelfScene,metrics:spineMetrics}),makeItem,excludeBookId,resourceOf,
      measure:item=>api.measureDecorationPreview(item,excludeBookId),
      paintSurface:host=>{paintResource(host,activeTheme.background);host.style.setProperty('--zoom','1');host.style.setProperty('--row-height','419px');host.style.setProperty('--spine-gap','3px');},
      paintRow:(row,layer,snapshot)=>{
        const style=effectiveLayerStyle(layer),board=document.createElement('div'),spines=document.createElement('div'),plate=document.createElement('div');
        board.className='shelf-board';paintResource(board,activeTheme.shelf);
        spines.className='shelf-books';fillShelfRow(spines,layer,1,1,true,snapshot);
        plate.className='shelf-plate';plate.textContent=`第 ${snapshot.layers.findIndex(value=>value.id===layer.id)+1} 层 · ${layer.name||'书架'}`;paintResource(plate,activeTheme.plaque);plate.style.color=activeTheme.plaque.textColor||'#3a3428';applyPlatePosition(plate,style.platePos);
        row.append(plate,spines,board);
      },
      drawObjects:(canvas,state,scale)=>drawShelfObjects(canvas,1,{layers:state.layers,items:state.scene.items,books:state.books,canvasZoom:scale,resourceOf}),
    });
  }
  function finishSceneDrag(){
    if(!sceneDrag)return;
    const {object,pointer,moved}=sceneDrag;
    sceneDrag=null;
    if(moved)clearDropHints();
    object.classList.remove('scene-dragging','scene-outside');
    if(object.hasPointerCapture(pointer))object.releasePointerCapture(pointer);
  }
  let suppressDragContextMenu=false;
  function guardSceneDragInput(event){
    // Windows can deliver the right-button menu after the left-button drop has finished.
    if(event.type==='mousedown'&&event.button===2)suppressDragContextMenu=Boolean(sceneDrag?.moved);
    const delayedMenu=event.type==='contextmenu'&&event.button===2&&suppressDragContextMenu;
    if(!sceneDrag?.moved&&!delayedMenu)return;
    if(delayedMenu)suppressDragContextMenu=false;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(event.type==='keydown'&&event.key==='Escape')finishSceneDrag();
  }
  for(const type of ['contextmenu','keydown','pointerdown','mousedown','click','auxclick','dblclick','wheel']){
    window.addEventListener(type,guardSceneDragInput,{capture:true,passive:false});
  }
  window.addEventListener('blur',finishSceneDrag);
  document.addEventListener('lostpointercapture',event=>{
    if(sceneDrag?.pointer===event.pointerId && (event.target===sceneDrag.object||!sceneDrag.object.isConnected))finishSceneDrag();
  },true);

  function bindCrossDrag(object, item, scale, rows) {
    object.openDecorationMenu=event=>decorationMenu(event,item.id,()=>editSceneObject(item),()=>removeSceneObject(item.id,false));
    object.addEventListener('contextmenu',object.openDecorationMenu);
    let suppressClick = false;
    object.addEventListener('click', event => { if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick=false; } }, true);
    object.addEventListener('click', event => {
      if(event.target===object||event.target.classList.contains('scene-object-hit'))object.querySelector(':scope > svg')?.playInteraction?.();
    });
    object.startDecorationDrag=(event,plate=null)=>{
      if (event.button!==0||sceneDrag) return;
      event.stopPropagation(); suppressClick=false;object.focus({preventScroll:true});
      const box=object.getBoundingClientRect();
      const grab=decorationGrab(rows.get(item.layerId),event.clientX,item.x);
      sceneDrag={object,pointer:event.pointerId,x:event.clientX,y:event.clientY,grab,offsetY:event.clientY-box.top,moved:false,plate};
      object.setPointerCapture(event.pointerId);
    };
    object.addEventListener('pointerdown',event=>object.startDecorationDrag(event));
    const update = event => {
      const drag=sceneDrag;
      if (drag?.object!==object || event.pointerId!==drag.pointer) return;
      if (!drag.moved && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6) return;
      if(event.buttons&2)suppressDragContextMenu=true;
      if(!drag.moved)updateDecorationHover({clientX:-Infinity,clientY:-Infinity});
      drag.moved=true; drag.lastX=event.clientX;drag.lastY=event.clientY;suppressClick=true;
      object.classList.add('scene-dragging');
      const viewport=els.bookshelf.getBoundingClientRect();
      drag.outside=!inShelfDropArea(event);
      object.classList.toggle('scene-outside',drag.outside);
      if(drag.outside){clearDropHints();drag.candidate=null;drag.grab.snap=null;return;}
      if (event.clientY<viewport.top+40) els.bookshelf.scrollTop-=18;
      if (event.clientY>viewport.bottom-40) els.bookshelf.scrollTop+=18;
      // Keep the grabbed point's vertical offset while snapping the whole linked group.
      const targetBoardY=event.clientY-drag.offsetY+(item.anchorHeight ?? 180)*scale;
      let index=layers.findIndex(l=>l.id===item.layerId), distance=Infinity;
      layers.forEach((layer,i)=>{ const row=rows.get(layer.id); if(!row)return;
        const d=Math.abs(row.querySelector('.shelf-board').getBoundingClientRect().top-targetBoardY); if(d<distance){distance=d;index=i;} });
      const layerId=layers[index].id;
      drag.candidate=previewDrop({itemId:item.id,layerId,...dropCoordinates(rows.get(layerId),event.clientX,drag.grab)},false,drag.grab);
    };
    object.addEventListener('pointercancel',event=>{
      if(sceneDrag?.object===object&&sceneDrag.pointer===event.pointerId)finishSceneDrag();
    });
    async function release(event){
      const drag=sceneDrag;
      if(drag?.object!==object || event.pointerId!==drag.pointer)return;
      if(drag.moved&&(event.buttons&2))suppressDragContextMenu=true;
      if(drag.moved&&(event.clientX!==drag.lastX||event.clientY!==drag.lastY))update(event);
      const {moved,candidate,outside,plate}=drag; finishSceneDrag();
      if(!moved&&plate){suppressClick=true;plate.click();return;}
      if(!moved)return;
      if(outside){await removeSceneObject(item.id);return;}
      event.stopPropagation();
      if(!candidate?.plan.valid)return;
      try { applyShelf(await api.setScene(null,{...candidate.request,signature:shelfDropSignature(candidate.plan)})); }
      catch(error){showToast(error.message);}
    }
    object.addEventListener('pointerup',release);
    object.addEventListener('pointermove',event=>{
      // With another mouse button held, releasing the left button is a pointermove.
      if(event.pointerType==='mouse'&&event.button===0&&!(event.buttons&1))release(event);
      else update(event);
    });
    object.addEventListener('keydown', async event => {
      if(event.key==='Escape' && sceneDrag?.object===object){event.preventDefault();event.stopPropagation();finishSceneDrag();return;}
      if(event.key==='Delete' || event.key==='Backspace') {
        event.preventDefault();event.stopPropagation();
        try { applyShelf(await api.setScene({...shelfScene,items:shelfScene.items.filter(x=>x.id!==item.id)})); } catch(error){showToast(error.message);}
      }
    }, true);
  }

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

  function renderShelf(){
    // Redrawing replaces the captured node, including during asynchronous shelf updates.
    finishSceneDrag();
    if(bookGrab){
      bookGrab=null;dragBookIds=[];clearDropHints();
      for(const node of els.shelves.querySelectorAll('.spine.dragging'))node.classList.remove('dragging');
    }
    return rendererService().renderShelf();
  }

  // --- 光标菜单 / 确认框 -------------------------------------------------
  function showCursorMenu(x, y, items) {
    const menu = els.cursorMenu;
    menu.innerHTML = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.className = 'cursor-menu-item';
      b.textContent = it.label;
      b.disabled=!!it.disabled;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        hideCursorMenu();
        it.onClick();
      });
      menu.appendChild(b);
    }
    menu.classList.remove('hidden');
    menu.style.left=Math.max(0,Math.min(x,window.innerWidth-menu.offsetWidth))+'px';
    menu.style.top=Math.max(0,Math.min(y,window.innerHeight-menu.offsetHeight))+'px';
  }

  function hideCursorMenu() {
    els.cursorMenu.classList.add('hidden');
  }

  let pendingConfirmation=null;
  function confirmDialog(title, text, okLabel) {
    if(pendingConfirmation)return pendingConfirmation;
    pendingConfirmation=new Promise((resolve) => {
      const previousFocus=document.activeElement;
      els.confirmTitle.textContent = title;
      els.confirmText.textContent = text;
      const ok = $('btn-confirm-ok');
      const cancel = $('btn-confirm-cancel');
      ok.textContent = okLabel || '确定';
      const cleanup = () => {
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        els.confirmOverlay.classList.add('hidden');
        document.removeEventListener('keydown',onKey,true);
        pendingConfirmation=null;
        if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
      };
      const onOk = () => {
        cleanup();
        resolve(true);
      };
      const onCancel = () => {
        cleanup();
        resolve(false);
      };
      const onKey=e=>{
        if(e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();(document.activeElement===cancel?ok:cancel).focus();}
        else if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();(e.key==='Escape'||document.activeElement===cancel?onCancel:onOk)();}
      };
      document.addEventListener('keydown',onKey,true);
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      els.confirmOverlay.classList.remove('hidden');
      cancel.focus({preventScroll:true});
    });
    return pendingConfirmation;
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
      showOperationError(err);
    }
  }

  // --- 单击某层 → 放大显示所有同标牌书架（要求2j）------------------------
  // 单击某层 → 放大视图：铺满窗口（两侧留 ZOOM_SIDE 余量），书架宽度 = 可用宽度，
  // 书脊按**同一比例**等比放大。这里用固定的一套尺寸：以 BASELINE_SHELF_WIDTH 为基准、
  // 把「整个可用宽度」当作一层书架来算，因此**不受主界面缩放档影响**（视觉调整，不动数据）。
  const ZOOM_SIDE = 12; // 放大视图两侧余量（px）
  function openLayerZoom(layer) {
    if(organizer?.active)return;
    layerZoomTargetId = layer.id;
    const name = layer.name || '书架';
    const included = new Set(layers.filter(l => (l.name || '书架') === name).map(l => l.id));
    let added;
    do {
      added = false;
      for (const item of shelfScene.items) {
        const index = layers.findIndex(l => l.id === item.layerId);
        const pair = layers.slice(index, index + item.span);
        if (pair.some(l => included.has(l.id))) for (const l of pair) {
          if (!included.has(l.id)) { included.add(l.id); added = true; }
        }
      }
    } while (added);
    const same = layers.filter(l => included.has(l.id));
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
    // The inspection view scales the same logical books independently of the main viewport.
    for (const l of same) {
      const ls = effectiveLayerStyle(l);
      // 放大视图同样渲染「书架本身」（搁板 + 标牌），只是整层等比放大。
      const row = document.createElement('div');
      row.className = 'shelf zoom-shelf';
      row.dataset.layerId = l.id;
      row.style.setProperty('--zoom', String(viewScale));
      row.style.setProperty('--spine-gap', SPINE_GAP_BASE * viewScale + 'px');

      const plate = document.createElement('div');
      plate.className = 'shelf-plate';
      paintResource(plate, activeTheme.plaque);
      plate.style.color = activeTheme.plaque.textColor || '#3a3428';
      plate.textContent = String(l.name || '').trim() || '书架';
      applyPlatePosition(plate, ls.platePos);
      row.appendChild(plate);

      const booksRow = document.createElement('div');
      booksRow.className = 'shelf-books';
      // Both dimensions use viewScale, so the inspection view also preserves spine ratios.
      const baseScale = 1;
      const extraScale = baseScale > 0 ? viewScale / baseScale : 1;
      fillShelfRow(booksRow, l, viewScale, extraScale, true);
      const board = document.createElement('div');
      board.className = 'shelf-board';
      paintResource(board, activeTheme.shelf);
      row.appendChild(booksRow);
      row.appendChild(board);
      body.appendChild(row);
    }
    drawShelfObjects(body, viewScale);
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
    pickedIds = [...new Set((ids || []).filter(id=>id&&!organizer?.has(id)))];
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
      box.style.left = (x1 - frame.left)/displayLayout.scale + 'px';
      box.style.top = (y1 - frame.top)/displayLayout.scale + 'px';
      box.style.width = (x2 - x1)/displayLayout.scale + 'px';
      box.style.height = (y2 - y1)/displayLayout.scale + 'px';
      for (const el of els.shelves.querySelectorAll('.spine')) {
        if(organizer?.has(el.dataset.spineId)){el.classList.remove('picked');continue;}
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
      showOperationError(err);
    }
  }


  function packShelves(list, maxWidth) {
    const rows = [];
    let row = [];
    let used = 0;
    const gap = 6;
    const zoom = currentZoom();
    for (const book of list) {
      const w = Math.round(widthFromPages(book.pageCount) * zoom);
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

  function volumesOf(book) {
    const v = book && book.volumes;
    return v && v.enabled && v.count > 0 && Array.isArray(v.items) && v.items.length ? v : null;
  }

  function renderSplitSpine(el, book, w, h, bgColor) {
    book = resolveBookStyles(book, activeTheme, themePreferences.matchSpineWidth);
    const v = volumesOf(book);
    const n = Math.max(1, v.items.length);
    const baseWidth = spineBaseWidth(book);
    const plan = volumeLayout(baseWidth, v.items.map(item => item.w));
    const scale = w / baseWidth;
    const frame = plan.frame * scale;
    const gap = plan.gap * scale;
    const widths = plan.widths.map(width => width * scale);
    el.classList.add('spine-split');
    el.style.setProperty('--vol-frame', frame + 'px');
    el.style.borderColor = bgColor || '#8a6c38'; // 函套边框 = 原书脊颜色
    el.style.backgroundColor = bgColor || '#8a6c38'; // 函套内壁（只在子书脊间隙处露出）
    if (bgColor === 'transparent') el.style.boxShadow = 'none';
    const inner = document.createElement('div');
    inner.className = 'vol-inner';
    el.appendChild(inner);
    const title = spineLabel(book);
    const fontSize = spineFontSize(String(title).length, h);
    const images = Array.isArray(book.volumeDataUrls) ? book.volumeDataUrls : [];
    let offset = 0;
    for (let i = 0; i < n; i += 1) {
      const item = v.items[i] || {};
      const sub = document.createElement('div');
      sub.className = 'sub-spine';
      sub.dataset.volumeIndex = String(i);
      sub.style.width = widths[i] + 'px';
      if (i === n - 1) sub.style.flexGrow = '1'; // Absorb subpixel rounding, keeping the right edge exact.
      sub.style.height = '100%';
      if (i) sub.style.marginLeft = gap + 'px';
      // 颜色：本卷设定 > 原书脊颜色；图片：本卷图片 > 原书脊图片的对应切片
      const resource = themeStyle(activeTheme, { ...book, styleId: item.styleId || styleIdOf(book) });
      sub.dataset.styleId = item.styleId || styleIdOf(book);
      const subColor = resource.color || bgColor || '#8a6c38';
      const ownImage = (themePreferences.showImages || book.decoration) && images[i] || null;
      const parentImage = bookAppearance(book, activeTheme, themePreferences.showImages).personal;
      if (ownImage) {
        sub.style.backgroundImage = `url("${ownImage}")`;
        sub.style.backgroundSize = '100% 100%';
      } else if (parentImage) {
        // 图片书脊分卷：每卷显示整张图的一段（按本卷在原宽度里的位置切片）
        sub.style.backgroundImage = `url("${book.spineDataUrl}")`;
        sub.style.backgroundSize = `${w}px ${h}px`;
        sub.style.backgroundPosition = `-${offset}px 0`;
        sub.style.backgroundColor = subColor;
      } else {
        paintResource(sub, { ...resource, fit: resource.fit || 'stretch' });
        if (resource.color === 'transparent') sub.style.boxShadow = 'none';
      }
      offset += widths[i] + gap;
      // 子书脊渲染和原书脊一样的名称（原书脊自身不再显示文件名）
      const label = document.createElement('div');
      label.className = 'spine-title';
      label.textContent = title;
      label.style.fontSize = fontSize + 'px';
      label.style.paddingTop = Math.round(h * 0.1) + 'px';
      styleSpineLabel(label, ownImage || book.spineMode === 'image' ? null : subColor);
      if (!ownImage && !parentImage && !book.decoration) {
        sub.appendChild(label);
        if (book.showExtension !== false) {
          const tag = document.createElement('div');
          tag.className = 'type-tag';
          tag.textContent = typeLabel(book.type);
          styleSpineLabel(tag, subColor);
          sub.appendChild(tag);
        }
      }
      sub.title = el.title;
      inner.appendChild(sub);
    }
    return el;
  }

  // passive = true 时只做展示：不参与拖拽、不挂右键菜单（放大显示视图用，
  // 保证「点击放大」这类查看操作只产生视觉变化，不会改到顺序或层归属）。
  function makePlaceholder(owner,resource,index,layer,width,height,scale,kind,passive) {
    resource={...resource,placeholderSeed:owner.placeholderSeed||owner.id};
    const key=placeholderKey(layer,index),override={...resource.backgroundSpines?.[key],...owner.backgroundSpines?.[key]};
    let book=placeholderBook(activeTheme,resource,index,layer,override);
    book.spineHeight=override.spineHeight||height;
    book.spineRealWidth=width;
    book=resolveBookStyles(book,activeTheme,themePreferences.matchSpineWidth);
    book.title=placeholderTitle(activeTheme,book.styleId,resource,index);
    book.placeholderTarget={kind,ownerId:owner.id,key};book.placeholderResource=resource;book.placeholderIndex=index;
    book.pageCount=pagesFromWidth(book.spineRealWidth);
    const el=makeSpine(book,scale,true);el.classList.remove('spine');el.classList.add('decorative-spine');delete el.dataset.spineId;
    el.dataset.placeholderKey=key;el.dataset.placeholderOwner=owner.id;el.title=spineLabel(book)+' · 单击设置书脊';
    for(const event of ['pointerdown','mousedown','click','dblclick','contextmenu'])el.addEventListener(event,e=>{e.stopImmediatePropagation();if(event!=='pointerdown'&&event!=='mousedown')e.preventDefault();if(event==='click'&&!passive&&!previewMode&&!organizer?.active)openSettings(null,book);},true);
    if(!passive&&!previewMode){el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label',el.title);el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();openSettings(null,book);}});}
    return el;
  }
  function makeSpine(book, extraScale = 1, passive = false, shelfScale) {
    passive ||= previewMode;
    book = resolveBookStyles(book, activeTheme, themePreferences.matchSpineWidth);
    const name = spineLabel(book);
    const h = (book.spineHeight || BOOK_DEFAULT_SPINE_HEIGHT) * extraScale;
    const w = spineRenderWidth(book, extraScale);
    const footprint=book.decoration&&shelfScale!==undefined?book.decorationBounds:null;
    const el = document.createElement('div');
    el.className = 'spine';
    if (book.decoration) {el.classList.add('spine-decoration','spine-single-decoration');el.style.setProperty('--decoration-bottom-extension',`${24*extraScale}px`);}
    if (pickedIds.includes(book.id)) el.classList.add('picked'); // 重渲染后框选高亮仍在（要求3）
    el.dataset.spineId = book.id;
    el.dataset.styleId = styleIdOf(book);
    el.style.height = h + 'px';
    el.style.width = `${footprint?shelfSpineWidth(book)*shelfScale:w}px`;
    if(footprint)el.classList.add('spine-effective-decoration');
    const split = volumesOf(book);
    const bgColor = split ? themeStyle(activeTheme, book).color : paintPlainSpine(el, book, h);
    if (split) {
      renderSplitSpine(el, book, w, h, bgColor);
    }
    const decoration=book.decoration?ordinaryDecorationResource(activeTheme,book):null;
    if(decoration&&!passive&&!previewMode&&!decoration.image&&!decoration.visual)el.tabIndex=0;
    if(decoration && (decoration.image || decoration.visual)) {
      el.replaceChildren(); el.style.backgroundImage='none';
      const art=themeObjectArt(decoration,620,280,{shelfViewport:!!footprint}); art.style.cssText=`width:100%;height:${h+24*extraScale}px`;
      if(footprint) {
        const viewport=ordinaryArtworkViewport(w/extraScale,h/extraScale,decoration);
        Object.assign(art.style,{position:'absolute',top:'0',left:`${(viewport.left-footprint.start)*extraScale}px`,
          width:`${viewport.width*extraScale}px`,height:`${viewport.height*extraScale}px`});
      }
      art.setAttribute('preserveAspectRatio','xMidYMid meet'); el.append(art);
      el.classList.add('spine-art-decoration');
    }
    if(decoration && decorationBackgroundLayers(decoration,1).includes(1)) {
      el.classList.add('spine-with-background');
      const backdrop=document.createElement('div');backdrop.className='scene-painted-background';backdrop.setAttribute('aria-label','装饰物背景书脊');
      const {inset,gap,widths,heights}=ordinaryBackgroundLayout(w/extraScale,decoration,book.backgroundSpines,h/extraScale);
      Object.assign(backdrop.style,{bottom:'0',left:`${(inset-(footprint?.start??0))*extraScale}px`,width:`${w-2*inset*extraScale}px`,gap:`${gap*extraScale}px`});
      for(let i=0;i<widths.length;i++) {
        const fake=makePlaceholder(book,decoration,i,1,widths[i],heights[i],extraScale,'decoration',passive);
        backdrop.append(fake);
      }
      el.prepend(backdrop);
    }
    el.title = book.decoration
      ? '装饰物 · 单击进入样式设置'
      : `${name}\n${typeLabel(book.type)} · ${book.pageCount || 0} 页${split ? ` · 分 ${split.items.length} 卷` : ''}`;

    // 装饰物单击直接进入样式设置（要求2i2）；书籍单击打开封面。
    el.addEventListener('click', (e) => {
      if(organizer?.active){e.stopPropagation();return;}
      if (marqueeActive()) return;
      // 单击「已被框选」的书脊：先取消框选，不打开封面（交互要求3）
      if (pickedIds.length && pickedIds.includes(book.id)) {
        e.stopPropagation();
        clearPick();
        return;
      }
      if (pickedIds.length) clearPick(); // 点别的书脊/装饰物 = 开始新操作，旧框选作废
      // Preserve the original reader's volume entry position, without changing
      // the shelf's stored geometry or its whole-book cover.
      const sub=split&&e.target.closest?.('.sub-spine');
      if(sub){
        const host=el.getBoundingClientRect(),index=Number(sub.dataset.volumeIndex);
        const pageFraction=volumeEntryFraction(split,index,Math.round(Number(book.spinePages)||Number(book.pageCount)||0));
        pendingReaderVolume={id:book.id,fraction:pageFraction??(host.width?clamp((sub.getBoundingClientRect().left-host.left)/host.width,0,1):null)};
      }
      else pendingReaderVolume=null;
      if (book.decoration) {
        e.stopPropagation();
        if (preparingCover) closeCover();
        if(el.classList.contains('spine-art-decoration')) { el.querySelector('svg')?.playInteraction?.(); return; }
        currentBook = book;
        openSettings(null, book);
      } else {
        openCover(book);
      }
    });

    if(book.decoration && !passive){
      el.openDecorationMenu=event=>decorationMenu(event,book.id,()=>editRegularDecoration(book),async()=>{try{applyShelf(await api.removeSpines([book.id]));}catch(error){showToast(error.message);}});
      el.addEventListener('contextmenu',el.openDecorationMenu);
    }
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
    let pressedX;
    if(book.decoration)el.addEventListener('pointerdown',event=>{if(event.button===0)pressedX=event.clientX;});
    el.addEventListener('dragstart', (e) => {
      if(organizer?.busy||organizer?.has(book.id)){e.preventDefault();return;}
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
      const row=el.closest('.shelf'),grabX=pressedX??e.clientX;
      bookGrab=book.decoration&&dragBookIds.length===1
        ? decorationGrab(row,grabX,shelfPositions().positions.get(book.id).start,
          clamp((grabX-el.getBoundingClientRect().left)/displayLayout.scale,0,el.offsetWidth))
        : null;
      pressedX=undefined;
      if(bookGrab)previewDrop({ids:dragBookIds,layerId:book.layer,...dropCoordinates(row,e.clientX,bookGrab)},false,bookGrab);
      else previewDrop({ids:dragBookIds,layerId:book.layer},true);
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', book.id);
      } catch {
        /* ignore */
      }
    });
    el.addEventListener('dragend', event => {
      // A release outside the window has no document drop event.
      const outsideWindow=event.clientX<0||event.clientX>=innerWidth||event.clientY<0||event.clientY>=innerHeight;
      if(book.decoration&&event.isTrusted&&outsideWindow&&dragBookIds.length&&!dropHandled)
        removeSelectedSpines(dragBookIds.slice());
      dragBookIds = [];
      dropHandled = false;
      bookGrab=null;
      for (const s of els.shelves.querySelectorAll('.spine.dragging')) s.classList.remove('dragging');
      clearDropHints();
    });
    return el;
  }

  let dropLayout, shownDrop;
  function shelfPositions(snapshot){
    if(snapshot)return prepareShelfDrop({...snapshot,scene:snapshot.scene||shelfScene,metrics:spineMetrics});
    if(dropLayout?.books!==books||dropLayout.layers!==layers||dropLayout.scene!==shelfScene)
      dropLayout=prepareShelfDrop({books,layers,scene:shelfScene,metrics:spineMetrics});
    return dropLayout;
  }
  function clearDropHints() {
    for(const node of shownDrop?.guides||[])node.remove();
    for(const node of shownDrop?.shifted||[])node.style.removeProperty('translate');
    for(const node of shownDrop?.sources||[])node.classList.remove('shelf-drop-source');
    shownDrop=null;
  }

  function logicalDropX(row,clientX) {
    const rect=row.querySelector('.shelf-books').getBoundingClientRect();
    return (clientX-rect.left-rect.width/2)/displayLayout.scale+SCENE_WIDTH/2;
  }
  function decorationGrab(row,clientX,accurateX,grabbedX) {
    const sourceOffset=logicalDropX(row,clientX)-accurateX;
    // Scene items have a saved logical origin on every row. Only ordinary
    // spines supply a distinct visual grab offset when leaving their flow.
    return {layerId:row.dataset.layerId,sourceOffset,grabbedX:grabbedX??sourceOffset,lastClientX:clientX,direction:0};
  }
  function dropCoordinates(row,clientX,grab) {
    const pointer=logicalDropX(row,clientX),x=clamp(pointer,0,SCENE_WIDTH);
    if(!grab)return {x};
    if(clientX!==grab.lastClientX)grab.direction=Math.sign(clientX-grab.lastClientX);
    grab.lastClientX=clientX;
    const offset=row.dataset.layerId===grab.layerId?grab.sourceOffset:grab.grabbedX;
    // The frame includes padding. Keep the full travel while the planner clamps the object's edges.
    return {x,offset:offset+(x-pointer)};
  }
  function inShelfDropArea(event) {
    const {clientX,clientY}=event;
    const viewport=els.bookshelf.getBoundingClientRect(),frame=els.shelfFrame.getBoundingClientRect();
    return clientX>=Math.max(viewport.left,frame.left)&&clientX<=Math.min(viewport.right,frame.right)&&
      clientY>=viewport.top&&clientY<=Math.min(viewport.bottom,els.shelves.querySelector(':scope > .shelf:has(+ #btn-add-layer)')?.getBoundingClientRect().bottom??frame.bottom)&&!event.target.closest?.('#shelf-organizer');
  }
  function bookDropRequest(event,ids) {
    if(!inShelfDropArea(event))return null;
    const {clientX,clientY}=event;
    const rows=[...els.shelves.querySelectorAll(':scope > .shelf')];
    let row=rows.find(shelf=>{
      const rect=shelf.getBoundingClientRect();
      return clientY>=rect.top&&clientY<=rect.bottom;
    });
    if(!row&&ids.length===1&&books.find(book=>book.id===ids[0])?.decoration){
      let nearest=Infinity;
      for(const shelf of rows){
        const rect=shelf.getBoundingClientRect();
        const distance=Math.max(rect.top-clientY,clientY-rect.bottom,0);
        if(distance<nearest){nearest=distance;row=shelf;}
      }
    }
    if(row?.classList.contains('drop-preview-row'))return shownDrop?.request??null;
    return row?{ids,layerId:row.dataset.layerId,...dropCoordinates(row,clientX,bookGrab)}:null;
  }

  function previewDrop(request,accurateOnly=false,grab=null) {
    clearDropHints();
    if(!request){if(grab)grab.snap=null;return null;}
    shelfPositions();
    const snapped=grab&&planDecorationDrag(dropLayout,request,grab,displayLayout.scale);
    if(snapped)request=snapped.request;
    const plan=snapped?snapped.plan:accurateOnly?{valid:false,guides:[]}:planShelfDrop(dropLayout,request);
    if(!plan)return null;
    const guides=[],shifted=[],sources=[];
    const rows=new Map([...els.shelves.querySelectorAll(':scope > .shelf')].map(row=>[row.dataset.layerId,row]));
    const zoom=displayLayout.scale,host=els.shelves,origin=host.getBoundingClientRect();
    for(const layer of plan.extra||[]){
      const index=plan.layers.indexOf(layer),prior=rows.get(plan.layers[index-1]?.id);
      if(!prior)continue;
      const row=prior.cloneNode(true);row.dataset.layerId=layer.id;
      row.querySelector('.shelf-books').replaceChildren();row.classList.add('drop-preview-row');
      prior.after(row);rows.set(layer.id,row);guides.push(row);
    }
    const moving=new Set(request.ids);
    const movingHeight=request.ids?Math.max(...books.filter(book=>moving.has(book.id)).map(book=>book.spineHeight||BOOK_DEFAULT_SPINE_HEIGHT)):0;
    const guide=(layerId,x,width,className,bounds)=>{
      const row=rows.get(layerId).querySelector('.shelf-books'),rect=row.getBoundingClientRect();
      const bottom=bounds?.bottom??(rect.height/zoom-(movingHeight?parseFloat(getComputedStyle(row).paddingBottom):0));
      const top=bounds?.top??(movingHeight?Math.max(0,bottom-movingHeight):0);
      const node=document.createElement('div');node.className=className;
      Object.assign(node.style,{
        left:`${(rect.left-origin.left+rect.width/2)/zoom+x-SCENE_WIDTH/2}px`,
        top:`${(rect.top-origin.top)/zoom+host.scrollTop+top}px`,
        width:`${width}px`,height:`${bottom-top}px`,
      });
      host.append(node);guides.push(node);
    };
    if(plan.frame){
      const f=plan.frame,first=rows.get(f.first).querySelector('.shelf-books').getBoundingClientRect();
      const boardBottom=id=>rows.get(id).querySelector('.shelf-board').getBoundingClientRect().bottom;
      guide(f.first,f.start,f.width,'scene-drop-guide decoration-drop-frame',{top:0,bottom:(boardBottom(f.last)-first.top)/zoom});
      for(const conflict of plan.conflicts||[]){
        const top=rows.get(conflict.layerId).querySelector('.shelf-books').getBoundingClientRect().top;
        guide(conflict.layerId,f.start,f.width,'scene-drop-guide decoration-conflict invalid',{top:0,bottom:(boardBottom(conflict.layerId)-top)/zoom});
      }
    }
    for(const bounds of plan.guides){
      if(plan.frame){
        const row=rows.get(bounds.layerId);
        const height=(row.querySelector('.shelf-board').getBoundingClientRect().bottom-row.querySelector('.shelf-books').getBoundingClientRect().top)/zoom;
        guide(bounds.layerId,plan.frame.start-2,4,'shelf-insert-guide',{top:0,bottom:height});
      }
      else guide(bounds.layerId,bounds.start,bounds.end-bounds.start,`scene-drop-guide${plan.valid?'':' invalid'}`,bounds);
    }
    for(const target of snapped?.aligned??[]){
      const row=rows.get(target.layerId),top=row.querySelector('.shelf-books').getBoundingClientRect().top;
      const edge=target.book?row.querySelector(`.spine[data-spine-id="${CSS.escape(target.id)}"]`).getBoundingClientRect():null;
      const bottom=edge?.bottom??row.querySelector('.shelf-board').getBoundingClientRect().bottom;
      guide(target.layerId,target.x-1.5,3,'shelf-insert-guide decoration-snap-edge',{top:edge?(edge.top-top)/zoom:0,bottom:(bottom-top)/zoom});
    }
    if(plan.valid){
      if(!plan.item)guide(plan.marker.layerId,plan.marker.x-2,4,'shelf-insert-guide',plan.guides[0]);
      for(const item of plan.items||shelfScene.items){
        const layer=plan.layers?.find(l=>l.id===item.layerId);
        if(layer&&!plan.affected.has(layer.group||layer.id))continue;
        const original=shelfScene.items.find(d=>d.id===item.id);
        const node=host.querySelector(`.scene-cross-object[data-object-id="${CSS.escape(item.id)}"]`);
        if(!original||!node)continue;
        const dx=item.x-(dropLayout.visual.objects.get(item.id)??original.x);
        const dy=(rows.get(item.layerId).getBoundingClientRect().bottom-rows.get(original.layerId).getBoundingClientRect().bottom)/zoom;
        node.style.translate=`${dx}px ${dy}px`;shifted.push(node);
      }
      for(const [id,position] of snapped?.visualPositions||plan.positions||dropLayout.positions) {
        const before=dropLayout.visual.books.get(id);
        if(!before)continue;
        const from=rows.get(before.layerId).querySelector('.shelf-books');
        const node=from.querySelector(`.spine[data-spine-id="${CSS.escape(id)}"]`);
        if(!node)continue;
        if(plan.valid&&moving.has(id)){node.classList.add('shelf-drop-source');sources.push(node);continue;}
        const dx=position.start-before.start;
        if(position.layerId===before.layerId&&Math.abs(dx)<1e-7)continue;
        const to=rows.get(position.layerId).querySelector('.shelf-books');
        const dy=(to.getBoundingClientRect().bottom-from.getBoundingClientRect().bottom)/zoom;
        node.style.translate=`${dx}px ${dy}px`;shifted.push(node);
      }
    }
    return shownDrop={request,plan,guides,shifted,sources};
  }

  // Render only the authoritative layout after the move is committed.
  let moveQueue = Promise.resolve();
  function persistMove(movedIds, layerId, placement) {
    const ids = [...new Set(movedIds || [])];
    if (!layerId || !ids.length) return moveQueue;
    moveQueue = moveQueue.then(async () => {
      try {
        const result = await api.moveSpines(ids, layerId, placement);
        clearPick(); applyShelf(result);
        const moved = result.books.filter(book => ids.includes(book.id));
        if (moved.some(book => book.layer !== layerId)) {
          const numbers = [...new Set(moved.map(book => result.layers.findIndex(layer => layer.id === book.layer)+1))];
          showToast(`已按可用空间排到第 ${numbers.join('、')} 层`);
          [...els.shelves.querySelectorAll('.spine')].find(el => ids.includes(el.dataset.spineId))?.scrollIntoView({block:'nearest'});
        }
      } catch (error) {
        // Keep a failed move visible at its persisted position.
        try { applyShelf(await api.restore()); } catch { /* The previous displayed layout is still intact. */ }
        showOperationError(error);
      }
    });
    return moveQueue;
  }

  // --- cover ------------------------------------------------------------
  async function openCover(book) {
    if(organizer?.active)return;
    cancelReaderOpening();
    const request = ++coverRequest;
    preparingCover = true;
    if (els.coverOverlay.classList.contains('hidden')) shelfScroll = els.bookshelf.scrollTop;
    let data;
    try {
      try { data = await api.getCover(book.id); } catch (error) { console.error(error); }
      if (request !== coverRequest) return;
      const pages = Number(data?.pageCount) || Number(book.pageCount) || 0;
      const image = new Image();
      image.alt = '封面';
      let decoded = false;
      try {
        const source = isPdfType(book.type) ? (await api.renderPdfCover(book.id))?.dataUrl : data?.coverDataUrl;
        if (request !== coverRequest) return;
        if (source) {
          image.src = source;
          await image.decode();
          decoded = true;
        }
      } catch (error) { console.error(error); }
      if (request !== coverRequest) return;
      if (!decoded) {
        image.src = generateCoverImage({ ...book, pageCount: pages });
        await image.decode();
      }
      if (request !== coverRequest) return;
      currentBook = book;
      $('btn-md-cover').hidden = book.type !== 'md';
      els.coverTitle.textContent = book.title || book.fileName;
      els.coverAuthor.textContent = isPdfType(book.type) ? 'PDF 文档' : `${typeLabel(book.type)} 电子书`;
      els.coverPublisher.textContent = pages ? `共 ${pages} 页` : '';
      els.coverContent.replaceChildren(image);
      if (!els.cover.querySelector('.cover-hint-overlay')) appendCoverHint();
      els.coverOverlay.classList.remove('hidden');
    } catch (error) {
      if (request === coverRequest) showOperationError(error);
    } finally {
      if (request === coverRequest) preparingCover = false;
    }
  }

  $('btn-md-cover').onclick=async()=>{
    const book=currentBook,button=$('btn-md-cover');if(book?.type!=='md')return;
    const request=coverRequest;
    button.disabled=true;
    try{
      const result=await api.chooseMarkdownCover(book.id);
      if(result&&request===coverRequest&&currentBook?.id===book.id)await openCover(book);
    }catch(error){showToast(error.message,8000);}
    finally{button.disabled=false;}
  };

  function appendCoverHint() {
    const hint = document.createElement('div');
    hint.className = 'cover-hint-overlay';
    hint.textContent = '点击封面打开书籍';
    els.cover.appendChild(hint);
  }

  // 单击封面 = 在资源管理器里双击这个文件：交给系统默认应用打开。
  async function openBookWithSystemApp() {
    const book = currentBook;
    if (!book || !book.path || preparingCover) return;
    if(readerEnabled) {
      if(readerBusy || openingReader)return;
      const request = coverRequest;
      openingReader = true;
      try {
        await api.openReader(book.id,pendingReaderVolume?.id===book.id?pendingReaderVolume.fraction:null);
        if (request === coverRequest) pendingReaderVolume = null;
      } catch(error) {
        if (request === coverRequest) showToast(error.message,8000);
      } finally {
        if (request === coverRequest) openingReader = false;
      }
      return;
    }
    els.cover.querySelector('.cover-hint-overlay')?.remove();
    try {
      const res = await api.openExternalFile(book.path);
      if (res && res.ok === false) {
        showToast(res.error ? `打不开这个文件：${res.error}` : '打不开这个文件：系统里没有能打开它的应用。');
      }
    } catch (err) {
      console.error(err);
      showToast('打不开这个文件，请检查系统默认应用设置。');
    }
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

  function cancelReaderOpening() {
    if (!openingReader) return;
    openingReader = false;
    api.cancelReaderOpening().catch(showOperationError);
  }

  function closeCover() {
    const wasVisible = !els.coverOverlay.classList.contains('hidden');
    ++coverRequest;
    preparingCover = false;
    cancelReaderOpening();
    pendingReaderVolume=null;
    els.coverOverlay.classList.add('hidden');
    const hint = els.cover.querySelector('.cover-hint-overlay');
    if (hint) hint.remove();
    if (wasVisible) restoreShelfScroll();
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
            styleId: visibleDecorationSlots(activeTheme).find(id=>id!=='D00') || 'D00',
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
    $('spine-text-input').addEventListener('input', updateSpinePreview);
    $('spine-show-extension').addEventListener('change', updateSpinePreview);
    $('btn-auto-spine-style').addEventListener('click', () => { pendingStyleSelection = 'auto'; updateSpinePreview(); });
    // 分卷：二级页面（打开时基于当前书脊的设置，确定后回到样式窗，「应用」才真正保存）
    $('btn-spine-volumes').addEventListener('click', () => openVolumes());
    $('btn-vol-cancel').addEventListener('click', () => closeVolumes(true));
    $('btn-vol-start-confirm').addEventListener('click',confirmVolumeStarts);
    $('vol-start-pages').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();confirmVolumeStarts();}});
    $('btn-vol-save').addEventListener('click', () => {
      if(!confirmVolumeStarts())return;
      if (pendingVolumes) {
        pendingVolumes.enabled = !!$('vol-enabled')?.checked;
        pendingVolumes.count = Math.max(1, Math.min(pendingVolumeLimit(), Number($('vol-count')?.value) || 1));
      }
      updateVolumesStateLabel();
      closeVolumes(false);
    });
    $('vol-enabled').addEventListener('change', () => {
      if (pendingVolumes) pendingVolumes.enabled = !!$('vol-enabled').checked;
      renderVolumeList();
    });
    $('vol-count').addEventListener('input', () => renderVolumeList());
    $('vol-count-number').addEventListener('change', () => { $('vol-count').value = $('vol-count-number').value; renderVolumeList(); });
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

    $('btn-shelf-style-cancel').addEventListener('click',closeShelfStyleSettings);
    $('btn-shelf-style-save').addEventListener('click',saveShelfStyle);

    bindShelfJump(els.bookshelf,()=>els.shelves.querySelectorAll(':scope > .shelf'),()=>activeTheme.shelf.jumpScroll===true);
    bindShelfJump(els.layerZoomBody,()=>els.layerZoomBody.querySelectorAll(':scope > .shelf'),()=>activeTheme.shelf.jumpScroll===true);

    els.zoomSlider.addEventListener('input',()=>setShelfScale(els.zoomSlider.value));
    els.zoomSlider.addEventListener('change',()=>flushShelfScale().catch(error=>showToast(`缩放保存失败：${error.message}`)));
    $('btn-zoom-out').addEventListener('click',()=>setShelfScale(Number(els.zoomSlider.value)-5));
    $('btn-zoom-in').addEventListener('click',()=>setShelfScale(Number(els.zoomSlider.value)+5));
    $('shelf-quick-jump').onchange=event=>quickJump(event.target.value);
    $('shelf-jump-toggle').onchange=async event=>{
      const input=event.target;input.disabled=true;
      try{await flushShelfScale();await themeEditor.reload(await api.themeShelfView({jumpScroll:input.checked}));}
      catch(error){showToast(error.message);syncShelfToolbar();}finally{input.disabled=false;}
    };
    window.addEventListener('wheel',event=>{
      if(!event.ctrlKey||previewMode||!els.coverOverlay.classList.contains('hidden')||event.target.closest?.('.overlay:not(.hidden)'))return;
      event.preventDefault();setShelfScale(Number(els.zoomSlider.value)+(event.deltaY<0?5:-5));
    },{passive:false});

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

    // 窗口内的架外松手由 drop 确认取下；普通装饰在窗口外松手由 dragend 确认。
    document.addEventListener('dragover', (e) => {
      if (!dragBookIds.length) {
        // 外部文件拖入：不给浏览器「导航到该文件」的机会
        if (isExternalFileDrag(e)) e.preventDefault();
        return;
      }
      e.preventDefault(); // 允许 drop
      const request=bookDropRequest(e,dragBookIds);
      const candidate=shownDrop&&request===shownDrop.request?shownDrop:previewDrop(request,false,bookGrab);
      if(candidate)candidate.pointer=[e.clientX,e.clientY];
      e.dataTransfer.dropEffect = request&&!candidate?.plan.valid?'none':'move';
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
      const request=bookDropRequest(e,ids);
      const samePoint=shownDrop?.pointer?.[0]===e.clientX&&shownDrop.pointer[1]===e.clientY;
      const candidate=request&&(samePoint||request===shownDrop?.request)?shownDrop:previewDrop(request,false,bookGrab);
      bookGrab=null;
      dragBookIds = [];
      clearDropHints();
      if(request) {
        if(candidate?.plan.valid)persistMove(ids,candidate.request.layerId,{x:candidate.request.x,offset:candidate.request.offset,signature:shelfDropSignature(candidate.plan)});
        return;
      }
      if(!inShelfDropArea(e))removeSelectedSpines(ids);
    });

    // Backdrop / close buttons (delegation on data-close).
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-close');
        if (target === 'cover') closeCover();
        else if (target === 'new-files') cancelNewFiles();
        else if (target === 'hide-side') closeHideSide();
        else if (target === 'settings') closeSettings();
        else if (target === 'shelf-settings') closeShelfStyleSettings();
        else if (target === 'volumes') closeVolumes(false);
      });
    });

    // 启动时的「发现新文件」弹窗
    $('btn-newfiles-add').addEventListener('click', confirmNewFiles);
    $('btn-newfiles-cancel').addEventListener('click', cancelNewFiles);
    $('btn-newfiles-toggle').addEventListener('click', toggleNewFilesChecks);

    // 隐藏到侧边：按钮 → 选一条边 → 主进程收起来
    $('btn-hide-side').addEventListener('click', openHideSide);
    ['btn-hide-left', 'btn-hide-right', 'btn-hide-top', 'btn-hide-bottom'].forEach((id) => {
      $(id).addEventListener('click', () => hideToSide($(id).dataset.side));
    });

    // 单击封面 = 在资源管理器里双击这个文件：用系统默认应用打开（要求3）。
    els.cover.addEventListener('click', openBookWithSystemApp);

    // Re-pack the shelves when the window is resized.
    window.addEventListener('resize', () => {
      if(startupPending)return;
      updateDisplayLayout();positionForegrounds();
      if (!layers.length) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (layers.length) renderShelf();
      }, 140);
    });

    window.addEventListener('keydown', (e) => {
      const typing =
        document.activeElement &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (preparingCover || !els.coverOverlay.classList.contains('hidden')) {
        if (e.key === 'Escape' && !e.repeat) closeCover();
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

  if(!previewMode) {
    organizer=mountShelfOrganizer({
      entry:$('btn-organize-shelf'),exit:$('btn-exit-organize'),container:els.bookshelf,frame:els.shelfFrame,
      readBooks:()=>books,scale:()=>displayLayout.scale,makeSpine:book=>makeSpine(book,1,true),
      beginBooks:()=>api.beginOrganizing(),stageBooks:ids=>api.organizeSpines(ids),finishBooks:()=>api.finishOrganizing(),apply:applyShelf,onError:showOperationError,
      dragIds:()=>dragBookIds,clearPick,
      beginDrag:(id,event)=>{bookGrab=null;clearPick();dragBookIds=[id];previewDrop({ids:[id]},true);dropHandled=false;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',id);},
      endDrag:()=>{dragBookIds=[];dropHandled=false;clearDropHints();},
      acceptDrop:()=>{dragBookIds=[];dropHandled=true;clearDropHints();},
    });
    guardOrganizerNavigation(document.querySelector('.topbar'),()=>organizer.active,showToast);
    $('btn-organize-shelf').addEventListener('click',()=>{
      if(organizer.active){els.layerZoomOverlay.classList.add('hidden');closeCover();}
    });
  }
  bind();
  function applyReaderState(state) {
    readerEnabled=state.enabled===true;
    const button=$('btn-enable-reader');button.textContent=readerEnabled?'✓ 启用阅读器':'启用阅读器';button.setAttribute('aria-checked',String(readerEnabled));
    if(!previewMode){document.title=productName(readerEnabled);document.querySelector('.brand-name').textContent=productName(readerEnabled);}
    const hint=els.cover.querySelector('.cover-hint-overlay');if(hint)hint.textContent='点击封面打开书籍';
    const caption=els.coverOverlay.querySelector('.cover-hint');if(caption)caption.textContent=readerEnabled?'点击封面打开书籍 · 翻页':'点击封面打开书籍';
    els.cover.title='点击封面打开书籍';
  }
  if(api.readerState&&!previewMode) {
    api.onReaderChanged(applyReaderState);
    $('btn-enable-reader').onclick=async()=>{
      if(readerBusy)return;
      if(!readerEnabled&&!await confirmDialog('启用阅读器','启用后，点击书籍封面将在应用内阅读。可以随时关闭，书签、高亮和摘抄会保留。','启用'))return;
      readerBusy=true;$('btn-enable-reader').disabled=true;
      try{applyReaderState(await api.enableReader(!readerEnabled));showToast(readerEnabled?'阅读器已启用':'阅读器已关闭');}
      catch(error){showToast(error.message,10000);}
      finally{readerBusy=false;$('btn-enable-reader').disabled=false;}
    };
  }
  const simpleStartupState=()=>({theme:structuredClone(SIMPLE_THEME),preferences:{activeId:'simple',showImages:true,showForeground:true,matchSpineWidth:false},list:[{id:'simple',name:'简洁',builtin:true}]});
  const startupReady=initialize().catch(async error=>{
    console.error('[startup]',error);
    await themeEditor.reload(simpleStartupState());
    applySettings({});paintShelf(pendingStartupShelf||{books,layers,folders:currentFolders,scene:shelfScene});
    const images=await prepareFirstFrame(activeTheme);
    return finishStartup([`启动显示失败，暂用简洁主题：${error.message}`],images);
  });

  async function initialize() {
    const notices=[];
    const [themeResult,settingsResult,shelfResult,readerResult]=await Promise.allSettled([
      api.themeState('shelf'),api.getSettings(),api.restore(),api.readerState&&!previewMode?api.readerState():null,
    ]);
    let state=themeResult.status==='fulfilled'?themeResult.value:simpleStartupState();
    if(themeResult.status==='rejected')notices.push(`主题读取失败，暂用简洁主题：${themeResult.reason.message}`);
    if(settingsResult.status==='rejected')notices.push(`设置读取失败：${settingsResult.reason.message}`);
    if(shelfResult.status==='rejected')notices.push(`书架读取失败：${shelfResult.reason.message}`);
    applySettings(settingsResult.status==='fulfilled'?settingsResult.value:{});
    if(readerResult.status==='fulfilled'&&readerResult.value){applyReaderState(readerResult.value);if(readerResult.value.error)notices.push(readerResult.value.error);}
    else if(readerResult.status==='rejected')notices.push(readerResult.reason.message);
    if(!previewMode&&settingsResult.status==='fulfilled'&&themeResult.status==='fulfilled'&&!settingsResult.value.scaleUnified){
      const legacy=ZOOM_LEVELS[normalizeZoomIndex(settingsResult.value.zoomIndex)]||1;
      if(legacy!==1)state=await api.themeShelfView({widthScale:Math.max(.3,Math.min(2,normalizeShelfView(state.theme.shelf).widthScale*legacy))},state.theme.id);
      await persistSettings();
    }
    await themeEditor.reload(state);
    let snapshot=pendingStartupShelf||(shelfResult.status==='fulfilled'?shelfResult.value:{}),images;
    // Startup sync may finish while PNGs decode. Consume its latest snapshot
    // before revealing, without ever painting a default theme in the meantime.
    do {
      releaseFirstFrame(images);
      if(pendingStartupShelf)snapshot=pendingStartupShelf;
      pendingStartupShelf=null;paintShelf(snapshot);
      try {images=await prepareFirstFrame(activeTheme);}
      catch(error) {
        notices.push(`主题资源加载失败，暂用简洁主题：${error.message}`);
        state=simpleStartupState();await themeEditor.reload(state);paintShelf(snapshot);
        images=await prepareFirstFrame(activeTheme);
      }
    }while(pendingStartupShelf);
    return finishStartup(notices,images);
  }

  async function finishStartup(notices,images) {
    try{
      startupPending=false;
      document.documentElement.classList.remove('startup-pending');
      if(api.startupReady)await api.startupReady();
      else await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(notices.length)showToast(notices.join('\n'),10000);
      return {themeId:activeTheme.id,images:images.length};
    }finally{releaseFirstFrame(images);}
  }
  $('btn-themes').onclick = () => themeEditor.open();
  if(!previewMode)mountFileListDialog(api,applyShelf,confirmDialog,$('btn-file-list'));
  $('btn-theme-package-help').onclick = () => themeEditor.openPackageHelp();
  if(api.exportThemeMaker&&!previewMode)mountThemeMakerDialog(api,showToast,$('btn-export-theme-maker'));
  $('btn-theme-import-menu').onclick = async () => { try { const theme = await api.themeImport(); if (theme) { await themeEditor.reload(); themeEditor.open(); } } catch (error) { showToast(error.message); } };
  document.querySelectorAll('.app-menus details').forEach(menu => {
    menu.addEventListener('toggle', () => { if (menu.open) document.querySelectorAll('.app-menus details').forEach(other => { if (other !== menu) other.open = false; }); });
  });
  document.addEventListener('click', event => { if (!event.target.closest('.app-menus summary')) document.querySelectorAll('.app-menus details').forEach(menu => { menu.open = false; }); });

  if(developmentBridge)developmentBridge.installDevelopmentBridge({
get activeTheme(){return activeTheme;},set activeTheme(value){activeTheme=value;},
get addLayer(){return addLayer;},
get api(){return api;},
get applyShelf(){return applyShelf;},
get books(){return books;},set books(value){books=value;},
get cancelNewFiles(){return cancelNewFiles;},
get closeCover(){return closeCover;},
get closeHideSide(){return closeHideSide;},
get confirmNewFiles(){return confirmNewFiles;},
get currentBook(){return currentBook;},set currentBook(value){currentBook=value;},
get els(){return els;},
get generateCoverImage(){return generateCoverImage;},
get hideLoading(){return hideLoading;},
get hideToSide(){return hideToSide;},
get layers(){return layers;},set layers(value){layers=value;},
get openBookWithSystemApp(){return openBookWithSystemApp;},
get openCover(){return openCover;},
get openHideSide(){return openHideSide;},
get openLayerZoom(){return openLayerZoom;},
get openSettings(){return openSettings;},
get openShelfStyleSettings(){return openShelfStyleSettings;},
get renameLayer(){return renameLayer;},
get setShelfScale(){return setShelfScale;},
get setZoomIndex(){return setZoomIndex;},
get shelfScene(){return shelfScene;},set shelfScene(value){shelfScene=value;},
get showLoading(){return showLoading;},
get spineBaseWidth(){return spineBaseWidth;},
get spineMetrics(){return spineMetrics;},set spineMetrics(value){spineMetrics=value;},
get startupReady(){return startupReady;},
get themeEditor(){return themeEditor;},
get themePreferences(){return themePreferences;},set themePreferences(value){themePreferences=value;},
get toggleNewFilesChecks(){return toggleNewFilesChecks;}
  });
})();
