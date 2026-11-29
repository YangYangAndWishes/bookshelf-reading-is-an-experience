import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyGbkFamily,readerGlyphs} from './pdf-legacy-glyphs.mjs';

const simple={type:'TrueType',baseEncodingName:'WinAnsiEncoding'};
test('a wrong single-byte encoding and a GBK font identity are both required',()=>{
  assert.match(legacyGbkFamily('ËÎÌå',simple),/SimSun/); // 宋体 in the source font dictionary
  for(const properties of [{composite:true},{type:'Type3'},{hasIncludedToUnicodeMap:true},
    {baseEncodingName:'MacRomanEncoding'},{differences:['A']}])
    assert.equal(legacyGbkFamily('ËÎÌå',{...simple,...properties}),null);
  for(const name of ['Arial','Garamond','宋体','é','Times-Roman','FangSong'])assert.equal(legacyGbkFamily(name,simple),null);
});

test('verified GBK pairs share a single painted and selectable glyph with both byte advances',()=>{
  class Glyph{
    constructor(originalCharCode,fontChar,unicode,accent,width){
      Object.assign(this,{originalCharCode,fontChar,unicode,accent,width});
    }
  }
  const bytes=Buffer.from('41cef7b7bdd5dcd1a7cab72c203230323620b5da814020fe39','hex');
  const raw=Array.from(bytes,b=>new Glyph(b,String.fromCharCode(b),String.fromCharCode(b),null,b+100));
  const font={charsToGlyphs:()=>raw};
  assert.equal(readerGlyphs(font,bytes),raw);
  font.readerGbkFamily='SimSun, serif';
  const output=readerGlyphs(font,bytes);
  assert.match(output.map(g=>g.unicode).join(''),/^A西方哲学史, 2026 第/);
  assert.equal(output.map(g=>g.fontChar).join(''),output.map(g=>g.unicode).join(''));
  assert.equal(output[0],raw[0]);
  assert.equal(output[1].width,raw[1].width+raw[2].width);
  assert.equal(output.reduce((n,g)=>n+g.width,0),raw.reduce((n,g)=>n+g.width,0));
  assert.equal(output.reduce((n,g)=>n+(g.readerGbkFamily?2:1),0),raw.length);
  assert.equal(output.at(-2),raw.at(-2)); // No guessing the invalid FE 39 pair.
  assert.equal(output.at(-1),raw.at(-1));
});
