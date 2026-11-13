// Bundled with esbuild into renderer/pdf/pdf-lib.js (IIFE, classic script).
// Renders PDF pages inside the renderer process (Chromium's pdf.js), which is
// far more robust than rendering PDFs in the main process.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';

// Run pdf.js on the main thread (fake worker). This avoids spawning a real
// Worker, which is problematic over the file:// protocol in Electron.
globalThis.pdfjsWorker = pdfjsWorker;

// CMaps / 标准字体由主进程通过自定义协议 pdfres:// 提供（见 src/main.mjs），
// 缺少它们时中文等非嵌入字体会渲染成乱码。
const CMAP_URL = 'pdfres://local/cmaps/';
const STANDARD_FONT_URL = 'pdfres://local/standard_fonts/';

const docs = new Map(); // bookId -> PDFDocumentProxy

async function getDoc(bookId, data) {
  const cached = docs.get(bookId);
  if (cached) return cached;
  // Copy once: pdf.js may take ownership of the buffer it is handed.
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const doc = await pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  }).promise;
  docs.set(bookId, doc);
  return doc;
}

async function renderPage(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  // 判断本页是否含图片：字体缺失时，纯文字页可用「文字层」直接显示。
  let hasImages = false;
  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    hasImages = ops.fnArray.some(
      (fn) =>
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintJpegXObject,
    );
  } catch {
    hasImages = true; // 取不到就保守当作有图片
  }
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  const dataUrl = canvas.toDataURL('image/png');
  return { dataUrl, width: viewport.width, height: viewport.height, hasImages };
}

// 已知的「编码串味」：字体缺失时 pdf.js 会按别的编码表把某个高字节映射成
// Unicode（例如 0xB5 → μ），这里给出反向表做快速还原。
const REVERSE_BYTE = new Map([
  [0x03bc, 0xb5], // μ ← 0xB5（WinAnsi 的 µ）
  [0x00b5, 0xb5], // µ
]);

function buildBytes(s) {
  const bytes = [];
  const unknown = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0xff) {
      bytes.push(c);
    } else if (REVERSE_BYTE.has(c)) {
      bytes.push(REVERSE_BYTE.get(c));
    } else {
      unknown.push(bytes.length);
      bytes.push(-1); // 待定
    }
  }
  return { bytes, unknown };
}

function looseGbkBytes(input, big5) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    const b = input[i];
    if (b < 0x80) {
      out.push(b);
      i += 1;
      continue;
    }
    if (i + 1 >= input.length) {
      out.push(b);
      i += 1;
      continue;
    }
    let b2 = input[i + 1];
    const validTrail = big5
      ? b2 >= 0x40 && b2 !== 0x7f && b2 !== 0xff
      : b2 >= 0x40 && b2 !== 0x7f;
    if (!validTrail) b2 |= 0x80; // 补回丢失的最高位
    out.push(b, b2);
    i += 2;
  }
  return out;
}

function tryDecode(bytes, enc, big5) {
  try {
    const d = new TextDecoder(enc, { fatal: false }).decode(Uint8Array.from(looseGbkBytes(bytes, big5)));
    if (d && !d.includes('\uFFFD')) return d;
  } catch {
    /* ignore */
  }
  return null;
}

function plainLatin1(bytes) {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b & 0xff);
  return out;
}

function repairLegacyText(s) {
  if (!s) return s;
  let high = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // U+00FF 以上的字符（●、˘、全角标点…）说明这段文字本来编码就是好的，不参与还原；
    // 否则一个「●」也会被硬解成汉字，把整页误判成旧编码。
    if (c > 0xff && !REVERSE_BYTE.has(c)) return s;
    if (c > 0x7f) high++;
  }
  if (!high || high / s.length < 0.4) return s;

  const { bytes, unknown } = buildBytes(s);

  if (!unknown.length) {
    for (const [enc, big5] of [['gbk', false], ['big5', true]]) {
      const out = tryDecode(bytes, enc, big5);
      if (out) return out;
    }
    return s;
  }

  // 有无法直接还原的字节：枚举候选（高字节为主），取能解出合法 GBK 的组合。
  if (unknown.length > 2) return s;
  const candidates = [];
  for (let b = 0x81; b <= 0xfe; b++) candidates.push(b);
  const work = bytes.slice();
  const search = (k) => {
    if (k === unknown.length) {
      for (const [enc, big5] of [['gbk', false], ['big5', true]]) {
        const out = tryDecode(work, enc, big5);
        if (out) return out;
      }
      return null;
    }
    for (const b of candidates) {
      work[unknown[k]] = b;
      const r = search(k + 1);
      if (r) return r;
    }
    return null;
  };
  const fixed = search(0);
  if (fixed) return fixed;
  return plainLatin1(bytes.map((b) => (b < 0 ? 0x20 : b)));
}

// 旧编码判定用「整页」高字节占比：真正的「GBK 文档被按 Latin-1 读」几乎每个字符都是高字节
// （接近 1.0），而正常英文/内嵌字体页面最高也就百分之几（偶发 ●、°、µ 之类符号）。
// 只看单个文本项会被一个符号骗到，进而把整页切成「文字模式」，看起来就是满页文字错位。
const LEGACY_PAGE_RATIO = 0.3;

function pageHighRatio(items) {
  let total = 0;
  let high = 0;
  for (const it of items) {
    const s = it && it.str;
    if (!s) continue;
    total += s.length;
    for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) > 0x7f) high += 1;
  }
  return total ? high / total : 0;
}

// 文本层：把页面文字按位置转成绝对定位的透明 span，用于选中/复制文字。
// 没有文字的页面返回 hasText=false，界面改为整页可选中（复制整页图片）。
async function renderTextLayer(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const tc = await page.getTextContent();
  const items = [];
  // 是否属于「字体缺失 + 旧编码」需要还原：按整页判断，不按单项。
  const legacy = pageHighRatio(tc.items) >= LEGACY_PAGE_RATIO;
  for (const it of tc.items) {
    const str = legacy ? repairLegacyText(it.str) : it.str;
    if (!str) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!(fontHeight > 0)) continue;
    items.push({
      str,
      left: tx[4],
      top: tx[5] - fontHeight,
      width: it.width * scale,
      height: fontHeight,
    });
  }
  page.cleanup();
  return { items, hasText: items.length > 0, legacy, width: viewport.width, height: viewport.height };
}

async function closeDoc(bookId) {
  const doc = docs.get(bookId);
  if (doc) {
    docs.delete(bookId);
    try {
      await doc.destroy();
    } catch {
      /* ignore */
    }
  }
}

window.__pdfRender = { renderPage, renderTextLayer, closeDoc };
