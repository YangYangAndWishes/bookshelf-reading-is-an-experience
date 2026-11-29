import { normalizeArtwork, cropFromPoints, moveCrop,resizeArtwork } from '../renderer/js/artwork-model.mjs';
import { foregroundPlacement, resizeForeground } from '../renderer/js/foreground-editor.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { decorationGeometry, normalizeScene, recoverSceneOverlaps, resizeCoreLayers, sceneReservations, freeShelfIntervals, isCrossLayerDecoration, nearestSceneOrigin } from '../renderer/js/scene-model.mjs';
import { decorationBackgroundLayers, backgroundSpinePlan } from '../renderer/js/decoration-background.mjs';
import { planGroupFlow, orderSpinesForMove, SPINE_METRICS, realSpineWidth, pagesFromWidth } from '../src/shelf-layout.mjs';
import {prepareShelfDrop,planShelfDrop,planShelfRows,shelfDropSignature} from '../renderer/js/shelf-drop.mjs';
import {decorationStack,adjacentDecoration} from '../renderer/js/decoration-stack.mjs';
import {planDecorationDrag} from '../renderer/js/decoration-snap.mjs';
import {decorationFootprint,decorationDisplayBoxes,ordinaryDecorationFootprint,spineSceneGeometry} from '../renderer/js/decoration-footprint.mjs';
import { previewShelf } from '../src/preview-layout.mjs';
import { widthFromPages } from '../renderer/js/spine-metrics.mjs';

const layers = ['a', 'b', 'c'].map(id => ({ id }));

test('decoration magnets recheck the book edge after flow and work for ordinary decoration drags',()=>{
  const rows=layers.map(row=>({...row,group:'a'}));
  const books=[0,1].map(i=>({id:'b'+i,layer:'a',group:'a',flowX:353*i,spinePages:pagesFromWidth(350)}));
  const item={id:'moving',layerId:'c',x:0,width:360,span:1};
  const state=prepareShelfDrop({layers:rows,books,scene:{items:[item]}});
  const stop=state.visual.books.get('b1').start-360-3;
  const spills=planShelfDrop(state,{itemId:item.id,layerId:'a',x:stop});
  assert.equal(spills.positions.get('b1').layerId,'b');
  assert.equal(planDecorationDrag(state,{itemId:item.id,layerId:'a',x:stop-2},{direction:1},1).aligned,undefined);
  const ordinary={id:'ordinary',decoration:true,layer:'c',group:'a',flowX:0,decorationBounds:{start:0,end:70}};
  const single=prepareShelfDrop({layers:rows,books:[books[0],ordinary],scene:{items:[]}});
  const after=single.visual.books.get('b0').end+3;
  const aligned=planDecorationDrag(single,{ids:['ordinary'],layerId:'a',x:after-2},{direction:1},1);
  assert.equal(aligned.request.x,after);assert.equal(aligned.aligned[0].id,'b0');
  assert.equal(aligned.visualPositions.get('b0').end+3,after);
});

test('decoration magnets use directional left stops, pixel hysteresis and only aligned core rows',()=>{
  const piece=(id,x,width,layerId='a',span=1,coreLayers=[1])=>({id,x,width,layerId,span,coreLayers});
  const left=piece('left',97,100),right=piece('right',251,100);
  const moving=piece('move',600,40,'a',2,[1,2]);
  const state=prepareShelfDrop({layers,books:[],scene:{items:[left,right,moving,piece('lower',97,100,'b')]}});
  const move=(x,direction,grab={},scale=1,offset=17,layerId='a')=>{
    grab.direction=direction;
    return planDecorationDrag(state,{itemId:'move',layerId,x:x+offset,offset},grab,scale);
  };
  for(const grip of [1,38]){
    assert.equal(move(205,-1,{},1,grip).plan.frame.start,200);
    assert.equal(move(205,1,{},1,grip).plan.frame.start,208);
  }
  const drag={};assert.equal(move(201,1,drag).aligned,undefined);
  assert.equal(move(202,1,drag).plan.frame.start,208);
  assert.equal(move(206,-1,drag).plan.frame.start,208);
  assert.equal(move(198,-1,drag).plan.frame.start,208);
  assert.equal(move(197.9,-1,drag).aligned,undefined);
  assert.deepEqual(move(199,1,drag).aligned.map(e=>e.layerId),['a','b']);
  assert.equal(move(211,1,drag).aligned,undefined);
  assert.equal(move(210,-1,drag).plan.frame.start,208,'the same drag can return to its original stop');
  assert.equal(move(205,1,drag,1,17,'c').aligned,undefined);
  assert.equal(move(201,1).aligned,undefined,'moving away from an initially aligned neighbour');
  assert.equal(move(204,1,{},2).aligned,undefined);
  assert.equal(move(205,1,{},2).plan.frame.start,208);
  for(const core of [[1],[]]){
    const s=prepareShelfDrop({layers,books:[],scene:{items:[{...moving,coreLayers:core},piece('other',97,100,'b')]}});
    assert.equal(planDecorationDrag(s,{itemId:'move',layerId:'a',x:204},{direction:-1},1).aligned,undefined);
  }
  const conflict=prepareShelfDrop({layers:layers.map(l=>({...l,group:'a'})),books:[],scene:{items:[moving,left,piece('overlap',190,90,'b')]}});
  assert.equal(planDecorationDrag(conflict,{itemId:'move',layerId:'a',x:204},{direction:-1},1).aligned,undefined);
});
const plant = { id: 'pothos', styleId:'X01',width:260,span:2, layerId: 'b', x: 570 };
const book = (id, width) => ({ path: id, spinePages: pagesFromWidth(width) });

