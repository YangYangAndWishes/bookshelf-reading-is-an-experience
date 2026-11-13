export function pdfWithJpx(fixture){
  const content=Buffer.from('q 16 0 0 16 0 0 cm /Im0 Do Q');
  const stream=(dictionary,data)=>Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`),data,Buffer.from('\nendstream')]);
  const objects=[Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),Buffer.from('<< /Type /Pages /Count 1 /Kids [3 0 R] >>'),Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 16 16] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'),stream('/Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode',fixture),stream('',content)];
  const chunks=[Buffer.from('%PDF-1.7\n')],offsets=[0];let offset=chunks[0].length;
  objects.forEach((body,i)=>{offsets.push(offset);const b=Buffer.concat([Buffer.from(`${i+1} 0 obj\n`),body,Buffer.from('\nendobj\n')]);chunks.push(b);offset+=b.length;});
  chunks.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`));
  return new Uint8Array(Buffer.concat(chunks));
}
