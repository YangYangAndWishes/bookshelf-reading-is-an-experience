// Header inspection only: no bitmap allocation or decompression. Unknown
// variants continue through the existing decoder, which remains authoritative.
export function imageDimensions(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const ascii=(offset,text)=>offset+text.length<=bytes.length&&[...text].every((c,i)=>bytes[offset+i]===c.charCodeAt(0));
  if(bytes.length>=24&&bytes[0]===137&&ascii(1,'PNG\r\n\x1a\n')&&ascii(12,'IHDR'))return {width:view.getUint32(16),height:view.getUint32(20)};
  if(bytes.length>=10&&(ascii(0,'GIF87a')||ascii(0,'GIF89a')))return {width:view.getUint16(6,true),height:view.getUint16(8,true)};
  if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216) {
    let offset=2;
    while(offset+1<bytes.length) {
      if(bytes[offset++]!==255)return null;
      while(bytes[offset]===255)offset++;
      const marker=bytes[offset++];
      if(marker===0xd9||marker===0xda)return null;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(offset+2>bytes.length)return null;
      const length=view.getUint16(offset);
      if(length<2||offset+length>bytes.length)return null;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&length>=7)return {width:view.getUint16(offset+5),height:view.getUint16(offset+3)};
      offset+=length;
    }
  }
  if(bytes.length>=20&&ascii(0,'RIFF')&&ascii(8,'WEBP')) {
    const uint24=offset=>bytes[offset]+bytes[offset+1]*256+bytes[offset+2]*65536;
    for(let offset=12;offset+8<=bytes.length;) {
      const length=view.getUint32(offset+4,true),data=offset+8;
      if(data+length>bytes.length)return null;
      if(ascii(offset,'VP8X')&&length>=10)return {width:1+uint24(data+4),height:1+uint24(data+7)};
      if(ascii(offset,'VP8L')&&length>=5&&bytes[data]===0x2f) {
        const bits=view.getUint32(data+1,true);return {width:1+(bits&0x3fff),height:1+((bits>>>14)&0x3fff)};
      }
      if(ascii(offset,'VP8 ')&&length>=10&&ascii(data+3,'\x9d\x01\x2a'))return {width:view.getUint16(data+6,true)&0x3fff,height:view.getUint16(data+8,true)&0x3fff};
      offset=data+length+(length%2);
    }
  }
  return null;
}
