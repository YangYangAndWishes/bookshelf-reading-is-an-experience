import {randomUUID} from 'node:crypto';
import {createSpineMakerController} from './spine-maker-controller.mjs';
import {initializeAppIdentity} from './app-identity.mjs';
import {spineLabelPatch} from '../renderer/js/spine-label.mjs';
import {normalizePlaceholderSpines,validPlaceholderKey} from '../renderer/js/placeholder-spines.mjs';
import {backgroundSpineWidths,decorationBackgroundLayers,clearInactiveBackgrounds} from '../renderer/js/decoration-background.mjs';
import {createSpineInbox,uploadReceipt} from './spine-inbox.mjs';
import { normalizeArtwork } from '../renderer/js/artwork-model.mjs';
import { app, BrowserWindow, ipcMain, dialog, Menu, protocol, net, screen, shell, Tray, nativeImage } from 'electron';
import { join, dirname, basename, extname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readdir, writeFile, rm, mkdir, copyFile } from 'node:fs/promises';
import {readTransactional as readFile,statTransactional,afterLibraryCommit} from './file-transaction-context.mjs';
import {createLibraryTransactions,ensureLibraryRecovered} from './library-transaction.mjs';
import { existsSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { bookTypeOf, walkFiles, isUnder, inspectFolder,directoryScanner } from './library-files.mjs';
import {spineResourceURL,createSpineResourceHandler} from './spine-resource-protocol.mjs';
import {indexBy} from '../renderer/js/shelf-index.mjs';
import {createShelfPublisher} from './shelf-publisher.mjs';
import { saveBookImage, validateBookImage, spineImageStem, migrateSpineImages } from './spine-images.mjs';
import { flushFileWrites, writeAtomic } from './atomic-file.mjs';
import { ThemeStore } from './themes.mjs';
import {installBundledTheme} from './bundled-theme.mjs';
import {libraryLists,listChanges} from './library-lists.mjs';
import {createOrganizerStore,isOrganizing,UNFINISHED_SHELF_NAME} from './organizer-state.mjs';
import { registerThemePreview } from './theme-preview.mjs';
import { holdWindowForStartup, captureWindowFrame, capturePresentedFrame } from './window-startup.mjs';
import {edgeGeometry} from './edge-geometry.mjs';
import {windowIpc,isWindowFrame} from './ipc-permissions.mjs';
import {createEdgeVisual} from './edge-visual.mjs';
import { createOptionalReader, READER_FILES } from './optional-reader.mjs';
import { styleIdOf, validSlot, slotIds } from '../renderer/js/theme-model.mjs';
import { maxVolumeCount, validateVolumeCount, volumePageRanges } from '../renderer/js/volume-layout.mjs';
import {shelfSpineWidth} from '../renderer/js/spine-metrics.mjs';
import {defaultDecorationRows,spineSceneGeometry} from '../renderer/js/decoration-footprint.mjs';
import { decorationGeometry, emptyScene, sceneForStorage, sceneReservations, validateSceneCount, validateSceneReservations, recoverSceneOverlaps, nearestSceneOrigin } from '../renderer/js/scene-model.mjs';
import {ordinaryDropItem,prepareShelfDrop,planShelfDrop,planShelfRows,shelfDropSignature} from '../renderer/js/shelf-drop.mjs';
import {decorationStack,adjacentDecoration} from '../renderer/js/decoration-stack.mjs';
import {createSceneMeasurement} from './scene-footprint.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { parseProcesses, parseAbort } from './parse-process.mjs';
import {renderPdfCover} from './pdf-cover.mjs';
import {createPdfResourceHandler} from './pdf-resource-protocol.mjs';
import {claimLibraryInstance} from './library-instance.mjs';
import {
  SPINE_METRICS,
  groupKeyOf,
  migrateGroups,
  planGroupFlow,
  orderSpinesForMove,
  realSpineWidth,
  usedWidth,
} from './shelf-layout.mjs';
import {
  initStore,
  loadLibrary,
  saveLibrary,
  loadShelf,
  saveShelf,
  loadLayers,
  saveLayer,
  deleteLayerFile,
  loadSettings,
  saveSettings,
} from './store.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Keep the established profile and native instance-lock location across rebranding.
// Smoke/CLI profiles override it below before any library is opened.
initializeAppIdentity(app);
const themeMakerArg=process.argv.indexOf('--theme-maker');
const isThemeMakerCli=themeMakerArg>=0;
const isSmokeRun = !app.isPackaged&&!isThemeMakerCli&&(process.argv.includes('--smoke') || process.argv.includes('--smoke-ui'));
const smokeRoot = isSmokeRun ? mkdtempSync(join(__dirname, '..', '.smoke-run-')) : null;
let themeStore;
let measureScene;
let measureSpineDecorations;
let optionalReader;
let rendererFailureNotice='';
let recoveryNotice='';
if (smokeRoot) {
  app.setPath('userData', smokeRoot);
  console.log('SMOKE_ROOT', smokeRoot);
}
let themeMakerCliRoot;
if(isThemeMakerCli){
  const base=process.env.THEME_MAKER_TEMP||tmpdir();mkdirSync(base,{recursive:true});
  themeMakerCliRoot=mkdtempSync(join(base,'bookshelf-theme-cli-'));
  app.setPath('userData',themeMakerCliRoot);app.setPath('sessionData',themeMakerCliRoot);
}
// CLI and smoke runs already use private temporary profiles. Only the normal
// application can write the real library, and must own its native lock first.
const libraryInstance=isThemeMakerCli||isSmokeRun?null:claimLibraryInstance(app,{activate:activateExistingLibrary});
if(libraryInstance&&!libraryInstance.owned)app.exit(0);
const themeMakerSource=()=>app.isPackaged?join(process.resourcesPath,'theme_maker'):join(app.getAppPath(),'theme_maker');
const themeMakerCommand=()=>({executable:app.isPackaged?(process.env.PORTABLE_EXECUTABLE_FILE||process.execPath):process.execPath,args:app.isPackaged?[]:[app.getAppPath()]});

// 自定义协议 pdfres://：把 pdfjs-dist 的 cmaps / standard_fonts 提供给渲染层，
// 否则非嵌入字体的 PDF（尤其中文）会渲染成乱码。必须在 app ready 之前注册。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pdfres',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
  { scheme: 'themeasset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'spineasset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream:true, corsEnabled: true } },
]);

function registerPdfProtocol() {
  protocol.handle('pdfres',createPdfResourceHandler(
    join(app.getAppPath(),'node_modules','pdfjs-dist'),url=>net.fetch(url)));
  let prior,files;
  const spineHandler=createSpineResourceHandler({root:spineRoot,fetchFile:url=>net.fetch(url),allowed:()=>{
    const current=libraryTransactions.state.spines;
    if(prior!==current){prior=current;files=new Set();for(const book of current){if(book.spineMode==='image'&&book.spineImageFile)files.add(book.spineImageFile);if(book.volumes?.enabled)for(const item of book.volumes.items||[])if(item.imageFile)files.add(item.imageFile);}}
    return files;
  }});
  // Fixed-name image replacements belong to the shelf transaction. Do not
  // expose an intermediate replacement before its commit/rollback decision.
  protocol.handle('spineasset',request=>libraryTransactions.read(()=>spineHandler(request)));
}

let mainWindow = null;
const hostIpc = windowIpc(ipcMain, () => mainWindow, pathToFileURL(join(__dirname, '..', 'renderer', 'index.html')).href);
let books = new Map(); // path -> { id, path, type, meta, text, spineDataUrl, descriptor }
let folders = []; // 文件1：需要读取的文件夹列表
let unsubscribed=[]; // Known folders whose new-file subscription is paused.
let ignored = {}; // 文件1：黑名单 { 文件夹 → [被取下书架的文件…] }
let dirGroups = {}; // 文件1：目录 → 架组 { 文件夹 → { 目录 → 架组 id } }
let pendingNewFiles = []; // 启动时发现的新文件 [{ folder, files:[…] }]，交给渲染层弹窗勾选
let layers = []; // 每层书架的渲染信息 [{ id, name, style, group }]（自上而下）
let spines = []; // 总文件：全部书脊（描述符，按显示顺序，含 group 字段）
let shelfScene = emptyScene();
const libraryTransactions=createLibraryTransactions({root:()=>app.getPath('userData'),
  capture:()=>({books,folders,unsubscribed,ignored,dirGroups,pendingNewFiles,layers,spines,shelfScene}),
  install:state=>{({books,folders,unsubscribed,ignored,dirGroups,pendingNewFiles,layers,spines,shelfScene}=state);},
  onEffectError:error=>{console.error('[library effect]',error);parsingNotice(`书架已保存，后续处理未完成：${error.message}`);},
});
const organizerStore=createOrganizerStore({read:()=>({spines,layers}),writeSpines:value=>{spines=value;},createLayer,reflow:reflowAll,persist:persistShelf,groupOf:groupKeyOf});
for(const name of ['begin','stage','finish','run']) {
  const action=organizerStore[name];organizerStore[name]=(...args)=>libraryTransactions.run(()=>action(...args));
}
// The same transaction boundary covers background/startup calls and IPC calls.
// Nested helpers join the current draft rather than independently committing it.
const libraryAction=action=>(...args)=>libraryTransactions.run(()=>action(...args));
createLayer=libraryAction(createLayer);updateLayer=libraryAction(updateLayer);removeLayer=libraryAction(removeLayer);
createDecoration=libraryAction(createDecoration);installSceneExamples=libraryAction(installSceneExamples);
scanFolder=libraryAction(scanFolder);addFiles=libraryAction(addFiles);removeItems=libraryAction(removeItems);
addPickedNewFiles=libraryAction(addPickedNewFiles);syncAllFolders=libraryAction(syncAllFolders);
restoreShelf=libraryAction(restoreShelf);backfillPageCounts=libraryAction(backfillPageCounts);
resolveBookSpines=libraryAction(resolveBookSpines);
const libraryMutations=new Set(['organizer:begin','organizer:stage','organizer:finish','decoration:placeEdited','decoration:reorder','scene:set','scene:examples','books:reorder','layers:create','layers:update','layers:delete','books:setSpineHeight','spine:setStyle','spine:setPlaceholderStyle','decorations:create','spines:remove','spines:move','shelf:removeItems','library:applyLists','settings:set','book:cover']);
const libraryReads=new Set(['books:restore','books:pendingNew','library:lists','spine:list','settings:get','pdf:getFile','pdf:renderCover','decoration:measurePreview']);
libraryMutations.add('themes:save');
libraryMutations.add('themes:apply');
libraryMutations.add('themes:foreground');
for(const channel of ['themes:preferences','themes:shelfView','themes:import','themes:delete','themes:restore'])libraryMutations.add(channel);
for(const channel of ['themes:state','themes:view','themes:inspect'])libraryReads.add(channel);
const registerHostHandler=hostIpc.handle.bind(hostIpc);
const publishShelf=createShelfPublisher();
hostIpc.handle=(channel,handler)=>registerHostHandler(channel,async(event,...args)=>{
  const action=()=>handler(event,...args);
  const result=await (libraryMutations.has(channel)?libraryTransactions.run(action):libraryReads.has(channel)?libraryTransactions.read(action):action());
  return publishShelf(event.sender,result,channel==='books:restore');
});

const DEFAULT_LAYER_NAME = '书架';
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
// 书脊宽度只在「按页数换算」的基础上按真实宽度排布，不再按每层根数限制；
// 一层放不下时由架组流动在组内下方新建层，见 reflowGroup()。

// 为新建的层生成一个「各不相同」的默认标牌：书架一、书架二…。
function nextLayerName() {
  const used = new Set(layers.map((l) => l.name));
  for (let i = 1; i <= 99; i++) {
    const name = DEFAULT_LAYER_NAME + (CN_NUM[i - 1] || i);
    if (!used.has(name)) return name;
  }
  return DEFAULT_LAYER_NAME + Date.now();
}

// ---------------------------------------------------------------------------
// Library scanning (shared by the IPC handler and the --smoke self test)
// ---------------------------------------------------------------------------

async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        results[i] = { error: String(err?.message || err) };
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker),
  );
  return results;
}

function stripExtension(name) {
  return name.replace(/\.(pdf|epub|txt|mobi|md|markdown)$/i, '');
}

function makeDescriptor(file, type, meta, hasCover) {
  const fileName = basename(file);
  return {
    id: file,
    path: file,
    type,
    fileName,
    title: stripExtension(fileName),
    showExtension: true,
    pageCount: meta?.pageCount || 0,
    hasCover: !!hasCover,
    layer: null, // 具体层由架组流动计算（reflowGroup），不是用户数据
    group: null, // 所属架组（书脊按架组排布，见 shelf-layout.mjs）
    spineHeight: 353, // per-book spine height (base, before zoom) — 110% of old default 321
    spineMode: null, // 'color' | 'image' | null(未解析)
    spineImageFile: null, // spine 文件夹中匹配的图片文件名
    spineColor: null, // Legacy value retained for migration.
    styleId: slotIds()[Math.floor(Math.random() * 36)],
    styleSelection: 'auto',
    spinePages: null, // 用户指定的页数（用于换算书脊宽度，null = 用文件实际页数）
    volumes: null, // 分卷（书脊渲染的一种）：{ enabled, count, frame, items:[{w,color,imageFile}] }
  };
}

