import test from 'node:test';
import assert from 'node:assert/strict';
import {createOrganizerStore,isOrganizing,organizingSpines,UNFINISHED_SHELF_NAME} from '../src/organizer-state.mjs';
import {planGroupFlow,SPINE_METRICS,pagesFromWidth,groupKeyOf} from '../src/shelf-layout.mjs';

function fixture(saved) {
  let layers=saved?.layers||[{id:'original',group:'original-group',name:'原书架'}];
  let spines=saved?.spines||Array.from({length:5},(_,i)=>({id:String(i),path:String(i),group:'original-group',spinePages:pagesFromWidth(800),spineHeight:300+i,styleId:`B0${i+1}`,volumes:{enabled:i===0,count:3},spineImageFile:i===1?'personal.png':null}));
  let disk,sequence=0,fail=false;
  const persist=async()=>{if(fail){const mutation=fail;fail=false;if(typeof mutation==='function')mutation(spines);throw Error('test write failure');}disk=structuredClone({layers,spines:spines.map(({layer,flowRegion,...book})=>book)});};
  const createLayer=async(name,after,group)=>{const row={id:`generated-${++sequence}`,name,group:group||`generated-group-${sequence}`};layers.push(row);return row;};
  const reflow=async()=>{
    for(const group of new Set(layers.map(groupKeyOf))) {
      const rows=layers.filter(row=>row.group===group),books=spines.filter(book=>!isOrganizing(book)&&book.group===group);
      const plan=planGroupFlow(rows,books);
      for(let i=0;i<plan.extraLayers;i++)rows.push(await createLayer(rows[0].name,rows.at(-1).id,group));
      for(const book of books)book.layer=rows[plan.layerIndex.get(book.path)]?.id;
    }
  };
  const store=createOrganizerStore({read:()=>({layers,spines}),writeSpines:value=>{spines=value;},createLayer,reflow,persist,groupOf:groupKeyOf});
  return {store,reflow,persist,get spines(){return spines;},get layers(){return layers;},get disk(){return disk;},failNextWrite:(mutation=true)=>{fail=mutation;}};
}

test('staging frees actual shelf capacity, persists held books and preserves their artwork',async()=>{
  const f=fixture();await f.reflow();const before=structuredClone(f.spines),first=f.spines[0];
  await f.store.stage(['0','1']);assert.equal(first,f.spines[0]);
  assert.deepEqual(organizingSpines(f.spines).map(book=>book.path),['0','1']);
  assert.ok(!('layer'in first));assert.equal(f.spines[2].layer,f.layers[0].id);
  assert.equal(f.disk.spines[0].organizerOrder,1);assert.equal(f.disk.spines[1].organizerOrder,2);
  for(let i=0;i<2;i++)for(const key of ['spinePages','spineHeight','styleId','volumes','spineImageFile'])assert.deepEqual(f.spines[i][key],before[i][key]);
  assert.equal(planGroupFlow([f.layers[0]],f.spines.filter(book=>!isOrganizing(book))).extraLayers,2);
});

test('finish creates one unfinished group, overflows proportionally, then reuses it and appends in tray order',async()=>{
  const f=fixture();await f.reflow();await f.store.stage(['2','0']);await f.store.finish();
  const group=f.layers.find(row=>row.name===UNFINISHED_SHELF_NAME).group;
  assert.equal(f.layers.filter(row=>row.group===group).length,2);
  assert.deepEqual(f.spines.filter(book=>book.group===group).map(book=>book.path),['2','0']);
  await f.store.stage(['4','1']);await f.store.finish();
  assert.equal(new Set(f.layers.filter(row=>row.name===UNFINISHED_SHELF_NAME).map(row=>row.group)).size,1);
  assert.equal(f.layers.filter(row=>row.group===group).length,4);
  assert.deepEqual(f.spines.filter(book=>book.group===group).map(book=>book.path),['2','0','4','1']);
  assert.ok(f.spines.every(book=>!isOrganizing(book)));const count=f.layers.length;await f.store.finish();assert.equal(f.layers.length,count);
  assert.ok(f.spines.every(book=>book.spineHeight>=300&&book.spineHeight<=304));
});

test('reuse an existing empty unfinished group; serialized stage/finish cannot drop a late book',async()=>{
  const f=fixture();f.layers.push({id:'waiting',group:'waiting-group',name:UNFINISHED_SHELF_NAME});
  await Promise.all([f.store.stage(['0']),f.store.stage(['1']),f.store.finish()]);
  assert.ok(f.spines.filter(book=>['0','1'].includes(book.path)).every(book=>book.group==='waiting-group'&&!isOrganizing(book)));
  assert.equal(f.layers.filter(row=>row.group==='waiting-group').length,2);
  assert.equal(f.layers.filter(row=>row.name===UNFINISHED_SHELF_NAME&&row.group!=='waiting-group').length,0);
});

