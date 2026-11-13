// Auditable host patch: reconstruct the upstream bytes for source-manifest
// verification. The PDF engine and rendering scale are not changed.
export const renderingPatches = [
  ['vendor/bookspine-maker → resources/bookspine-maker', 'modules/bookspine-maker → resources/bookspine-maker'],
  ['  function openBookView() {', `  function openBookView(volumeFraction) {
    if (Number.isFinite(volumeFraction)) {
      pendingVolumeFrac = volumeFraction;
      pendingVolumeBookId = currentBook.id;
    }`],
  ['    buildFan();\n    renderPage();', '    buildFan();\n    return renderPage();'],
  ['  async function renderPage() {', `  let pageRenderGeneration = 0;
  async function renderPage() {
    const generation = ++pageRenderGeneration;
    const bookId = currentBook.id, page = currentPage;`],
  ['renderPdfPageInto(els.pageStage, currentPage)', 'renderPdfPageInto(els.pageStage, page, generation)'],
  ['renderPdfPageInto(els.pageStage2, currentPage + 1)', 'renderPdfPageInto(els.pageStage2, page + 1, generation)'],
  ['    decorateBookmark(els.pageStage, currentPage);', `    if (generation !== pageRenderGeneration) return { stale: true };
    decorateBookmark(els.pageStage, currentPage);`],
  ['    updateControls();\n  }\n\n  // PDF 高亮', '    updateControls();\n    return { generation, bookId, page, totalPages };\n  }\n\n  // PDF 高亮'],
  ['  async function renderPdfPageInto(stage, pageNum) {', `  async function renderPdfPageInto(stage, pageNum, generation) {
    const active = () => generation === pageRenderGeneration;
    stage.dataset.pdfPage = String(pageNum);
    stage.dataset.pdfGeneration = String(generation);`],
  ['    const info = await getPdfPageInfo(pageNum);\n    if (!info', '    const info = await getPdfPageInfo(pageNum);\n    if (!active()) return;\n    if (!info'],
  ['    const tl = await getPdfTextLayer(pageNum);\n    const wrap', '    const tl = await getPdfTextLayer(pageNum);\n    if (!active()) return;\n    const wrap'],
  ["    wrap.className = 'pdf-page-wrap';", "    wrap.className = 'pdf-page-wrap';\n    wrap.dataset.pdfPage = String(pageNum);\n    wrap.dataset.pdfGeneration = String(generation);"],
  ['    currentPage = spreadAnchor(page);\n    renderPage();', '    currentPage = spreadAnchor(page);\n    return renderPage();'],
];

export function patchReaderSource(source, reverse = false) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  for (const pair of reverse ? [...renderingPatches].reverse() : renderingPatches) {
    const [before, after] = (reverse ? [...pair].reverse() : pair).map(text=>text.replaceAll('\n',eol));
    if (source.split(before).length !== 2) throw Error('Reader rendering patch no longer matches its source: '+before);
    source = source.replace(before, after);
  }
  return source;
}

// The rebuilt OpenJPEG decoder uses WebAssembly. Permit only that compilation;
// ordinary JavaScript eval and scripts from data/blob URLs remain disallowed.
export function patchReaderHtml(source, reverse = false) {
  const original="; style-src 'self' 'unsafe-inline'";
  const patched="; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'";
  const [before,after]=reverse?[patched,original]:[original,patched];
  if(source.split(before).length!==2)throw Error('Reader CSP patch no longer matches its source');
  return source.replace(before,after);
}
