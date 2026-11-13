'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomBytes,createHmac,timingSafeEqual} = require('node:crypto');

const IMAGE_TYPES = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['jfif', 'image/jpeg'],
  ['webp', 'image/webp'], ['gif', 'image/gif'], ['bmp', 'image/bmp'],
  ['avif', 'image/avif'], ['ico', 'image/x-icon'],
]);
// User-approved limit for individual editor image inputs and outputs.
const MAX_IMAGE_BYTES = 256 * 1024 * 1024;
const OUTPUT_TTL = 30 * 60 * 1000;
const DROP_TTL = 60 * 1000;
const key = value => process.platform === 'win32' ? value.toLowerCase() : value;
function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw Error('文件路径无效');
  // Windows alternate data streams / device namespaces are never image files.
  if (process.platform === 'win32' && (/^\\\\[?.]\\/.test(value) || value.slice(2).includes(':'))) throw Error('文件路径无效');
  return path.resolve(value);
}
function imageMime(file) {
  const mime = IMAGE_TYPES.get(path.extname(file).slice(1).toLowerCase());
  if (!mime) throw Error('不支持的图片格式');
  return mime;
}
function matchesImage(buffer, mime) {
  const ascii = (start, end) => buffer.toString('ascii', start, end);
  if (mime === 'image/png') return buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && ascii(12,16) === 'IHDR';
  if (mime === 'image/jpeg') return buffer.length >= 4 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  if (mime === 'image/gif') return buffer.length >= 13 && ['GIF87a','GIF89a'].includes(ascii(0,6));
  if (mime === 'image/webp') return buffer.length >= 16 && ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP';
  if (mime === 'image/bmp') return buffer.length >= 26 && ascii(0,2) === 'BM';
  if (mime === 'image/x-icon') return buffer.length >= 22 && buffer.readUInt32LE(0) === 65536 && buffer.readUInt16LE(4) > 0;
  if (mime === 'image/avif') {
    if (buffer.length < 16 || ascii(4,8) !== 'ftyp') return false;
    const end = Math.min(buffer.readUInt32BE(0), buffer.length, 4096);
    for (let i = 8; i + 4 <= end; i += 4) if (['avif','avis'].includes(ascii(i,i+4))) return true;
  }
  return false;
}
function validateBytes(buffer, mime) {
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw Error('图片为空或超过 256 MiB 上限');
  if (!matchesImage(buffer, mime)) throw Error('图片内容与格式不符');
}
function parseImageDataURL(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64) throw Error('图片为空或超过 256 MiB 上限');
  const match = /^data:(image\/(?:png|jpeg|webp|gif|bmp|avif|x-icon));base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) throw Error('非法的图片 dataURL');
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.toString('base64') !== match[2]) throw Error('非法的图片 dataURL');
  validateBytes(buffer, match[1]);
  return { mime: match[1], buffer };
}

