import { normalizeArtwork, cropFromPoints, moveCrop } from '../renderer/js/artwork-model.mjs';
import { foregroundPlacement, resizeForeground } from '../renderer/js/foreground-editor.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { decorationGeometry, normalizeScene, sceneReservations, freeShelfIntervals, isCrossLayerDecoration } from '../renderer/js/scene-model.mjs';
import { decorationBackgroundLayers, backgroundSpinePlan } from '../renderer/js/decoration-background.mjs';
import { planGroupFlow, orderSpinesForMove, SPINE_METRICS, realSpineWidth, pagesFromWidth } from '../src/shelf-layout.mjs';
import { previewShelf } from '../src/preview-layout.mjs';

const layers = ['a', 'b', 'c'].map(id => ({ id }));
const plant = { id: 'pothos', styleId:'X01',width:260,span:2, layerId: 'b', x: 570 };
const book = (id, width) => ({ path: id, spinePages: pagesFromWidth(width) });

test('fake spine count respects real spine width limits before visual scaling',()=>{
  assert.deepEqual(backgroundSpinePlan(100,2),{count:2,width:47.5,gap:3,error:null});
  assert.equal(backgroundSpinePlan(100,5).error,'下限');
  assert.equal(backgroundSpinePlan(1200,1).error,'上限');
  assert.equal(backgroundSpinePlan(1200,2).error,null);
  assert.equal(backgroundSpinePlan(1408,67).error,null);
  assert.equal(backgroundSpinePlan(1408,68).error,'下限');
  assert.equal(backgroundSpinePlan(100,2.5).error,'下限');
  assert.equal(backgroundSpinePlan(100,0).error,'下限');
  assert.equal(backgroundSpinePlan(260).count,6);
});

test('preview reflows cloned book reservations without writing original shelf geometry',()=>{
  const original={layers:layers.map(l=>({...l,group:'g'})),books:[{...book('one',800),id:'one',group:'g',layer:'b'},{...book('two',800),id:'two',group:'g',layer:'c'}],scene:{items:[]},metrics:SPINE_METRICS};
  const before=structuredClone(original),layout={items:[{...plant,x:0,width:900}]};
  const shown=previewShelf(original,layout);
  assert.deepEqual(original,before);
  assert.equal(shown.scene.items[0].width,900);
  assert.equal(shown.books.length,original.books.length);
  assert.equal(shown.books[0].layer,'a');
  assert.ok(shown.layers.length>original.layers.length);
  assert.ok(shown.books.every(book=>shown.layers.some(row=>row.id===book.layer)));
  assert.deepEqual(previewShelf(original),original);
  assert.throws(()=>previewShelf(original,{items:[{...plant,span:4}]}),/连续/);
  assert.deepEqual(original,before);
});

test('cross-layer mode can occupy only the final shelf and extend to its lower board edge',()=>{
  const normal=decorationGeometry({span:1},0,.3),cross=decorationGeometry({span:1,crossLayerEnabled:true},0,.3);
  assert.deepEqual(normal,cross);assert.equal(cross.height,375);assert.equal(cross.anchorHeight,353);
  assert.equal(cross.height-cross.anchorHeight,22);assert.equal(cross.width/cross.height,.3);
  const scene=normalizeScene({items:[{id:'single-cross',styleId:'D01',layerId:'c',x:0,...cross}]},layers);
  assert.equal(scene.items[0].crossLayerEnabled,true);assert.deepEqual([...sceneReservations(layers,scene.items).keys()],['c']);
  assert.deepEqual(normalizeScene(JSON.parse(JSON.stringify(scene)),layers),scene);
  assert.equal(isCrossLayerDecoration({span:1}),true);assert.equal(isCrossLayerDecoration({span:1,crossLayerEnabled:false}),true);assert.equal(isCrossLayerDecoration({span:2}),true);
  assert.throws(()=>normalizeScene({items:[{...plant,crossLayerEnabled:false}]},layers),/不一致/);
});

test('decoration instance effects survive saving independently and reject executable values',()=>{
  const raw={items:[{...plant,useBuiltinInteraction:true,interaction:'bounce'},{id:'neighbor',styleId:'D01',span:1,width:50,layerId:'a',x:0}]};
  const scene=normalizeScene(raw,layers);
  assert.equal(scene.items[0].interaction,'bounce');assert.equal(scene.items[0].useBuiltinInteraction,true);
  assert.equal(scene.items[1].interaction,undefined);assert.equal(scene.items[1].useBuiltinInteraction,undefined);
  assert.deepEqual(normalizeScene(JSON.parse(JSON.stringify(scene)),layers),scene);
  assert.equal(normalizeScene({items:[{...plant,useBuiltinInteraction:false,interaction:'sway'}]},layers).items[0].useBuiltinInteraction,false);
  for(const patch of [{interaction:'fade-out'},{interaction:'script'},{useBuiltinInteraction:'true'}])assert.throws(()=>normalizeScene({items:[{...plant,...patch}]},layers),/动效/);
});

