// Generates a small library of sample books (PDF and EPUB) under samples/bookshelf
// so the app can be tested without any external files.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { createCanvas } from '@napi-rs/canvas';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, '..', 'samples', 'bookshelf');
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------------------
// PDF generation (minimal but valid, with a correct xref table)
// ---------------------------------------------------------------------------
function contentStream(text, size = 24) {
  const data = `BT /F1 ${size} Tf 72 770 Td (${text}) Tj ET`;
  return { length: Buffer.byteLength(data, 'latin1'), data };
}

function buildPdf({ title, author, publisher, pages: pageTexts }) {
  const objects = [];
  const n = pageTexts.length;
  const kids = pageTexts.map((_, i) => `${3 + i} 0 R`).join(' ');
  const firstContentObj = 3 + n; // first content stream object number
  const fontObj = firstContentObj + n;
  const infoObj = fontObj + 1;

  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);

  for (let i = 0; i < n; i++) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
        `/Resources << /Font << /F1 ${fontObj} 0 R >> >> ` +
        `/Contents ${firstContentObj + i} 0 R >>`,
    );
  }

  for (let i = 0; i < n; i++) {
    const s = contentStream(pageTexts[i]);
    objects.push(`<< /Length ${s.length} >>\nstream\n${s.data}\nendstream`);
  }

  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
  objects.push(
    `<< /Title (${title}) /Author (${author}) /Publisher (${publisher}) >>`,
  );

  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(body, 'latin1');
  const total = objects.length + 1;
  body += `xref\n0 ${total}\n`;
  body += '0000000000 65535 f \n';
  for (const off of offsets) {
    body += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoObj} 0 R >>\n`;
  body += `startxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(body, 'latin1');
}

const pdfBooks = [
  {
    title: 'The Signal and the Noise',
    author: 'Nate Silver',
    publisher: 'Penguin Press',
    pages: ['Chapter One', 'Chapter Two', 'Chapter Three', 'Chapter Four', 'Chapter Five'],
  },
  {
    title: 'A Brief History of Time',
    author: 'Stephen Hawking',
    publisher: 'Bantam Books',
    pages: ['Our Picture of the Universe', 'Space and Time', 'Black Holes', 'The Arrow of Time'],
  },
  {
    title: 'The Design of Everyday Things',
    author: 'Don Norman',
    publisher: 'Basic Books',
    pages: ['The Psychopathology', 'The Psychology', 'Knowledge in the Head', 'Knowing What to Do'],
  },
  {
    title: 'Sapiens',
    author: 'Yuval Noah Harari',
    publisher: 'Harper',
    pages: ['An Animal of No Significance', 'The Tree of Knowledge', 'A Day in the Life', 'The Flood'],
  },
];

for (const book of pdfBooks) {
  const name = `${book.title}.pdf`;
  writeFileSync(join(outDir, name), buildPdf(book));
  console.log('wrote PDF:', name);
}

// ---------------------------------------------------------------------------
// EPUB generation
// ---------------------------------------------------------------------------
function makeCoverPng(title, author, color) {
  const w = 300;
  const h = 426; // ~ A5-ish ratio
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f5f0e6';
  ctx.fillRect(20, 20, w - 40, h - 40);
  ctx.fillStyle = color;
  ctx.fillRect(20, 20, w - 40, 8);
  ctx.fillStyle = '#1c1c1c';
  ctx.font = 'bold 30px serif';
  ctx.textAlign = 'center';
  wrapText(ctx, title, w / 2, 170, w - 90, 38);
  ctx.font = '20px serif';
  ctx.fillStyle = '#444444';
  ctx.fillText(author, w / 2, 330);
  return canvas.toBuffer('image/png');
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, yy);
      line = word;
      yy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, yy);
}

function chapter(title, paragraphs) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${title}</title></head>
<body>
<h1>${title}</h1>
${paragraphs.map((p) => `<p>${p}</p>`).join('\n')}
</body>
</html>`;
}

function buildEpub({ title, author, publisher, coverColor, chapters }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip'));

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  zip.addFile('META-INF/container.xml', Buffer.from(container, 'utf8'));

  const manifestItems = chapters
    .map(
      (c, i) =>
        `    <item id="ch${i + 1}" href="chapter${i + 1}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join('\n');
  const spineItems = chapters
    .map((_, i) => `    <itemref idref="ch${i + 1}"/>`)
    .join('\n');

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:${title.replace(/\W/g, '').toLowerCase()}</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:publisher>${publisher}</dc:publisher>
    <dc:language>en</dc:language>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>
${manifestItems}
  </manifest>
  <spine>
${spineItems}
  </spine>