test('paint order uses the whole display frame, positive overlap and the nearest candidate in each direction',()=>{
  const make=(id,x,width,span,stackOrder)=>({id,layerId:'a',x,width,span,stackOrder,coreLayers:[],display:{frame:{width}}});
  const a=make('A',20,100,2,0),b=make('B',160,100,1,1),c=make('C',90,100,1,2);
  const stack=decorationStack(layers,[],[a,b,c]);
  assert.equal(adjacentDecoration(stack,'A',1),'C');
  assert.equal(adjacentDecoration(stack,'C',-1),'B');
  assert.equal(adjacentDecoration(stack,'A',-1),undefined);
  const ordinary={id:'pot',decoration:true,layer:'b',flowX:118,decorationBounds:{start:-10,end:10},stackOrder:3};
  assert.equal(adjacentDecoration(decorationStack(layers,[ordinary],[a]),'A',1),'pot');
  ordinary.flowX=120;
  assert.equal(adjacentDecoration(decorationStack(layers,[ordinary],[a]),'A',1),undefined);
  ordinary.layer='c';ordinary.flowX=30;
  assert.equal(adjacentDecoration(decorationStack(layers,[ordinary],[a]),'A',1),undefined);
  assert.equal(adjacentDecoration(decorationStack(layers,[],[a, {...a,id:'near',stackOrder:1},c]),'A',1),'near');
});

test('manual stacking survives normalization while the legacy identical-position conflict keeps the original winner',()=>{
  const early={...plant,id:'early',stackOrder:-5},late={...plant,id:'late',stackOrder:4};
  for(const ranks of [[],[1,0]]){
    const items=normalizeScene({items:[{...late,paintOrder:ranks[1]},{...early,paintOrder:ranks[0]}]},layers,{measure:true}).items;
    assert.equal(recoverSceneOverlaps(layers,items).items[0].id,'early');
    assert.equal(decorationStack(layers,[],items).at(-1).item.id,ranks.length?'early':'late');
  }
});

test('shared spine conversions preserve legacy page and rounding boundaries', () => {
  assert.equal(realSpineWidth({ pageCount: 0 }), 18);
  assert.equal(realSpineWidth({ pageCount: 400, spinePages: 0 }), 68);
  assert.equal(realSpineWidth({ pageCount: 400, spinePages: 4 }), 19);
  assert.equal(widthFromPages(3), 18);
  assert.equal(widthFromPages(4), 19);
  assert.equal(widthFromPages(99999), 1000);
  assert.equal(pagesFromWidth(17), 0);
  assert.equal(pagesFromWidth(1000), 7794);
  assert.equal(widthFromPages(pagesFromWidth(1000)), 1000);
  assert.equal(widthFromPages(1000, { ...SPINE_METRICS, shelfWidth: 30 }), 30);
});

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

test('a full lane accepts insertions by rank and moves overflow to the next lane',()=>{
  const layers=[{id:'upper',group:'main'},{id:'lower',group:'main'},{id:'src',group:'else'}];
  const books=[['A',50,0],['B',40,53],['C',30,0]].map(([id,w,x])=>({...book(id,w),layer:id==='C'?'src':'upper',group:id==='C'?'else':'main',flowX:x}));
  const wall={id:'wall',layerId:'upper',x:103,width:1305,span:1};
  const drop=(x,item=wall)=>planShelfDrop(prepareShelfDrop({layers,books,scene:{items:[item]}}),{ids:['C'],layerId:'upper',x});
  const middle=drop(52),tail=drop(95);
  assert.equal(middle.positions.get('C').start,53);
  assert.equal(middle.positions.get('B').layerId,'lower');
  assert.equal(tail.marker.layerId,'upper');
  assert.equal(tail.guides[0].layerId,'lower');
  assert.equal(drop(15,{...wall,x:32}).valid,false);
});

