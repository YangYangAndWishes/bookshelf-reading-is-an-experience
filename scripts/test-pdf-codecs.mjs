import {pdfWithJpx} from './fixtures/pdf-codecs/fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createCanvas,DOMMatrix,Path2D,ImageData} from '@napi-rs/canvas';

const fixture=await readFile(new URL('./fixtures/pdf-codecs/gradient.jp2',import.meta.url));
const expected=Uint8Array.from(Array.from({length:256},(_,i)=>[i%16*16,Math.floor(i/16)*16,(i%16+Math.floor(i/16))*8]).flat());
test('both shipped PDF bundles contain the reviewed rebuilt codec, without a standalone reader dependency',async()=>{
  for(const file of ['renderer/pdf/pdf-lib.js','modules/bookshelf/renderer/pdf/pdf-lib.js']){
    const bundle=await readFile(new URL('../'+file,import.meta.url),'utf8');
    assert.match(bundle,/Modified distribution by Bookshelf: rebuilt OpenJPEG\/QuickJS using pinned Emscripten 3\.1\.74/);
    assert.doesNotMatch(bundle,/(?:vendor|modules)\/bookshelf\/node_modules\/pdfjs-dist/);
  }
});
test('PDF pages allow the reviewed WebAssembly decoder while still blocking JavaScript eval',async()=>{
  for(const file of ['renderer/index.html','renderer/pdf/cover-process.html','modules/bookshelf/renderer/index.html']){
    const html=await readFile(new URL('../'+file,import.meta.url),'utf8');
    const policy=/content="([^"]*script-src[^\"]*)"/.exec(html)?.[1];
    assert.ok(policy,'Missing PDF page policy: '+file);
    assert.match(policy,/script-src 'self' 'wasm-unsafe-eval';/);
    assert.doesNotMatch(policy,/'unsafe-eval'/);
  }
});
for(const prefix of ['image_decoders','legacy/image_decoders'])for(const min of ['', '.min']){
  test(`JPEG2000 lossless pixels and malformed input: ${prefix}${min}`,async()=>{
    const {JpxImage}=await import(`pdfjs-dist/${prefix}/pdf.image_decoders${min}.mjs`);
    assert.deepEqual(new Uint8Array(JpxImage.decode(fixture)),expected);
    assert.throws(()=>JpxImage.decode(new Uint8Array([0,1,2,3])),/OpenJPEG|JPX|Jpx|image|decode/i);
    assert.deepEqual(new Uint8Array(JpxImage.decode(fixture)),expected,'Decoder remains usable after failure');
  });
}
for(const prefix of ['build','legacy/build'])for(const min of ['', '.min']){
  test(`QuickJS sandbox init, host bridge and teardown: ${prefix}${min}`,async()=>{
    const previous=globalThis.window,alerts=[];
    globalThis.window={console,URL,CustomEvent,setTimeout,clearTimeout,setInterval,clearInterval,alert:value=>alerts.push(value),dispatchEvent:()=>{}};
    try{
      const {QuickJSSandbox}=await import(`pdfjs-dist/${prefix}/pdf.sandbox${min}.mjs`);
      const sandbox=await QuickJSSandbox();
      try{
        sandbox.create({objects:{},calculationOrder:[],appInfo:{platform:'WIN',language:'ENU'},docInfo:{}});
        sandbox._module.ccall('evalInSandbox',null,['string','number'],['app.alert("blocked without activation");',0]);
        assert.deepEqual(alerts,[]);
        sandbox.dispatchEvent({id:'doc',name:'Open'});
        sandbox._module.ccall('evalInSandbox',null,['string','number'],['app.alert(String(6*7));',0]);
        sandbox.dispatchEvent({id:'doc',name:'Open'});
        sandbox._module.ccall('evalInSandbox',null,['string','number'],['app.alert("书架 Plus");',0]);
        assert.deepEqual(alerts,['42','书架 Plus']);
      }finally{sandbox.nukeSandbox();}
      assert.equal(sandbox._module,null);
    }finally{globalThis.window=previous;}
  });
}
test('PDF worker and shared Canvas render a JPEG2000 page without quality loss',async()=>{
  Object.assign(globalThis,{DOMMatrix,Path2D,ImageData});
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document=await getDocument({data:pdfWithJpx(fixture),useSystemFonts:false}).promise;
  try{
    const page=await document.getPage(1),canvas=createCanvas(16,16),context=canvas.getContext('2d');
    await page.render({canvasContext:context,viewport:page.getViewport({scale:1})}).promise;
    const actual=context.getImageData(0,0,16,16).data;
    for(let i=0;i<256;i++){assert.deepEqual([...actual.slice(i*4,i*4+3)],[...expected.slice(i*3,i*3+3)]);assert.equal(actual[i*4+3],255);}
  }finally{await document.destroy();}
});