</package>`;
  zip.addFile('OEBPS/content.opf', Buffer.from(opf, 'utf8'));
  zip.addFile('OEBPS/cover.png', makeCoverPng(title, author, coverColor));

  chapters.forEach((c, i) => {
    zip.addFile(`OEBPS/chapter${i + 1}.xhtml`, Buffer.from(chapter(c.title, c.paragraphs), 'utf8'));
  });

  return zip.toBuffer();
}

const longLorem =
  'The quiet library held a thousand untold stories, each one waiting for a reader to turn its first page and begin a journey that no one else would ever take. ';

const epubBooks = [
  {
    title: 'The Alchemist',
    author: 'Paulo Coelho',
    publisher: 'HarperOne',
    coverColor: '#c0653a',
    chapters: [
      { title: 'Part One', paragraphs: [longLorem.repeat(6), longLorem.repeat(6)] },
      { title: 'Part Two', paragraphs: [longLorem.repeat(6), longLorem.repeat(6), longLorem.repeat(6)] },
      { title: 'Part Three', paragraphs: [longLorem.repeat(6), longLorem.repeat(6)] },
    ],
  },
  {
    title: 'Norwegian Wood',
    author: 'Haruki Murakami',
    publisher: 'Vintage',
    coverColor: '#3a6ea5',
    chapters: [
      { title: 'Chapter 1', paragraphs: [longLorem.repeat(6), longLorem.repeat(6)] },
      { title: 'Chapter 2', paragraphs: [longLorem.repeat(6), longLorem.repeat(6), longLorem.repeat(6)] },
      { title: 'Chapter 3', paragraphs: [longLorem.repeat(6), longLorem.repeat(6)] },
      { title: 'Chapter 4', paragraphs: [longLorem.repeat(6), longLorem.repeat(6)] },
    ],
  },
];

for (const book of epubBooks) {
  const name = `${book.title}.epub`;
  writeFileSync(join(outDir, name), buildEpub(book));
  console.log('wrote EPUB:', name);
}

// --- TXT sample ----------------------------------------------------------
const txtText =
  '第一章\n\n' +
  longLorem.repeat(8) +
  '\n\n第二章\n\n' +
  longLorem.repeat(8);
writeFileSync(join(outDir, 'Sample Notes.txt'), Buffer.from(txtText, 'utf8'));
console.log('wrote TXT: Sample Notes.txt');

// --- MOBI sample (uncompressed) -----------------------------------------
function buildMobi({ title, html }) {
  const htmlBuf = Buffer.from(html, 'utf8');
  const titleBuf = Buffer.from(title, 'utf8');
  const mobiHeaderLen = 232;
  const record0Len = 16 + mobiHeaderLen + titleBuf.length;
  const record0 = Buffer.alloc(record0Len);
  record0.writeUInt16BE(1, 0); // compression = none
  record0.writeUInt16BE(0, 2);
  record0.writeUInt32BE(htmlBuf.length, 4); // text length
  record0.writeUInt16BE(1, 8); // one text record
  record0.writeUInt16BE(4096, 10);
  record0.writeUInt16BE(0, 12);
  record0.writeUInt16BE(0, 14);
  record0.write('MOBI', 16, 'latin1');
  record0.writeUInt32BE(mobiHeaderLen, 20);
  record0.writeUInt32BE(2, 24); // mobi type = book
  record0.writeUInt32BE(65001, 28); // utf-8
  record0.writeUInt32BE(16 + mobiHeaderLen, 84); // full name offset (in record 0)
  record0.writeUInt32BE(titleBuf.length, 88); // full name length
  titleBuf.copy(record0, 16 + mobiHeaderLen);

  const record0Offset = 94; // 78 header + 2 * 8 record info
  const record1Offset = record0Offset + record0.length;
  const pdb = Buffer.alloc(record1Offset + htmlBuf.length);
  pdb.write('BOOKMOBI', 0, 'latin1');
  pdb.writeUInt32BE(0x424f4f4b, 60); // type BOOK
  pdb.writeUInt32BE(0x4d4f4249, 64); // creator MOBI
  pdb.writeUInt16BE(2, 76);
  pdb.writeUInt32BE(record0Offset, 78);
  pdb.writeUInt32BE(0, 82);
  pdb.writeUInt32BE(record1Offset, 86);
  pdb.writeUInt32BE(0, 90);
  record0.copy(pdb, record0Offset);
  htmlBuf.copy(pdb, record1Offset);
  return pdb;
}

const mobiHtml =
  '<html><head><title>Sample Mobi Book</title></head><body>' +
  '<h1>Chapter One</h1><p>' + longLorem.repeat(8) + '</p>' +
  '<h1>Chapter Two</h1><p>' + longLorem.repeat(8) + '</p>' +
  '</body></html>';
writeFileSync(join(outDir, 'Sample Mobi Book.mobi'), buildMobi({ title: 'Sample Mobi Book', html: mobiHtml }));
console.log('wrote MOBI: Sample Mobi Book.mobi');

// --- Markdown sample -----------------------------------------------------
const fence = '```';
const mdLines = [
  '---',
  'title: Sample Markdown Book',
  'author: DeepSeek',
  'cover: Sample Markdown Book-cover.png',
  '---',
  '',
  '# 第一章 起',
  '',
  '这是 **粗体**、*斜体*、`行内代码` 与 [链接](https://example.com) 的示例。',
  '段落里的符号 ~~删除线~~ 也会被清理。',
  '',
  '- 列表项一',
  '- 列表项二',
  '',
  '> 引用一行。',
  '',
  fence + 'js',
  'const a = 1 * 2; // 代码块里的 * 与 _snake_case_ 不应被当成 Markdown',
  fence,
  '',
  longLorem.repeat(5),
  '',
  '# 第二章 承',
  '',
  '| 列A | 列B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '1. 有序项一',
  '2. 有序项二',
  '',
  longLorem.repeat(5),
  '',
  '# 第三章 转',
  '',
  longLorem.repeat(5),
  '',
];
writeFileSync(join(outDir, 'Sample Markdown Book.md'), Buffer.from(mdLines.join('\n'), 'utf8'));
writeFileSync(
  join(outDir, 'Sample Markdown Book-cover.png'),
  makeCoverPng('Sample Markdown Book', 'DeepSeek', '#4a6b52'),
);
console.log('wrote MD: Sample Markdown Book.md (+ cover png)');

console.log('\nSample library written to', outDir);