test('44-wide insertion into 22 books occupying 1404 units, at the middle and after the last book',()=>{
  const layers=['source','target','next'].map(id=>({id,group:'g'}));
  const widths=[960,395,44,...Array(20).fill(62),61,40,900,407];
  const books=widths.map((width,i)=>({...book(String(i),width),group:'g'}));
  const layout=planGroupFlow(layers,books);
  for(const b of books){b.layer=layers[layout.layerIndex.get(b.path)].id;b.flowX=layout.positions.get(b.path);}
  const state=prepareShelfDrop({books,layers,scene:{items:[]}});
  assert.equal(state.bookRows.get('target').at(-1).end,1404);
  const middle=planShelfDrop(state,{ids:['2'],layerId:'target',x:700});
  assert.equal(middle.positions.get('2').layerId,'target');
  assert.equal(middle.positions.get('24').layerId,'next');
  const tail=planShelfDrop(state,{ids:['2'],layerId:'target',x:1407});
  assert.equal(tail.marker.layerId,'target');assert.equal(tail.guides[0].layerId,'next');
  assert.equal(tail.ordered.indexOf(books[2]),tail.ordered.indexOf(books[24])+1);
});
test('a drag can reuse its prior footprint and persists an exact middle-lane insertion', () => {
  const layers=[{id:'row',group:'main'},{id:'later',group:'main'}];
  const books=[{path:'wide',spinePages:pagesFromWidth(120),layer:'row',group:'main',flowX:303},
    {path:'slim',spinePages:pagesFromWidth(97),layer:'row',group:'main',flowX:426}];
  const items=[{id:'blank',styleId:'D00',layerId:'row',x:100,width:200,span:1}];
  const state=prepareShelfDrop({layers,books,scene:{items}});
  const trial=planShelfDrop(state,{ids:['slim'],layerId:'row',x:96});
  assert.deepEqual(trial.guides,[{layerId:'row',start:0,end:97}]);
  assert.deepEqual(trial.ordered.map(book=>book.path),['slim','wide']);
  const descriptors=trial.ordered.map(book=>{
    const place=trial.positions.get(book.path)||state.positions.get(book.path);
    return {...book,placement:{layerId:place.layerId,x:place.start}};
  });
  const reopened=planGroupFlow(layers,JSON.parse(JSON.stringify(descriptors)),SPINE_METRICS,sceneReservations(layers,items));
  assert.equal(reopened.positions.get('slim'),0);
  assert.equal(reopened.positions.get('wide'),303);
  const narrower=prepareShelfDrop({layers,books,scene:{items:[{...items[0],x:99}]}});
  const invalid=planShelfDrop(narrower,{ids:['slim'],layerId:'row',x:96});
  assert.equal(invalid.valid,false);
  assert.equal(invalid.marker,undefined);
  const alternative=planShelfDrop(state,{ids:['slim'],layerId:'row',x:405});
  assert.notEqual(shelfDropSignature(trial),shelfDropSignature(alternative));
});

test('decoration drafts project missing physical rows without changing the library or allocating for invalid spans',()=>{
  const layers=[{id:'first',group:'A'},{id:'second',group:'B'}];
  const plan=planShelfRows(layers);
  assert.deepEqual(plan.coveredRows({layerId:'first',span:2}),layers);
  for(const span of [0,1.5,5,1e12])assert.deepEqual(plan.coveredRows({layerId:'second',span}),[]);
  assert.deepEqual(plan.coveredRows({layerId:'missing',span:2}),[]);
  assert.deepEqual(plan.extra,[]);
  const covered=plan.coveredRows({layerId:'second',span:4});
  assert.deepEqual(covered,[layers[1],...plan.extra]);
  assert.deepEqual(plan.extra.map(row=>row.group),['B','B','B']);
  assert.deepEqual(plan.coveredRows({layerId:'second',span:4}),covered);
  assert.equal(layers.length,2);
});

