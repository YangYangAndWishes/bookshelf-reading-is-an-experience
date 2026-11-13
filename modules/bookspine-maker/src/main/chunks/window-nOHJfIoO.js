"use strict";
const electron = require("electron");
const path = require("node:path");
const node_fs = require("node:fs");
const node_crypto = require("node:crypto");
const node_module = require("node:module");
const { pathToFileURL } = require("node:url");
const { createEditorSecurity, parseImageDataURL, imageMime } = require("../ipc-security.cjs");
const security = createEditorSecurity(electron);
let shelfIntegration = null;
exports.setShelfIntegration = value => { shelfIntegration = value; };
const IMAGE_EXTS = [
  "jpg",
  "jpeg",
  "jfif",
  "png",
  "webp",
  "gif",
  "bmp",
  "avif",
  "ico"
];
const IMAGE_EXT_SET = new Set(IMAGE_EXTS);
function isImageFile(p) {
  const ext = path.extname(p).slice(1).toLowerCase();
  return IMAGE_EXT_SET.has(ext);
}
function idForPath(p) {
  return node_crypto.createHash("sha1").update(p.toLowerCase()).digest("hex").slice(0, 16);
}
const {decodeEntryImage}=require('../image-decoder.cjs');
async function buildEntry(p, session) {
  let stat;
  let data;
  try {
    data = await security.readImage(session, p);
    stat = data.stat;
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const ext = path.extname(p).slice(1).toLowerCase();
  const {size,thumb}=await decodeEntryImage(data,ext,session.win);
  security.live(session);
  if(!size.width||!size.height)session.win.webContents.send('bsm:parse-error',`图片解析失败：${path.basename(p)}`);
  return {
    id: idForPath(p),
    path: p,
    name: path.basename(p),
    ext,
    size: stat.size,
    mtime: stat.mtimeMs,
    width: size.width,
    height: size.height,
    thumb,
    missing: false
  };
}
async function buildEntries(paths, session) {
  const entries = [];
  const failed = [];
  const seen = /* @__PURE__ */ new Set();
  for (const p of paths) {
    if (!isImageFile(p)) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const e = await buildEntry(p, session);
    if (e && e.width > 0) entries.push(e);
    else failed.push(p);
  }
  return { entries, failed };
}
async function expandPaths(inputs, recursive) {
  const out = [];
  async function walk(dir, depth) {
    let items;
    try {
      items = await node_fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (it.isDirectory()) {
        if (recursive && depth < 8) await walk(full, depth + 1);
      } else if (isImageFile(full)) {
        out.push(full);
      }
    }
  }
  for (const p of inputs) {
    try {
      const st = await node_fs.promises.stat(p);
      if (st.isDirectory()) await walk(p, 0);
      else if (isImageFile(p)) out.push(p);
    } catch {
    }
  }
  return out;
}
async function readAsDataUrl(p, session) {
  const { buffer, mime } = await security.readImage(session, p);
  return `data:${mime};base64,${buffer.toString("base64")}`;
}
function parseDataUrl(dataUrl) {
  return parseImageDataURL(dataUrl);
}
const EMPTY = { library: [], version: 1 };
function storeFile() {
  return path.join(electron.app.getPath("userData"), "bookspine-store.json");
}
async function loadStore() {
  try {
    const raw = await node_fs.promises.readFile(storeFile(), "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.library)) {
      return { library: parsed.library.filter((x) => typeof x === "string"), version: 1 };
    }
  } catch {
  }
  return { ...EMPTY };
}
async function saveStore(data) {
  try {
    await node_fs.promises.mkdir(path.dirname(storeFile()), { recursive: true });
    await node_fs.promises.writeFile(storeFile(), JSON.stringify(data, null, 2), "utf8");
  } catch {
  }
}
const IMAGE_FILTER = [
  { name: "图片", extensions: [...IMAGE_EXTS] },
  { name: "所有文件", extensions: ["*"] }
];
function shelfInboxDir() {
  const fromEnv = process.env["BSM_SHELF_INBOX"];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  return path.join(electron.app.getPath("appData"), "bookshelf", "spine-inbox");
}
function ownerWindow(e) {
  return electron.BrowserWindow.fromWebContents(e.sender);
}
function registerIpc() {
  // Editor handlers share ipcMain with the host, but never share its authority.
  const ipc = { handle(channel, handler) {
    electron.ipcMain.handle(channel, (event, ...args) => {
      security.sender(event);
      return handler(event, ...args);
    });
  }};
  ipc.handle('library:dropContext', e => security.dropContext(security.sender(e)));
  ipc.handle('library:authorizeDrop', (e, file, proof) => security.authorizeDrop(security.sender(e),file,proof));
  ipc.handle("library:importFiles", async (e) => {
    const win = ownerWindow(e);
    const res = win ? await electron.dialog.showOpenDialog(win, {
      title: "导入书籍图片",
      buttonLabel: "导入",
      properties: ["openFile", "multiSelections"],
      filters: IMAGE_FILTER
    }) : await electron.dialog.showOpenDialog({
      title: "导入书籍图片",
      buttonLabel: "导入",
      properties: ["openFile", "multiSelections"],
      filters: IMAGE_FILTER
    });
    if (res.canceled || res.filePaths.length === 0) return { canceled: true, entries: [], failed: [] };
    const session = security.sender(e);
    const authorized = [];
    const failed = [];
    for (const file of res.filePaths) {
      try { await security.grantRead(session, file); authorized.push(file); }
      catch { failed.push(file); }
    }
    const built = await buildEntries(authorized, session);
    const entries = built.entries; failed.push(...built.failed);
    return { canceled: false, entries, failed };
  });
  ipc.handle("library:importFolder", async (e, recursive) => {
    const win = ownerWindow(e);
    const opts = {
      title: "导入文件夹中的图片",
      buttonLabel: "导入",
      properties: ["openDirectory", "multiSelections"]
    };
    const res = win ? await electron.dialog.showOpenDialog(win, opts) : await electron.dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return { canceled: true, entries: [], failed: [] };
    const files = await expandPaths(res.filePaths, recursive);
    files.sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    const session = security.sender(e);
    const authorized = [], failed = [];
    for (const file of files) {
      try {
        // Do not follow links outside a directory chosen in the native dialog.
        const real = await node_fs.promises.realpath(file);
        let allowed = false;
        for (const dir of res.filePaths) {
          const relative = path.relative(await node_fs.promises.realpath(dir), real);
          if (relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) allowed = true;
        }
        if (!allowed) throw Error('图片位于所选目录之外');
        await security.grantRead(session, file); authorized.push(file);
      } catch { failed.push(file); }
    }
    const built = await buildEntries(authorized, session);
    const entries = built.entries; failed.push(...built.failed);
    return { canceled: false, entries, failed };
  });
  ipc.handle("library:importPaths", async (_e, paths, recursive = true) => {
    const session = security.sender(_e);
    const selected = await security.consumeDrops(session,paths);
    const files = await expandPaths(paths, recursive);
    files.sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    const failed = [], authorized = [];
    for (const file of files) {
      try {
        const real = await node_fs.promises.realpath(file);
        // A dropped directory grants only its actual descendants.
        let allowed = false;
        for (const input of selected) {
          const rel = path.relative(input.real, real);
          if (rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) allowed = true;
        }
        if (!allowed) throw Error('图片位于拖放目录之外');
        await security.grantRead(session, file); authorized.push(file);
      } catch { failed.push(file); }
    }
    const built = await buildEntries(authorized, session);
    const entries = built.entries; failed.push(...built.failed);
    return { canceled: false, entries, failed };
  });
  ipc.handle("library:restore", async (e) => {
    const session = security.sender(e);
    const store = await loadStore();
    if (store.library.length === 0) return [];
    const authorized = [];
    for (const file of store.library) {
      try { await security.grantRead(session, file); authorized.push(file); } catch {}
    }
    const { entries } = await buildEntries(authorized, session);
    security.live(session);
    const alive = new Set(entries.map((x) => x.path.toLowerCase()));
    const kept = store.library.filter((p) => alive.has(p.toLowerCase()));
    if (kept.length !== store.library.length) await saveStore({ library: kept, version: 1 });
    return entries;
  });
  ipc.handle("library:persist", async (_e, paths) => {
    const session = security.sender(_e);
    if (!Array.isArray(paths)) throw Error('图库路径无效');
    // Keep missing entries used by the existing refresh UI, without granting new paths.
    for (const file of paths) if (!session.reads.has(security.key(security.absolute(file)))) throw Error('图库包含未经授权的路径');
    await saveStore({ library: paths, version: 1 });
  });
  ipc.handle("fs:readImage", async (_e, filePath) => {
    try {
      const dataUrl = await readAsDataUrl(filePath, security.sender(_e));
      return { ok: true, dataUrl };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipc.handle("fs:refreshEntry", async (_e, filePath) => {
    return buildEntry(filePath, security.sender(_e));
  });
  ipc.handle("fs:exists", async (_e, filePath) => {
    try {
      await security.readPath(security.sender(_e), filePath);
      return true;
    } catch {
      return false;
    }
  });
  ipc.handle("dialog:saveImage", async (e, req) => {
    parseDataUrl(req.dataUrl);
    const win = ownerWindow(e);
    const ext = req.format === "jpeg" ? "jpg" : "png";
    const opts = {
      title: "保存图片",
      buttonLabel: "保存",
      defaultPath: req.defaultName.replace(/\.[^.]+$/, "") + "." + ext,
      filters: req.format === "jpeg" ? [{ name: "JPEG 图片", extensions: ["jpg", "jpeg"] }] : [{ name: "PNG 图片", extensions: ["png"] }]
    };
    const res = win ? await electron.dialog.showSaveDialog(win, opts) : await electron.dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { canceled: true };
    try {
      const session = security.sender(e);
      await security.grantWrite(session, res.filePath);
      await security.writeImage(session, res.filePath, req.dataUrl);
      return { canceled: false, filePath: res.filePath };
    } catch (err) {
      return { canceled: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipc.handle("fs:writeImage", async (_e, filePath, dataUrl) => {
    try {
      await security.writeImage(security.sender(_e), filePath, dataUrl);
      return { canceled: false, filePath };
    } catch (err) {
      return { canceled: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipc.handle("fs:uniquePath", async (_e, dir, base, ext) => {
    // Naming an output never grants permission to write it. Only save dialogs do.
    const session = security.sender(_e), directory = security.absolute(dir);
    const allowed = [...session.writes.entries()].some(([file, grant]) => path.dirname(file) === security.key(directory) && grant.expires >= Date.now());
    if (!allowed || typeof base !== 'string' || path.basename(base) !== base || /[\\/:*?"<>|]/.test(base) || typeof ext !== 'string' || /[^a-zA-Z0-9]/.test(ext)) throw Error('输出路径未经授权');
    imageMime(`file.${ext}`);
    let candidate = path.join(dir, `${base}.${ext}`);
    let i = 1;
    for (; ; ) {
      try {
        await node_fs.promises.access(candidate);
      } catch {
        return candidate;
      }
      candidate = path.join(dir, `${base}_${i}.${ext}`);
      i++;
      if (i > 999) return path.join(dir, `${base}_${Date.now()}.${ext}`);
    }
  });
  ipc.handle("fs:defaultOutputDir", async (_e, sourcePath) => {
    if (sourcePath) { await security.readPath(security.sender(_e), sourcePath); return path.dirname(sourcePath); }
    try {
      return path.join(electron.app.getPath("pictures"), "书脊生成器");
    } catch {
      return process.cwd();
    }
  });
  ipc.handle("shelf:beginUpload", async e => {
    try { return {ok:true,uploadId:await shelfIntegration?.reserve(e.sender) ?? null}; }
    catch(error){return {ok:false,error:error.message};}
  });
  ipc.handle("shelf:cancelUpload", (e,id) => { shelfIntegration?.cancel(e.sender,id); return {ok:true}; });
  ipc.handle("shelf:uploadSpine", async (e, req) => {
    let uploadId=req?.uploadId;
    try {
      // Capture the host target before the first asynchronous file operation.
      if(!uploadId)uploadId=await shelfIntegration?.reserve(e.sender);
      const {buffer,mime}=parseImageDataURL(req.dataUrl);
      if(uploadId)return await shelfIntegration.publish(e.sender,uploadId,buffer,mime);
      // Unbound/standalone uploads stay recoverable but cannot be auto-assigned.
      const dir=shelfInboxDir();await node_fs.promises.mkdir(dir,{recursive:true});
      const ext=({"image/jpeg":"jpg","image/png":"png","image/gif":"gif","image/webp":"webp"})[mime];
      if(!ext)throw Error('书架不支持此图片格式');
      const filePath=path.join(dir,`unbound-${node_crypto.randomUUID()}.${ext}`);
      const session=security.sender(e);await security.grantWrite(session,filePath);
      await security.writeImage(session,filePath,req.dataUrl);
      return {ok:true,filePath,unbound:true};
    } catch(err){return {ok:false,error:err instanceof Error?err.message:String(err)};}
    finally{if(uploadId)shelfIntegration?.cancel(e.sender,uploadId);}
  });
  ipc.handle("shell:showItemInFolder", async (_e, p) => {
    electron.shell.showItemInFolder(await security.selectedPath(security.sender(_e), p, true));
  });
  ipc.handle("shell:openPath", async (_e, p) => electron.shell.openPath(await security.shellPath(security.sender(_e), p)));
  ipc.handle("shell:trash", async (_e, paths) => {
    try {
      const session = security.sender(_e);
      if (!Array.isArray(paths)) throw Error('回收站路径无效');
      const authorized = [];
      for (const p of paths) authorized.push(await security.selectedPath(session, p));
      for (const p of authorized) { security.live(session); await electron.shell.trashItem(p); }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipc.handle("app:info", () => {
    return {
      version: electron.app.getVersion(),
      userData: electron.app.getPath("userData")
    };
  });
  ipc.handle("dialog:saveText", async (e, defaultName, text) => {
    const win = ownerWindow(e);
    const opts = {
      title: "保存书脊工程",
      buttonLabel: "保存",
      defaultPath: defaultName,
      filters: [{ name: "书脊工程", extensions: ["bspine", "json"] }]
    };
    const res = win ? await electron.dialog.showSaveDialog(win, opts) : await electron.dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { canceled: true };
    try {
      security.sender(e);
      if (typeof text !== 'string') throw Error('工程文件内容无效');
      await node_fs.promises.writeFile(res.filePath, text, "utf8");
      return { canceled: false, filePath: res.filePath };
    } catch (err) {
      return { canceled: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipc.handle(
    "dialog:openText",
    async (e) => {
      const win = ownerWindow(e);
      const opts = {
        title: "打开书脊工程",
        buttonLabel: "打开",
        properties: ["openFile"],
        filters: [{ name: "书脊工程", extensions: ["bspine", "json"] }]
      };
      const res = win ? await electron.dialog.showOpenDialog(win, opts) : await electron.dialog.showOpenDialog(opts);
      if (res.canceled || res.filePaths.length === 0) return { canceled: true };
      try {
        security.sender(e);
        const text = await node_fs.promises.readFile(res.filePaths[0], "utf8");
        return { canceled: false, text, filePath: res.filePaths[0] };
      } catch (err) {
        return { canceled: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
}
async function runSelfTest(win) {
  if (electron.app.isPackaged) return;
  const script = process.env.BSM_SELFTEST;
  if (!script) return;
  try {
    const req = node_module.createRequire(__filename);
    const mod = req(script);
    const code = await mod.run(win);
    electron.app.exit(typeof code === "number" ? code : 0);
  } catch (err) {
    console.error("[selftest] 执行失败:", err);
    electron.app.exit(98);
  }
}
let ipcRegistered = false;
function registerSpineMakerIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;
  registerIpc();
}
function createSpineMakerWindow(options = {}) {
  const rootDir = options.rootDir ?? path.join(__dirname, "..");
  const inputKey = node_crypto.randomBytes(32).toString('hex');
  const win = new electron.BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: "#dadad8",
    title: "书脊生成器",
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(rootDir, "preload", "index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Available to the isolated preload, never exposed through window.bsm.
      additionalArguments: [`--bsm-input-key=${inputKey}`],
      // 渲染层需要读本地图片；图片本身通过 dataURL 传入，不开 webSecurity 例外
      webSecurity: true
    }
  });
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  const pageURL = devUrl ? new URL(devUrl).href : pathToFileURL(path.join(rootDir, "renderer", "index.html")).href;
  security.attach(win, pageURL, inputKey);
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-frame-navigate', event => event.preventDefault());
  win.webContents.on('will-redirect', event => event.preventDefault());
  win.on("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) electron.shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("did-fail-load", (_e, code, desc) => {
    console.error(`[main] 页面加载失败 ${code} ${desc}`);
  });
  void runSelfTest(win);
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(rootDir, "renderer", "index.html"));
  }
  return win;
}
exports.createSpineMakerWindow = createSpineMakerWindow;
exports.registerSpineMakerIpc = registerSpineMakerIpc;
