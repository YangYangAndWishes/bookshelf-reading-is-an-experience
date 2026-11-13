// Not distributed. The host enables this facade only in a development checkout.
export function installDevelopmentBridge(env){
  // Development/test controls. This module is excluded from production files.
  window.__bookshelfDev = {
    startupReady:env.startupReady,
    themeEditor:env.themeEditor,
    openLayerZoom:env.openLayerZoom,
    getScene: () => structuredClone(env.shelfScene),
    getTheme: () => ({ theme: structuredClone(env.activeTheme), preferences: { ...env.themePreferences } }),
    // 扫描一个文件夹放入书架（主进程按「文件所在目录」自动分成多个架组）
    scanPath: async (folder) => {
      env.showLoading('正在扫描文件夹并放入书架…');
      try {
        env.applyShelf(await env.api.scan(folder));
      } catch (err) {
        console.error(err);
      } finally {
        env.hideLoading();
      }
    },
    // 自检用：当前下发的宽度度量（真实宽度规则）
    metrics: () => ({ ...env.spineMetrics }),
    // 自检用：每层用掉多少真实宽度 / 一层容量（与缩放档无关）
    layerUsage: () => {
      const capacity = env.spineMetrics.shelfWidth;
      return env.layers.map((l) => {
        const list = env.books.filter((b) => b.layer === l.id);
        let used = 0;
        for (const b of list) used += env.spineBaseWidth(b) + (used > 0 ? env.spineMetrics.gap : 0);
        return { id: l.id, group: l.group, name: l.name, count: list.length, base: Math.round(used), capacity };
      });
    },
    addLayer:env.addLayer,
    renameLayer:env.renameLayer,
    getLayers: () => env.layers.map((l) => ({ ...l })),
    setLayerName: async (id, name) => env.applyShelf(await env.api.updateLayer(id, { name })),
    removeItems: async (payload) => env.applyShelf(await env.api.removeItems(payload)),
    // 自检用：重新检查文件夹（返回值带 pendingNew，可直接喂给 applyShelf 触发弹窗）
    syncFolders: () => env.api.syncFolders(),
    applyShelf:env.applyShelf,
    confirmNewFiles:env.confirmNewFiles,
    cancelNewFiles:env.cancelNewFiles,
    toggleNewFilesChecks:env.toggleNewFilesChecks,
    openHideSide:env.openHideSide,
    closeHideSide:env.closeHideSide,
    hideToSide:env.hideToSide,
    // 重新从主进程拉一次状态并重渲染（自检用）
    refreshShelf: async () => env.applyShelf(await env.api.restore()),
    openCover:env.openCover,
    closeCover:env.closeCover,
    openBookWithSystemApp:env.openBookWithSystemApp,
    generateCoverImage:env.generateCoverImage,
    openSettings:env.openSettings,
    openShelfStyleSettings:env.openShelfStyleSettings,
    setZoomIndex:env.setZoomIndex,
    setShelfScale:env.setShelfScale,
    setSpineStyle: async (id, style) => {
      if (typeof id === 'object' && !style) {
        // legacy signature: setSpineStyle(style) — no-op; spine is per-book now
        return;
      }
      const st = style || {};
      const mode = st.mode === 'image' ? 'image' : 'color';
      if (mode === 'image' && !st.image) return;
      const result = await env.api.setSpineStyle(id, {
        mode,
        imageDataUrl: mode === 'image' ? st.image : null,
        imageExt: st.imageExt || '.png',
        height: st.height,
        color: st.color || null,
        pages: st.pages,
      });
      if (result && result.books) env.applyShelf(result);
    },
    getState: () => ({
      bookCount: env.books.length,
      currentBookId: env.currentBook ? env.currentBook.id : null,
      currentBookType: env.currentBook ? env.currentBook.type : null,
      coverOpen: !env.els.coverOverlay.classList.contains('hidden'),
    }),
    getBooks: () => env.books.map((b) => ({ ...b })),
  };
}