test('multiple spines retain relative order and cross-layer drops account for each painted interval', () => {
  const layers=[{id:'top',group:'main'},{id:'lower',group:'main'},{id:'source',group:'other'},{id:'below',group:'other'}];
  const books=['a','b'].map((path,i)=>({path,group:'other',layer:'source',spinePages:pagesFromWidth(36),flowX:800+i*39}));
  const fixed={id:'fixed',styleId:'D00',layerId:'lower',x:70,width:1338,span:1};
  const moving={id:'moving',styleId:'X01',layerId:'source',x:500,width:200,span:2,parts:[{start:20,end:100},{start:30,end:100}]};
  const state=prepareShelfDrop({layers,books,scene:{items:[fixed,moving]}});
  const pair=planShelfDrop(state,{ids:['b','a'],layerId:'top',x:95});
  assert.equal(pair.valid,true);
  assert.equal(pair.positions.get('b').start-pair.positions.get('a').end,3);
  const blocked=planShelfDrop(state,{itemId:'moving',layerId:'top',x:30});
  assert.equal(blocked.valid,false);assert.deepEqual(blocked.conflicts.map(g=>g.layerId),['lower']);
  assert.deepEqual(blocked.frame,{first:'top',last:'lower',start:30,width:200});
  assert.equal(planShelfDrop(state,{itemId:'moving',layerId:'below',x:30}).extra.length,1);
  const partial=prepareShelfDrop({layers,books,scene:{items:[fixed,{...moving,parts:[{start:20,end:100},null]}]}});
  const trial=planShelfDrop(partial,{itemId:'moving',layerId:'top',x:30});
  assert.equal(trial.valid,true);
  assert.equal(trial.guides.length,1);
});

test('moving locks other decorations; only widening at an accepted origin may push them',()=>{
  const layers=[{id:'row',group:'g'},{id:'lower',group:'g'}];
  const a={id:'a',layerId:'row',width:100,span:1,x:300},b={...a,id:'b',x:450};
  const drop=(x,width,edit=false)=>{
    const state=prepareShelfDrop({layers,books:[],scene:{items:[{...a,width},b]}});
    return planShelfDrop(state,{itemId:'a',layerId:'row',x},edit?a:undefined);
  };
  for(const x of [347,553])assert.equal(drop(x,100).items[1].x,450);
  assert.equal(drop(348,100).valid,false);
  assert.equal(drop(300,200,true).items[1].x,503);
  assert.equal(drop(360,200,true).valid,false);
  assert.equal(drop(1350,50,true).valid,false);
  assert.equal(drop(330,200,true).items[1].x,533);
  const real={...a,width:195.1564,x:140.1934},next={...b,x:338.3498};
  const state=prepareShelfDrop({layers,books:[],scene:{items:[real,next]}});
  assert.equal(planShelfDrop(state,{itemId:'a',layerId:'row',x:240.1934}).valid,false);
  assert.equal(planShelfDrop(state,{itemId:'a',layerId:'row',x:600}).items[1].x,338.3498);
});

test('a three-row moving frame includes non-core rows; only shared cores in the same group can block it',()=>{
  const layers=['one','two','three','four'].map((id,i)=>({id,group:i===0?'upper':'lower'}));
  const moving={id:'move',layerId:'one',span:3,width:120,x:100,coreLayers:[2]};
  const drop=(neighbor,overrides={})=>planShelfDrop(prepareShelfDrop({layers,books:[],scene:{items:[{...moving,...overrides},neighbor]}}),
    {itemId:'move',layerId:'one',x:500});
  const other={id:'fixed',layerId:'one',span:3,width:100,x:510,coreLayers:[1,2,3]};
  const blocked=drop(other),clear=drop({...other,coreLayers:[1,3]});
  assert.deepEqual(blocked.frame,{first:'one',last:'three',start:500,width:120});
  assert.deepEqual(blocked.conflicts.map(g=>g.layerId),['two']);
  assert.deepEqual(clear.guides.map(g=>g.layerId),['two']);assert.ok(clear.valid);
  assert.ok(drop({...other,layerId:'two',span:1}).valid);
  const zero=drop(other,{noOccupation:true});assert.ok(zero.valid);assert.deepEqual(zero.guides,[]);assert.deepEqual(zero.frame,blocked.frame);
});

function refillFixture(widths,{align='center',items=[],placements={}}={}) {
  const layers=[{id:'upper',group:'main',style:{align}},{id:'lower',group:'main',style:{align}}];
  const books=widths.map((width,i)=>({...book(String.fromCharCode(65+i),width),group:'main',
    ...(placements[i]?{placement:placements[i]}:{})}));
  const metrics=SPINE_METRICS;
  const original=planGroupFlow(layers,books,metrics,sceneReservations(layers,items));
  for(const entry of books) {
    entry.layer=layers[original.layerIndex.get(entry.path)]?.id;
    entry.flowX=original.positions?.get(entry.path);
    entry.flowRegion=original.regions?.get(entry.path);
  }
  const state=prepareShelfDrop({layers,books,scene:{items},metrics});
  const drop=(ids=['C'],x=1408)=>planShelfDrop(state,{ids,layerId:'lower',x});
  const row=(plan,id)=>[...plan.positions.values()].filter(entry=>entry.layerId===id).map(entry=>entry.id);
  return {layers,books,drop,row};
}