function createEditorSecurity(electron) {
  const sessions = new Map();
  const credentials = new WeakMap();
  function attach(win, pageURL, inputKey = randomBytes(32).toString('hex')) {
    if (!/^[a-f0-9]{64}$/.test(inputKey)) throw Error('输入授权密钥无效');
    const expected = new URL(pageURL); expected.hash=''; pageURL=expected.href;
    const contents = win.webContents;
    const fresh = () => {
      const next = { win, pageURL, reads: new Map(), writes: new Map(), outputs: new Map(), drops: new Map(), active: true };
      credentials.set(next,{key:Buffer.from(inputKey,'hex'),context:randomBytes(16).toString('hex'),used:new Map()});
      return next;
    };
    let session = fresh();
    sessions.set(contents, session);
    const clear = () => { session.active=false; session.reads.clear(); session.writes.clear(); session.outputs.clear(); session.drops.clear(); };
    contents.on('did-start-navigation', (event, _url, inPlace, mainFrame) => {
      if ((event.isMainFrame ?? mainFrame) && !(event.isSameDocument ?? inPlace)) {
        clear(); session=fresh(); sessions.set(contents,session);
      }
    });
    contents.on('render-process-gone', clear);
    win.once('closed', () => { clear(); sessions.delete(contents); });
    return session;
  }
  function sender(event) {
    const session = sessions.get(event.sender);
    if (!session?.active || session.win.isDestroyed() || event.sender.isDestroyed() ||
        !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw Error('此窗口无权调用图片编辑器接口');
    const url = new URL(event.senderFrame.url); url.hash = '';
    if (url.href !== session.pageURL) throw Error('图片编辑器页面来源无效');
    return session;
  }
  function live(session) { if (!session.active || session.win.isDestroyed()) throw Error('图片编辑器已关闭或页面已重新加载'); }
  function dropContext(session) { live(session); return {id:credentials.get(session).context,expires:Date.now()+DROP_TTL}; }
  async function authorizeDrop(session, file, proof) {
    live(session);
    const authority=credentials.get(session), now=Date.now();
    // No filesystem lookup or new grant may precede verification of the isolated
    // preload's attestation. A raw IPC caller can obtain the public context, but
    // cannot sign an arbitrary path without the window's private preload key.
    if(typeof file!=='string'||!proof)throw Error('拖放来源凭证无效或已过期：缺少凭证');
    if(proof.context!==authority.context)throw Error('拖放来源凭证无效或已过期：页面已改变');
    if(!/^[a-f0-9]{32}$/.test(proof.nonce)||!/^[a-f0-9]{64}$/.test(proof.mac))throw Error('拖放来源凭证无效或已过期：凭证格式');
    if(!Number.isSafeInteger(proof.expires)||proof.expires<=now||proof.expires>now+DROP_TTL)throw Error('拖放来源凭证无效或已过期：有效期');
    const payload=JSON.stringify(['bsm-drop-v1',proof.context,file,proof.nonce,proof.expires]);
    const expected=createHmac('sha256',authority.key).update(payload).digest();
    if (!timingSafeEqual(expected,Buffer.from(proof.mac,'hex'))) throw Error('拖放来源凭证无效或已过期');
    for (const [nonce,expires] of authority.used) if(expires<=now)authority.used.delete(nonce);
    if(authority.used.has(proof.nonce))throw Error('拖放来源凭证已使用');
    authority.used.set(proof.nonce,proof.expires);
    const original=absolute(file), real=await fs.realpath(original), stat=await fs.stat(real);
    live(session);
    if(proof.expires<=Date.now() || (!stat.isFile()&&!stat.isDirectory()))throw Error('拖放来源凭证无效或已过期');
    session.drops.set(key(original),{real,expires:proof.expires});
    return true;
  }
  async function consumeDrops(session, paths) {
    live(session);
    if(!Array.isArray(paths))throw Error('导入路径无效');
    const selected=paths.map(file=>{
      const original=absolute(file),grant=session.drops.get(key(original));
      if(!grant || grant.expires<=Date.now())throw Error('请通过文件选择框或拖放导入图片');
      return {original,real:grant.real};
    });
    // Reserve all requested grants before the first await, including concurrent
    // imports. Keep the signed real roots rather than resolving new roots later.
    for(const input of selected)session.drops.delete(key(input.original));
    for(const input of selected)if(key(await fs.realpath(input.original))!==key(input.real))throw Error('拖放路径已改变');
    live(session);
    return selected;
  }
  async function grantRead(session, file) {
    live(session);
    const original = absolute(file); imageMime(original);
    const real = await fs.realpath(original);
    const stat = await fs.stat(real);
    if (!stat.isFile()) throw Error('不是图片文件');
    live(session);
    session.reads.set(key(original), real);
    return original;
  }
  async function readPath(session, file) {
    live(session);
    const original = absolute(file); imageMime(original);
    const allowed = session.reads.get(key(original));
    if (!allowed || key(await fs.realpath(original)) !== key(allowed)) throw Error('图片路径未经授权或已改变');
    live(session);
    return allowed;
  }
  async function readImage(session, file) {
    const real = await readPath(session, file), mime = imageMime(file);
    const handle = await fs.open(real, 'r');
    try {
      live(session);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) throw Error('图片为空或超过 256 MiB 上限');
      // A bounded read of the opened file prevents a growing file from bypassing stat.
      const buffer = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < buffer.length) {
        const result = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      if (offset !== buffer.length || (await handle.stat()).size !== stat.size) throw Error('图片文件在读取时发生变化');
      validateBytes(buffer, mime); live(session);
      return { buffer, mime, real, stat };
    } finally { await handle.close(); }
  }
  async function outputPath(file) {
    const original = absolute(file); imageMime(original);
    const directory = await fs.realpath(path.dirname(original));
    const real = path.join(directory, path.basename(original));
    try {
      const stat = await fs.lstat(real);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || key(await fs.realpath(real)) !== key(real)) throw Error('输出路径不是普通图片文件');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { original, real };
  }
  async function grantWrite(session, file) {
    live(session);
    const target = await outputPath(file); live(session);
    session.writes.set(key(target.original), { real: target.real, expires: Date.now() + OUTPUT_TTL });
  }
  async function writeImage(session, file, dataURL) {
    live(session);
    const original = absolute(file); imageMime(original);
    const grant = session.writes.get(key(original));
    if (!grant || grant.expires < Date.now()) throw Error('输出路径未经授权或授权已过期');
    const target = await outputPath(original);
    if (key(grant.real) !== key(target.real)) throw Error('输出路径未经授权或已改变');
    const {buffer} = parseImageDataURL(dataURL);
    // Atomic replacement also avoids following a destination symlink introduced
    // between validation and writing.
    const temporary = path.join(path.dirname(target.real), `.bsm-${require('node:crypto').randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, buffer, {flag:'wx'});
      const checked = await outputPath(file); live(session);
      if (key(checked.real) !== key(target.real)) throw Error('输出路径已改变');
      await fs.rename(temporary, target.real);
    } finally { await fs.rm(temporary, {force:true}); }
    session.outputs.set(key(target.original), target.real);
    return target.original;
  }
  async function shellPath(session, file, writable = true) {
    live(session);
    const original = absolute(file);
    const real = session.reads.get(key(original)) || (writable && session.outputs.get(key(original)));
    if (!real || key(await fs.realpath(original)) !== key(real)) throw Error('文件路径未经授权或已改变');
    // Opening is restricted to real images, never executables or project text.
    await readImage({ ...session, reads: new Map([[key(original), real]]) }, original);
    live(session);
    return original;
  }
  async function selectedPath(session, file, missing = false) {
    live(session);
    const original = absolute(file), real = session.reads.get(key(original)) || (missing && session.outputs.get(key(original)));
    if (!real) throw Error('文件路径未经授权');
    try {
      if (key(await fs.realpath(original)) !== key(real)) throw Error('文件路径已改变');
    } catch (error) {
      // Locating a missing library entry still opens its original folder.
      if (!missing || error.code !== 'ENOENT' || key(await fs.realpath(path.dirname(original))) !== key(path.dirname(real))) throw error;
    }
    live(session);
    return original;
  }
  return { attach, sender, live, dropContext, authorizeDrop, consumeDrops, grantRead, readPath, readImage, grantWrite, writeImage, shellPath, selectedPath, absolute, key };
}
module.exports = {createEditorSecurity, parseImageDataURL, imageMime, MAX_IMAGE_BYTES};
