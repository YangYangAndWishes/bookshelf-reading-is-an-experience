// Host-owned editor lifecycle and upload orchestration. Live state is supplied
// through accessors so transactions never leave this controller with stale maps.
export function createSpineMakerController(env){
function spineInboxDir() {
  // 自检时用独立目录，避免污染真实收件箱
  if (env.smokeRoot) {
    return env.join(env.smokeRoot, '.smoke-inbox');
  }
  return env.join(env.app.getPath('userData'), 'spine-inbox');
}

// 内置副本（书脊生成器）的位置：开发期取仓库里的 modules/，打包后取 resources/
function spineMakerRoot() {
  if (env.app.isPackaged) return env.join(process.resourcesPath, 'bookspine-maker');
  return env.join(env.__dirname, '..', 'modules', 'bookspine-maker');
}

let spineMakerModule = null; // 它的 embed.js（只 require 一次）
let spineMakerWindow = null;
let spineMakerWatch = null;
const spineMakerTargets = new WeakMap();
let spineInbox;
const getSpineInbox=()=>spineInbox??=env.createSpineInbox(spineInboxDir());
let legacyInboxNotice=false;

// 载入它的嵌入入口（失败时返回错误说明，不抛）
function loadSpineMaker() {
  if (spineMakerModule) return spineMakerModule;
  const root = spineMakerRoot();
  const entry = env.join(root, 'out', 'main', 'embed.js');
  try {
    const require = env.createRequire(import.meta.url);
    spineMakerModule = require(entry);
    spineMakerModule.setShelfIntegration({
      reserve: sender=>{
        const bookId=spineMakerTargets.get(sender);
        if(!bookId)return null; // standalone/unbound editor: preserve as a legacy image
        if(!env.libraryTransactions.state.books.has(bookId))throw Error('目标书已不在书架，图片未上传');
        return getSpineInbox().reserve(bookId,sender);
      },
      publish: async(sender,id,bytes,mime)=>{
        const result=await getSpineInbox().publish(id,sender,bytes,mime);
        startSpineInboxWatch();
        return result;
      },
      cancel: (sender,id)=>getSpineInbox().cancel(id,sender),
    });
  } catch (err) {
    console.error('[spine-maker] 载入内置副本失败:', entry, err?.stack || err?.message || err);
    return { error: `载入书脊生成器失败：${err?.message || err}（期望 ${entry}）` };
  }
  return spineMakerModule;
}

// Each task commits independently. A receipt is in the same durable transaction
// as the image and shelf JSON, so restart cleanup cannot replay an older upload.
async function consumeSpineInbox() {
  const inbox=getSpineInbox();
  if(!legacyInboxNotice){
    const legacy=(await env.readdir(inbox.root).catch(()=>[])).some(name=>/\.(png|jpe?g|gif|webp)$/i.test(name));
    if(legacy&&!legacyInboxNotice){legacyInboxNotice=true;env.parsingNotice(`旧版未绑定的书脊图片已保留：${inbox.root}。可在书脊设置中手动选择图片。`);}
  }
  return inbox.drain((name,load)=>env.libraryTransactions.run(async()=>{
    const id=name.slice(17,-6),receiptFile=env.join(env.spineRoot(),`upload-${id}.receipt.json`);
    let receipt;
    try{receipt=JSON.parse(await env.readFile(receiptFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(receipt){
      if(receipt.version!==1||receipt.id!==id||receipt.name!==name||!/^image\.(png|jpg|gif|webp)$/.test(receipt.image))throw Error('收件确认记录无效');
      env.afterLibraryCommit(async()=>{await inbox.cleanup(receipt);await env.rm(receiptFile,{force:true});});return;
    }
    const task=await load(),book=env.books.get(task.bookId);
    if(!book)throw Error('目标书已不在书架');
    const dataUrl=`data:${task.mime};base64,${task.bytes.toString('base64')}`,ext='.'+task.image.split('.').pop();
    const filename=await env.saveSpineImage(book,dataUrl,ext);
    book.descriptor.spineMode='image';book.descriptor.spineImageFile=filename;
    book.descriptor.volumes=null;book.spineDataUrl=dataUrl;book.volumeDataUrls=null;
    await env.resolveBookSpines([book]);await env.persistShelf();
    await env.writeAtomic(receiptFile,env.uploadReceipt(task));
    env.afterLibraryCommit(async()=>{
      // A cleanup failure leaves the receipt to prevent duplicate application.
      // Notification is independent of cleanup, since the shelf already committed.
      if(env.mainWindow&&!env.mainWindow.isDestroyed()){
        env.mainWindow.webContents.send('books:updated',env.publishShelf(env.mainWindow.webContents,env.shelfResult()));
        env.mainWindow.webContents.send('spine-maker:uploaded',{bookId:task.bookId,taskId:task.id,file:task.image,title:book.descriptor.title||book.descriptor.fileName,dataUrl,ext});
      }
      await inbox.cleanup(task);await env.rm(receiptFile,{force:true});
    });
  }),async(error,name)=>{
    console.error('[spine-maker] task failed',name,error);
    env.parsingNotice(`书脊保存失败：${error.message}。图片已保留在 ${env.join(inbox.jobs,name.replace(/\.ready$/,'.failed'))}，可手动选择图片重试。`);
  });
}

function startSpineInboxWatch() {
  stopSpineInboxWatch();
  const dir = spineInboxDir();
  env.mkdir(dir, { recursive: true }).catch(() => {});
  // 轮询（1s）比 fs.watch 稳：跨进程/跨窗口写文件时 watch 在 Windows 上常丢事件
  spineMakerWatch = setInterval(() => {
    consumeSpineInbox().catch(error=>{console.error('[spine-maker]',error);stopSpineInboxWatch();env.parsingNotice('书脊保存失败，图片已保留在收件箱。请重试。');});
  }, 1000);
}

function stopSpineInboxWatch() {
  if (spineMakerWatch) {
    clearInterval(spineMakerWatch);
    spineMakerWatch = null;
  }
}

// 探一下内置副本在不在（不创建窗口）
function probeSpineMaker() {
  const root = spineMakerRoot();
  let exists = false;
  try {
    exists = env.existsSync(env.join(root, 'out', 'main', 'embed.js'));
  } catch {
    exists = false;
  }
  return { ok: exists, root, packaged: env.app.isPackaged, inbox: spineInboxDir() };
}

// 在我们进程里打开书脊生成器窗口（首次调用时注册它的 IPC）
async function openSpineMakerWindow(bookId) {
  const book = env.libraryTransactions.state.books.get(bookId);
  if (!book) return { ok: false, error: '找不到这本书' };
  const maker = loadSpineMaker();
  if (!maker || maker.error) {
    console.error('[spine-maker] 打不开:', maker?.error || '不可用');
    return { ok: false, error: maker?.error || '书脊生成器不可用' };
  }
  if (typeof maker.createSpineMakerWindow !== 'function') {
    console.error('[spine-maker] 导出不对:', Object.keys(maker || {}).join(','));
    return { ok: false, error: '书脊生成器版本不对：缺少 createSpineMakerWindow' };
  }
  // 让它的「上传到书架」写进我们约定的收件箱
  process.env.BSM_SHELF_INBOX = spineInboxDir();
  try {
    if (typeof maker.registerSpineMakerIpc === 'function') maker.registerSpineMakerIpc();
  } catch (err) {
    console.error('[spine-maker] 注册 IPC 失败:', err?.stack || err?.message || err);
    return { ok: false, error: `注册书脊生成器失败：${err?.message || err}` };
  }
  startSpineInboxWatch();
  if (spineMakerWindow && !spineMakerWindow.isDestroyed()) {
    spineMakerTargets.set(spineMakerWindow.webContents,bookId);
    spineMakerWindow.show();
    spineMakerWindow.focus();
    return { ok: true, reused: true };
  }
  try {
    spineMakerWindow = maker.createSpineMakerWindow();
  } catch (err) {
    console.error('[spine-maker] 创建窗口失败:', err?.stack || err?.message || err);
    return { ok: false, error: `打开书脊生成器失败：${err?.message || err}` };
  }
  const contents=spineMakerWindow.webContents;
  spineMakerTargets.set(contents,bookId);
  contents.on('render-process-gone',()=>getSpineInbox().release(contents));
  contents.on('did-start-navigation',(_event,_url,_inPlace,isMain)=>{if(isMain)getSpineInbox().release(contents);});
  spineMakerWindow.on('closed', () => {
    getSpineInbox().release(contents);spineMakerTargets.delete(contents);
    spineMakerWindow = null;
    // Already accepted uploads continue after the editor closes.
  });
  return { ok: true };
}
return {spineInboxDir,consumeSpineInbox,startSpineInboxWatch,stopSpineInboxWatch,probeSpineMaker,openSpineMakerWindow,get window(){return spineMakerWindow;}};
}