test('an oversized candidate stops backfill and restart reproduces the accurate row',()=>{
  const {drop,row,layers}=refillFixture([960,200,200,600,100,80]);
  const plan=drop();
  assert.deepEqual(row(plan,'upper'),['A','B']);
  assert.deepEqual(row(plan,'lower'),['D','E','F','C']);
  assert.equal(plan.positions.get('A').start,0);
  const saved=plan.ordered.map(b=>({...b,placement:plan.placements.get(b.path)}));
  const restored=planGroupFlow(layers,JSON.parse(JSON.stringify(saved)));
  for(const [id,p] of plan.positions)assert.deepEqual([layers[restored.layerIndex.get(id)].id,restored.positions.get(id)],[p.layerId,p.start]);
  for(const [w,expected] of [[160,['A','B','D']],[242,['A','B','D']],[243,['A','B']]]){
    const f=refillFixture([960,200,200,w,500,20]);
    assert.deepEqual(f.row(f.drop(),'upper'),expected);
  }
});
test('historic book coordinates release on reflow and a selected block retains order',()=>{
  const f=refillFixture([960,200,200,600,100,80],{placements:{4:{layerId:'lower',x:603}}});
  const plan=f.drop(['F','C']);
  assert.deepEqual(f.row(plan,'upper'),['A','B']);
  assert.deepEqual(f.row(plan,'lower'),['D','E','C','F']);
});
test('books pack up to the exact vase boundary on both sides',()=>{
  const layers=[{id:'row',group:'g'}],items=[{id:'vase',layerId:'row',span:1,width:100,x:600}];
  const books=['left','right'].map((id,i)=>({...book(id,100),layer:'row',flowX:i?703:0}));
  const state=prepareShelfDrop({layers,books,scene:{items}});
  assert.deepEqual([...state.visual.books.values()].map(p=>p.start),[497,703]);
  assert.equal(state.visual.objects.get('vase'),600);
  assert.equal(items[0].x,600);
});
test('both decoration sources reject colliding drops and clamp a free right edge',()=>{
  const layers=[{id:'row',group:'g'},{id:'src',group:'other'}];
  for(const ordinary of [false,true]){
    const src={id:'vase',x:0,width:200,span:1,layerId:'src'};
    const items=[{id:'lamp',x:1150,width:140,span:1,layerId:'row'},
      {id:'end',x:1300,width:108,span:1,layerId:'row'},...(ordinary?[]:[src])];
    const books=ordinary?[{...book('vase',200),decoration:true,flowX:0,layer:'src',group:'other'}]:[];
    const state=prepareShelfDrop({layers,books,scene:{items}});
    const plan=planShelfDrop(state,{...(ordinary?{ids:['vase']}:{itemId:'vase'}),layerId:'row',x:1408,offset:50});
    assert.equal(plan.valid,false);assert.deepEqual(plan.conflicts.map(g=>g.layerId),['row']);
    assert.equal(plan.frame.start,1208);
    const free=planShelfDrop(state,{...(ordinary?{ids:['vase']}:{itemId:'vase'}),layerId:'row',x:900,offset:50});
    assert.equal(free.item.x,850);
    assert.deepEqual(free.items.slice(0,2),items.slice(0,2));assert.equal(free.extra.length,0);
  }
});
test('a shared row respects the upper cross-layer anchor before centering the next object',()=>{
  const layers=['a','b','c'].map(id=>({id,group:'g'}));
  const items=[{id:'high',layerId:'a',x:400,width:100,span:2},{id:'low',layerId:'b',x:900,width:100,span:2}];
  const books=[{...book('middle',50),layer:'b',flowX:503},{...book('last',40),layer:'c',flowX:1003}];
  const {visual}=prepareShelfDrop({layers,books,scene:{items}});
  assert.equal(visual.objects.get('high'),400);
  assert.equal(visual.books.get('middle').start,675);
  assert.equal(visual.objects.get('low'),900);
  assert.equal(visual.books.get('last').start,1003);
});
test('painted footprints follow alpha, mirror, zoom, crop and separate background rows', () => {
  const bitmap=new Uint8Array(100*100*4);
  for(let y=20;y<80;y++)for(let x=10;x<40;x++)bitmap[(y*100+x)*4+3]=255;
  const rasters=[{width:100,height:100,bitmap}];
  const image={image:'picture',imageWidth:100,imageHeight:100};
  const item={styleId:'D01',span:1,width:100,height:100,anchorHeight:100};
  const horizontal=part=>({start:part.start,end:part.end});
  const measure=artwork=>horizontal(decorationFootprint({...item,artwork},image,rasters)[0]);
  assert.deepEqual(measure(),{start:10,end:40});
  assert.deepEqual(measure({mirror:true}),{start:60,end:90});
  assert.deepEqual(measure({scale:.5}),{start:30,end:45});
  assert.deepEqual(measure({x:20}),{start:30,end:60});
  const cropped=measure({left:25});
  assert.ok(cropped.end-cropped.start<30&&cropped.end>cropped.start);
  assert.deepEqual(decorationFootprint({...item,styleId:'D00'},{},[]).map(horizontal),[{start:0,end:100}]);
  const rows=decorationFootprint({...item,span:2},{...image,backgroundLayers:[2]},rasters).map(horizontal);
  assert.deepEqual(rows,[{start:10,end:40},{start:1,end:99}]);
  const wall={id:'wall',styleId:'D00',layerId:'a',x:100,width:100,span:1};
  const placed={...item,id:'placed',layerId:'a',x:30,parts:[{start:70,end:90}]};
  assert.equal(nearestSceneOrigin(layers,[wall,placed],placed),7);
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
  const wide=decorationGeometry({span:4},1257,4);assert.equal(wide.width,1408);assert.equal(wide.width/wide.height,4);
  assert.throws(()=>normalizeScene({items:[{...scene.items[0],layerId:'b'}]},layers),/连续/);
});


