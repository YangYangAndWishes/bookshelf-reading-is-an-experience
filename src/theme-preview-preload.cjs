const {contextBridge,ipcRenderer}=require('electron');
const snapshot=ipcRenderer.invoke('themes:previewState');
let localSettings;
const api={
  development:ipcRenderer.sendSync('themes:previewDevelopment')===true,
  isThemePreview:true,
  startupReady:()=>ipcRenderer.invoke('themes:previewReady'),
  themeState:async()=> (await snapshot).state,
  themeView:async()=> (await snapshot).state.theme,
  restore:async()=> (await snapshot).shelf,
  getSettings:async()=>localSettings||(await snapshot).settings,
  setSettings:async value=>{localSettings=value;return value;},
  getNewFiles:async()=>[],
  onBooksUpdated:()=>{},onToast:()=>{},onSpineUploaded:()=>{},
  closeThemePreview:()=>ipcRenderer.invoke('themes:previewClose'),
};
// No library, preference, file-opening or theme-writing IPC is exposed here.
for(const name of ['themeSave','themePreferences','themeShelfView','libraryLists','applyLibraryLists','themeDelete','themeExport','themeImport','openThemePreview','selectFolder','selectFiles','scan','addFiles','addNewFiles','syncFolders','placeEditedDecoration','setScene','installSceneExamples','reorder','setSpineHeight','setSpineStyle','removeItems','removeSpines','moveSpines','createDecoration','createLayer','updateLayer','deleteLayer','openSpineMaker','probeSpineMaker','consumeSpineInbox','getCover','getPdfFile','openExternalFile','hideToSide']) {
  api[name]=async()=>{throw new Error('预览仅用于查看主题效果，请返回主题界面编辑');};
}
contextBridge.exposeInMainWorld('bookshelf',api);
