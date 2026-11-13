import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

function decodeBuffer(buf) {
  let s = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (s.includes('\uFFFD')) {
    try {
      s = new TextDecoder('gbk', { fatal: false }).decode(buf);
    } catch {
      /* keep utf-8 result */
    }
  }
  return s;
}

/**
 * Parse a plain-text file into the same shape the EPUB parser produces so the
 * reader UI treats it identically.
 */
export async function getTxtData(filePath) {
  const buf = await readFile(filePath);
  const text = decodeBuffer(buf).replace(/\r\n/g, '\n').trim();
  const title = basename(filePath).replace(/\.txt$/i, '');
  return {
    title,
    author: '',
    publisher: '',
    pageCount: Math.max(1, Math.ceil(text.length / 1000)),
    coverDataUrl: null,
    flows: text ? [{ chapterTitle: title, text }] : [],
  };
}