test('per-instance cropping is bounded and does not change other placements',()=>{
  const artwork=normalizeArtwork({left:80,right:80,top:90,bottom:80,scale:Infinity,x:900});
  assert.equal(artwork.left+artwork.right,95);assert.equal(artwork.top+artwork.bottom,95);assert.equal(artwork.scale,1);assert.equal(artwork.x,100);
  const scene=normalizeScene({items:[{...plant,artwork},{id:'other',styleId:'D00',span:1,width:20,layerId:'a',x:5}]},layers);
  assert.deepEqual(scene.items[0].artwork,artwork);assert.equal(scene.items[1].artwork,undefined);
  assert.equal(normalizeArtwork({mirror:'true'}).mirror,undefined);
  assert.equal(normalizeArtwork({mirror:false}).mirror,undefined);
  const flipped=normalizeScene({items:[{...plant,artwork:{mirror:true,left:12,right:18}}]},layers);
  assert.equal(flipped.items[0].artwork.mirror,true);
  assert.deepEqual([...sceneReservations(layers,flipped.items)],[...sceneReservations(layers,[plant])]);
});


test('drag crop handles reverse selection, image limits and minimum area',()=>{
  const crop=cropFromPoints({x:80,y:90},{x:10,y:20});
  assert.deepEqual(crop,{left:10,top:20,right:20,bottom:10});
  assert.deepEqual(moveCrop(crop,100,-100),{left:30,top:0,right:0,bottom:30});
  assert.deepEqual(cropFromPoints({x:-50,y:-20},{x:200,y:150}),{left:0,top:0,right:0,bottom:0});
  assert.deepEqual(cropFromPoints({x:99,y:99},{x:100,y:100}),{left:95,top:95,right:0,bottom:0});
});

