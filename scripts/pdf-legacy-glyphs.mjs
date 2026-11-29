// Some simple Chinese fonts advertise WinAnsi but encode their name and
// glyphs as GBK byte pairs. Work on original PDF bytes, before extraction.
const gbk=new TextDecoder('gbk',{fatal:true});
export function legacyGbkFamily(name,properties){
  if(properties.type!=='TrueType'||properties.composite||properties.hasIncludedToUnicodeMap||
     properties.baseEncodingName!=='WinAnsiEncoding'||properties.differences?.length)return null;
  if(!/^[\x00-\xff]+$/.test(name))return null;
  const declaresGbk=/(?:^|[-_])GB(?:2312|K)(?:$|[-_])/i.test(name);
  if(!/[^\x00-\x7f]/.test(name)&&!declaresGbk)return null;
  try{
    const family=gbk.decode(Uint8Array.from(name,c=>c.charCodeAt(0)));
    if(/仿宋|FangSong/i.test(family))return 'FangSong, STFangsong, serif';
    if(/楷|KaiTi/i.test(family))return 'KaiTi, STKaiti, serif';
    if(/黑体|雅黑/.test(family))return 'SimHei, "Microsoft YaHei", sans-serif';
    if(/宋|明体|細明體|隶书|魏碑/.test(family)||declaresGbk)return 'SimSun, "Songti SC", serif';
  }catch{}
  return null;
}

const repairedRuns=new WeakMap();
export function readerGlyphs(font,source){
  const original=font.charsToGlyphs(source);
  if(!font.readerGbkFamily)return original;
  if(repairedRuns.has(original))return repairedRuns.get(original);
  const glyphs=[];
  for(let i=0;i<original.length;i++){
    const first=original[i],second=original[i+1];
    const a=first.originalCharCode,b=second?.originalCharCode;
    if(a>=0x81&&a<=0xfe&&b>=0x40&&b<=0xfe&&b!==0x7f){
      let char;
      try{char=gbk.decode(Uint8Array.of(a,b));}catch{}
      // A1–A9 are the standard GB2312 symbol rows (including the middle dot).
      const standardSymbol=a>=0xa1&&a<=0xa9&&b>=0xa1&&b<=0xfe&&char&&!/\p{Co}/u.test(char);
      if(char&&(standardSymbol||/^[\p{Script=Han}\u3000-\u303f\uff01-\uff60\u2010-\u2026]$/u.test(char))){
        const glyph=new first.constructor(a*256+b,char,char,null,first.width+second.width,undefined,undefined,false,true);
        glyph.readerGbkFamily=font.readerGbkFamily;
        glyphs.push(glyph);i++;continue;
      }
      // This pair cannot be established as Chinese. Keep both source glyphs.
      glyphs.push(first,second);i++;continue;
    }
    glyphs.push(first);
  }
  repairedRuns.set(original,glyphs);
  return glyphs;
}
