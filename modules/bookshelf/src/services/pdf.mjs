import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * Read the page count of a PDF. The book name shown on the spine comes from
 * the file name, so title/author/publisher metadata is not extracted.
 *
 * Page rendering happens in the renderer process (Chromium pdf.js), so this
 * module only performs safe, pure-JS PDF parsing.
 */
export async function getPdfInfo(filePath) {
  const buf = await readFile(filePath);
  const data = new Uint8Array(buf);
  const doc = await getDocument({
    data,
    isEvalSupported: false,
  }).promise;
  try {
    return { pageCount: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