test('display frame combines all retained pixels and independent padding; frame height is fixed by its covered rows',()=>{
  const item={styleId:'D01',span:1,width:100,height:80,anchorHeight:180,artwork:{scale:1.6,padding:{right:20}}};
  const image={image:'frames',imageWidth:100,imageHeight:80};
  const raster=(x,w)=>{
    const bitmap=new Uint8Array(100*80*4);
    for(let y=0;y<80;y++)for(let col=x;col<x+w;col++)bitmap[(y*100+col)*4+3]=255;
    return {width:100,height:80,bitmap};
  };
  const frames=[raster(0,80),raster(75,25)];
  const measure=()=>{const extent={};const parts=decorationFootprint(item,image,frames,undefined,extent);
    return {parts,...decorationDisplayBoxes(item,parts,extent)};};
  const {parts,frame}=measure();
  assert.deepEqual([parts[0].start,parts[0].end,frame.left,frame.width],[-30,130,-30,180]);
  assert.equal(freeShelfIntervals(sceneReservations(layers,[{...item,id:'pot',layerId:'a',x:300,parts}]).get('a'))[1].start,433);
  item.artwork.right=25;item.artwork.scaleY=.8;
  const cropped=measure();assert(cropped.image.width<160);assert.equal(cropped.frame.width-cropped.image.width,20);
  assert.equal(cropped.image.width/cropped.image.height,75/80*2);
  const saved=normalizeArtwork(item.artwork);assert.deepEqual(saved,normalizeArtwork(JSON.parse(JSON.stringify(saved))));
  item.styleId='D00';assert.equal(measure().parts[0].end,100);
  const cross={...item,styleId:'D01',span:2};
  const background={backgroundLayers:[2],backgroundCount:2,backgroundSpines:{'2:0':{spineHeight:796}}};
  const extent={},painted=decorationFootprint(cross,background,[],undefined,extent);
  assert.equal(painted[0],null);assert.equal(painted[1].top,0);
  background.backgroundLayers=[1];background.backgroundSpines={'1:0':{spineHeight:500}};
  const tall={};const rows=decorationFootprint(cross,background,[],undefined,tall);
  assert.equal(decorationDisplayBoxes(cross,rows,tall).frame.top,0);
});
test('axis resizing fixes each opposite handle and reads legacy uniform zoom',()=>{
  const value=normalizeArtwork({scale:1}),box={left:0,top:0,width:100,height:80};
  const coord=(v,x,y)=>[50+(x-50)*v.scale+v.x*v.scale,80+(y-80)*(v.scaleY??v.scale)+v.y*.8*(v.scaleY??v.scale)];
  for(const edge of ['nw','n','ne','e','se','s','sw','w']){
    for(const lock of [false,true]){
      const v=resizeArtwork(value,edge,edge.includes('w')?-50:50,edge.includes('n')?-40:40,box,box,lock);
      const x=edge.includes('w')?100:edge.includes('e')?0:50,y=edge.includes('n')?80:edge.includes('s')?0:40;
      const [fx,fy]=coord(v,x,y);assert(Math.abs(fx-x)<.001&&Math.abs(fy-y)<.001);
      assert.equal(v.scale,lock||/[we]/.test(edge)?1.5:1);
      assert.equal(v.scaleY??v.scale,lock||/[ns]/.test(edge)?1.5:1);
    }
  }
});

test('ordinary decoration keeps its painted origin, inner viewport and board anchor on first edit',()=>{
  const original={width:100,height:150,span:1,styleId:'D01'};
  const image={image:'picture',imageWidth:100,imageHeight:80};
  for(const resource of [image,{...image,backgroundLayers:[1],backgroundCount:2}]){
    for(const artwork of [{},{x:95,scale:3,mirror:true,left:15,scaleY:1.5}]){
      const book={...original,artwork},drawing={...resource,artwork};
      const [before]=ordinaryDecorationFootprint(book,drawing,[]);
      const geometry=spineSceneGeometry(book.width,book.height);
      const item={...book,...geometry,sourceSpine:{height:book.height,originX:before.start,background:!!resource.backgroundLayers},x:0,layerId:'a',id:'first'};
      const scene=normalizeScene({items:[item]},layers,{measure:true});
      const [after]=decorationFootprint(scene.items[0],drawing,[]);
      assert(Math.abs(after.start)<1e-8);
      assert(Math.abs(after.end-(before.end-before.start))<1e-8);
      assert.deepEqual([after.top,after.bottom],[before.top,before.bottom]);
      if(resource===image&&!artwork.scale)assert.deepEqual(before,{start:4,end:96,top:277.2,bottom:350.8});
      if(resource===image&&artwork.scale)assert(before.start>book.width);
    }
  }
});

