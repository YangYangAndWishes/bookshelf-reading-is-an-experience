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

const docs = new Map(); // Both pages of a cold spread share one loading task.

async function getDoc(bookId, data) {
  const cached = docs.get(bookId);
  if (cached) return cached.promise;
  // Copy once: pdf.js may take ownership of the buffer it is handed.
  const bytes = new Uint8Array(data);
  const task = pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_URL,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  docs.set(bookId, task);
  try { return await task.promise; }
  catch (error) {
    if (docs.get(bookId) === task) docs.delete(bookId);
    throw error;
  }
}

async function renderPage(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  page.cleanup();
  return { dataUrl: canvas.toDataURL('image/png'), width: viewport.width, height: viewport.height };
}

// Selection and annotation geometry follows the same decoded glyphs as the raster.
async function renderTextLayer(bookId, data, pageNum, scale) {
  const doc = await getDoc(bookId, data);
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const tc = await page.getTextContent();
  const measure = document.createElement('canvas').getContext('2d');
  const items = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
    const height = Math.hypot(tx[2], tx[3]);
    if (!(height > 0)) continue;
    const style = tc.styles[it.fontName];
    const fontFamily = style?.fontFamily || 'sans-serif';
    measure.font = height + 'px ' + fontFamily;
    const naturalWidth = measure.measureText(it.str).width;
    const width = (style?.vertical ? it.height : it.width) * scale;
    const angle = Math.atan2(tx[1], tx[0]) + (style?.vertical ? Math.PI / 2 : 0);
    const ascent = height * (style?.ascent ?? (1 + (style?.descent ?? -0.2)));
    items.push({ str: it.str, fontFamily, height, naturalWidth,
      left: tx[4] + ascent * Math.sin(angle), top: tx[5] - ascent * Math.cos(angle),
      angle, scaleX: width > 0 && naturalWidth > 0 ? width / naturalWidth : 1 });
  }
  page.cleanup();
  return { items, hasText: items.length > 0 };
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

window.__pdfRender = { renderPage, renderTextLayer, closeDoc, pageCount: async (id, data) => (await getDoc(id, data)).numPages };
