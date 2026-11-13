import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { htmlToText } from './epub.mjs';

// PalmDOC (compression type 2) decompression. A compact LZ77-style format.
function decompressPalmDoc(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    let c = src[i++];
    if (c === 0) {
      out.push(0);
    } else if (c >= 0x01 && c <= 0x08) {
      for (let k = 0; k < c && i < n; k++) out.push(src[i++]);
    } else if (c <= 0x7f) {
      out.push(c);
    } else if (c >= 0xc0) {
      out.push(0x20); // space
      out.push(c ^ 0x80);
    } else {
      // 0x80..0xbf: back-reference (low 6 bits are the high part of distance)
      c = ((c & 0x3f) << 8) | (i < n ? src[i++] : 0);
      const dist = (c >> 3) & 0x7ff;
      const len = (c & 0x07) + 3;
      for (let k = 0; k < len; k++) {
        out.push(out[out.length - dist] || 0x20);
      }
    }
  }
  return new Uint8Array(out);
}

function decodeText(buf, encoding) {
  const enc = encoding === 1252 ? 'windows-1252' : 'utf-8';
  try {
    return new TextDecoder(enc, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

/**
 * Parse a MOBI book (PDB container + MOBI header + PalmDOC/uncompressed text)
 * into the same shape as the EPUB parser. Huffman-compressed MOBIs are not
 * supported and raise an error so the book is flagged as unreadable.
 */
export async function getMobiData(filePath) {
  const file = await readFile(filePath);
  if (file.length < 78 + 8) throw new Error('无效的 MOBI 文件');
  const u8 = (off) => file[off];
  const u16 = (off) => file.readUInt16BE(off);
  const u32 = (off) => file.readUInt32BE(off);

  const numRecords = u16(76);
  if (numRecords < 1) throw new Error('MOBI 无记录');

  const recordOffsets = [];
  for (let r = 0; r < numRecords; r++) {
    recordOffsets.push(u32(78 + r * 8));
  }

  const headerStart = recordOffsets[0];
  const compression = u16(headerStart);
  const textLength = u32(headerStart + 4);
  const recordCount = u16(headerStart + 8);

  const hasMobi = file.toString('latin1', headerStart + 16, headerStart + 20) === 'MOBI';
  const encoding = hasMobi ? u32(headerStart + 28) : 65001;

  // Optional full title from the MOBI header.
  let title = '';
  if (hasMobi) {
    const nameOffset = u32(headerStart + 84);
    const nameLength = u32(headerStart + 88);
    if (nameLength > 0 && nameLength < 512) {
      title = decodeText(file.subarray(headerStart + nameOffset, headerStart + nameOffset + nameLength), encoding).trim();
    }
  }
  title = title || basename(filePath).replace(/\.mobi$/i, '');

  // Decompress text records 1 .. recordCount.
  const chunks = [];
  let total = 0;
  for (let r = 1; r <= recordCount && r < numRecords; r++) {
    const start = recordOffsets[r];
    const end = r + 1 < recordOffsets.length ? recordOffsets[r + 1] : file.length;
    if (end <= start) continue;
    let data = file.subarray(start, end);
    if (compression === 2) {
      data = decompressPalmDoc(data);
    } else if (compression === 1) {
      // already raw
    } else {
      throw new Error('MOBI 压缩方式不支持（仅支持无压缩与 PalmDOC）');
    }
    chunks.push(data);
    total += data.length;
    if (total >= textLength) break;
  }

  if (!chunks.length) throw new Error('MOBI 无正文内容');

  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }

  let html = decodeText(merged.subarray(0, Math.min(textLength, merged.length)), encoding);
  // Drop trailing binary junk after the document.
  const close = html.toLowerCase().indexOf('</html>');
  if (close >= 0) html = html.slice(0, close + 7);
  const text = htmlToText(html).trim();

  return {
    title,
    author: '',
    publisher: '',
    pageCount: Math.max(1, Math.ceil(text.length / 1000)),
    coverDataUrl: null,
    flows: text ? [{ chapterTitle: title, text }] : [],
  };
}