test('legacy recovery compares only retained core frames in stable visual order',()=>{
  const rows=['a','b','c'].map(id=>({id,group:'g'}));
  const obj=(id,x,width,layerId='a',span=1,coreLayers=[1])=>({id,x,width,span,layerId,coreLayers});
  const a=obj('A',100,100),b=obj('B',180,80),c=obj('C',240,60);
  for(const input of [[a,b,c],[c,b,a],[b,a,c]]){
    const result=recoverSceneOverlaps(rows,input);
    assert.deepEqual(result.items.map(d=>d.id).sort(),['A','C']);
    assert.deepEqual(result.conflicts.map(r=>[r.kept.id,r.removed.id,r.layer]),[['A','B',1]]);
    assert.equal(recoverSceneOverlaps(rows,result.items).conflicts.length,0);
  }
  const lower=obj('lower',100,100,'b'),upper=obj('upper',150,90,'a',2,[2]);
  assert.equal(recoverSceneOverlaps(rows,[upper,lower]).conflicts[0].kept.id,'lower');
  assert.equal(recoverSceneOverlaps(rows,[lower,{...upper,x:100}]).conflicts[0].kept.id,'upper');
  for(const other of [{...upper,coreLayers:[1]},{...upper,noOccupation:true},{...upper,coreLayers:[]},{...upper,x:203},obj('different-row',100,90,'c')]){
    assert.deepEqual(recoverSceneOverlaps(rows,[lower,other]).conflicts,[]);
  }
  assert.deepEqual(resizeCoreLayers([2],3,4),[2,4]);
  assert.deepEqual(resizeCoreLayers([],3,4),[4]);
  assert.deepEqual(resizeCoreLayers([3],3,2),[2]);
  assert.deepEqual(resizeCoreLayers([],3,2),[]);
});
test('recovery and validation compare core frames by the group of their starting row',()=>{
  const rows=[{id:'14',group:'upper'},{id:'15',group:'lower'},{id:'16',group:'lower'}];
  const upper={id:'upper',styleId:'D12',layerId:'14',x:950,width:100,span:2,coreLayers:[2]};
  const lower={id:'lower',styleId:'D34',layerId:'15',x:951,width:100,span:1};
  for(const items of [[upper,lower],[lower,upper],[{...upper,coreLayers:[1]},lower]]){
    const result=recoverSceneOverlaps(rows,items);
    assert.deepEqual(result,{items,conflicts:[]});
    assert.doesNotThrow(()=>normalizeScene({items},rows));
  }
  // Interleaving a foreign frame cannot hide a later same-group collision.
  const third={...lower,id:'third',x:952};
  const interleaved=[lower,{...upper,x:951.5},third];
  assert.throws(()=>normalizeScene({items:interleaved},rows),/占位重叠/);
  const restored=recoverSceneOverlaps(rows,interleaved);
  assert.deepEqual(restored.conflicts.map(c=>[c.kept.id,c.removed.id,c.layer]),[['lower','third',2]]);
  assert.doesNotThrow(()=>normalizeScene(restored,rows));
  const sameGroup=rows.map(row=>({...row,group:'same'}));
  assert.throws(()=>normalizeScene({items:[upper,lower]},sameGroup),/占位重叠/);
  assert.deepEqual(recoverSceneOverlaps(sameGroup,[lower,upper]).items,[upper]);
  // The physical row still reserves both core frames for books.
  assert.deepEqual(freeShelfIntervals(sceneReservations(rows,[upper,lower]).get('15')),
    [{start:0,end:947},{start:1054,end:1408}]);
});

test('an anchored ordinary decoration keeps its position across a group boundary on reflow',()=>{
  const rows=[{id:'14',group:'upper'},{id:'15',group:'lower'}];
  const upper={id:'upper',layerId:'14',x:950,width:100,span:2,coreLayers:[2]};
  const lower={...book('lower',100),decoration:true,group:'lower',placement:{layerId:'15',x:951}};
  const reserved=sceneReservations(rows,[upper]);
  const plan=planGroupFlow([rows[1]],[lower],SPINE_METRICS,reserved);
  assert.equal(plan.positions.get('lower'),951);
  const same=sceneReservations(rows,[{...upper,layerId:'15',span:1,coreLayers:[1]}]);
  assert.notEqual(planGroupFlow([rows[1]],[lower],SPINE_METRICS,same).positions.get('lower'),951);
});

test('a fixed-width crop can reopen, grow left or right, or stop at the shelf edge',()=>{
  const item={width:100,span:1,x:1100,artwork:{frameLeft:0,frameWidth:120}};
  const measure=(left,width)=>decorationDisplayBoxes(item,[],{image:{start:left,end:left+width,top:-30,bottom:500}});
  assert.equal(measure(0,110).frame.width,120);
  assert.equal(measure(0,130).frame.width,130);
  item.artwork.frameWidth=130;
  assert.equal(measure(0,90).frame.width,130);
  assert.deepEqual(measure(-20,100).frame,{left:-20,width:150,top:0,height:419});
  assert.equal(measure(0,400).frame.width,308);
  assert.equal(measure(0,400).image.width,400);
  item.artwork={frameLeft:20,frameWidth:280,syncRange:false};
  assert.equal(measure(0,400).frame.left,20);
  assert.equal(measure(0,400).frame.width,280);
});
