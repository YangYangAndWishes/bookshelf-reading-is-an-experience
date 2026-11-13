import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {normalizeThemeImage} from '../src/image-normalizer.mjs';
import {ThemeStore} from '../src/themes.mjs';
import {THEME_RESOURCE_POLICY as policy,themeImageSize,assertThemeImageInput,assertThemeAnimation} from '../renderer/js/theme-resource-limits.mjs';
import {shelfView} from '../renderer/js/shelf-view.mjs';

function image(width,height){
  const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  ctx.fillStyle='#856342';ctx.fillRect(0,0,width,height);
  ctx.fillStyle='#bbaacc';ctx.fillRect(width-1,height-1,1,1);
  return canvas.toDataURL('image/png');
}
test('resource envelopes cover default UHD physical layout, regardless of importer screen',()=>{
  const view=shelfView({width:3840,height:2160},{});
  assert.equal(view.scale,2);assert.equal(view.referenceHeight,876);
  assert.deepEqual(policy.images,{spines:[2000,796],decorations:[2816,850],crossLayer:[2816,1752],shelf:[2880,44],background:[3840,2160],foreground:[3840,2160],plaque:[2880,34]});
  assert.deepEqual(themeImageSize(512,1024,'spines'),{width:398,height:796});
  assert.deepEqual(themeImageSize(7680,4320,'background'),{width:3840,height:2160});
  assert.doesNotThrow(()=>assertThemeImageInput(policy.maxImageBytes,3840,2160));
  assert.throws(()=>assertThemeImageInput(policy.maxImageBytes+1),/64 MiB/);
  assert.throws(()=>assertThemeImageInput(1,10000,10000),/4000 万/);
  assert.doesNotThrow(()=>assertThemeAnimation(3840*2160*30,3000,30));
  assert.throws(()=>assertThemeAnimation(3840*2160*31,3100,31),/不会自动降低/);
});
test('native normalization preserves each category at its actual UHD envelope',async()=>{
  for(const [category,[width,height]]of Object.entries(policy.images)){
    const result=await normalizeThemeImage(image(width,height),category);
    const decoded=await loadImage(result);
    assert.equal(decoded.width,width,category);assert.equal(decoded.height,height,category);
  }
});
test('source PNG files above the old 24MiB budget are accepted without shrinking small artwork',async()=>{
  const small=Buffer.from(image(3,5).split(',')[1],'base64');
  const padded=Buffer.concat([small,Buffer.alloc(25*1024*1024)]);
  const output=await normalizeThemeImage('data:image/png;base64,'+padded.toString('base64'),'foreground');
  const decoded=await loadImage(output);assert.equal(decoded.width,3);assert.equal(decoded.height,5);
});
test('D and X cross-layer resources and UHD animation survive save, copy and ZIP import',async()=>{
  const root=await mkdtemp(fileURLToPath(new URL('../.smoke-resource-',import.meta.url)));
  try{
    const store=new ThemeStore(root),uhd=image(3840,2160),cross=image(1000,1752);
    const frames=Array.from({length:4},()=>({image:uhd,duration:100}));
    const theme=await store.save({name:'UHD resources',background:{image:uhd},foreground:[{image:uhd,useBuiltinInteraction:false,animation:{frames}}],decorations:{D01:{image:cross,span:2},D02:{image:cross,span:1}},crossLayer:{X01:{image:cross,span:2}}},true);
    assert.equal(theme.background.imageWidth,3840);assert.equal(theme.background.imageHeight,2160);
    assert.equal(theme.decorations.D01.imageHeight,1752);assert.equal(theme.decorations.D02.imageHeight,850);
    assert.equal(theme.crossLayer.X01.asset,theme.decorations.D01.asset);
    assert.equal(theme.foreground[0].imageWidth,3840);assert.equal(theme.foreground[0].imageHeight,2160);
    assert.equal(theme.foreground[0].animation.frames.length,4);
    const before=await readFile(join(root,theme.id,theme.background.asset));
    const imported=await store.import(await store.export(theme.id));
    assert.deepEqual(await readFile(join(root,imported.id,imported.background.asset)),before);
    assert.deepEqual(imported.foreground,theme.foreground);
    const copy=await store.save({...imported,name:'UHD copy'},true);
    assert.equal(copy.foreground[0].asset,theme.foreground[0].asset);
    const over=Array.from({length:31},()=>({image:uhd,duration:100}));
    await assert.rejects(store.save({name:'Too much animation',foreground:[{image:uhd,animation:{frames:over}}]},true),/不会自动降低/);
  }finally{await rm(root,{recursive:true,force:true});}
});