test('multi-layer fake books preserve legacy themes and explicit instance overrides',()=>{
  assert.deepEqual(decorationBackgroundLayers({backgroundLayer:2},3),[2]);
  assert.deepEqual(decorationBackgroundLayers({backgroundLayers:[3,1,2,2],backgroundLayer:2},3),[1,2,3]);
  assert.deepEqual(decorationBackgroundLayers({backgroundLayers:[],backgroundLayer:2,backgroundBooks:true},3),[]);
  const scene=normalizeScene({items:[{...plant,backgroundLayers:[2,1,2],spanOverride:true}]},layers);
  assert.deepEqual(scene.items[0].backgroundLayers,[1,2]);assert.equal(scene.items[0].spanOverride,true);
  assert.deepEqual(normalizeScene(JSON.parse(JSON.stringify(scene)),layers),scene);
  assert.throws(()=>normalizeScene({items:[{...plant,backgroundLayers:[3]}]},layers),/假书脊层号/);
  assert.throws(()=>normalizeScene({items:[{...plant,backgroundLayers:'all'}]},layers),/假书脊层号/);
});

test('one anchored plant reserves the same column on exactly two layers', () => {
  const scene = normalizeScene({ chairCat: true, items: [plant] }, layers);
  const reservations = sceneReservations(layers, scene.items);
  assert.equal(reservations.has('a'), false);
  assert.deepEqual(reservations.get('b').map(({start,end}) => [start,end]), [[570,830]]);
  assert.deepEqual(reservations.get('c').map(({start,end}) => [start,end]), [[570,830]]);
  assert.deepEqual(freeShelfIntervals(reservations.get('b')), [{start:0,end:567},{start:833,end:1408}]);
  assert.deepEqual(scene.items[0], plant);
});

test('reject overlapping, off-shelf, unsupported or orphaned decorations before saving', () => {
  for (const items of [[{...plant,layerId:'c'}], [{...plant,x:1200}], [{...plant,styleId:'script'}], [plant, {...plant,id:'second',x:700}], [plant,plant]]) {
    assert.throws(() => normalizeScene({ items }, layers));
  }
});

test('priority reservations retain book order and route wide books to later layers', () => {
  const group = [...layers, {id:'d'}];
  const items = [book('first',1000), book('second',600), book('third',180)];
  const plan = planGroupFlow(group, items, SPINE_METRICS, sceneReservations(group,[plant]));
  assert.equal(plan.layerIndex.get('first'),0);
  assert.equal(plan.layerIndex.get('second'),3);
  assert.equal(plan.layerIndex.get('third'),3);
  assert.equal(plan.layerIndex.size,items.length);
  assert.equal(plan.extraLayers,0);
});

test('books pack both sides of a decoration without intersecting reserved space', () => {
  const items = Array.from({length:24},(_,i)=>book(`book-${i}`,180));
  const reserved = sceneReservations(layers,[plant]);
  const plan = planGroupFlow(layers,items,SPINE_METRICS,reserved);
  const used = new Map();
  for (const item of items) {
    const index = plan.layerIndex.get(item.path), region = plan.regions.get(item.path);
    const key = `${index}:${region.start}`;
    const previous = used.get(key) || 0;
    const width = previous + (previous ? 3 : 0) + realSpineWidth(item);
    assert.ok(width <= region.end - region.start);
    used.set(key,width);
    for (const r of reserved.get(layers[index]?.id) || []) assert.ok(region.end <= r.start || region.start >= r.end);
  }
  assert.ok([...used.keys()].includes('1:833'));
  assert.equal(plan.layerIndex.size,24);
  assert.ok(plan.extraLayers > 0);
});

test('removing all reservations restores the original book flow', () => {
  const items = Array.from({length:24},(_,i)=>book(`book-${i}`,180));
  const plain = planGroupFlow(layers,items);
  const restored = planGroupFlow(layers,items,SPINE_METRICS,sceneReservations(layers,[]));
  assert.deepEqual(restored,plain);
  assert.equal(normalizeScene({chairCat:false,items:[]},layers).initialized,true);
});

test('fully reserved rows cannot trap layout and shared IDs do not couple instances', () => {
  const reservations = new Map([['a',[{start:0,end:1408}]],['b',[{start:0,end:1408}]]]);
  const result = planGroupFlow(layers,[book('wide',1000)],SPINE_METRICS,reservations);
  assert.equal(result.layerIndex.get('wide'),2);
  const scene = normalizeScene({items:[plant,{...plant,id:'other',x:100}]},layers);
  scene.items[0].x = 900;
  assert.equal(scene.items[1].x,100);
});

test('legacy plant migrates to a theme slot without retaining fixed visual state', () => {
  const result = normalizeScene({chairCat:true,items:[{id:'legacy',kind:'pothos',layerId:'a',x:200}]},layers);
  assert.deepEqual(result.items[0], {id:'legacy',styleId:'X01',layerId:'a',x:200,width:260,span:2});
  assert.equal('chairCat' in result,false);
});

