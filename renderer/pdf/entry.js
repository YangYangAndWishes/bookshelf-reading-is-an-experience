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

// 只用来画封面：把某一页渲染成 PNG data URL（Lite 版不再有阅读视图）。
async function renderPage(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  const dataUrl = canvas.toDataURL('image/png');
  return { dataUrl, width: viewport.width, height: viewport.height };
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

window.__pdfRender = { renderPage, closeDoc };
