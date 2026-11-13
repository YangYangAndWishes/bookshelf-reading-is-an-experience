// Each renderer receives only the handlers registered for its window and page.
export function isWindowFrame(event, window, pageURL) {
  if (!window || window.isDestroyed() || event.sender !== window.webContents) return false;
  const contents = window.webContents;
  if (contents.isDestroyed() || !event.senderFrame || event.senderFrame !== contents.mainFrame) return false;
  try {
    const actual = new URL(event.senderFrame.url);
    actual.hash = '';
    return actual.href === pageURL;
  } catch { return false; }
}

export function windowIpc(ipcMain, owner, pageURL) {
  const requireSender = event => {
    if (!isWindowFrame(event, owner(), pageURL)) throw new Error('此窗口无权调用该接口');
  };
  return {
    handle(channel, handler) {
      ipcMain.handle(channel, (event, ...args) => {
        requireSender(event);
        return handler(event, ...args);
      });
    },
    on(channel, handler) {
      ipcMain.on(channel, (event, ...args) => {
        if (isWindowFrame(event, owner(), pageURL)) handler(event, ...args);
      });
    },
  };
}