test('invalid staging is atomic, failed writes roll back descriptors and the queue remains usable',async()=>{
  const f=fixture();await f.reflow();const before=structuredClone(f.spines);
  await assert.rejects(f.store.stage(['0','missing']),/书脊已变化/);assert.deepEqual(f.spines,before);
  f.failNextWrite();await assert.rejects(f.store.stage(['0']),/write failure/);assert.deepEqual(f.spines,before);
  f.failNextWrite(books=>{books[1].spineHeight=777;books.push({id:'new',path:'new',group:'original-group'});});
  await assert.rejects(f.store.stage(['0']),/write failure/);assert.equal(f.spines[1].spineHeight,777);assert.ok(f.spines.some(book=>book.path==='new'));assert.ok(!isOrganizing(f.spines[0]));
  await f.store.stage(['0']);await f.store.stage(['0']);assert.equal(organizingSpines(f.spines).length,1);
  await f.store.finish();assert.ok(f.spines.every(book=>!isOrganizing(book)));
});

test('persisted interrupted sorting recovers into unfinished shelves without losing metadata or duplicating groups',async()=>{
  const f=fixture();await f.reflow();await f.store.stage(['3','1']);
  const restarted=fixture(f.disk);await restarted.store.finish();
  assert.equal(restarted.spines.length,5);assert.ok(restarted.spines.every(book=>!isOrganizing(book)&&book.layer));
  const group=restarted.layers.find(row=>row.name===UNFINISHED_SHELF_NAME).group;
  assert.deepEqual(restarted.spines.filter(book=>book.group===group).map(book=>book.path),['3','1']);
  assert.equal(restarted.spines.find(book=>book.path==='1').spineImageFile,'personal.png');
  const count=restarted.layers.length;await restarted.store.finish();assert.equal(restarted.layers.length,count);
  assert.ok(restarted.layers.every(row=>row.name!==UNFINISHED_SHELF_NAME||row.group===group));
  assert.equal(SPINE_METRICS.shelfWidth,1408);
});

test('begin with absent or empty unfinished shelves keeps the ordinary shelf unchanged',async()=>{
  const f=fixture();await f.reflow();const before=structuredClone(f.spines),count=f.layers.length;
  await f.store.begin();assert.deepEqual(f.spines,before);assert.equal(f.layers.length,count);assert.equal(f.disk,undefined);
  f.layers.push({id:'empty',group:'empty',name:UNFINISHED_SHELF_NAME});await f.store.begin();
  assert.deepEqual(f.spines,before);assert.equal(f.layers.length,count+1);assert.equal(f.disk,undefined);
});

test('begin collects the full unfinished group across rows once, retaining tray order and rendering metadata',async()=>{
  const f=fixture();await f.reflow();await f.store.stage(['2','0']);await f.store.finish();
  const rows=f.layers.filter(row=>row.name===UNFINISHED_SHELF_NAME),group=rows[0].group,count=f.layers.length;
  rows[1].name='另一标牌';const before=structuredClone(f.spines.filter(book=>book.group===group));
  await f.store.stage(['4']);await f.store.begin();
  assert.deepEqual(organizingSpines(f.spines).map(book=>book.path),['4','2','0']);
  assert.ok(f.spines.filter(book=>book.group===group).every(book=>!book.layer));
  for(const old of before){const held=f.spines.find(book=>book.path===old.path);for(const key of ['spinePages','spineHeight','styleId','volumes','spineImageFile'])assert.deepEqual(held[key],old[key]);}
  const held=structuredClone(organizingSpines(f.spines));await f.store.begin();assert.deepEqual(organizingSpines(f.spines),held);assert.equal(f.layers.length,count);
  assert.equal(f.spines.find(book=>book.path==='1').layer,f.layers[0].id);
});

test('begin collects every matching group in displayed row order and excludes other groups',async()=>{
  const layers=[{id:'a',group:'ga',name:UNFINISHED_SHELF_NAME},{id:'b',group:'gb',name:UNFINISHED_SHELF_NAME},{id:'c',group:'gc',name:'普通书架'}];
  const spines=[['b1','gb'],['a2','ga'],['a1','ga'],['b2','gb'],['c','gc']].map(([path,group])=>({id:path,path,group,spinePages:10}));
  const f=fixture({layers,spines});await f.reflow();await f.store.begin();
  assert.deepEqual(organizingSpines(f.spines).map(book=>book.path),['a2','a1','b1','b2']);assert.equal(f.spines.find(book=>book.path==='c').layer,'c');
  assert.equal(f.layers.length,3);assert.ok(f.disk.spines.filter(isOrganizing).every(book=>!('layer'in book)));
});

test('begin rolls back a failed save and a rapid close waits for collection',async()=>{
  const f=fixture();await f.reflow();await f.store.stage(['0','1']);await f.store.finish();
  const before=structuredClone(f.spines),count=f.layers.length;
  f.failNextWrite();await assert.rejects(f.store.begin(),/write failure/);assert.deepEqual(f.spines,before);
  await Promise.all([f.store.begin(),f.store.finish()]);assert.ok(f.spines.every(book=>!isOrganizing(book)&&book.layer));assert.equal(f.layers.length,count);
});
