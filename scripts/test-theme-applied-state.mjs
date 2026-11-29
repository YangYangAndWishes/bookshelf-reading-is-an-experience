import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {ThemeStore} from '../src/themes.mjs';
import {installBundledTheme} from '../src/bundled-theme.mjs';
import {createCanvas} from '@napi-rs/canvas';
import {createLibraryTransactions} from '../src/library-transaction.mjs';
import {placeholderBook,mergePlaceholderSpines,normalizePlaceholderSpines} from '../renderer/js/placeholder-spines.mjs';
const fixture=async fn=>{const root=await mkdtemp(join(process.cwd(),'.smoke-theme-applied-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}};
const png=color=>{const c=createCanvas(8,8);c.getContext('2d').fillStyle=color;c.getContext('2d').fillRect(0,0,8,8);return c.toDataURL();};
test('the bundled HD theme is available once, preserves the selection and respects deletion', () => fixture(async root => {
  const store = new ThemeStore(join(root, 'themes'), {assetURLs: true});
  const tx = createLibraryTransactions({root: () => root, capture: () => ({}), install: () => {}});
  const start = async () => {
    await store.removeExampleResources();
    await tx.run(async () => installBundledTheme(store, await store.preferences()));
    return store.state({shelf: true});
  };
  const initial = await start();
  assert.deepEqual(initial.list.map(entry => entry.name), ['简洁', '简洁HD']);
  assert.equal(initial.theme.id, 'simple');
  const {id} = initial.list[1];
  const active = await store.setPreferences({activeId: id});
  assert.equal(active.theme.name, '简洁HD');
  assert.ok(active.theme.crossLayer.X03.asset);
  assert.equal((await start()).theme.id, id);
  await store.remove(id);
  assert.deepEqual((await start()).list.map(entry => entry.name), ['简洁']);
}));

test('upgrading a library that already has 简洁HD keeps its saved theme and preferences', () => fixture(async root => {
  const store = new ThemeStore(join(root, 'themes'), {assetURLs: true});
  const existing = await store.save({name: '简洁HD'}, true);
  await store.setPreferences({activeId: existing.id, showImages: false});
  await installBundledTheme(store, await store.preferences());
  const state = await store.state({shelf: true});
  assert.equal(state.theme.id, existing.id);
  assert.equal(state.preferences.showImages, false);
  assert.equal(state.list.length, 2);
}));
test('one image per decoration family fills its own slots and survives a single-slot replacement', () => fixture(async root => {
  const store = new ThemeStore(join(root, 'themes'), { assetURLs: true });
  const theme = await store.save({
    name: 'Single donor',
    decorations: { D01: { image: png('#123456') } },
    crossLayer: { X01: { image: png('#abcdef'), span: 2 } },
  }, true);
  const initial = await store.read(theme.id);
  assert.ok(initial.decorations.D36.asset);
  assert.ok(initial.crossLayer.X12.asset);
  assert.equal(initial.decorations.D36.asset, initial.decorations.D01.asset);
  assert.equal(initial.crossLayer.X12.asset, initial.crossLayer.X01.asset);
  assert.notEqual(initial.decorations.D36.asset, initial.crossLayer.X12.asset);
  assert.equal(initial.decorations.D00.asset, undefined);

  const edited = await store.view(theme.id);
  edited.decorations.D02 = { image: png('#654321') };
  await store.save(edited);
  const imported = await store.import(await store.export(theme.id));
  const roundTrip = await store.read(imported.id);
  assert.notEqual(roundTrip.decorations.D02.asset, initial.decorations.D01.asset);
  assert.equal(roundTrip.decorations.D36.asset, initial.decorations.D36.asset);
  assert.equal(roundTrip.crossLayer.X12.asset, initial.crossLayer.X12.asset);
}));
test('vacant slots reuse same-family assets, frames and settings across restart and archive round trip',()=>fixture(async root=>{
  let store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  const image=png('#123456'),second=png('#abcdef');
  let theme=await store.save({name:'Retention',decorations:{D01:{image,defaultSize:1.4,defaultX:42,span:1,backgroundCount:2,backgroundLayers:[1],backgroundSpines:{'1:0':{styleId:'B01',spineText:'local'}},interaction:'bounce',artwork:{scale:1}},D02:{image},D03:{image,animation:{frames:[{image,duration:100},{image:second,duration:120}]}}}},true);
  const original=await store.read(theme.id),hash=original.decorations.D01.asset;
  for(const id of ['D01','D02','D03'])theme.decorations[id].enabled=false;
  await store.save(theme);store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  for(const variant of [await store.view(theme.id),await store.save({...await store.view(theme.id),name:'Copy'},true),await store.import(await store.export(theme.id))]){
    const raw=await store.read(variant.id);
    for(const id of ['D01','D02','D03'])assert.deepEqual(raw.decorations[id],original.decorations[id]);
    assert.deepEqual(await readFile(join(root,'themes',variant.id,hash)),await readFile(join(root,'themes',theme.id,hash)));
    variant.decorations.D01.defaultX=17;
    await store.save(variant);assert.equal((await store.read(variant.id)).decorations.D01.defaultX,17);assert.equal((await store.read(variant.id)).decorations.D04.defaultX,42);
  }
}));
test('save, preferences, list refresh, restart and scale edits preserve the applied revision',()=>fixture(async root=>{
  let store=new ThemeStore(join(root,'themes'),{assetURLs:true});
  let theme=await store.save({name:'Applied',crossLayer:{X01:{span:2}},background:{color:'#123456',image:png('#123456')}},true);
  await store.setPreferences({activeId:theme.id});const original=await store.read(theme.id);
  theme.background={color:'#abcdef',image:png('#abcdef')};theme.crossLayer.X01.span=3;
  await store.save(theme);await store.save(await store.view(theme.id));
  assert.notEqual((await store.applied(theme.id)).crossLayer.X01.span,(await store.read(theme.id)).crossLayer.X01.span);
  for(const op of [()=>store.setPreferences({showImages:false}),()=>store.save({name:'Another'},true),()=>store.state()]){
    await op();assert.equal((await store.state()).theme.background.color,'#123456');
  }
  store=new ThemeStore(join(root,'themes'));assert.equal((await store.state()).theme.background.color,'#123456');
  await store.setShelfView({widthScale:1.2});assert.equal((await store.state()).theme.background.color,'#123456');
  assert.equal((await store.view(theme.id)).background.color,'#abcdef');
  assert.ok(await readFile(join(root,'themes',theme.id,original.background.asset)));
  await store.setPreferences({activeId:'simple'});assert.notEqual((await store.applied(theme.id)).crossLayer.X01.span,(await store.read(theme.id)).crossLayer.X01.span);
  await store.setPreferences({activeId:theme.id});assert.equal((await store.state()).theme.background.color,'#abcdef');
  assert.equal((await store.applied(theme.id)).crossLayer.X01.span,(await store.read(theme.id)).crossLayer.X01.span);
}));
test('legacy migration preserves the scene baseline and failed apply rolls back both revisions',()=>fixture(async root=>{
  const store=new ThemeStore(join(root,'themes'));let theme=await store.save({name:'Atomic',crossLayer:{X01:{span:2}}},true);
  await rm(store.appliedPath(theme.id));await rm(store.appliedBackupPath(theme.id));await store.state();assert.equal((await store.applied(theme.id)).crossLayer.X01.span,theme.crossLayer.X01.span);
  const tx=createLibraryTransactions({root:()=>root,capture:()=>({}),install:()=>{}});
  await store.setPreferences({activeId:theme.id});theme.crossLayer.X01.span=3;await store.save(theme);
  const saved=await readFile(join(root,'themes',theme.id,'theme.json')),applied=await readFile(store.appliedPath(theme.id));
  await assert.rejects(tx.run(async()=>{await store.save({...theme,name:'Must roll back'});await store.setPreferences({activeId:theme.id});throw Error('interrupted');}),/interrupted/);
  assert.deepEqual(await readFile(join(root,'themes',theme.id,'theme.json')),saved);
  assert.deepEqual(await readFile(store.appliedPath(theme.id)),applied);
  assert.notEqual((await store.applied(theme.id)).crossLayer.X01.span,theme.crossLayer.X01.span);
}));
test('explicit default, local inheritance, manual and empty titles remain independent',()=>{
  const theme={spines:{B01:{placeholderTitle:'Bound'},B02:{placeholderTitle:'Other'}}};
  const resource={renderTitles:{B01:'Local render'},backgroundSpines:{'1:0':{styleId:'B01',spineText:'Theme local'}}};
  const selection=normalizePlaceholderSpines({'1:0':{useDefaultTitle:true}});
  const resolved={...resource,backgroundSpines:mergePlaceholderSpines(resource.backgroundSpines,selection)};
  const book=placeholderBook(theme,resolved,0);assert.equal(book.title,'Bound');assert.equal(Object.hasOwn(book,'spineText'),false);
  assert.equal(placeholderBook(theme,resource,0).spineText,'Theme local');
  for(const text of ['Manual',''])assert.equal(placeholderBook(theme,resolved,0,1,{useDefaultTitle:false,spineText:text}).spineText,text);
  assert.equal(placeholderBook(theme,resolved,0,1,{styleId:'B02'}).title,'Other');
  theme.spines.B01.placeholderTitle='Updated';assert.equal(placeholderBook(theme,resolved,0).title,'Updated');
  assert.equal(placeholderBook(theme,JSON.parse(JSON.stringify(resolved)),0).title,'Updated');
  assert.throws(()=>normalizePlaceholderSpines({'1:0':{useDefaultTitle:'yes'}}));
});
