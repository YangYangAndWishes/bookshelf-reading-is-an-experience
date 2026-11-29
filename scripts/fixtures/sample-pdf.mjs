function contentStream(page, size = 24) {
  const data = typeof page==='string'?`BT /F1 ${size} Tf 72 770 Td (${page}) Tj ET`:page.content;
  return { length: Buffer.byteLength(data, 'latin1'), data };
}

export function buildPdf({ title, author, publisher, pages: pageTexts }) {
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
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageTexts[i].width??595} ${pageTexts[i].height??842}] ` +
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
