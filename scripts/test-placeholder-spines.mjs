import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ThemeStore} from '../src/themes.mjs';
import {placeholderBook,normalizePlaceholderSpines,normalizeRenderTitles,randomPlaceholderStyle,parseRenderingTitles,formatRenderingTitles,parseRenderingStyles} from '../renderer/js/placeholder-spines.mjs';
import {normalizeScene} from '../renderer/js/scene-model.mjs';
import {backgroundSpineWidths} from '../renderer/js/decoration-background.mjs';
import {visibleDecorationSlots,fillDecorationSlots,SIMPLE_THEME} from '../renderer/js/theme-model.mjs';
test('native titles and repeated slots survive save, export, import and fresh store',async()=>{
 const root=await mkdtemp(new URL('../.smoke-placeholder-',import.meta.url).pathname.replace(/^\/(.:)/,'$1'));
 try{
  const store=new ThemeStore(join(root,'themes'));
  const input={name:'绑定与空槽',spines:{B01:{placeholderTitle:'湖边日记'}},decorations:{D02:{enabled:false}},crossLayer:{X03:{enabled:false}}};
  const theme=await store.save(input,true),again=await store.import(await store.export(theme.id));
  assert.equal(again.spines.B01.placeholderTitle,'湖边日记');assert.notEqual(again.decorations.D02.enabled,false);assert.notEqual(again.crossLayer.X03.enabled,false);
  assert(visibleDecorationSlots(again).includes('D02'));assert(visibleDecorationSlots(again).includes('D01'));
  const fresh=new ThemeStore(join(root,'themes'));assert.equal((await fresh.view(again.id)).spines.B01.placeholderTitle,'湖边日记');
  const legacy=await store.save({name:'旧主题'},true);assert(visibleDecorationSlots(legacy).includes('D02'));assert.equal(placeholderBook(legacy,{backgroundTitles:['旧书名']},0).title,'旧书名');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('bound title, manual override and per-layer stable identity remain independent',()=>{
 const theme={spines:{B01:{placeholderTitle:'湖边日记'},B02:{placeholderTitle:'森林笔记'}}};
 assert.equal(placeholderBook(theme,{backgroundTitles:['旧名']},0,1,{styleId:'B01'}).title,'湖边日记');
 assert.equal(placeholderBook(theme,{},0,1,{styleId:'B02'}).title,'森林笔记');
 assert.equal(placeholderBook(theme,{},0,1,{styleId:'B02',spineText:'手动'}).spineText,'手动');
 const raw={'2:0':{styleId:'B02',spineText:'手动',spinePages:100,spineHeight:300}};
 const scene=normalizeScene({items:[{id:'test',styleId:'X01',layerId:'one',x:0,width:200,span:2,backgroundSpines:raw}]},[{id:'one'},{id:'two'}]);
 assert.deepEqual(scene.items[0].backgroundSpines,raw);assert.equal(scene.items[0].backgroundSpines['1:0'],undefined);
 assert.throws(()=>normalizePlaceholderSpines({'5:0':{}}));assert.throws(()=>normalizePlaceholderSpines({'1:0':{spineDataUrl:'https://invalid.test'}}));
});
test('edited widths reserve room and cannot push the group outside its decoration',()=>{
 const widths=backgroundSpineWidths(200,3,{'1:0':{spinePages:400}},1,{strict:true});
 assert.equal(widths[0],68);assert.equal(widths.reduce((a,b)=>a+b),192);
 assert.throws(()=>backgroundSpineWidths(100,3,{'1:0':{spinePages:1000}},1,{strict:true}),/总宽度/);
 const narrowed=backgroundSpineWidths(100,3,{'1:0':{spinePages:1000}},1);assert(narrowed.reduce((a,b)=>a+b)<=92.001);
});

test('decoration rendering titles stay local across theme and scene persistence',async()=>{
 const root=await mkdtemp(new URL('../.smoke-placeholder-',import.meta.url).pathname.replace(/^\/(.:)/,'$1'));
 try {
  const store=new ThemeStore(join(root,'themes'));
  const theme=await store.save({name:'局部名称',spines:{B01:{placeholderTitle:'默认第一册'}},decorations:{D00:{renderTitles:{B01:'透明装饰物名称'},backgroundSpines:{'1:2':{spineText:'第三本'}}}},crossLayer:{X01:{renderTitles:{B01:'装饰物名称'}}}},true);
  const restored=await store.import(await store.export(theme.id));
  assert.equal(placeholderBook(restored,restored.crossLayer.X01,0,1,{styleId:'B01'}).title,'装饰物名称');
  assert.equal(placeholderBook(restored,restored.decorations.D00,0,1,{styleId:'B01'}).title,'透明装饰物名称');
  assert.equal(placeholderBook(restored,{},0,1,{styleId:'B01'}).title,'默认第一册');
  assert.equal(restored.decorations.D00.backgroundSpines['1:2'].spineText,'第三本');
  assert.equal(restored.spines.B01.placeholderTitle,'默认第一册');
  const scene=normalizeScene({items:[{id:'local',styleId:'X01',layerId:'one',span:1,width:200,x:0,renderTitles:{B01:'仅当前摆件'}}]},[{id:'one'}]);
  assert.equal(placeholderBook(restored,scene.items[0],0,1,{styleId:'B01'}).title,'仅当前摆件');
  assert.deepEqual(normalizeRenderTitles({B01:' '}),{});
  assert.throws(()=>normalizeRenderTitles({B37:'不合法'}));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('seeded random decks are stable, distinct across objects, and keep manual styles',()=>{
 const deck=seed=>Array.from({length:36},(_,i)=>randomPlaceholderStyle(seed,i));
 assert.deepEqual(deck('one'),deck('one'));assert.notDeepEqual(deck('one'),deck('two'));assert.equal(new Set(deck('one')).size,36);
 assert.equal(placeholderBook({}, {placeholderSeed:'one'},0,1,{styleId:'B17'}).styleId,'B17');
 const e=[{styleId:'B01',title:'一'},{styleId:'B07',title:'二'}];
 assert.deepEqual(parseRenderingTitles(' “一", ＂二” ',e),[{title:'一'},{title:'二'}]);
 assert.equal(formatRenderingTitles(e),'"一", "二"');
 for(const s of ['一,二','"一"','"一";"二"'])assert.throws(()=>parseRenderingTitles(s,e));
 assert.deepEqual(parseRenderingStyles('b1，Ｂ０７, B36',3),['B01','B07','B36']);
 for(const s of ['B00,B07','B37,B07','B01;B07','B01','B01,,B07'])assert.throws(()=>parseRenderingStyles(s,2));
});


test('vacant decoration slots cycle independently, preserve D00 and do not alias donors',()=>{
 const t=fillDecorationSlots({decorations:{D00:{color:'transparent'},D02:{color:'#123456',artwork:{scale:1}},D05:{color:'#abcdef'},D36:{enabled:false}},crossLayer:{X04:{visual:'pothos',span:2},X12:{enabled:false}}});
 assert.equal(Object.keys(t.decorations).length,37);assert.equal(Object.keys(t.crossLayer).length,12);
 assert.equal(t.decorations.D01.color,'#123456');assert.equal(t.decorations.D03.color,'#abcdef');assert.equal(t.decorations.D04.color,'#123456');assert.equal(t.crossLayer.X12.visual,'pothos');
 assert.equal(t.decorations.D00.color,'transparent');assert(Object.values(t.decorations).every(r=>!r.visual));assert(Object.values(t.crossLayer).every(r=>!r.color));
 t.decorations.D01.artwork.scale=2;assert.equal(t.decorations.D02.artwork.scale,1);
 const before=structuredClone(t);assert.deepEqual(fillDecorationSlots(t),before);
 const empty=fillDecorationSlots({decorations:{D01:{enabled:false}},crossLayer:{X01:{enabled:false}}});assert.deepEqual(empty.decorations.D01,SIMPLE_THEME.decorations.D01);assert.deepEqual(empty.crossLayer.X01,SIMPLE_THEME.crossLayer.X01);
});

test('legacy disabled slots are filled for display without rewriting the saved file',async()=>{
 const root=await mkdtemp(new URL('../.smoke-placeholder-',import.meta.url).pathname.replace(/^\/(.:)/,'$1'));
 try{
  const {writeFile,readFile}=await import('node:fs/promises');const store=new ThemeStore(join(root,'themes'));
  const t=await store.save({name:'旧空槽',decorations:{D01:{color:'#123456'}},crossLayer:{X01:{color:'#abcdef',span:2}}},true);
  const raw=await store.read(t.id);raw.decorations.D36={enabled:false,color:'transparent'};raw.crossLayer.X12={enabled:false,color:'transparent'};
  const file=join(root,'themes',t.id,'theme.json'),bytes=JSON.stringify(raw);await writeFile(file,bytes);
  const view=await store.view(t.id);assert.equal(view.decorations.D36.color,'#123456');assert.equal(view.crossLayer.X12.color,'#abcdef');assert.equal(await readFile(file,'utf8'),bytes);
 }finally{await rm(root,{recursive:true,force:true});}
});