// 装饰物：与书脊同样的存储/交互，只是单击时直接进入样式设置（要求2i2）。
function makeDecoration(style) {
  const id = `decoration:${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
  const st = style || {};
  const decoration = {
    id,
    path: id,
    type: 'decoration',
    fileName: '',
    title: st.title || '装饰物',
    pageCount: 0,
    hasCover: false,
    layer: null, // 由架组流动决定
    group: null, // 由 createDecoration 按目标层所在架组填写
    error: false,
    decoration: true,
    styleId: validSlot(st.styleId, true) ? st.styleId : null,
    spineHeight: st.height || 353,
    spineMode: st.mode === 'image' && st.imageDataUrl ? 'image' : 'color',
    spineImageFile: st.imageFileName || null,
    spineColor: st.color || null,
    spinePages: st.pages || null,
    spineImageData: st.imageDataUrl || null, // 装饰物图片（data URL，随总文件持久化）
    volumes: normalizeVolumes(st.volumes,st.pages),
  };
  validateVolumeCount(decoration.volumes, realSpineWidth(decoration));
  return decoration;
}

// ---------------------------------------------------------------------------
// 层（每层书架）
// ---------------------------------------------------------------------------

let layerSeq = 0;

function newLayerId() {
  layerSeq += 1;
  return `layer-${Date.now().toString(36)}-${layerSeq}`;
}

function findLayer(id) {
  return layers.find((l) => l.id === id) || null;
}

// 书脊（含装饰物）描述符查找。
function findSpine(id) {
  return spines.find((d) => d.path === id || d.id === id) || null;
}

function layerIndexOf(id) {
  return layers.findIndex((l) => l.id === id);
}

function spinesOfLayer(layerId) {
  return spines.filter((d) => d.layer === layerId);
}

function makeLayer(name) {
  return { id: newLayerId(), name: name || nextLayerName(), style: {} };
}

// 创建一层书架，可指定插到某一层之后、归入哪个架组；返回新层。
// 不指定架组时「自成一组」（＋「增加一层书架」就是这个语义）。
async function createLayer(name, afterLayerId, groupId) {
  const layer = makeLayer(name);
  layer.group = groupId || `group-${layer.id}`;
  const at = afterLayerId ? layerIndexOf(afterLayerId) : -1;
  if (at >= 0) layers.splice(at + 1, 0, layer);
  else layers.push(layer);
  await saveLayer(layer);
  await persistShelf();
  return layer;
}

// 没有任何层时，建立默认的第一层（标牌默认「书架一」））
async function ensureDefaultLayer() {
  if (layers.length) return layers[0];
  return createLayer(null, null);
}

async function updateLayer(id, patch) {
  const layer = findLayer(id);
  if (!layer) return null;
  if (patch && typeof patch.name === 'string') {
    layer.name = patch.name.trim().slice(0, 6) || DEFAULT_LAYER_NAME; // 标牌上限 6 字
  }
  if (patch && patch.style && typeof patch.style === 'object') {
    layer.style = { ...layer.style, ...patch.style };
  }
  await saveLayer(layer);
  return layer;
}

// 删除一层：本层书籍全部取下书架（对应书目从总文件移除），并删除该层渲染文件。
async function removeLayer(id) {
  const at = layerIndexOf(id);
  if (at < 0) return shelfResult();
  const doomed = spinesOfLayer(id);
  const affected = new Set(shelfScene.items.filter(item=>{
    const first=layerIndexOf(item.layerId);
    return first<=at&&at<first+item.span;
  }).map(item=>item.id));
  shelfScene.items = shelfScene.items.filter(item => !affected.has(item.id));
  for (const d of doomed) books.delete(d.path);
  spines = spines.filter((d) => d.layer !== id);
  layers.splice(at, 1);
  await deleteLayerFile(id);
  await reflowAll(); // 组内其余书脊按真实宽度重新排布
  await persistShelf();
  return shelfResult();
}

// ---------------------------------------------------------------------------
// 架组流动：书脊按顺序依次填入组内各层（一层放满填下一层，不够就在组内最下方新建层）
// ---------------------------------------------------------------------------

function layersOfGroup(groupId) {
  return layers.filter((l) => groupKeyOf(l) === groupId);
}

function spinesOfGroup(groupId) {
  return spines.filter((d) => !isOrganizing(d) && groupKeyOf(d) === groupId);
}

// 把某个架组重新排布一遍（真实宽度判断，与窗口大小/缩放档无关）。
async function reflowGroup(groupId,groupLayers = layersOfGroup(groupId),list = spinesOfGroup(groupId)) {
  if (!groupLayers.length) return;
  if (!list.length) return;
  const plan = planGroupFlow(groupLayers, list, SPINE_METRICS, sceneReservations(layers, shelfScene.items));
  // 不够放：在组内最下方依次新建层，沿用该组的标牌名
  if (plan.extraLayers > 0) {
    const groupName = groupLayers.find(layer=>layer.name===UNFINISHED_SHELF_NAME)?.name || groupLayers[0].name;
    let last = groupLayers[groupLayers.length - 1];
    for (let i = 0; i < plan.extraLayers; i += 1) {
      const nl = await createLayer(groupName, last.id, groupId);
      last = nl;
      groupLayers.push(nl);
    }
  }
  for (const d of list) {
    const idx = plan.layerIndex.get(d.path);
    const target = groupLayers[idx];
    if (target) d.layer = target.id;
    d.flowRegion = plan.regions?.get(d.path) || null;
    d.flowX = plan.positions?.get(d.path);
    if(d.decoration)d.placement={kind:'decoration',layerId:target.id,x:d.flowX};
    else if(d.placement&&!plan.anchored.has(d.path))delete d.placement;
  }
}

// 所有架组重新排布（增删书脊、改宽、移动之后调用）
async function reflowAll() {
  // Appending overflow layers can change the layer below an anchored decoration.
  // Re-plan until the reservations and the layer list agree.
  let previous;
  do {
    previous = layers.length;
    const groupLayers=indexBy(layers,groupKeyOf),groupSpines=indexBy(spines.filter(d=>!isOrganizing(d)),groupKeyOf);
    for (const [gid,group] of groupLayers) await reflowGroup(gid,group,groupSpines.get(gid)||[]);
  } while (shelfScene.items.length && previous !== layers.length);
}

async function installSceneExamples() {
  await ensureDefaultLayer();
  while (layers.length < 3) await createLayer(null, layers.at(-1).id, groupKeyOf(layers.at(-1)));
  const state = await themeStore.state();
  const {sceneTestImages}=await import('../scripts/fixtures/scene-images.mjs');
  const images=sceneTestImages();
  const example = await themeStore.save({ ...state.theme, name: '互动测试主题',decorations:{D01:{color:'#718579'}},crossLayer:{X01:{image:images.decoration,span:2,backgroundLayers:[2],interaction:'natural',useBuiltinInteraction:true}}, foreground: [{ image:images.foreground, interaction: 'natural', x: 98, y: 100, width: 26, opacity: 1 }] }, true);
  const applied=await themeStore.setPreferences({ activeId: example.id });
  shelfScene = await measureScene({ items: [{ id: 'example-cross', styleId: 'X01', width: 260, span: 2, layerId: layers[1].id, x: 1040 }] }, layers,applied.theme);
  await measureSpineDecorations(spines,applied.theme);
  await reflowAll();
  await persistShelf();
  return shelfResult();
}

// 添加一个装饰物到指定层（要求2i / 2i2）：归入该层所在架组，具体层由流动决定。
async function createDecoration(layerId, style) {
  const target = layerId && findLayer(layerId) ? layerId : (await ensureDefaultLayer()).id;
  const deco = makeDecoration(style);
  let resource;
  if(themeStore) {
    const state=await themeStore.run(()=>themeStore.currentState());
    resource=state.theme.decorations[styleIdOf(deco)];
    if(resource?.enabled===false)throw new Error('此装饰槽位未启用');
    deco.stackOrder=Date.now();
    deco.artwork=normalizeArtwork(resource?.artwork);
    deco.backgroundLayers=decorationBackgroundLayers(resource||{},1);
    await measureSpineDecorations([deco],state.theme);
  }
  const layer = findLayer(target);
  deco.group = layer ? groupKeyOf(layer) : null;
  spines.push(deco);
  await reflowAll();
  if(resource&&(resource.span>1||resource.noOccupation||resource.coreLayers?.length===0||resource.artwork?.frameWidth||resource.artwork?.syncRange===false)){
    const width=realSpineWidth(deco),height=deco.spineHeight,span=resource.span||1;
    const single=span===1,rows=defaultDecorationRows(span);
    const geometry=single?spineSceneGeometry(width,height):decorationGeometry(resource,rows.at(-1).boardTop-rows[0].boardTop,(resource.imageWidth||260)/(resource.imageHeight||620));
    const originX=deco.decorationBounds?.start??0;
    return saveDecorationEdit({id:randomUUID(),styleId:styleIdOf(deco),span,...geometry,x:deco.flowX,layerId:deco.layer,
      ...(single&&styleIdOf(deco)!=='D00'?{sourceSpine:{height,originX,background:true}}:{}),
      coreLayers:resource.coreLayers,noOccupation:resource.noOccupation,artwork:deco.artwork,stackOrder:deco.stackOrder,
      backgroundLayers:decorationBackgroundLayers(resource,span),placeholderSeed:deco.id,
      ...(deco.spineImageData?{image:deco.spineImageData}:{})},deco);
  }
  await persistShelf();
  return shelfResult();
}

// ---------------------------------------------------------------------------
// 「制作书脊」：把外部书脊生成器（bookspine-maker）**整体嵌入**到我们进程里。
// 它的构建产物随包发布（modules/bookspine-maker → resources/bookspine-maker），
// 我们只用它导出的两个工厂函数：注册它的 IPC + 开一块它的窗口。
// 它的界面里点「📚 上传到书架」→ 写共享收件箱 → 我们监听并自动设为该书书脊。
// 编辑器构建产物在 modules/bookspine-maker/out/ 下，通过这两个函数挂载；本地权限补丁见该目录 README。
// ---------------------------------------------------------------------------

// 收件箱：与 maker 共用当前 userData 下的 spine-inbox，目录身份不随显示名称变化。
const spineMaker=createSpineMakerController({
get __dirname(){return __dirname;},
get afterLibraryCommit(){return afterLibraryCommit;},
get app(){return app;},
get books(){return books;},set books(value){books=value;},
get createRequire(){return createRequire;},
get createSpineInbox(){return createSpineInbox;},
get existsSync(){return existsSync;},
get join(){return join;},
get libraryTransactions(){return libraryTransactions;},
get mainWindow(){return mainWindow;},set mainWindow(value){mainWindow=value;},
get mkdir(){return mkdir;},
get parsingNotice(){return parsingNotice;},
get persistShelf(){return persistShelf;},
get publishShelf(){return publishShelf;},
get readdir(){return readdir;},
get readFile(){return readFile;},
get resolveBookSpines(){return resolveBookSpines;},
get rm(){return rm;},
get saveSpineImage(){return saveSpineImage;},
get shelfResult(){return shelfResult;},
get smokeRoot(){return smokeRoot;},
get spineRoot(){return spineRoot;},
get uploadReceipt(){return uploadReceipt;},
get writeAtomic(){return writeAtomic;}
});
const {spineInboxDir,consumeSpineInbox,startSpineInboxWatch,stopSpineInboxWatch,probeSpineMaker,openSpineMakerWindow}=spineMaker;

// ---------------------------------------------------------------------------
// 书架结果 / 持久化
// ---------------------------------------------------------------------------

function shelfResult() {
  const {books,folders,layers,spines,shelfScene}=libraryTransactions.state;
  // Attach the cached spine image (data URL, kept in memory only — never
  // persisted) so the renderer can draw per-book spine images.
  // 同时下发每根书脊的「真实宽度」（1080p 全屏基准，与窗口/缩放无关），
  // 渲染层直接用它乘缩放比例，不再自己算一遍公式，避免两边漂移。
  const list = spines
    .filter((d) => d.decoration || books.has(d.path))
    .map((d) => ({
      ...d,
      spineRealWidth: realSpineWidth(d),
      spineDataUrl: d.decoration
        ? d.spineImageData || null
        : books.get(d.path)?.spineDataUrl || null,
      // 分卷时每卷自己的图片（data URL）；null = 该卷用原书脊图片的切片或纯色
      volumeDataUrls: d.decoration ? null : books.get(d.path)?.volumeDataUrls || null,
    }));
  return {
    folders: [...folders],
    layers: layers.map((l) => ({ ...l, style: { ...(l.style || {}) } })),
    books: list,
    scene: structuredClone(shelfScene),
    metrics: { ...SPINE_METRICS },
  };
}

// 文件1：文件夹列表 + 每个文件夹的簿记（目录 → 架组、取下书架的黑名单）
async function persistLibrary() {
  await saveLibrary({ folders: [...folders], ignored, dirGroups,unsubscribed });
}

async function persistShelf() {
  for (const book of spines) {
    book.styleId = styleIdOf(book);
    for (const item of book.volumes?.items || []) {
      if (!validSlot(item.styleId, !!book.decoration)) item.styleId = book.styleId;
    }
  }
  // Keep the explicit drop anchor; the resolved layer, lane and painted
  // footprint are derived again from the active theme on startup.
  await saveShelf(
    layers.map((l) => l.id),
    spines.map(({ layer, flowRegion, flowX, decorationBounds, ...rest }) => rest),
    sceneForStorage(shelfScene),
  );
}

async function measuredScene(value,theme,options,layout=layers) {
  return measureScene(value,layout,theme??(await themeStore.run(()=>themeStore.currentState())).theme,options);
}

async function measureDecorationEdit(item) {
  const rows=planShelfRows(layers);
  const span=item.kind==='pothos'&&!item.styleId?2:Number(item.span);
  rows.coveredRows({layerId:item.layerId,span});
  const scene=await measuredScene({items:[item]},undefined,{validate:false,expand:true},rows.plannedLayers);
  return scene.items[0];
}

async function saveDecorationEdit(item,deco) {
  const items=shelfScene.items.slice();
  const index=items.findIndex(entry=>entry.id===item.id);
  const previous=deco?ordinaryDropItem(deco):items[index];
  if(deco&&index>=0)throw Error('装饰物编号已存在');
  if(index>=0)items[index]=item;else items.push(item);
  validateSceneCount(items);
  const scene={...shelfScene,items};
  const measured=await measureDecorationEdit(item);
  const original=deco||previous;
  if(original?.paintOrder!==undefined)measured.paintOrder=original.paintOrder;
  clearInactiveBackgrounds(measured,{instance:true});
  items[index>=0?index:items.length-1]=measured;
  const state=prepareShelfDrop({layers,books:spines.filter(book=>book!==deco),scene});
  const request={itemId:item.id,layerId:item.layerId,x:item.x};
  const plan=planShelfDrop(state,request,previous);
  if(!plan?.valid||Math.abs(plan.item.x-item.x)>1e-7)throw Error(plan?.error||'装饰物位置超出书架范围');
  return installShelfPlan(plan,request);
}

async function commitShelfDrop(request,signature) {
  const current=prepareShelfDrop({layers,books:spines,scene:shelfScene});
  const plan=planShelfDrop(current,request);
  if(!plan?.valid||shelfDropSignature(plan)!==signature)throw Error('书架布局已变化，请重新拖动');
  return installShelfPlan(plan,request);
}

async function installShelfPlan(plan,request) {
  validateSceneReservations(plan.layers,plan.items);
  const realIds=new Map();
  for(const row of plan.extra){
    const last=layersOfGroup(row.group).at(-1);
    const created=await createLayer(last.name,last.id,row.group);
    realIds.set(row.id,created.id);
  }
  const layerId=id=>realIds.get(id)||id;
  const items=plan.items.map(item=>({...item,layerId:layerId(item.layerId)}));
  shelfScene={...shelfScene,items};
  const moved=new Set(request.ids);
  spines=plan.ordered;
  for(const book of spines){
    if(!plan.positions.has(book.path))continue;
    if(moved.has(book.path)){book.group=plan.group;delete book.organizerOrder;}
    const place=plan.placements.get(book.path);
    if(place)book.placement={...place,layerId:layerId(place.layerId)};
    else delete book.placement;
  }
  await reflowAll();
  for(const book of spines) {
    const position=plan.positions.get(book.path);
    if(position&&(book.layer!==layerId(position.layerId)||Math.abs((book.flowX??Infinity)-position.start)>1e-6)) {
      throw Error('落点已变化，请重新拖动');
    }
  }
  await persistShelf();
  return shelfResult();
}

// ---------------------------------------------------------------------------
// 书脊图片（spine/ 文件夹 + 每本书的书脊渲染设置）
// ---------------------------------------------------------------------------
// All builds store file-specific spine/volume images alongside user settings.
// Smoke runs override userData with their isolated test directory.
function spineRoot() {
  return join(app.getPath('userData'), 'spine');
}

const SPINE_IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const SPINE_IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

async function ensureSpineDir() {
  try {
    await mkdir(spineRoot(), { recursive: true });
  } catch (err) {
    console.error('[spine] mkdir failed:', err?.message || err);
  }
}

async function fileToSpineURL(file) {
  try {
    return spineResourceURL(basename(file),await statTransactional(file));
  } catch {
    return null;
  }
}

// 书名（不含扩展名）用于在 spine 文件夹里匹配同名图片。
function bookStem(fileName) {
  return basename(fileName, extname(fileName)).toLowerCase();
}

// 分卷（书脊渲染的一种）：把一根书脊渲染成多根子书脊 + 一个函套。
// 只影响这一根书脊怎么画，不影响它属于哪个架组、也不影响它在书架上的位置与宽度。
const VOLUME_MAX = maxVolumeCount(SPINE_METRICS.maxWidth);
const VOLUME_FRAME_PX = 3; // 函套细边厚度（渲染 px）

function normalizeVolumes(raw,totalPages) {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.enabled) return { enabled: false, count: 0, items: [] };
  const input = Array.isArray(raw.items) ? raw.items : [];
  const count = Math.max(1, Math.min(VOLUME_MAX, Math.round(Number(raw.count) || input.length || 1)));
  let ranges;
  if(raw.startPages!==undefined){
    ranges=volumePageRanges(Math.round(Number(totalPages)||0),raw.startPages);
    if(ranges.length!==count)throw new Error('请按正确格式输入');
  }
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const it = input[i] || {};
    const w = Number(it.w);
    items.push({
      // Page boundaries and rendering widths are independent. Keep the clamped
      // logical widths, including fractional pixels, without rewriting starts.
      w: Number.isFinite(w)&&w>0?(ranges?w:Math.round(w)):(ranges?ranges[i].pages:40),
      color: typeof it.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(it.color) ? it.color : null,
      styleId: validSlot(it.styleId) || validSlot(it.styleId, true) ? it.styleId : null,
      styleSelection: ['auto', 'manual'].includes(it.styleSelection) ? it.styleSelection : undefined,
      imageFile: typeof it.imageFile === 'string' && it.imageFile ? it.imageFile : null,
    });
  }
  return { enabled: true, count, frame: VOLUME_FRAME_PX, items, ...(ranges?{startPages:[...raw.startPages]}:{}) };
}

// 某一卷自己的图片（存在 spine 文件夹里，文件名带 -volN 后缀）
async function saveVolumeImage(book, dataUrl, imageExt, index, descriptor = book.descriptor) {
  return saveBookImage(spineRoot(), book, dataUrl, index, descriptor);
}

// 上传使用书籍路径生成独立文件名；旧版同名图片仍可读取。
async function saveSpineImage(book, dataUrl, imageExt) {
  return saveBookImage(spineRoot(), book, dataUrl);
}

// 为书架上的每本书解析书脊设置（要求3）：先看已存设置 —— 无效时再尝试
// spine 文件夹中同名图片 —— 都失败则用默认彩色书脊；结果写回文件2。
async function resolveBookSpines(targets=books.values()) {
  await ensureSpineDir();
  let byStem;
  const aliases=async()=>{
    if(byStem)return byStem;
    byStem=new Map();
    for(const f of await readdir(spineRoot()).catch(()=>[])){
      const ext=extname(f).toLowerCase();
      if(SPINE_IMAGE_EXT.includes(ext))byStem.set(f.slice(0,-ext.length).toLowerCase(),f);
    }
    return byStem;
  };
  const resources=new Map(),resource=file=>{
    if(!resources.has(file))resources.set(file,fileToSpineURL(join(spineRoot(),file)));
    return resources.get(file);
  };
  let changed = false;
  for (const book of targets) {
    const d = book.descriptor;
    // 分卷：每卷自己的图片（有则用），没有就用原书脊图片切片（由渲染层处理）
    if (d.volumes && d.volumes.enabled) {
      d.volumes = normalizeVolumes(d.volumes,d.spinePages||d.pageCount);
      book.volumeDataUrls = [];
      for (const it of d.volumes.items) {
        book.volumeDataUrls.push(
          it.imageFile ? await resource(it.imageFile) : null,
        );
      }
    } else {
      book.volumeDataUrls = null;
    }
    const stem = bookStem(d.fileName);
    const imageURL =
      d.spineMode === 'image' && d.spineImageFile
        ? await resource(d.spineImageFile)
        : null;
    if (imageURL) {
      book.spineDataUrl = imageURL;
      continue;
    }
    if (d.spineMode === 'color') continue; // 明确的彩色设置，保持
    // 未解析或设置失效 → 尝试同名图片
    const names=await aliases();
    const imageFile = names.get(spineImageStem(book)) || names.get(stem) || names.get(d.fileName.toLowerCase());
    if (imageFile) {
      d.spineMode = 'image';
      d.spineImageFile = imageFile;
      d.spineHeight = d.spineHeight || 353;
      book.spineDataUrl = await resource(imageFile);
      changed = true;
    } else {
      d.spineMode = 'color';
      d.spineImageFile = null;
      book.spineDataUrl = null;
      changed = true;
    }
  }
  if (changed) await persistShelf();
}

const importContext=new AsyncLocalStorage();
const importOperations=new Map();
function parsingNotice(text) {
  if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('ui:toast',text);
  optionalReader?.notify(text);
}
parseProcesses.on('failure',(error,task)=>{
  if(task.kind==='theme-image'||task.kind==='theme-archive')parsingNotice(`主题解析失败：${error.message}`);
});
async function parseBook(file,type,{signal=importContext.getStore()?.signal,reader=false}={}) {
  try{
    const data=await parseProcesses.run({kind:'book',file,type,mode:reader?'full':'summary',reader},{signal});
    const book=type==='md'?books.get(file):null,cover=book?.descriptor.mdCoverFile;
    if(cover&&new RegExp('^'+spineImageStem(book)+'-cover\\.(png|jpg|gif|webp|bmp|svg)$').test(cover)) {
      try{data.coverDataUrl=await parseProcesses.run({kind:'markdown-cover',file:join(spineRoot(),cover)},{signal});}
      catch(error){if(error.code==='PARSE_CANCELLED')throw error;parsingNotice(error.code==='PARSE_TIMEOUT'?error.message:'所选 Markdown 封面无法读取，请重新选择图片');}
    }
    return data;
  }
  catch(error){
    if(error.code!=='PARSE_CANCELLED') {
      const message=`《${basename(file)}》解析失败：${error.message}`;
      importContext.getStore()?.failures?.push(message);parsingNotice(message);
    }
    throw error;
  }
}
const loadTextBook=(file,type)=>parseBook(file,type);
const getPdfInfo=file=>parseBook(file,'pdf');

// The scope belongs to this host window's import request. A cancellation cannot
// stop the reader, background repairs, or another window's parser.
async function importOperation(event,id,action) {
  if(id!==undefined&&(typeof id!=='string'||!id||id.length>128))throw Error('导入任务标识无效');
  const key=id||Symbol(),controller=new AbortController();
  controller.failures=[];
  if(importOperations.has(key))throw Error('导入任务已存在');
  let complete;
  const done=new Promise(resolve=>{complete=resolve;});
  importOperations.set(key,{controller,sender:event.sender,done});
  try{return await importContext.run(controller,()=>libraryTransactions.run(async()=>{
  const previous=new Set(books.keys());
  try{return {...await action(),parseFailures:controller.failures};}
  catch(error){
    if(error.code!=='PARSE_CANCELLED')throw error;
    // Completed books already have their group assigned. Persist them even if
    // cancellation interrupted the middle of a batch, without creating an error
    // descriptor for the book that never finished parsing.
    unmarkIgnored([...books.keys()].filter(path=>!previous.has(path)));
    await reflowAll();pendingNewFiles=await collectNewFiles();
    await persistLibrary();await persistShelf();await resolveBookSpines();
    return {...shelfResult(),pendingNew:pendingNewFiles,cancelled:true,parseFailures:controller.failures};
  }
  }));}finally{importOperations.delete(key);complete();}
}

// Parse one file and add it to the books registry + 总文件（no-op if present）。
// groupId = 该书加入的架组；具体落到哪一层由架组流动决定。
async function addFileToShelf(file) {
  if(importContext.getStore()?.signal.aborted)throw parseAbort();
  const id = file; // stable book id = absolute path (survives restarts)
  if (books.has(id)) return;
  const ext = extname(file).toLowerCase();
  const type = bookTypeOf(ext) || ext.slice(1); // pdf | epub | txt | mobi | md
  let descriptor;
  try {
    if (type === 'pdf') {
      const meta = await getPdfInfo(file);
      descriptor = makeDescriptor(file, type, meta, false);
      books.set(id, { id, path: file, type, meta, text: null, spineDataUrl: null, descriptor });
    } else {
      const data = await loadTextBook(file, type);
      const meta = { pageCount: data.pageCount };
      descriptor = makeDescriptor(file, type, meta, !!data.coverDataUrl);
      // Lite 版不读正文：只留页数（书脊宽度用）与封面图，整本书文本不常驻内存。
      const text = { pageCount: data.pageCount, coverDataUrl: data.coverDataUrl };
      books.set(id, { id, path: file, type, meta, text, spineDataUrl: null, descriptor });
    }
  } catch (err) {
    if(err.code==='PARSE_CANCELLED')throw err;
    descriptor = { ...makeDescriptor(file, type, { pageCount: 0 }, false), error: true };
    books.set(id, {
      id,
      path: file,
      type,
      meta: null,
      text: null,
      spineDataUrl: null,
      error: String(err?.message || err),
      descriptor,
    });
  }
  spines.push(descriptor);
}

// 批量加入某个架组（由目标层决定组）；书脊顺序即加入顺序，落层交给架组流动。
async function addFilesToLayer(files, layerId) {
  let target = layerId;
  if (!target || !findLayer(target)) {
    target = (await ensureDefaultLayer()).id;
  }
  const group = groupKeyOf(findLayer(target));
  for (const file of files) {
    if (books.has(file)) continue;
    await addFileToShelf(file);
    const d = spines[spines.length - 1];
    if (d) d.group = group;
  }
  await reflowGroup(group); // 真实宽度流动：放不下就在组内下方新建层
  return target;
}

// ---------------------------------------------------------------------------
// 文件夹簿记：目录分组的架组映射 + 取下书架的黑名单
// ---------------------------------------------------------------------------

// 这个文件属于哪个「已放入书架的文件夹」（取最外层匹配的那个）
function owningFolder(file) {
  return folders.find((f) => isUnder(f, file)) || null;
}

function ignoredSet(folder) {
  if (!Array.isArray(ignored[folder])) ignored[folder] = [];
  return new Set(ignored[folder]);
}

// 取下书架 → 记入黑名单（只记「用户点名取下的文件」；删整层、取下整个文件夹都不算）
function markIgnored(paths) {
  let changed = false;
  for (const p of paths || []) {
    const folder = owningFolder(p);
    if (!folder) continue;
    if (!Array.isArray(ignored[folder])) ignored[folder] = [];
    if (!ignored[folder].includes(p)) {
      ignored[folder].push(p);
      changed = true;
    }
  }
  return changed;
}

// 重新放回书架 → 移出黑名单（要求3）
function unmarkIgnored(paths) {
  let changed = false;
  for (const p of paths || []) {
    const folder = owningFolder(p);
    if (!folder || !Array.isArray(ignored[folder])) continue;
    if (!ignored[folder].includes(p)) continue;
    ignored[folder] = ignored[folder].filter((x) => x !== p);
    if (!ignored[folder].length) delete ignored[folder]; // 空数组不留在文件1里
    changed = true;
  }
  return changed;
}

// 架组还在不在（层被删了就不要再复用这个映射）
function groupExists(groupId) {
  return !!groupId && layers.some((l) => groupKeyOf(l) === groupId);
}

// 目录 → 架组：已有就复用，没有就在书架最下方新建一个自成一组的层。
// 标牌名用目录名（超过 6 字截断，和改名上限一致）。
async function groupForDir(folder, dir, { create = true } = {}) {
  if (!dirGroups[folder] || typeof dirGroups[folder] !== 'object') dirGroups[folder] = {};
  const map = dirGroups[folder];
  if (map[dir] && groupExists(map[dir])) return map[dir];
  if (map[dir]) delete map[dir];
  if (!create) return null;
  const layer = await createLayer(plateNameForDir(folder, dir), null, null);
  const gid = groupKeyOf(layer);
  map[dir] = gid;
  return gid;
}

function plateNameForDir(folder, dir) {
  const raw = dir === folder ? basename(folder) : basename(dir);
  return String(raw || DEFAULT_LAYER_NAME).trim().slice(0, 6) || DEFAULT_LAYER_NAME;
}

// 清掉指向已删除架组的目录映射
function pruneDirGroups() {
  let changed = false;
  for (const folder of Object.keys(dirGroups)) {
    const map = dirGroups[folder] || {};
    for (const dir of Object.keys(map)) {
      if (!groupExists(map[dir])) {
        delete map[dir];
        changed = true;
      }
    }
    if (!Object.keys(map).length) {
      delete dirGroups[folder];
      changed = true;
    }
  }
  return changed;
}

// 递归扫一个文件夹，按「文件所在目录」分组：根目录一组，每个直接含书的子目录各一组。
// 组顺序：根目录在前，其余按路径排序；组内文件按文件名排序。
async function groupFilesByDir(folderPath) {
  const files = await walkFiles(folderPath);
  const map = new Map();
  for (const f of files) {
    const dir = dirname(f);
    if (!map.has(dir)) map.set(dir, []);
    map.get(dir).push(f);
  }
  for (const list of map.values()) {
    list.sort((a, b) => basename(a).localeCompare(basename(b), 'zh'));
  }
  const dirs = [...map.keys()].sort((a, b) => {
    if (a === folderPath) return -1; // 根目录永远第一组
    if (b === folderPath) return 1;
    return a.localeCompare(b, 'zh');
  });
  return { map, dirs };
}

// 把文件加入某个架组（书脊归入该组，组内按真实宽度流动落层）
async function addFilesToGroup(files, groupId) {
  let added = 0;
  for (const file of files) {
    if (books.has(file)) continue;
    await addFileToShelf(file);
    const d = spines[spines.length - 1];
    if (d) d.group = groupId;
    added += 1;
  }
  await reflowGroup(groupId); // 真实宽度流动：放不下就在组内下方新建层
  return added;
}

// 全新安装时 restoreShelf 会建出一层空的默认层（书架一）；放入第一个文件夹时把它收掉，
// 否则新架组上面会永远顶着一层空书架。
// 只收「整架只有这一层、它是空的、还是自动默认名、也没被改过样式」的那一层：
// 用户自己「增加一层书架」出来的空层、或改过名的空层一律不动。
async function dropPristineDefaultLayer() {
  if (layers.length !== 1 || spines.length) return false;
  const only = layers[0];
  if (Object.keys(only.style || {}).length) return false;
  const autoNames = new Set(CN_NUM.map((n) => `${DEFAULT_LAYER_NAME}${n}`));
  if (!autoNames.has(String(only.name || '').trim())) return false;
  layers = [];
  await deleteLayerFile(only.id);
  return true;
}

// 放入书架：选一个文件夹 → 递归扫出来的文件按「所在目录」自动分成多个架组
// （根目录的文件一组；每个直接含书的子目录各一组，依次追加到书架最下方）。
// 重新放入同一个文件夹：连黑名单里的文件一起放回，并清空该文件夹的黑名单。
async function scanFolder(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath) return shelfResult();
  const { map, dirs } = await groupFilesByDir(folderPath);
  if(importContext.getStore()?.signal.aborted)throw parseAbort();
  if (!folders.includes(folderPath)) folders.push(folderPath);
  unsubscribed=unsubscribed.filter(path=>path!==folderPath);
  // 重新放入同一个文件夹：连黑名单里的文件一起放回，并清空该文件夹的黑名单（要求3）
  const isReadd = Array.isArray(ignored[folderPath]) && ignored[folderPath].length > 0;
  delete ignored[folderPath];

  // 先算出每个目录里「还没在书架上的」文件（全是旧文件就不建空架组）
  const fresh = new Map();
  for (const dir of dirs) {
    const list = map.get(dir).filter((f) => !books.has(f));
    if (list.length) fresh.set(dir, list);
  }
  // 有东西要放才收掉全新安装时那层空的默认层：否则「选了个没有书的文件夹」会把空书架也弄没
  const droppedDefault = fresh.size ? await dropPristineDefaultLayer() : false;
  let added = 0;
  for (const [dir, list] of fresh) {
    const gid = await groupForDir(folderPath, dir);
    added += await addFilesToGroup(list, gid);
  }
  const groups = fresh.size;
  await reflowAll();
  await persistLibrary(); // 文件1：文件夹列表 + 目录映射 + 黑名单
  await persistShelf(); // 总文件：添加书脊（含架组）
  await resolveBookSpines(); // 解析新书脊的设置（同名图片/默认彩色）
  const result = shelfResult();
  result.addInfo = {
    folder: folderPath,
    files: added,
    groups,
    empty: map.size === 0,
    readd: isReadd,
    droppedDefault, // 收掉了全新安装时那层空的默认层
  };
  return result;
}

// 放入单个（或多个）文件到指定层（手动放书时仍然由用户选层/选架组）。
async function addFiles(paths, layerId) {
  const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p);
  await addFilesToLayer(list, layerId);
  unmarkIgnored(list); // 重新放回书架 → 移出黑名单（要求3）
  await persistShelf();
  await persistLibrary();
  await resolveBookSpines();
  return shelfResult();
}

// 取下书架：可一次勾选多个文件夹与文件。
async function removeItems(payload) {
  const rmFolders = Array.isArray(payload?.folders) ? payload.folders : [];
  const rmFiles = Array.isArray(payload?.files) ? payload.files : [];
  const doomed = new Set(rmFiles);
  for (const f of rmFolders) {
    folders = folders.filter((x) => x !== f);
    unsubscribed=unsubscribed.filter(path=>path!==f);
    for (const d of spines) {
      if (isUnder(f, d.path)) doomed.add(d.path);
    }
  }
  // 黑名单只记「用户点名取下的文件」；整文件夹取下时其下文件不算（要求3）。
  markIgnored(rmFiles.filter((p) => !!owningFolder(p)));
  // 文件夹从列表移除 → 它的黑名单也一并清掉（以后重新放入书架是全新的）
  for (const f of rmFolders) delete ignored[f];
  spines = spines.filter((d) => !doomed.has(d.path));
  for (const p of doomed) books.delete(p);
  await reflowAll(); // 取下之后组内重新流动
  await persistLibrary(); // 文件1：删除文件夹
  await persistShelf(); // 总文件：删除书脊
  return shelfResult();
}

// 启动时收集「新文件」：已放入书架的文件夹里、支持格式、既不在书架上也不在黑名单里的文件。
// 注意：这里只读黑名单，不要用 ignoredSet()（那会给每个文件夹建出空数组、白白写进文件1）。
async function collectNewFiles(snapshots) {
  const out = [];
  const scan=directoryScanner();
  for (const folder of folders) {
    if(unsubscribed.includes(folder))continue;
    let files = [];
    try {
      const snapshot=snapshots?.get(folder);
      if(snapshot?.warning)continue;
      files = snapshot?snapshot.files:await scan(folder);
    } catch {
      continue;
    }
    const bad = new Set(Array.isArray(ignored[folder]) ? ignored[folder] : []);
    const fresh = files
      .filter((f) => !books.has(f) && !bad.has(f))
      .sort((a, b) => a.localeCompare(b, 'zh'));
    if (fresh.length) out.push({ folder, files: fresh });
  }
  return out;
}

// 渲染层弹窗确认（要求2 + 要求3）：
//   勾选的 → 加入书架（按所在目录归入对应架组，没有该组就新建）
//   未勾选的 → 记入黑名单，以后不再询问
// 点「取消」不会走到这里，主进程什么都不改，下次启动仍会询问。
async function addPickedNewFiles(payload) {
  const wanted = (v) => (Array.isArray(v) ? v : []).filter((p) => typeof p === 'string' && p);
  // 只允许操作「本次确实发现的新文件」，避免渲染层乱传路径；
  // 点确认前文件可能已被删掉，顺手过滤掉。
  const allowed = new Set(pendingNewFiles.flatMap((g) => g.files));
  const alive = (p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  };
  const addList = wanted(payload && payload.add).filter((p) => allowed.has(p) && alive(p));
  const ignoreList = wanted(payload && payload.ignore).filter((p) => allowed.has(p));

  const byFolder = new Map(); // folder -> Map(dir -> files[])
  for (const f of addList) {
    const folder = owningFolder(f);
    if (!folder) continue;
    if (!byFolder.has(folder)) byFolder.set(folder, new Map());
    const m = byFolder.get(folder);
    const dir = dirname(f);
    if (!m.has(dir)) m.set(dir, []);
    m.get(dir).push(f);
  }
  let added = 0;
  for (const [folder, m] of byFolder) {
    const dirs = [...m.keys()].sort((a, b) => {
      if (a === folder) return -1; // 根目录永远第一组
      if (b === folder) return 1;
      return a.localeCompare(b, 'zh');
    });
    for (const dir of dirs) {
      const gid = await groupForDir(folder, dir);
      added += await addFilesToGroup(m.get(dir), gid);
    }
  }
  markIgnored(ignoreList);
  await reflowAll();
  pendingNewFiles = await collectNewFiles(); // 剩下没处理完的（正常情况下为空）
  await persistShelf();
  await persistLibrary();
  await resolveBookSpines();
  const result = shelfResult();
  result.pendingNew = pendingNewFiles;
  result.addInfo = { files: added, ignored: ignoreList.length };
  return result;
}

// 启动校验：磁盘上已不存在的书脊自动移除（不询问）；
// 新文件不再静默加进书架，而是收集成 pendingNewFiles 交给渲染层弹窗勾选（要求2）。
async function syncAllFolders() {
  pruneDirGroups();
  const warnings = [];
  const snapshots=new Map(),scan=directoryScanner();
  for (const folder of [...folders]) {
    if(unsubscribed.includes(folder))continue;
    const snapshot = await inspectFolder(folder, spines,scan);snapshots.set(folder,snapshot);
    if (snapshot.warning) warnings.push(snapshot.warning);
    // 只有完整扫描成功才清理记录；任一子目录读取失败都会保留整组。
    if (snapshot.missing.length) {
      const goneSet = new Set(snapshot.missing);
      spines = spines.filter((d) => !goneSet.has(d.path));
      for (const p of goneSet) books.delete(p);
    }
  }
  // 新文件交给渲染层弹窗勾选（要求2）；这里只负责收集。
  pendingNewFiles = await collectNewFiles(snapshots);
  await reflowAll();
  await persistShelf(); // 总文件：启动时增删书脊后写回
  await persistLibrary(); // 文件1：目录映射 / 黑名单
  await resolveBookSpines(); // 解析每本书的书脊设置（同名图片/默认彩色）
  const result = shelfResult();
  result.pendingNew = pendingNewFiles;
  result.warnings = warnings;
  return result;
}

// 启动流程：读文件1（文件夹）、 总文件（地址 + 层归属）+ 每层渲染文件，
// 重建内存中的书架，无需重新扫描即可按各层文件渲染。
async function restoreShelf() {
  const lib = await loadLibrary(); // 文件1：文件夹列表 + 目录映射 + 黑名单
  folders = lib.folders;
  unsubscribed=lib.unsubscribed;
  ignored = lib.ignored;
  dirGroups = lib.dirGroups;
  const shelfData = await loadShelf(); // 总文件
  shelfScene = shelfData?.scene || emptyScene();
  const layerFiles = await loadLayers(); // 每层渲染文件
  const byId = new Map(layerFiles.map((l) => [l.id, l]));

  layers = [];
  const listedIds = shelfData && Array.isArray(shelfData.layers) ? shelfData.layers : [];
  for (const id of listedIds) {
    const l = byId.get(id);
    layers.push({
      id,
      name: (l && l.name) || '',
      style: (l && l.style) || {},
      group: (l && l.group) || null,
    });
  }
  // 层文件存在但总文件未列出 → 补上，避免数据不一致
  for (const l of layerFiles) {
    if (!layers.some((x) => x.id === l.id)) {
      layers.push({ id: l.id, name: l.name || '', style: l.style || {}, group: l.group || null });
    }
  }

  // 默认标牌各不相同：缺失的、或仍是通用默认「书架」的层，重新分配编号。
  for (const l of layers) {
    if (!l.name || l.name === DEFAULT_LAYER_NAME) l.name = '';
  }
  for (const l of layers) {
    if (!l.name) l.name = nextLayerName();
  }

  books.clear();
  spines = [];
  const entries = shelfData && Array.isArray(shelfData.spines) ? shelfData.spines : [];
  for (const entry of entries) {
    if (!entry || !entry.path) continue;
    const d = { ...entry };
    spines.push(d);
    books.set(d.path, {
      id: d.path,
      path: d.path,
      type: d.type,
      meta: { pageCount: d.pageCount || 0 },
      text: null,
      spineDataUrl: null,
      descriptor: d,
    });
  }

  await ensureDefaultLayer(); // 没有层时建立默认层

  // 老数据没有架组：按「标牌名相同」归为一组（与旧版「点击放大显示同标牌层」一致），
  // 书脊跟随它原本所在的层入组；随后按真实宽度重排一遍。
  const migrated = migrateGroups(layers, spines);
  for (const l of layers) {
    l.group = migrated.layerGroups.get(l.id) || `group-${l.id}`;
  }
  for (const d of spines) {
    d.group = migrated.spineGroups.get(d.path) || groupKeyOf(layers[0]) || null;
  }
  // Retire bundled examples and their occupied shelf space in this same startup
  // transaction. Personal images and ordinary books keep their original data.
  const retired=await themeStore.run(()=>themeStore.removeExampleResources());
  const themePreferences=await themeStore.preferences();
  await installBundledTheme(themeStore,themePreferences);
  const active=themePreferences.activeId;
  // Slot IDs alone cannot identify retired art: a placement may belong to a
  // user image theme that is temporarily inactive while simple is selected.
  const removed=new Set(retired[active]||[]);
  shelfScene.items=(shelfScene.items||[]).filter(item=>item.image||(!removed.has(item.styleId)&&item.kind!=='pothos'));
  spines=spines.filter(item=>{
    const remove=item.decoration&&removed.has(styleIdOf(item))&&!item.spineImageFile&&!item.spineDataUrl&&!item.volumes?.items?.some(v=>v.imageFile);
    if(remove)books.delete(item.path);return !remove;
  });
  const {theme}=await themeStore.run(()=>themeStore.state({shelf:true}));
  const measured=await measuredScene({items:shelfScene.items||[]},theme,{validate:false,restore:true});
  await measureSpineDecorations(spines,theme);
  // Older ordinary spines were painted below scene objects. Give them stable
  // order before their first promotion to a scene instance.
  spines.forEach((book,i)=>{if(book.decoration&&book.stackOrder===undefined)book.stackOrder=i-spines.length;});
  const ordinary=spines.filter(book=>book.decoration&&!isOrganizing(book)&&
    findLayer(book.placement?.layerId)&&Number.isFinite(book.placement.x)).map(book=>({
      id:book.id,styleId:styleIdOf(book),layerId:book.placement.layerId,x:book.placement.x,
      span:1,width:shelfSpineWidth(book),stackOrder:book.stackOrder,coreLayers:book.coreLayers,noOccupation:book.noOccupation,
    }));
  const recovered=recoverSceneOverlaps(layers,[...measured.items,...ordinary]);
  const removedIds=new Set(recovered.conflicts.map(({removed})=>removed.id));
  shelfScene={...measured,items:measured.items.filter(item=>!removedIds.has(item.id))};
  spines=spines.filter(book=>{
    if(!book.decoration||!removedIds.has(book.id))return true;
    books.delete(book.path);return false;
  });
  validateSceneReservations(layers,shelfScene.items);
  await organizerStore.finish(); // Recover durable tray contents after an interrupted session.
  await reflowAll(); // 派生 layer：不落盘，每次启动重算

  for (const l of layers) await saveLayer(l); // 层文件缺失/需要写入架组时补齐
  await persistShelf();
  if(recovered.conflicts.length)afterLibraryCommit(()=>{
    recoveryNotice='装饰物占位重叠：'+recovered.conflicts.map(({kept,removed,layer})=>
      `已保留 ${kept.styleId}，已从第 ${layer} 层取下 ${removed.styleId}`).join('；');
  });
  return shelfResult();
}

// 老书架数据里，文字书（epub/txt/mobi/md）可能存着 0 页——旧版的页数是在进阅读界面时
// 才回填的。Lite 版没有阅读界面，而书脊宽度正是按页数换算的，所以启动时在后台把缺的页数
// 补上并落盘（只读文件本身，不改动、不复制）。
async function backfillPageCounts() {
  const todo = spines.filter(
    (d) => !d.decoration && d.type !== 'pdf' && !(Number(d.pageCount) > 0),
  );
  if (!todo.length) return false;
  let changed = false;
  for (const d of todo) {
    try {
      const data = await loadTextBook(d.path, d.type);
      const pages = Number(data && data.pageCount) || 0;
      if (pages <= 0) continue;
      d.pageCount = pages;
      d.hasCover = !!data.coverDataUrl;
      const book = books.get(d.path);
      if (book) {
        book.meta = { ...(book.meta || {}), pageCount: pages };
        book.text = { pageCount: pages, coverDataUrl: data.coverDataUrl };
      }
      changed = true;
    } catch {
      /* 读不了/文件没了：交给启动同步（syncAllFolders）处理 */
    }
  }
  if (changed) {
    await reflowAll(); // 页数变了 → 真实宽度变了 → 重新在架组内流动落层
    await persistShelf();
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

let mainWindowLoad,mainWindowStartup;
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#191410',
    title: '书架',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !isSmokeRun || process.argv.includes('--startup-only') || process.argv.includes('--edge-only') || process.argv.includes('--reader-only'),
    },
  });
  const window=mainWindow;
  const startup=holdWindowForStartup(window);
  mainWindowStartup=startup;
  optionalReader?.attachWindow(mainWindow);
  // 桌面边缘隐藏：拖到屏幕四边自动收起（顶栏「⬒ 隐藏到侧边」按钮走 IPC 那条路）。
  mainWindow.on('moved', onMainWindowMoved);
  mainWindow.on('move', onMainWindowMoveStart);
  mainWindow.on('close',()=>{
    // Cancel the preview/handoff before the native owner is torn down, including
    // a close while the freshly revealed bookshelf is still crossing frames.
    stopEdgeWatch();clearTimeout(edgeHideTimer);edgeVisualGeneration++;edgeVisual?.close();destroyEdgeBar();
  });
  mainWindow.on('closed', () => {
    for(const operation of importOperations.values())if(operation.sender===window.webContents)operation.controller.abort();
    // 主窗口关了就把提示条小窗一并收掉，否则 window-all-closed 永远不会触发。
    destroyEdgeBar();
    destroyTray();
    stopEdgeWatch();clearTimeout(edgeHideTimer);edgeVisualGeneration++;edgeVisual?.close();
    edgeHidden=false;edgeHiddenSide=null;edgeRevealedSide=null;edgePeeking=false;edgeVisualBusy=false;
    edgeIgnoreMove=false;edgeDragActive=false;edgeFrameCache=null;edgePeekRect=null;edgePeekLayout=null;
  });
  mainWindow.webContents.on('console-message', ({message}) => {
    console.log('[renderer]', message);
  });
  // If the renderer crashes (e.g. on a pathological PDF), recover instead of
  // leaving a dead window. The main process keeps running regardless.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      console.error('[main] renderer process gone:', details.reason);
      rendererFailureNotice='显示进程异常退出，已重新载入书架。';
      for(const operation of importOperations.values())if(operation.sender===window.webContents)operation.controller.abort();
      if (!mainWindow.isDestroyed()) mainWindow.reload();
    }
  });
  // 拦住一切窗口内导航：把文件（例如想当封面/书脊用的图片）从资源管理器拖进窗口松手时，
  // Chromium 默认会导航到那个 file:// 地址，把界面整个顶掉。这里一律阻止并提示用户
  // 改用界面里的「上传图片」。窗口打开（target=_blank / window.open）也一并拒掉。
  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    console.warn('[main] blocked navigation to', url);
    notifyBlockedNavigation(url);
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    console.warn('[main] blocked window.open', url);
    notifyBlockedNavigation(url);
    return { action: 'deny' };
  });
  mainWindowLoad = Promise.all([window.loadFile(join(__dirname, '..', 'renderer', 'index.html')),startup.ready]);
  mainWindowLoad.then(()=>libraryInstance?.ready(),()=>{});
  mainWindowLoad.catch(error=>{
    console.error('[window startup]',error);
    if(!isSmokeRun&&!window.isDestroyed()){
      dialog.showErrorBox('无法载入书架',error.message);window.destroy();app.quit();
    }
  });
}

async function activateExistingLibrary() {
  if(!mainWindow||mainWindow.isDestroyed()){createWindow();createTray();startEdgeWatch();}
  await mainWindowLoad;
  if(!mainWindow||mainWindow.isDestroyed())return;
  if(mainWindow.isMinimized())mainWindow.restore();
  await revealWindow();
  optionalReader?.focus();
}

// 被拦下的导航给用户一个可见的提示（渲染层右下角的小提示条）。
function notifyBlockedNavigation(url) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const raw = String(url || '');
  const shown = raw.length > 52 ? raw.slice(0, 52) + '…' : raw;
  const text = raw.startsWith('file:')
    ? `已阻止打开本地文件：${shown}（想用它当封面/书脊图片，请点界面里的「自定义书脊」）`
    : `已阻止打开外部链接：${shown}`;
  try {
    mainWindow.webContents.send('ui:toast', text);
  } catch {
    /* 窗口正在关闭时忽略 */
  }
}

// ---------------------------------------------------------------------------
// 桌面边缘隐藏
//
//   · 顶栏「⬒ 隐藏到侧边」按钮：选一条边 → 窗口收起到那一边（主窗口只是 hide()，
//     尺寸与最大化状态原样保留）。
//   · 也可以把窗口拖到屏幕四边（窗口边缘距屏幕边缘 ≤ EDGE_TOUCH，停下
//     EDGE_HIDE_DELAY 后）自动收起。
//   · 收起后在那条屏幕边上留一条 EDGE_BAR_THICK 厚的提示条（填主界面默认背景色，
//     沿整条边靠满）；鼠标移到提示条上窗口就从那一侧滑出来，托盘图标也能叫回来。
// ---------------------------------------------------------------------------

const EDGE_BAR_THICK = 5; // 提示条厚度（贴着屏幕边，沿整条边靠满）
const EDGE_TOUCH = 8; // 拖动后窗口边缘距屏幕边缘多少 px 算「贴边」
const EDGE_HIDE_DELAY = 300; // 贴边后停下多久才隐藏
const EDGE_POLL_MS = 100; // 光标轮询间隔（判定是否碰到提示条）

const EDGE_SIDES = ['left', 'right', 'top', 'bottom'];

let edgeBarWindow = null; // 提示条（置顶小窗，鼠标事件穿透，纯一条颜色）
let edgeHidden = false; // 主窗口是否已收起到边上
let edgeHiddenSide = null; // 收起在哪一边
let edgeRevealedSide = null; // 临时唤出后保留原方向，等待还原或取消
let edgeLastSide = 'right'; // 托盘隐藏时用的兜底方向
let edgeHideTimer = null; // 贴边延迟计时
let edgeWatchTimer = null; // 光标轮询计时
let edgeVisual,edgeVisualGeneration=0,edgeVisualBusy=false,edgePeeking=false;
let edgePeekRect=null,edgeFrameCache=null,edgePeekLayout=null;
let edgeIgnoreMove = false; // 自己移动窗口时忽略 moved 事件
let edgeDragActive = false; // 用户正在拖动窗口
let edgeTray = null;

function edgeState() {
  return {mode:edgePeeking?'peek':edgeHidden?'hidden':edgeRevealedSide?'revealed':'normal',side:edgeHiddenSide||edgeRevealedSide};
}

function notifyEdgeState() {
  if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('edge:changed',edgeState());
}

function cancelEdgeHidden() {
  if(!edgeRevealedSide||edgeHidden)return;
  clearTimeout(edgeHideTimer);
  edgeRevealedSide=null;edgeHiddenSide=null;edgeDragActive=false;edgeFrameCache=null;edgePeekRect=null;edgePeekLayout=null;
  destroyEdgeBar();stopEdgeWatch();notifyEdgeState();
}

const pointInRect = (pt, r) =>
  !!pt && !!r && pt.x >= r.x && pt.x < r.x + r.width && pt.y >= r.y && pt.y < r.y + r.height;

// 提示条的位置：贴在那条屏幕边上、沿整条边靠满，厚度固定 EDGE_BAR_THICK。
function edgeBarRect(side) {
  const bounds =
    mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds()).bounds
      : screen.getPrimaryDisplay().bounds;
  const thick = EDGE_BAR_THICK;
  if (side === 'left' || side === 'right') {
    return {
      x: side === 'left' ? bounds.x : bounds.x + bounds.width - thick,
      y: bounds.y,
      width: thick,
      height: bounds.height,
    };
  }
  return {
    x: bounds.x,
    y: side === 'top' ? bounds.y : bounds.y + bounds.height - thick,
    width: bounds.width,
    height: thick,
  };
}

function createEdgeBar(side) {
  const rect = edgeBarRect(side);
  if (edgeBarWindow && !edgeBarWindow.isDestroyed()) {
    edgeBarWindow.setBounds(rect);
    edgeBarWindow.showInactive();
    return;
  }
  edgeBarWindow = new BrowserWindow({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    // 先给个矮高度：Windows 在**创建**窗口时会把高度夹到工作区高度（1080 屏上是 1032），
    // 创建之后再用 setBounds 才能拿到整屏长度（实测 5x1080 可以，直接建 5x1080 只能得 1032）。
    height: Math.min(rect.height, 200),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  edgeBarWindow.setAlwaysOnTop(true, 'screen-saver');
  // 提示条只是「看得见的一条颜色」，不接收鼠标：悬停判定由主进程轮询光标完成。
  edgeBarWindow.setIgnoreMouseEvents(true);
  // 创建后按提示条的实际尺寸摆好（见上面 height 的说明）。
  edgeBarWindow.setBounds(rect);
  edgeBarWindow.loadFile(join(__dirname, '..', 'renderer', 'edge-bar.html'));
  edgeBarWindow.once('ready-to-show', () => {
    if (edgeBarWindow && !edgeBarWindow.isDestroyed()) edgeBarWindow.showInactive();
  });
  edgeBarWindow.on('closed', () => {
    edgeBarWindow = null;
  });
}

function destroyEdgeBar() {
  if (edgeBarWindow && !edgeBarWindow.isDestroyed()) edgeBarWindow.destroy();
  edgeBarWindow = null;
}

// 窗口是否贴着屏幕某一边（贴边判定用，容差可调）
function touchingSide(b, bounds, tol) {
  const dist = {
    left: b.x - bounds.x,
    right: bounds.x + bounds.width - (b.x + b.width),
    top: b.y - bounds.y,
    bottom: bounds.y + bounds.height - (b.y + b.height),
  };
  let best = null;
  let bestD = Infinity;
  for (const side of EDGE_SIDES) {
    if (dist[side] <= tol && dist[side] < bestD) {
      best = side;
      bestD = dist[side];
    }
  }
  return best;
}

// 拖动窗口时记录；停下后若仍贴着某一边就隐藏。
function onMainWindowMoveStart() {
  if (edgeIgnoreMove || edgeHidden || edgeRevealedSide) return;
  edgeDragActive = true;
}

function onMainWindowMoved() {
  if (edgeIgnoreMove || edgeHidden || edgeRevealedSide || !edgeDragActive) return;
  edgeDragActive = false;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized() || mainWindow.isFullScreen() || mainWindow.isMinimized()) return;
  const b = mainWindow.getBounds();
  const side = touchingSide(b, screen.getDisplayMatching(b).bounds, EDGE_TOUCH);
  clearTimeout(edgeHideTimer);
  if (!side) return;
  edgeHideTimer = setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed() || edgeHidden || edgeRevealedSide || edgeDragActive) return;
    if (!mainWindow.isVisible() || mainWindow.isMaximized()) return;
    const cur = mainWindow.getBounds();
    const still = touchingSide(cur, screen.getDisplayMatching(cur).bounds, EDGE_TOUCH);
    if (still) hideWindowToEdge(still);
  }, EDGE_HIDE_DELAY);
}

// Snapshot surfaces animate within one display; the actual window keeps its
// exact bounds and maximized/fullscreen state throughout hiding and peeking.
const relativePoint=(point,bounds)=>({x:point.x-bounds.x,y:point.y-bounds.y});
function edgeLayout(side,trigger=null){
  const bounds=mainWindow.getBounds();
  return edgeGeometry(bounds,screen.getDisplayMatching(bounds).bounds,side,.1,trigger);
}
async function edgeFrame(){
  const bounds=mainWindow.getBounds(),content=mainWindow.getContentBounds();
  const top=mainWindow.contentView.children.at(-1);
  const page=top?.webContents||mainWindow.webContents;
  // Hidden renderers can suspend capturePage indefinitely with normal background
  // throttling. Reuse the last visible frame for every peek and reveal instead.
  const cached=edgeFrameCache?.windowId===mainWindow.id&&edgeFrameCache.pageId===page.id?edgeFrameCache.frame:null;
  if(!mainWindow.isVisible()){
    if(cached)return cached;
    throw Error('未找到隐藏前的书架画面');
  }
  let timer;
  const image=await Promise.race([
    captureWindowFrame(page,undefined,{stayHidden:true}),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('读取书架画面超时')),2000)}),
  ]).finally(()=>clearTimeout(timer));
  if(image.isEmpty())throw Error('无法读取书架窗口画面');
  const frame={image:image.toDataURL(),size:{width:bounds.width,height:bounds.height},
    content:{x:content.x-bounds.x,y:content.y-bounds.y,width:content.width,height:content.height},title:mainWindow.getTitle()};
  edgeFrameCache={windowId:mainWindow.id,pageId:page.id,frame};
  return frame;
}
function visualForEdge(){
  return edgeVisual ||= createEdgeVisual(()=>{if(edgePeeking)revealWindow();});
}
function stopEdgeWatch() {
  if (edgeWatchTimer) clearInterval(edgeWatchTimer);
  edgeWatchTimer = null;
}
function startEdgeWatch() {
  if (!edgeWatchTimer) edgeWatchTimer = setInterval(edgeTick, EDGE_POLL_MS);
}
async function hideWindowToEdge(side) {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindowStartup?.shown) return;
  const dir=EDGE_SIDES.includes(side)?side:'right',generation=++edgeVisualGeneration;
  clearTimeout(edgeHideTimer);edgeVisual?.close();
  edgeLastSide=dir;edgeHidden=true;edgeHiddenSide=dir;edgeRevealedSide=null;edgePeeking=false;edgePeekRect=null;edgePeekLayout=null;
  edgeVisualBusy=true;edgeDragActive=false;notifyEdgeState();
  try{
    const layout=edgeLayout(dir),frame=await edgeFrame();
    if(generation!==edgeVisualGeneration)return;
    const visual=visualForEdge(),surface=await visual.open({...frame,kind:'hide',side:dir,start:relativePoint(layout.window,layout.screen)},layout.screen);
    if(generation!==edgeVisualGeneration)return;
    if(!surface)throw Error('侧边动画窗口未能打开');
    mainWindow.hide();createEdgeBar(dir);startEdgeWatch();
    await visual.play(surface,relativePoint(layout.hidden,layout.screen));
  }catch(error){
    console.error('[edge hide]',error.message);
    if(generation===edgeVisualGeneration&&!mainWindow.isDestroyed()){mainWindow.hide();createEdgeBar(dir);startEdgeWatch();}
  }finally{
    if(generation===edgeVisualGeneration){edgeVisual?.close();edgeVisualBusy=false;}
  }
}
async function beginEdgePeek(trigger){
  if(!edgeHidden||edgePeeking||edgeVisualBusy||!mainWindow||mainWindow.isDestroyed())return;
  const side=edgeHiddenSide||edgeLastSide,generation=++edgeVisualGeneration;
  edgePeeking=true;edgeVisualBusy=true;notifyEdgeState();
  try{
    const layout=edgeLayout(side,trigger),frame=await edgeFrame();edgePeekRect=layout.peek;edgePeekLayout=layout;
    if(generation!==edgeVisualGeneration)return;
    const visual=visualForEdge(),surface=await visual.open({...frame,kind:'peek',side,
      start:relativePoint(layout.hidden,layout.peek),end:relativePoint(layout.partial,layout.peek)},layout.peek);
    if(generation!==edgeVisualGeneration)return;
    if(!surface)throw Error('侧边预览窗口未能打开');
    destroyEdgeBar();await visual.play(surface,relativePoint(layout.partial,layout.peek));
  }catch(error){
    console.error('[edge preview]',error.message);
    if(generation===edgeVisualGeneration){edgeVisual?.close();edgePeeking=false;createEdgeBar(side);notifyEdgeState();}
  }finally{if(generation===edgeVisualGeneration)edgeVisualBusy=false;}
}
async function retractEdgePeek(){
  if(!edgePeeking||edgeVisualBusy)return;
  const side=edgeHiddenSide||edgeLastSide,generation=++edgeVisualGeneration;
  edgeVisualBusy=true;
  try{
    const layout=edgePeekLayout||edgeLayout(side),visual=visualForEdge();
    await visual.play(visual.current,relativePoint(layout.hidden,layout.peek),260);
  }finally{
    if(generation===edgeVisualGeneration){edgeVisual?.close();edgePeeking=false;edgeVisualBusy=false;edgePeekRect=null;edgePeekLayout=null;createEdgeBar(side);notifyEdgeState();}
  }
}
// Explicit confirmation (or the tray) expands the complete original window.
async function revealWindow() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindowStartup?.shown) return;
  if(!edgeHidden&&!edgePeeking){mainWindow.show();mainWindow.focus();return;}
  const side=edgeHiddenSide||edgeLastSide,fromPeek=edgePeeking,generation=++edgeVisualGeneration;
  clearTimeout(edgeHideTimer);edgeVisual?.close();destroyEdgeBar();
  edgeHidden=false;edgeHiddenSide=null;edgeRevealedSide=side;edgePeeking=false;edgeVisualBusy=true;
  notifyEdgeState();
  try{
    const layout=fromPeek&&edgePeekLayout?edgePeekLayout:edgeLayout(side),frame=await edgeFrame();
    if(generation!==edgeVisualGeneration)return;
    const visual=visualForEdge(),surface=await visual.open({...frame,kind:'reveal',side,
      start:relativePoint(fromPeek?layout.partial:layout.hidden,layout.screen)},layout.screen);
    if(generation!==edgeVisualGeneration)return;
    if(!surface)throw Error('侧边展开窗口未能打开');
    await visual.play(surface,relativePoint(layout.window,layout.screen));
    if(generation!==edgeVisualGeneration)return;
    mainWindow.showInactive();mainWindow.focus();
    // The reader can cover the host renderer while the native window is shown.
    // Finish the edge handoff with driven frames, not an occluded-host rAF wait.
    const contents=mainWindow.webContents,throttled=contents.getBackgroundThrottling();
    contents.setBackgroundThrottling(false);
    try{await capturePresentedFrame(contents);}
    finally{if(!contents.isDestroyed())contents.setBackgroundThrottling(throttled);}
  }catch(error){
    console.error('[edge reveal]',error.message);
    if(generation===edgeVisualGeneration&&!mainWindow.isDestroyed()){mainWindow.showInactive();mainWindow.focus();}
  }finally{if(generation===edgeVisualGeneration){edgeVisual?.close();edgeVisualBusy=false;edgePeekRect=null;edgePeekLayout=null;}}
}
function toggleWindowFromTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if(edgeVisualBusy&&!edgePeeking)return;
  if (edgeHidden || !mainWindow.isVisible()) return revealWindow();
  return hideWindowToEdge(edgeLastSide);
}
// Hover only peeks. Leaving the visible strip dismisses the unconfirmed view.
function edgeTick() {
  if(!mainWindow||mainWindow.isDestroyed()||edgeVisualBusy)return;
  const point=screen.getCursorScreenPoint();
  if(edgePeeking){if(!pointInRect(point,edgePeekRect))return retractEdgePeek();return;}
  if(!edgeHidden)return;
  const side=edgeHiddenSide||edgeLastSide,bar=edgeBarRect(side);
  const hit={x:bar.x-4,y:bar.y-4,width:bar.width+8,height:bar.height+8};
  if(pointInRect(point,hit))return beginEdgePeek(point);
}



// 托盘图标用于兜底显示/收起窗口（提示条那种情况也能把窗口叫回来）。
function trayIconPath() {
  return join(__dirname, 'assets', 'tray.png');
}

function createTray() {
  if (edgeTray) return;
  let icon = nativeImage.createFromPath(trayIconPath());
  if (!icon || icon.isEmpty()) icon = nativeImage.createEmpty();
  else icon = icon.resize({ width: 16, height: 16 });
  try {
    edgeTray = new Tray(icon);
  } catch (err) {
    console.error('[tray]', err?.message || err);
    edgeTray = null;
    return;
  }
  edgeTray.setToolTip(mainWindow?.getTitle()||'书架');
  const buildMenu = () => {
    const shown = !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !edgeHidden);
    return Menu.buildFromTemplate([
      {
        label: shown ? '隐藏窗口到边缘' : '显示窗口',
        click: () => toggleWindowFromTray(),
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          app.quit();
        },
      },
    ]);
  };
  edgeTray.setContextMenu(buildMenu());
  // 右键前刷新一次菜单文字；左键单击 = 显示/隐藏窗口。
  edgeTray.on('right-click', () => edgeTray.setContextMenu(buildMenu()));
  edgeTray.on('click', () => toggleWindowFromTray());
}

function destroyTray() {
  if (edgeTray) {
    edgeTray.destroy();
    edgeTray = null;
  }
}

// 渲染层「⬒ 隐藏到侧边」按钮走这里：收起窗口到指定的一条边。
function registerEdgeIpc() {
  const fromHost=event=>event.sender===mainWindow?.webContents;
  hostIpc.handle('edge:state',event=>{
    if(!fromHost(event))throw new Error('无效的书架窗口');
    return edgeState();
  });
  hostIpc.on('edge:restore',event=>{
    if(fromHost(event)&&edgeRevealedSide&&!edgeHidden)hideWindowToEdge(edgeRevealedSide);
  });
  hostIpc.on('edge:cancel',event=>{if(fromHost(event))cancelEdgeHidden();});
  hostIpc.on('edge:hide', (event, side) => {
    if(!fromHost(event))return;
    if (!EDGE_SIDES.includes(side)) return;
    if (!mainWindow || mainWindow.isDestroyed() || edgeHidden) return;
    hideWindowToEdge(side);
  });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.on('app:development-mode',event=>{
    event.returnValue=!app.isPackaged&&isWindowFrame(event,mainWindow,pathToFileURL(join(__dirname,'..','renderer','index.html')).href);
  });
  hostIpc.handle('app:startup-ready',async event=>{
    if(event.sender!==mainWindow?.webContents)throw new Error('无效的书架窗口');
    // Let Chromium paint the prepared theme while the native window stays hidden.
    // Default capture makes the page renderable without showing the BrowserWindow;
    // stayHidden:true and hidden-window rAF waits can stall or tick once a second.
    await capturePresentedFrame(event.sender);
    mainWindowStartup.prepared();
    if(recoveryNotice){event.sender.send('ui:toast',recoveryNotice);recoveryNotice='';}
    if(rendererFailureNotice){event.sender.send('ui:toast',rendererFailureNotice);rendererFailureNotice='';}
    return mainWindowStartup.ready;
  });
  const themes = new ThemeStore(join(app.getPath('userData'), 'themes'), { assetURLs: true });
  themeStore = themes;
  ({measureScene,measureSpineDecorations}=createSceneMeasurement(themes));
  hostIpc.handle('theme-maker:export',async event=>{
    if(event.sender!==mainWindow?.webContents)throw new Error('无效的书架窗口');
    const result=await dialog.showOpenDialog(mainWindow,{title:'导出主题制作工具包到…',properties:['openDirectory','createDirectory']});
    if(result.canceled||!result.filePaths.length)return null;
    const {exportThemeMaker}=await import('./theme-maker-kit.mjs');
    const exported=await exportThemeMaker({source:themeMakerSource(),destination:result.filePaths[0],command:themeMakerCommand()});
    await shell.openPath(exported.directory);return exported;
  });
  optionalReader=createOptionalReader({onNameChanged:name=>edgeTray?.setToolTip(name),root:isSmokeRun&&process.argv.includes('--reader-only')?join(smokeRoot,'modules','bookshelf'):join(app.getAppPath(),'modules','bookshelf'),dataDirectory:join(app.getPath('userData'),'reader'),parent:()=>mainWindow,getBook:id=>libraryTransactions.state.books.get(id),writeAtomic,onParseFailure:parsingNotice,parseText:(file,type,signal)=>parseBook(file,type,{signal,reader:true}),backgroundThrottling:!isSmokeRun||process.argv.includes('--reader-only')});
  const requireHost=event=>{if(event.sender!==mainWindow?.webContents)throw new Error('无效的书架窗口');};
  const readerResult=async action=>{try{return {value:await action()};}catch(error){return {error:error.message};}};
  hostIpc.handle('reader:state',event=>{requireHost(event);return optionalReader.state();});
  hostIpc.handle('reader:enable',(event,value)=>{requireHost(event);return readerResult(()=>optionalReader.setEnabled(value===true));});
  let readerOpening;
  hostIpc.handle('reader:open',(event,id,fraction)=>{
    requireHost(event);
    readerOpening?.abort();
    const request=readerOpening=new AbortController();
    // Register cancellation before this read waits for an older library operation.
    return readerResult(()=>libraryTransactions.read(()=>optionalReader.open(id,fraction,request.signal)));
  });
  hostIpc.handle('reader:cancelOpening',event=>{
    requireHost(event);readerOpening?.abort();return {value:true};
  });
  ipcMain.handle('reader:invoke',(event,command,args)=>optionalReader.invoke(event,command,args));
  registerThemePreview({parent:()=>mainWindow,snapshot:shelfResult,settings:loadSettings,preferences:()=>themes.run(()=>themes.preferences()),measureScene,measureSpineDecorations});
  protocol.handle('themeasset', async request => {
    try {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      const ref = themes.parseAssetURL(request.url);
      const bytes = await themes.loadAsset(ref.id, ref.file, ref.cross);
      const ext = ref.file.split('.').at(-1);
      return new Response(bytes, { headers: {
        'Content-Type': ext === 'png' ? 'image/png' : `font/${ext}`,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
  hostIpc.handle('themes:state', (_event,mode) => themes.run(async () => {
    if(mode==='shelf')return themes.currentState();
    if(mode==='list')return {...await themes.currentState(),...await themes.catalog()};
    return themes.state();
  }));
  hostIpc.handle('themes:view', (_event, id) => themes.run(() => themes.view(id)));
  hostIpc.handle('themes:inspect', (_event, id) => themes.run(() => themes.inspect(id)));
  hostIpc.handle('themes:save', async (_event, theme, create, layout) => {
    // Reject impossible spans or collisions before changing any saved resource.
    const nextScene=layout ? await measuredScene(layout) : null;
    const saved=await themes.save(theme,!!create);
    if(nextScene) { shelfScene=nextScene; await reflowAll(); await persistShelf(); }
    return saved;
  });
  async function updateAppliedFootprint(state) {
    const ordinary=spines.filter(book=>book.decoration);
    const widths=ordinary.map(book=>shelfSpineWidth(book));
    if(shelfScene.items.length)shelfScene=await measuredScene(shelfScene,state.theme);
    if(ordinary.length){
      await measureSpineDecorations(ordinary,state.theme);
      if(ordinary.some((book,i)=>Math.abs(widths[i]-shelfSpineWidth(book))>1e-7)){
        await reflowAll();await persistShelf();
      }
    }
    return state;
  }
  hostIpc.handle('themes:preferences', async (_event, patch) => {
    const state=await themes.setPreferences(patch);
    return patch.activeId!==undefined?updateAppliedFootprint(state):state;
  });
  hostIpc.handle('themes:foreground', async (_event, foreground, id, show) => {
    const current=await themes.state();
    if(current.theme.id!==id)throw new Error('当前主题已变化，请重新编辑前景');
    const latest=await themes.view(id);
    const saved=await themes.save({...latest,name:latest.builtin?'我的书房':latest.name,foreground},latest.builtin);
    if(latest.builtin)await themes.setPreferences({activeId:saved.id});
    else await themes.updateAppliedForeground(id);
    return show===true?themes.setPreferences({showForeground:true}):themes.state();
  });
  hostIpc.handle('themes:apply', async (_event, theme) => {
    if(theme.id==='simple')await themes.setShelfView({widthScale:theme.shelf.widthScale,jumpScroll:theme.shelf.jumpScroll===true},'simple');
    else await themes.save(theme,false);
    return updateAppliedFootprint(await themes.setPreferences({activeId:theme.id}));
  });
  hostIpc.handle('themes:shelfView',(_event,patch,id)=>themes.setShelfView(patch,id));
  hostIpc.handle('themes:delete', async (_event, id) => {
    const prefs=await themes.preferences(),state=await themes.remove(id);
    return prefs.activeId===id?updateAppliedFootprint(state):state;
  });
  hostIpc.handle('themes:restore', async (_event, id) => {
    const prefs=await themes.preferences();
    const state=await themes.restore(id);
    return prefs.activeId===id?updateAppliedFootprint(state):state;
  });
  hostIpc.handle('themes:export', async (_event, id) => {
    const result = await dialog.showSaveDialog(mainWindow, { title: '导出主题', defaultPath: '书架主题.zip', filters: [{ name: '主题包', extensions: ['zip'] }] });
    if (result.canceled) return false;
    await writeFile(result.filePath, await libraryTransactions.read(()=>themes.export(id)));
    return true;
  });
  hostIpc.handle('themes:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '导入主题', filters: [{ name: '主题包', extensions: ['zip'] }], properties: ['openFile'] });
    if (result.canceled) return null;
    return themes.import(await readFile(result.filePaths[0]));
  });
  hostIpc.handle('dialog:selectFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择存放书籍的文件夹',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  // 放入书架 → 选择单个（或多个）书籍文件。
  hostIpc.handle('dialog:selectFiles', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要放入书架的书籍文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '电子书', extensions: ['pdf', 'epub', 'txt', 'mobi', 'md', 'markdown'] }],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths;
  });

  // 放入书架：选一个文件夹 → 按「文件所在目录」自动分成多个架组（不再需要选层）
  hostIpc.handle('books:scan', async (event, folderPath, operationId) => importOperation(event,operationId,async()=>{
    if (typeof folderPath !== 'string' || !folderPath) return shelfResult();
    return scanFolder(folderPath);
  }));

  hostIpc.handle('books:addFiles', async (event, paths, layerId, operationId) => importOperation(event,operationId,()=>addFiles(paths, layerId)));
  hostIpc.handle('books:cancelParsing',(event,id)=>{
    const operation=importOperations.get(id);
    if(!operation||operation.sender!==event.sender)return false;
    operation.controller.abort();return true;
  });

  // 启动时发现的新文件：渲染层弹窗勾选后回传
  //   add    → 加入书架（按目录归入对应架组）
  //   ignore → 记入黑名单，以后不再询问
  hostIpc.handle('books:addNew', async (event, payload, operationId) => importOperation(event,operationId,()=>addPickedNewFiles(payload)));

  // 当前待处理的新文件（渲染层若错过启动推送可主动来取）
  hostIpc.handle('books:pendingNew', async () => pendingNewFiles);

  // 重新检查已放入书架的文件夹（启动时也会自动跑一次）：
  // 磁盘上没了的书脊移除，新文件收集成 pendingNew 交给渲染层弹窗勾选。
  hostIpc.handle('books:sync', async () => syncAllFolders());

  // 启动时已经恢复过；界面刷新只读取内存，避免与后台同步互相覆盖。
  hostIpc.handle('books:restore', async () => shelfResult());
  hostIpc.handle('organizer:begin',async()=>{await organizerStore.begin();return shelfResult();});
  hostIpc.handle('organizer:stage',async(_event,ids)=>{await organizerStore.stage(ids);return shelfResult();});
  hostIpc.handle('organizer:finish',async()=>{await organizerStore.finish();return shelfResult();});
  function editedDecorationItem(id,patch) {
    const deco=spines.find(d=>d.decoration && d.id===id);if(!deco)throw new Error('装饰物已被取下');
    const item={...patch,span:patch.span??1,styleId:styleIdOf(deco),artwork:normalizeArtwork(patch.artwork),...((patch.backgroundSpines||deco.backgroundSpines)?{backgroundSpines:patch.backgroundSpines||deco.backgroundSpines}:{}),...(deco.spineImageData?{image:deco.spineImageData}: {})};
    return {deco,item};
  }
  hostIpc.handle('decoration:measurePreview',async(_event,draft,sourceId)=>{
    if(!draft||typeof draft!=='object'||(!sourceId&&!shelfScene.items.some(item=>item.id===draft.id)))throw Error('装饰物已变化，请重新编辑');
    const item=sourceId?editedDecorationItem(sourceId,draft).item:draft;
    const {parts,imageSize,display}=await measureDecorationEdit({...item,x:Math.max(0,Math.min(1408,item.x))});
    return {parts,imageSize,display};
  });
  hostIpc.handle('decoration:placeEdited',async(_event,id,patch)=>{
    const {deco,item}=editedDecorationItem(id,patch);
    return saveDecorationEdit(item,deco);
  });
  hostIpc.handle('decoration:reorder',async(_event,id,direction,expected)=>{
    const stack=decorationStack(layers,spines,shelfScene.items);
    const neighbor=adjacentDecoration(stack,id,direction);
    if(!neighbor||neighbor!==expected)throw Error('装饰物层级已变化，请重新选择');
    const from=stack.findIndex(entry=>entry.item.id===id),to=stack.findIndex(entry=>entry.item.id===neighbor);
    const [moving]=stack.splice(from,1);
    stack.splice(to,0,moving);
    stack.forEach(({item},i)=>{item.paintOrder=i;});
    await persistShelf();
    return shelfResult();
  });
  hostIpc.handle('scene:set', async (_event, value, placement) => {
    if(placement?.editId){
      const item=value?.items?.find(entry=>entry.id===placement.editId);
      if(!item||!shelfScene.items.some(entry=>entry.id===item.id))throw Error('装饰物已被取下');
      return saveDecorationEdit(item);
    }
    if(placement?.signature!==undefined) {
      const {itemId,layerId,x,offset,signature}=placement;
      if(typeof itemId!=='string')throw Error('装饰物已变化，请重新拖动');
      return commitShelfDrop({itemId,layerId,x,offset},signature);
    }
    if(placement?.placeId) {
      const added=value?.items?.find(item=>item.id===placement.placeId);
      if(!added||shelfScene.items.some(item=>item.id===added.id))throw Error('装饰物已变化，请重新放置');
      const scene=await measuredScene({...shelfScene,items:[...shelfScene.items,added]},undefined,{validate:false});
      const item=scene.items.at(-1);
      item.x=nearestSceneOrigin(layers,scene.items,item);
      if(item.x===undefined)throw Error('这些层没有足够的空位，请选择其他层或移动现有装饰物');
      validateSceneReservations(layers,scene.items);
      shelfScene=scene;
    } else shelfScene=await measuredScene(value);
    await reflowAll();
    await persistShelf();
    return shelfResult();
  });
  if (isSmokeRun) hostIpc.handle('scene:examples', async () => installSceneExamples());

  hostIpc.handle('books:reorder', async (_event, newOrder) => {
    if (Array.isArray(newOrder)) {
      const wanted = new Set(newOrder);
      const rest = spines.filter((d) => !wanted.has(d.path));
      const sorted = newOrder
        .map((p) => spines.find((d) => d.path === p))
        .filter(Boolean);
      for(const book of sorted)delete book.placement;
      spines = [...sorted, ...rest];
      await reflowAll(); // 顺序 → 重新流动落层
      await persistShelf(); // 总文件：存储拖动后的顺序
    }
    return shelfResult();
  });

  // --- 层（每层书架） ----------------------------------------------------
  // ＋「增加一层书架」：加到所有书架最下方，并自成一个新架组（提示文字不变）。
  hostIpc.handle('layers:create', async (_event, name, afterLayerId) => {
    await createLayer(name, afterLayerId);
    return shelfResult();
  });

  hostIpc.handle('layers:update', async (_event, id, patch) => {
    await updateLayer(id,patch);
    return shelfResult();
  });

  hostIpc.handle('layers:delete', async (_event, id) => removeLayer(id));

  hostIpc.handle('books:setSpineHeight', async (_event, id, height) => {
    const book = books.get(id);
    if (!book) return false;
    const h = Math.round(Number(height));
    if (h > 0 && Number.isFinite(h)) {
      book.descriptor.spineHeight = h;
      if(book.descriptor.decoration) {
        const {theme}=await themes.run(()=>themes.state());
        await measureSpineDecorations([book.descriptor],theme);
        await reflowAll();
      }
      await persistShelf(); // 总文件：存储书脊样式（高度）
    }
    return true;
  });

  // 只为当前一个书脊（含装饰物）更新渲染设置（要求5）：模式（图片/彩色）+
  // 颜色 + 书脊图片 + 高度 + 宽度换算页数 + 分卷。
  hostIpc.handle('spine:setStyle', async (_event, id, style) => {
    const st = style || {};
    const labelPatch = spineLabelPatch(st);
    const mode = st.mode === 'image' ? 'image' : 'color';
    const pages = Number(st.pages) > 0 ? Math.round(Number(st.pages)) : null;
    const height = Number(st.height) > 0 ? Math.round(Number(st.height)) : null;
    const hasVolumes = Object.prototype.hasOwnProperty.call(st, 'volumes');
    const target = spines.find(d => d.id === id);
    if (target) validateVolumeCount(hasVolumes ? st.volumes : target.volumes, realSpineWidth({ ...target, spinePages: pages }));
    const volumeSource=hasVolumes?st.volumes:target?.volumes;
    const volumes = hasVolumes||volumeSource?.startPages||Array.isArray(st.volumeImages) ? normalizeVolumes(volumeSource,pages||target?.spinePages||target?.pageCount) : undefined;
    const imageDescriptor={...target,spinePages:pages,volumes:volumes===undefined?volumeSource:volumes};
    // Validate the entire submitted image batch before staging even the main image.
    if(target&&!target.decoration) {
      if(mode==='image'&&st.imageDataUrl)validateBookImage(st.imageDataUrl);
      if(Array.isArray(st.volumeImages)) {
        if(st.volumeImages.length>(imageDescriptor.volumes?.enabled?imageDescriptor.volumes.items.length:0))throw new Error('分卷序号无效');
        for(let i=0;i<st.volumeImages.length;i++) {
          const incoming=st.volumeImages[i];
          if(incoming!=null)validateBookImage(incoming.dataUrl,i,imageDescriptor);
        }
      }
    }

    const deco = spines.find((d) => d.decoration && d.id === id);
    if (deco) {
      if (validSlot(st.styleId, true)) deco.styleId = st.styleId;
      deco.spineMode = mode;
      if (!validSlot(st.styleId, true)) deco.spineColor = st.color || null;
      deco.spinePages = pages;
      if (height) deco.spineHeight = height;
      if (mode === 'image' && st.imageDataUrl) deco.spineImageData = st.imageDataUrl;
      if (mode === 'color') deco.spineImageData = null;
      if (volumes !== undefined) deco.volumes = volumes;
      const {theme}=await themes.run(()=>themes.state());
      await measureSpineDecorations([deco],theme);
      await reflowAll(); // 改宽后按真实宽度重新流动
      await persistShelf();
      return shelfResult();
    }

    const book = books.get(id);
    if (!book) return shelfResult();
    Object.assign(book.descriptor, labelPatch);
    if (validSlot(st.styleId)) book.descriptor.styleId = st.styleId;
    if (['auto', 'manual'].includes(st.styleSelection)) book.descriptor.styleSelection = st.styleSelection;
    else if (validSlot(st.styleId)) book.descriptor.styleSelection = 'manual';
    book.descriptor.spineMode = mode;
    if (!validSlot(st.styleId)) book.descriptor.spineColor = st.color || null;
    book.descriptor.spinePages = pages;
    if (mode === 'image' && st.imageDataUrl) {
      const filename = await saveSpineImage(book, st.imageDataUrl, st.imageExt);
      book.descriptor.spineImageFile = filename;
      book.spineDataUrl = st.imageDataUrl;
    } else if (mode === 'color') {
      book.descriptor.spineImageFile = null;
      book.spineDataUrl = null;
    }
    if (height) book.descriptor.spineHeight = height;
    if (volumes !== undefined) {
      // 每卷自己的图片：随本次提交的 dataURL 落盘到 spine/<书脊名>-volN.<ext>
      // volumeImages 未提供 = 全部保持原样；某项为 null = 明确清掉这一卷的图片。
      if (volumes && volumes.enabled) {
        const imgs = Array.isArray(st.volumeImages) ? st.volumeImages : null;
        const nextItems = [];
        for (let i = 0; i < volumes.items.length; i += 1) {
          const it = volumes.items[i];
          const incoming = imgs ? imgs[i] : undefined;
          if (incoming && incoming.dataUrl) {
            const filename = await saveVolumeImage(book, incoming.dataUrl, incoming.ext, i, imageDescriptor);
            nextItems.push({ ...it, imageFile: filename });
          } else if (imgs && incoming === null) {
            nextItems.push({ ...it, imageFile: null }); // 明确清掉这一卷的图片
          } else {
            nextItems.push(it);
          }
        }
        volumes.items = nextItems;
      }
      book.descriptor.volumes = volumes;
    }
    await reflowAll(); // 改宽后按真实宽度重新流动
    await persistShelf();
    await resolveBookSpines([book]); // Only this book's image references changed.
    return shelfResult();
  });

  hostIpc.handle('spine:setPlaceholderStyle', async (_event, target, style) => {
    if(!target||!['scene','decoration'].includes(target.kind)||typeof target.ownerId!=='string'||!validPlaceholderKey(target.key))throw new Error('假书脊位置无效');
    const owner=target.kind==='scene'?shelfScene.items.find(item=>item.id===target.ownerId):spines.find(item=>item.id===target.ownerId&&item.decoration);
    if(!owner)throw new Error('所属装饰物已被取下');
    const st=style||{},old=owner.backgroundSpines?.[target.key]||{};
    const next={...old,...spineLabelPatch(st),styleId:st.styleId,styleSelection:st.styleSelection,
      spineMode:st.mode==='image'?'image':'color',spineColor:st.color||null,
      spinePages:st.pages==null?null:Number(st.pages),spineHeight:Number(st.height)};
    if(typeof st.useDefaultTitle==='boolean')next.useDefaultTitle=st.useDefaultTitle;
    if(st.useDefaultTitle===true)delete next.spineText;
    if(st.mode==='image'&&st.imageDataUrl){validateBookImage(st.imageDataUrl);next.spineDataUrl=st.imageDataUrl;}
    else if(st.mode!=='image')next.spineDataUrl=null;
    if(Object.hasOwn(st,'volumes'))next.volumes=normalizeVolumes(st.volumes,st.pages);
    const width=realSpineWidth(next);
    validateVolumeCount(next.volumes,width);
    if(Array.isArray(st.volumeImages)) {
      if(st.volumeImages.length>(next.volumes?.enabled?next.volumes.items.length:0))throw new Error('分卷序号无效');
      next.volumeDataUrls=st.volumeImages.map((incoming,i)=>{
        if(incoming==null)return null;
        validateBookImage(incoming.dataUrl,i,{...next,volumes:next.volumes});return incoming.dataUrl;
      });
    }
    const normalized=normalizePlaceholderSpines({...owner.backgroundSpines,[target.key]:next});
    const {theme}=await themeStore.run(()=>themeStore.currentState());
    const resource=(owner.styleId?.startsWith('X')?theme.crossLayer:theme.decorations)[owner.styleId||styleIdOf(owner)]||{};
    const widthOfOwner=target.kind==='scene'?owner.width:realSpineWidth(owner),count=owner.backgroundCount??resource.backgroundCount??Math.max(1,Math.round(widthOfOwner/43));
    const [layer,index]=target.key.split(':').map(Number);
    if(resource.enabled===false||index>=count||!decorationBackgroundLayers({...resource,coreLayers:owner.coreLayers,noOccupation:owner.noOccupation,...(owner.backgroundLayers?{backgroundLayers:owner.backgroundLayers}:{})},owner.span||1).includes(layer))throw new Error('此假书脊已不在当前装饰物中');
    backgroundSpineWidths(widthOfOwner,count,normalized,layer,{strict:true});
    owner.backgroundSpines=normalized;
    if(old.spinePages!==next.spinePages||old.spineHeight!==next.spineHeight) {
      if(target.kind==='scene')shelfScene=await measuredScene(shelfScene,theme);
      else await measureSpineDecorations([owner],theme);
      await reflowAll();
    }
    await persistShelf();return shelfResult();
  });

  // 添加装饰物（要求2i2）。
  hostIpc.handle('decorations:create', async (_event, layerId, style) =>
    createDecoration(layerId, style),
  );

  // 删除书脊（框选菜单里的「取下书架」可一次删多个）。
  hostIpc.handle('spines:remove', async (_event, ids) => {
    const doomed = new Set(Array.isArray(ids) ? ids : [ids]);
    // 黑名单：拖到书架外 / 右键「取下书架（N 个）」/ Delete 都算「用户点名取下」（要求3）。
    // 装饰物的 id 不是文件路径，owningFolder 会返回 null，自然跳过。
    markIgnored([...doomed].filter((p) => !!owningFolder(p)));
    spines = spines.filter((d) => !doomed.has(d.path));
    for (const p of doomed) books.delete(p);
    await reflowAll(); // 取下之后组内重新流动
    await persistShelf();
    await persistLibrary(); // 文件1：黑名单
    return shelfResult();
  });

  // 把若干书脊移动到「某一层所在的架组」（书脊只属于架组，具体层由流动决定）。
  hostIpc.handle('spines:move', async (_event, ids, layerId, placement) => organizerStore.run(async()=>{
    if(placement?.x!==undefined) {
      if(!Array.isArray(ids)||!ids.length)throw Error('书脊已变化，请重新拖动');
      return commitShelfDrop({ids,layerId,x:placement.x,offset:placement.offset},placement.signature);
    }
    const layer = findLayer(layerId);
    if (!layer) return shelfResult();
    const group = groupKeyOf(layer);
    const moved = new Set(Array.isArray(ids) ? ids : [ids]);
    if (placement) {
      const held=spines.filter(book=>isOrganizing(book)&&!moved.has(book.path));
      const pending=new Set(held);
      spines = [...orderSpinesForMove(layers, spines.filter(book=>!pending.has(book)), [...moved], layerId, placement),...held];
    }
    for (const d of spines) {
      if (moved.has(d.path)) {d.group = group;delete d.organizerOrder;delete d.placement;}
    }
    await reflowAll();
    await persistShelf();
    return shelfResult();
  }));

  // 读取 spine 文件夹中的内容（例如调试用）。
  hostIpc.handle('spine:list', async () => {
    try {
      return await readdir(spineRoot());
    } catch {
      return [];
    }
  });

  // 「制作书脊」：在我们进程里打开内置的书脊生成器窗口，并把这本书记为收件目标
  hostIpc.handle('spine-maker:open', async (_event, bookId) => {
    try {
      return await openSpineMakerWindow(bookId);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  // 「制作书脊」：内置的书脊生成器在不在（不创建窗口）
  hostIpc.handle('spine-maker:probe', async () => probeSpineMaker());

  // 自检用：直接走一遍「收件箱里有图 → 设为书脊」的流程
  if(!app.isPackaged)hostIpc.handle('spine-maker:consume', async (_event, bookId) => {
    await consumeSpineInbox();
    return { ok: true };
  });

  // 取下书架：渲染层弹出勾选窗，这里只负责执行。
  hostIpc.handle('shelf:removeItems', async (_event, payload) => removeItems(payload));
  hostIpc.handle('library:lists',()=>libraryLists(shelfResult(),ignored,unsubscribed));
  let listTail=Promise.resolve();
  hostIpc.handle('library:applyLists',(_event,payload)=>{
    const task=listTail.then(async()=>{
      const current=libraryLists(shelfResult(),ignored,unsubscribed);
      if(payload?.revision!==current.revision)throw new Error('文件列表已变化，请关闭后重新打开再应用');
      const changes=listChanges(payload,current);
      if(changes.files.length||changes.folders.length)await removeItems(changes);
      for(const {folder,subscribed} of changes.subscriptions){
        if(!folders.includes(folder))continue;
        unsubscribed=unsubscribed.filter(path=>path!==folder);
        if(!subscribed)unsubscribed.push(folder);
      }
      if(changes.unblock.length){
        const released=new Set(changes.unblock);
        for(const folder of Object.keys(ignored)){
          ignored[folder]=ignored[folder].filter(path=>!released.has(path));
          if(!ignored[folder].length)delete ignored[folder];
        }
      }
      if(changes.unblock.length||changes.subscriptions.length)await persistLibrary();
      pendingNewFiles=pendingNewFiles.filter(group=>folders.includes(group.folder)&&!unsubscribed.includes(group.folder));
      return shelfResult();
    });
    listTail=task.catch(()=>{});return task;
  });

  hostIpc.handle('settings:get', async () => loadSettings());
  hostIpc.handle('settings:set', async (_event, settings) => {
    await saveSettings(settings || {});
    return true;
  });

  // --- 封面（Lite：只给页数与封面图，不再下发正文）------------------------
  hostIpc.handle('book:chooseMarkdownCover',async(_event,id)=>{
    if(books.get(id)?.type!=='md')throw new Error('只有 Markdown 图书支持选择封面');
    const result=await dialog.showOpenDialog(mainWindow,{title:'选择 Markdown 封面图片',properties:['openFile'],filters:[{name:'封面图片',extensions:['png','jpg','jpeg','gif','webp','bmp','svg']}]});
    if(result.canceled||!result.filePaths.length)return null;
    const dataUrl=await parseProcesses.run({kind:'markdown-cover',file:result.filePaths[0]});
    return libraryTransactions.run(async()=>{
      const book=books.get(id);if(book?.type!=='md')throw new Error('图书已移出书架');
      const match=/^data:(image\/[\w+.-]+);base64,(.+)$/.exec(dataUrl),extensions={'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/bmp':'.bmp','image/svg+xml':'.svg'};
      if(!match||!extensions[match[1]])throw new Error('封面图片格式无效');
      const file=spineImageStem(book)+'-cover'+extensions[match[1]];
      await writeAtomic(join(spineRoot(),file),Buffer.from(match[2],'base64'));
      book.descriptor.mdCoverFile=file;book.descriptor.hasCover=true;
      if(book.text)book.text.coverDataUrl=dataUrl;
      await persistShelf();return {coverDataUrl:dataUrl};
    });
  });
  hostIpc.handle('book:cover', async (_event, id) => {
    const book = books.get(id);
    if (!book) return null;
    try {
      if (book.type === 'pdf') {
        // PDF 封面由渲染层用 pdf.js 画第 1 页（见 renderer/pdf/entry.js）。
        return {
          id,
          type: 'pdf',
          pageCount: book.meta?.pageCount || 0,
          coverDataUrl: null,
        };
      }
      // Lazily parse text books on first cover open (restored books carry only
      // the persisted page count until then). TXT/MOBI/MD/EPUB share the shape;
      // 正文 flows 只为阅读服务，这里只留页数与封面图。
      if (!book.text) {
        const parsed = await loadTextBook(book.path, book.type);
        book.text = { pageCount: parsed.pageCount, coverDataUrl: parsed.coverDataUrl };
      }
      // Self-heal the shelf descriptor from the freshly parsed file: older
      // persisted shelves may have stored a 0 page count for text books, and
      // the spine width is derived from it.
      if (
        book.descriptor &&
        (book.descriptor.pageCount !== book.text.pageCount ||
          book.descriptor.hasCover !== !!book.text.coverDataUrl)
      ) {
        book.descriptor.pageCount = book.text.pageCount;
        book.descriptor.hasCover = !!book.text.coverDataUrl;
        book.meta.pageCount = book.text.pageCount;
        await persistShelf();
      }
      return {
        id,
        type: book.type,
        pageCount: book.text.pageCount,
        coverDataUrl: book.text.coverDataUrl,
      };
    } catch (err) {
      return {
        id,
        type: book.type,
        pageCount: book.meta?.pageCount || book.descriptor?.pageCount || 0,
        coverDataUrl: null,
        error: String(err?.message || err),
      };
    }
  });

  hostIpc.handle('pdf:getFile', async (_event, id) => {
    const book = books.get(id);
    if (!book || book.type !== 'pdf') return null;
    try {
      return await readFile(book.path);
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  });
  hostIpc.handle('pdf:renderCover',async(event,id)=>{
    const book=books.get(id);if(!book||book.type!=='pdf')return null;
    try{return await renderPdfCover(book.path,BrowserWindow.fromWebContents(event.sender));}
    catch(error){
      if(error.code!=='PARSE_CANCELLED')parsingNotice(`《${basename(book.path)}》封面解析失败：${error.message}`);
      return {error:error.message};
    }
  });

  // 单击封面 = 在资源管理器里双击这个文件：交给系统默认应用打开。
  hostIpc.handle('book:openExternal', async (_event, target) => {
    const file = typeof target === 'string' ? target : '';
    if (!file) return { ok: false, error: '缺少文件路径' };
    // 只允许打开书架上真实存在的书，避免渲染层被诱导去开任意路径。
    const known = books.has(file) || spines.some((d) => d.path === file);
    if (!known) return { ok: false, error: '这个文件不在书架上' };
    try {
      const message = await shell.openPath(file);
      if (message) return { ok: false, error: message };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------




if(isThemeMakerCli){
  (async()=>{
    let exitCode=0;
    try{
      const {runThemeMakerCommand}=await import('./theme-maker-cli.mjs');
      const result=await runThemeMakerCommand(process.argv.slice(themeMakerArg+1),{source:themeMakerSource(),command:themeMakerCommand()});
      await flushFileWrites();
      await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(result)+'\n',error=>error?reject(error):resolve()));
    }catch(error){
      exitCode=1;
      await new Promise(resolve=>process.stderr.write('THEME_MAKER_ERROR: '+error.message+'\n',resolve));
    }
    finally{
      await rm(themeMakerCliRoot,{recursive:true,force:true,maxRetries:3,retryDelay:50}).catch(()=>{});
      app.exit(exitCode);
    }
  })();
} else if(isSmokeRun){
  const {createSmokeHarness}=await import('../scripts/smoke-harness.mjs');
  createSmokeHarness({
get __dirname(){return __dirname;},
get addFiles(){return addFiles;},
get addPickedNewFiles(){return addPickedNewFiles;},
get app(){return app;},
get basename(){return basename;},
get books(){return books;},set books(value){books=value;},
get bookStem(){return bookStem;},
get cancelEdgeHidden(){return cancelEdgeHidden;},
get consumeSpineInbox(){return consumeSpineInbox;},
get copyFile(){return copyFile;},
get createWindow(){return createWindow;},
get dirname(){return dirname;},
get edgeBarRect(){return edgeBarRect;},
get edgeBarWindow(){return edgeBarWindow;},set edgeBarWindow(value){edgeBarWindow=value;},
get edgeFrameCache(){return edgeFrameCache;},set edgeFrameCache(value){edgeFrameCache=value;},
get edgeLayout(){return edgeLayout;},
get edgePeeking(){return edgePeeking;},set edgePeeking(value){edgePeeking=value;},
get edgePeekLayout(){return edgePeekLayout;},set edgePeekLayout(value){edgePeekLayout=value;},
get edgeState(){return edgeState;},
get edgeTick(){return edgeTick;},
get edgeVisual(){return edgeVisual;},set edgeVisual(value){edgeVisual=value;},
get edgeVisualBusy(){return edgeVisualBusy;},set edgeVisualBusy(value){edgeVisualBusy=value;},
get edgeWatchTimer(){return edgeWatchTimer;},set edgeWatchTimer(value){edgeWatchTimer=value;},
get ensureSpineDir(){return ensureSpineDir;},
get findLayer(){return findLayer;},
get folders(){return folders;},set folders(value){folders=value;},
get groupKeyOf(){return groupKeyOf;},
get hideWindowToEdge(){return hideWindowToEdge;},
get ignoredSet(){return ignoredSet;},
get initStore(){return initStore;},
get isOrganizing(){return isOrganizing;},
get join(){return join;},
get layers(){return layers;},set layers(value){layers=value;},
get layersOfGroup(){return layersOfGroup;},
get mainWindow(){return mainWindow;},set mainWindow(value){mainWindow=value;},
get mainWindowLoad(){return mainWindowLoad;},set mainWindowLoad(value){mainWindowLoad=value;},
get migrateSpineImages(){return migrateSpineImages;},
get mkdir(){return mkdir;},
get openSpineMakerWindow(){return openSpineMakerWindow;},
get parseProcesses(){return parseProcesses;},
get probeSpineMaker(){return probeSpineMaker;},
get readdir(){return readdir;},
get READER_FILES(){return READER_FILES;},
get readFile(){return readFile;},
get registerEdgeIpc(){return registerEdgeIpc;},
get registerIpc(){return registerIpc;},
get registerPdfProtocol(){return registerPdfProtocol;},
get relative(){return relative;},
get removeItems(){return removeItems;},
get resolveBookSpines(){return resolveBookSpines;},
get restoreShelf(){return restoreShelf;},
get revealWindow(){return revealWindow;},
get rm(){return rm;},
get saveSettings(){return saveSettings;},
get saveSpineImage(){return saveSpineImage;},
get saveVolumeImage(){return saveVolumeImage;},
get scanFolder(){return scanFolder;},
get shelfResult(){return shelfResult;},
get shelfScene(){return shelfScene;},set shelfScene(value){shelfScene=value;},
get smokeRoot(){return smokeRoot;},
get SPINE_METRICS(){return SPINE_METRICS;},
get spineInboxDir(){return spineInboxDir;},
get spineMaker(){return spineMaker;},
get spineRoot(){return spineRoot;},
get spines(){return spines;},set spines(value){spines=value;},
get spinesOfLayer(){return spinesOfLayer;},
get stopEdgeWatch(){return stopEdgeWatch;},
get syncAllFolders(){return syncAllFolders;},
get themeStore(){return themeStore;},set themeStore(value){themeStore=value;},
get toggleWindowFromTray(){return toggleWindowFromTray;},
get UNFINISHED_SHELF_NAME(){return UNFINISHED_SHELF_NAME;},
get usedWidth(){return usedWidth;},
get writeFile(){return writeFile;}
}).start(process.argv.includes('--smoke-ui'));
}else {
  app.whenReady().then(async () => {
    initStore(app.getPath('userData'));
    await ensureLibraryRecovered(app.getPath('userData'));
    // Finish before resolving images: missing legacy files must not cause
    // saved image-mode or volume settings to fall back to plain colors.
    const migration=await migrateSpineImages(join(__dirname,'..','spine'),spineRoot());
    if(migration.conflicts.length)console.warn('[spine] 保留用户数据目录内的同名图片；旧图片仍在项目 spine 目录备份：',migration.conflicts);
    registerPdfProtocol();
    registerIpc();
    registerEdgeIpc();
    // 启动流程：先按文件1读取文件夹、按文件2读取书脊，再创建窗口；随后
    // 后台按文件1扫描文件夹，增删文件2里的书脊（新增/移除），再按文件2渲染。
    await optionalReader.ready;
    await restoreShelf();
    createWindow();
    // 边缘自动隐藏（要求5）：托盘兜底 + 光标轮询（弹出条悬停 / 靠近窗口边）
    createTray();
    startEdgeWatch();
    // After the window loads, re-scan folders in the background and reconcile
    // files that were added to or removed from them since the last run.
    mainWindow.webContents.once('did-finish-load', async () => {
      startSpineInboxWatch();
      try {
        const synced = await syncAllFolders();
        // 顺手补上老数据里缺失的页数（书脊宽度按页数换算），再统一下发一次
        // （带上 pendingNew，渲染层会弹窗让用户勾选新文件）。
        await backfillPageCounts();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('books:updated', publishShelf(mainWindow.webContents,{
            ...shelfResult(),
            pendingNew: pendingNewFiles,
            warnings: synced.warnings,
          }));
        }
      } catch (err) {
        console.error('[sync]', err?.message || err);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ui:toast', `书架同步未完成：${err.message}`);
        }
      }
    });
    app.on('activate', () => {
      libraryInstance?.requestActivation();
    });
  }).catch((err) => {
    console.error('[startup]', err);
    dialog.showErrorBox('无法载入书架', `${err.message}\n为保留现有数据，本次启动已停止。`);
    app.quit();
  });
}

let writesFlushed = false;
app.on('before-quit', (event) => {
  if (!writesFlushed) {
    event.preventDefault();
    for(const operation of importOperations.values())operation.controller.abort();
    const imports=[...importOperations.values()].map(operation=>operation.done);
    parseProcesses.close().then(()=>Promise.allSettled(imports)).then(()=>libraryTransactions.tail).then(()=>optionalReader?.shutdown()).then(()=>organizerStore.finish()).catch(error=>console.error('[organizer]',error)).then(()=>themeStore?.tail).then(() => flushFileWrites()).finally(() => {
      writesFlushed = true;
      app.quit();
    });
  }
  stopEdgeWatch();
  clearTimeout(edgeHideTimer);
  edgeVisualGeneration++;edgeVisual?.close();
  destroyEdgeBar();
  destroyTray();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