test('arbitrary slots reserve their saved geometry across three or four rows', () => {
  const four = [...layers,{id:'d'}];
  const scene = normalizeScene({items:[{id:'custom',styleId:'X12',width:400,span:4,layerId:'a',x:700}]},four);
  for(const rows of sceneReservations(four,scene.items).values()) assert.deepEqual(rows.map(r=>[r.start,r.end]),[[700,1100]]);
  assert.equal(sceneReservations(four,scene.items).size,4);
  for(const patch of [{width:1409},{span:0},{span:2.5},{x:1009}]) assert.throws(()=>normalizeScene({items:[{...scene.items[0],...patch}]},four));
});

test('dropping at a reserved row end inserts before later rows, never at group tail', () => {
  const rows=['a','b','c','d'].map(id=>({id,group:'shelf'}));
  const items=['first','second','third','last','moving1','moving2'].map((path,i)=>({path,group:i<4?'shelf':'other',layer:['a','b','c','d','x','x'][i]}));
  const moved=orderSpinesForMove(rows,items,['moving1','moving2'],'b');
  assert.deepEqual(moved.map(b=>b.path),['first','second','moving1','moving2','third','last']);
  assert.equal(items.at(-1).group,'other');
  const empty=orderSpinesForMove(rows,items.filter(b=>b.path!=='second'),['moving1'],'b');
  assert.ok(empty.findIndex(b=>b.path==='moving1')<empty.findIndex(b=>b.path==='third'));
  const before=orderSpinesForMove(rows,items,['moving1'],'b',{targetId:'second',before:true});
  assert.equal(before[1].path,'moving1');
  assert.throws(()=>orderSpinesForMove(rows,items,['moving1'],'missing'));
});

test('foreground editing keeps proportional bounds and preserves resize anchor', () => {
  const stage={width:1200,height:700},ratio=.72;
  const result=foregroundPlacement({left:-100,top:-20,width:900},stage,ratio);
  assert.equal(result.x,0);assert.equal(result.y,0);assert.ok(result.width*12/ratio<=700);
  const start={left:200,top:100,width:200};
  const resized=resizeForeground(start,80,110,stage,ratio),width=resized.width/100*stage.width;
  assert.ok(width>start.width);
  assert.ok(Math.abs(resized.x/100*(stage.width-width)-200)<1e-8);
  assert.ok(Math.abs(resized.y/100*(stage.height-width/ratio)-100)<1e-8);
});


test('merged decoration slots scale uniformly and reserve each requested layer', () => {
  const two=decorationGeometry({visual:'pothos',span:2},419,240/620);
  const three=decorationGeometry({visual:'pothos',span:3},838,240/620);
  assert.equal(three.height,two.height*2);assert.equal(three.width,two.width*2);
  assert.equal(three.anchorHeight,two.anchorHeight*2);
  const scene=normalizeScene({items:[{id:'triple',styleId:'D01',layerId:'a',x:0,...three}]},layers);
  assert.equal(sceneReservations(layers,scene.items).size,3);
  assert.equal(scene.items[0].height,three.height);
  const one=normalizeScene({items:[{id:'one',styleId:'D36',layerId:'c',x:0,...decorationGeometry({span:1},0,.3)}]},layers);
  assert.equal(sceneReservations(layers,one.items).size,1);
  assert.equal(normalizeScene({items:[{...scene.items[0],styleId:'D00'}]},layers).items[0].styleId,'D00');
  assert.throws(()=>decorationGeometry({span:4},1257,4),/宽度/);
  assert.throws(()=>normalizeScene({items:[{...scene.items[0],layerId:'b'}]},layers),/连续/);
});


test('per-instance cropping is bounded and does not change other placements',()=>{
  const artwork=normalizeArtwork({left:80,right:80,top:90,bottom:80,scale:Infinity,x:900});
  assert.equal(artwork.left+artwork.right,95);assert.equal(artwork.top+artwork.bottom,95);assert.equal(artwork.scale,1);assert.equal(artwork.x,100);
  const scene=normalizeScene({items:[{...plant,artwork},{id:'other',styleId:'D00',span:1,width:20,layerId:'a',x:5}]},layers);
  assert.deepEqual(scene.items[0].artwork,artwork);assert.equal(scene.items[1].artwork,undefined);
});


test('drag crop handles reverse selection, image limits and minimum area',()=>{
  const crop=cropFromPoints({x:80,y:90},{x:10,y:20});
  assert.deepEqual(crop,{left:10,top:20,right:20,bottom:10});
  assert.deepEqual(moveCrop(crop,100,-100),{left:30,top:0,right:0,bottom:30});
  assert.deepEqual(cropFromPoints({x:-50,y:-20},{x:200,y:150}),{left:0,top:0,right:0,bottom:0});
  assert.deepEqual(cropFromPoints({x:99,y:99},{x:100,y:100}),{left:95,top:95,right:0,bottom:0});
});
