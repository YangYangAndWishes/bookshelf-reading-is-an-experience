const { contextBridge, ipcRenderer } = require('electron');
const development=typeof ipcRenderer.sendSync==='function' && ipcRenderer.sendSync('app:development-mode')===true;
let shelfSnapshot,shelfRevision=0;
async function unpackShelf(value){
  const wire=value?.shelfWire;if(!wire)return value;
  if(wire.revision<=shelfRevision)return {...value,...shelfSnapshot,shelfWire:undefined};
  const {shelfWire,...metadata}=value;
  if(!wire.full&&(!shelfSnapshot||wire.base!==shelfRevision))return {...metadata,...await unpackShelf(await ipcRenderer.invoke('books:restore'))};
  if(wire.full)shelfSnapshot={folders:metadata.folders,layers:metadata.layers,scene:metadata.scene,metrics:metadata.metrics,books:metadata.books};
  else {
    const map=new Map(shelfSnapshot.books.map(book=>[book.id,book]));
    for(const id of wire.removed)map.delete(id);
    for(const book of wire.changed)map.set(book.id,book);
    const books=(wire.order||[...map.keys()]).map(id=>map.get(id));
    shelfSnapshot={...shelfSnapshot,...Object.fromEntries(['folders','layers','scene','metrics'].filter(key=>Object.hasOwn(metadata,key)).map(key=>[key,metadata[key]])),books};
  }
  shelfRevision=wire.revision;return {...metadata,...shelfSnapshot};
}
const invoke=(channel,...args)=>ipcRenderer.invoke(channel,...args).then(unpackShelf);
const readerCall=async(channel,...args)=>{const result=await ipcRenderer.invoke(channel,...args);if(result.error)throw new Error(result.error);return result.value;};

contextBridge.exposeInMainWorld('bookshelf', {
  development,
  startupReady:()=>invoke('app:startup-ready'),
  exportThemeMaker:()=>invoke('theme-maker:export'),
  readerState:()=>invoke('reader:state'),
  enableReader:value=>readerCall('reader:enable',value),
  openReader:(id,fraction)=>readerCall('reader:open',id,fraction),
  cancelReaderOpening:()=>readerCall('reader:cancelOpening'),
  onReaderChanged:callback=>ipcRenderer.on('reader:changed',(_event,state)=>callback(state)),
  themeState: mode => invoke('themes:state',mode),
  themeView: (id) => invoke('themes:view', id),
  themeInspect: (id) => invoke('themes:inspect', id),
  chooseMarkdownCover: (id) => invoke('book:chooseMarkdownCover', id),
  openThemePreview: (draft) => invoke('themes:preview', draft),
  themeSave: (theme, create = false, layout) => invoke('themes:save', theme, create, layout),
  themeApply: (theme, layout) => invoke('themes:apply', theme, layout),
  themeForeground: (foreground, id, show) => invoke('themes:foreground', foreground, id, show),
  themePreferences: (patch) => invoke('themes:preferences', patch),
  themeShelfView:(patch,id)=>invoke('themes:shelfView',patch,id),
  libraryLists:()=>invoke('library:lists'),
  applyLibraryLists:payload=>invoke('library:applyLists',payload),
  themeDelete: (id) => invoke('themes:delete', id),
  themeRestore: (id) => invoke('themes:restore', id),
  themeExport: (id) => invoke('themes:export', id),
  themeImport: () => invoke('themes:import'),
  selectFolder: () => invoke('dialog:selectFolder'),
  selectFiles: () => invoke('dialog:selectFiles'),
  // 放入书架：选一个文件夹（主进程按「文件所在目录」自动分成多个架组）
  scan: (folderPath, operationId) => invoke('books:scan', folderPath, operationId),
  addFiles: (paths, layerId, operationId) => invoke('books:addFiles', paths, layerId, operationId),
  cancelParsing: operationId => invoke('books:cancelParsing', operationId),
  // 启动时发现的新文件：勾选结果回传（add 加入书架 / ignore 记入黑名单）
  addNewFiles: (payload, operationId) => invoke('books:addNew', payload, operationId),
  getNewFiles: () => invoke('books:pendingNew'),
  // 重新检查已放入书架的文件夹（启动时自动跑一次；也会把新文件放进 pendingNew）
  syncFolders: () => invoke('books:sync'),
  restore: () => invoke('books:restore'),
  placeEditedDecoration: (id,patch) => invoke('decoration:placeEdited',id,patch),
  reorderDecoration: (id,direction,neighbor) => invoke('decoration:reorder',id,direction,neighbor),
  measureDecorationPreview: (item,sourceId) => invoke('decoration:measurePreview',item,sourceId),
  setScene: (scene, drop) => invoke('scene:set', scene, drop),
  ...(development?{installSceneExamples: () => invoke('scene:examples')}:{}),
  reorder: (order) => invoke('books:reorder', order),
  setSpineHeight: (id, height) => invoke('books:setSpineHeight', id, height),
  setSpineStyle: (id, style) => invoke('spine:setStyle', id, style),
  setPlaceholderStyle: (target, style) => invoke('spine:setPlaceholderStyle', target, style),
  removeItems: (payload) => invoke('shelf:removeItems', payload),
  removeSpines: (ids) => invoke('spines:remove', ids),
  moveSpines: (ids, layerId, placement) => invoke('spines:move', ids, layerId, placement),
  organizeSpines: ids=>invoke('organizer:stage',ids),
  beginOrganizing: ()=>invoke('organizer:begin'),
  finishOrganizing: ()=>invoke('organizer:finish'),
  createDecoration: (layerId, style) => invoke('decorations:create', layerId, style),
  createLayer: (name, afterLayerId) => invoke('layers:create', name, afterLayerId),
  updateLayer: (id, patch) => invoke('layers:update', id, patch),
  deleteLayer: (id) => invoke('layers:delete', id),
  getSettings: () => invoke('settings:get'),
  setSettings: (settings) => invoke('settings:set', settings),
  onBooksUpdated: (callback) =>
    ipcRenderer.on('books:updated', (_event, data) => {unpackShelf(data).then(callback).catch(error=>console.error('Shelf update failed',error));}),
  onToast: (callback) => ipcRenderer.on('ui:toast', (_event, text) => callback(text)),
  // 「制作书脊」：在我们进程里打开内置的书脊生成器；它上传后主进程推 spine-maker:uploaded
  openSpineMaker: (bookId) => invoke('spine-maker:open', bookId),
  probeSpineMaker: () => invoke('spine-maker:probe'),
  ...(development?{consumeSpineInbox: (bookId) => invoke('spine-maker:consume', bookId)}:{}),
  onSpineUploaded: (callback) =>
    ipcRenderer.on('spine-maker:uploaded', (_event, info) => callback(info)),
  // 封面用：取这本书的页数 + 封面图（不再下发正文）
  getCover: (id) => invoke('book:cover', id),
  getPdfFile: (id) => invoke('pdf:getFile', id),
  renderPdfCover: id => invoke('pdf:renderCover', id),
  // 单击封面 = 在资源管理器里双击文件：用系统默认应用打开
  openExternalFile: (path) => invoke('book:openExternal', path),
  // 顶栏「⬒ 隐藏到侧边」：把窗口收起到指定的一条屏幕边
  hideToSide: (side) => ipcRenderer.send('edge:hide', side),
  edgeState: () => invoke('edge:state'),
  restoreEdgeHidden: () => ipcRenderer.send('edge:restore'),
  cancelEdgeHidden: () => ipcRenderer.send('edge:cancel'),
  onEdgeStateChanged: callback => ipcRenderer.on('edge:changed', (_event,state) => callback(state)),
});
