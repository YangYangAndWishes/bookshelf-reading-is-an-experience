import {sceneTestImages} from './fixtures/scene-images.mjs';
import { nextShelfScroll } from '../renderer/js/shelf-scroll.mjs';
import { normalizeShelfView, shelfView, foregroundStage, foregroundRect } from '../renderer/js/shelf-view.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import * as store from '../src/store.mjs';
import { writeAtomic, flushFileWrites } from '../src/atomic-file.mjs';
import { walkFiles, inspectFolder } from '../src/library-files.mjs';
import { saveBookImage, migrateSpineImages } from '../src/spine-images.mjs';
import { normalizeZoomIndex, reconcileBookReferences } from '../renderer/js/shelf-state.mjs';
import { ThemeStore, normalizeThemeImage } from '../src/themes.mjs';
import {libraryLists,listChanges} from '../src/library-lists.mjs';
import { SIMPLE_THEME, cycleSlots, styleIdOf, bookAppearance, closestSpineStyle, resolveBookStyles } from '../renderer/js/theme-model.mjs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import AdmZip from 'adm-zip';
import { maxVolumeCount, volumeLayout, validateVolumeCount, defaultVolumeStarts, parseVolumeStarts, volumePageRanges, volumeEntryFraction, volumePageAtFraction } from '../renderer/js/volume-layout.mjs';

test('unified shelf scale and jump persist without rewriting assets, including built-in views',()=>fixture(async root=>{
  const themes=new ThemeStore(join(root,'themes'));
  const theme=await themes.save({name:'统一缩放',shelf:{widthScale:.8}},true);
  await themes.setPreferences({activeId:theme.id,showShelfScale:true});
  await themes.setShelfView({widthScale:1.18,jumpScroll:true});
  const reopened=new ThemeStore(join(root,'themes')),state=await reopened.state();
  assert.equal(state.theme.shelf.widthScale,1.18);assert.equal(state.theme.shelf.jumpScroll,true);assert.equal(state.preferences.showShelfScale,true);
  assert.equal(JSON.parse(new AdmZip(await themes.export(theme.id)).readAsText('theme.json')).shelf.widthScale,1.18);
  const previous=await readFile(join(root,'themes',theme.id,'theme.json'),'utf8');
  await assert.rejects(themes.setShelfView({widthScale:2.01}));assert.equal(await readFile(join(root,'themes',theme.id,'theme.json'),'utf8'),previous);
  const simple=await themes.read('simple');await themes.setShelfView({widthScale:.73,jumpScroll:true},'simple');
  const changed=await reopened.read('simple');assert.equal(changed.shelf.widthScale,.73);assert.equal(changed.shelf.jumpScroll,true);assert.deepEqual(changed.spines,simple.spines);assert.equal(changed.builtin,true);
  assert.equal(normalizeShelfView({widthScale:.3}).widthScale,.3);assert.equal(normalizeShelfView({widthScale:2}).widthScale,2);
}));

test('file-list changes validate every selection and keep subscription pauses separate from take-off',()=>fixture(async root=>{
  const folder=join(root,'books'),path=join(folder,'book.txt'),blocked=join(folder,'blocked.txt');
  const snapshot={folders:[folder],layers:[{id:'L',name:'阅读'}],books:[{id:'B',path,layer:'L',spineDataUrl:'large pixels'},{id:'D',decoration:true}]};
  const current=libraryLists(snapshot,{[folder]:[blocked]},[folder]);
  assert.equal(current.books[0].layer.number,1);assert.equal(current.books[0].layer.name,'阅读');assert.equal(current.books[0].spineDataUrl,undefined);assert.equal(current.subscribed[folder],false);
  assert.deepEqual(listChanges({books:[],folders:[],blacklist:[],subscriptions:[{folder,subscribed:true}]},current),{files:[],folders:[],unblock:[],subscriptions:[{folder,subscribed:true}]});
  const plan=listChanges({books:['B'],folders:[folder],blacklist:[blocked]},current);assert.deepEqual(plan.files,[path]);assert.deepEqual(plan.folders,[folder]);assert.deepEqual(plan.unblock,[blocked]);
  for(const invalid of [{books:['missing'],folders:[],blacklist:[]},{books:[],folders:[],blacklist:[path]},{books:[],folders:[],blacklist:[],subscriptions:[{folder:root,subscribed:false}]}])assert.throws(()=>listChanges(invalid,current));
  store.initStore(root);await store.saveLibrary({folders:[folder],unsubscribed:[folder],ignored:{[folder]:[blocked]}});assert.deepEqual((await store.loadLibrary()).unsubscribed,[folder]);
}));

test('width matching uses aspect ratio, preserves manual choices and is independent of zoom', () => {
  const theme = structuredClone(SIMPLE_THEME);
  theme.spines.B01 = { asset: 'narrow.png', imageWidth: 20, imageHeight: 400 };
  theme.spines.B02 = { asset: 'wide.png', imageWidth: 200, imageHeight: 400 };
  theme.spines.B03 = { asset: 'same-ratio.png', imageWidth: 40, imageHeight: 800 };
  const book = { styleId: 'B36', styleSelection: 'auto', spineRealWidth: 30, spineHeight: 400 };
  assert.equal(resolveBookStyles(book, theme, true).styleId, 'B01');
  assert.equal(resolveBookStyles({ ...book, spineRealWidth: 180 }, theme, true).styleId, 'B02');
  assert.equal(resolveBookStyles({ ...book, spineRealWidth: 180, spineHeight: 4000 }, theme, true).styleId, 'B01');
  assert.equal(resolveBookStyles({ ...book, zoom: .6 }, theme, true).styleId, 'B01');
  assert.equal(resolveBookStyles({ ...book, styleSelection: 'manual' }, theme, true).styleId, 'B36');
  assert.equal(resolveBookStyles(book, theme, false).styleId, 'B36');
  assert.equal(resolveBookStyles(book, SIMPLE_THEME, true).styleId, 'B36');
  assert.equal(resolveBookStyles({ ...book, decoration: true, styleId: 'D00' }, theme, true).styleId, 'D00');
  assert.equal(closestSpineStyle(theme, .05, 'B03'), 'B03');
  assert.equal(book.styleId, 'B36');
  const split = { ...book, spineRealWidth: 100, volumes: { enabled: true, count: 2, items: [{ w: 10, styleId: 'B36', styleSelection: 'auto' }, { w: 90, styleId: 'B36', styleSelection: 'auto' }] } };
  const matched = resolveBookStyles(split, theme, true);
  assert.equal(matched.volumes.items[0].styleId, matched.volumes.items[1].styleId);
  split.volumes.items[1] = { w: 90, styleId: 'B02', styleSelection: 'manual' };
  assert.equal(resolveBookStyles(split, theme, true).volumes.items[1].styleId, 'B02');
  assert.equal(split.volumes.items[0].styleId, 'B36');
});

test('volume capacity comes from physical width, with every subspine at least as wide as its sleeve', () => {
  assert.equal(maxVolumeCount(18), 2);
  assert.equal(maxVolumeCount(100), 19);
  assert.equal(maxVolumeCount(1000), 199);
  for (let width = 18; width <= 1000; width += 7) {
    const count = maxVolumeCount(width);
    for (const weights of [Array(count).fill(1), Array.from({ length: count }, (_, i) => i ? 200 : 1)]) {
      const result = volumeLayout(width, weights);
      assert.ok(result.widths.every(w => w >= result.frame - 1e-8));
      assert.ok(Math.abs(result.widths.reduce((a, b) => a + b, 0) + 2 * result.frame + (count - 1) * result.gap - width) < 1e-7);
      assert.equal(result.frame, 3);
    }
    assert.throws(() => validateVolumeCount({ enabled: true, count: count + 1 }, width));
    validateVolumeCount({ enabled: true, count }, width);
  }
  const old = volumeLayout(18, Array(12).fill(1));
  assert.equal(old.widths.length, 12); // Existing saves never silently lose volume records.
  assert.ok(old.widths.every(w => w >= old.frame - 1e-8));
});

test('volume page boundaries accept either comma, sort numerically and cover the entire book without gaps',()=>{
  assert.deepEqual(defaultVolumeStarts(1000,3),[1,334,668]);
  assert.deepEqual(defaultVolumeStarts(1000,2,[1,3]),[1,251]);
  assert.deepEqual(defaultVolumeStarts(3,3,[1,100,1]),[1,2,3]);
  assert.equal(defaultVolumeStarts(2,3),null);
  const starts=parseVolumeStarts('701，101,401',1000,4);
  assert.deepEqual(starts,[1,101,401,701]);
  assert.deepEqual(volumePageRanges(1000,starts),[{start:1,end:100,pages:100},{start:101,end:400,pages:300},{start:401,end:700,pages:300},{start:701,end:1000,pages:300}]);
  assert.deepEqual(parseVolumeStarts('',1,1),[1]);
  for(const value of ['101;701','101, 701','101，701，',',101,701','101,,701','101,101','1,701','0,701','-1,701','101,1001','101','1e2,701','101.5,701','101、701','9007199254740993,701'])assert.throws(()=>parseVolumeStarts(value,1000,3),/请按正确格式输入/);
});

test('volume display and reader entry use inverse page/progress formulas, independently of sleeve geometry',()=>{
  const volumes={startPages:[1,101,701]};
  for(let i=0;i<3;i++){
    const fraction=volumeEntryFraction(volumes,i,1000);
    assert.equal(volumePageAtFraction(fraction,1000),volumes.startPages[i]);
    assert.equal(volumePageAtFraction(fraction,2000),Math.round(fraction*2000)+1);
  }
  assert.equal(volumeEntryFraction({},1,1000),null);
  const legacy={items:[{w:1},{w:1},{w:1}]};
  assert.equal(volumePageAtFraction(volumeEntryFraction(legacy,2,1000),1000),defaultVolumeStarts(1000,3,[1,1,1])[2]);
  assert.equal(volumeEntryFraction(volumes,0,1000),0);
  const constrained={startPages:[1,2,999],items:volumeLayout(100,[1,997,2]).widths.map(w=>({w}))};
  assert.ok(constrained.items[0].w>=3);
  assert.equal(volumeEntryFraction(constrained,1,1000),.001);
  assert.equal(volumePageAtFraction(volumeEntryFraction(constrained,1,1000),1000),2);
});

test('theme slot cycling is stable and reserves transparent decoration D00', () => {
  const slots = cycleSlots([{ color: '#123456' }, { color: '#abcdef' }], true);
  assert.equal(slots.D01.color, slots.D03.color);
  assert.equal(slots.D02.color, slots.D36.color);
  assert.equal(slots.D00.color, 'transparent');
  assert.deepEqual(cycleSlots([]), SIMPLE_THEME.spines);
  assert.equal(styleIdOf({ spineColor: '#c1cbd7' }), 'B01');
});

test('file images have priority, and disabling them still allows theme images', () => {
  const theme = structuredClone(SIMPLE_THEME); theme.spines.B01 = { image: 'theme', color: '#123456' };
  const book = { styleId: 'B01', spineMode: 'image', spineDataUrl: 'personal' };
  assert.equal(bookAppearance(book, theme, true).image, 'personal');
  assert.equal(bookAppearance(book, theme, false).image, 'theme');
  assert.equal(book.spineDataUrl, 'personal');
});

test('theme CRUD persists names and preferences; deleting active theme cleans only its directory', () => fixture(async dir => {
  const store = new ThemeStore(dir);
  const first = await store.save({ name: '私人书房' }, true);
  const other = await store.save({ name: '另一套' }, true);
  assert.deepEqual(first.spines, SIMPLE_THEME.spines);
  await store.setPreferences({ activeId: first.id, showImages: false, matchSpineWidth: true });
  assert.equal((await new ThemeStore(dir).preferences()).matchSpineWidth, true);
  await store.save({ ...first, name: '改名', decorations: { D00: { color: '#ffffff' } } });
  assert.equal((await store.view(first.id)).name, '改名');
  assert.equal((await store.view(first.id)).decorations.D00.color, 'transparent');
  const next = await store.remove(first.id);
  assert.equal(next.preferences.activeId, 'simple');
  assert.equal(next.preferences.showImages, false);
  assert.ok(!(await readdir(dir)).includes(first.id));
  assert.equal((await store.view(other.id)).name, '另一套');
  await assert.rejects(store.remove('simple'));
  await assert.rejects(store.remove('../elsewhere'));
  await assert.rejects(store.save(SIMPLE_THEME));
}));

test('theme uploads keep only bounded normalized PNGs, and copies own their assets', () => fixture(async dir => {
  const canvas = createCanvas(800, 1600); canvas.getContext('2d').fillRect(0, 0, 400, 800);
  const original = canvas.toDataURL('image/png');
  const processed = await normalizeThemeImage(original, 'spines');
  const image = await loadImage(processed);
  assert.equal(image.width, 398); assert.equal(image.height, 796);
  const store = new ThemeStore(dir);
  const first = await store.save({ name: '图', spines: cycleSlots([{ image: original }]) }, true);
  assert.equal(first.spines.B01.imageWidth, 398);
  assert.equal(first.spines.B01.imageHeight, 796);
  const oldConfig = JSON.parse(await readFile(join(dir, first.id, 'theme.json'), 'utf8'));
  delete oldConfig.spines.B01.imageWidth; delete oldConfig.spines.B01.imageHeight;
  await writeFile(join(dir, first.id, 'theme.json'), JSON.stringify(oldConfig));
  assert.equal((await store.view(first.id)).spines.B01.imageWidth, 398);
  const files = await readdir(join(dir, first.id));
  assert.equal(files.filter(f => f.endsWith('.png')).length, 1);
  assert.ok(files.every(f => f === 'theme.json' || /^[a-f0-9]{64}\.png$/.test(f)));
  assert.ok(!(await readFile(join(dir, first.id, 'theme.json'), 'utf8')).includes('data:image'));
  const copied = await store.save({ ...first, name: '副本' }, true);
  await store.remove(first.id);
  assert.equal((await store.view(copied.id)).spines.B01.image, first.spines.B01.image);
  const imported = await store.import(await store.export(copied.id));
  assert.equal(imported.spines.B01.image, copied.spines.B01.image);
  await store.save({ ...copied, spines: SIMPLE_THEME.spines });
  assert.ok((await readdir(join(dir,copied.id))).some(f=>f.endsWith('.png'))); // Applied revision still owns it.
  await store.setPreferences({activeId:copied.id});
  assert.deepEqual(await readdir(join(dir, copied.id)), ['theme.json']);
}));

test('cross-layer uploads trim horizontal transparency without changing vertical anchors', () => fixture(async dir => {
  const canvas=createCanvas(200,500); canvas.getContext('2d').fillRect(70,80,50,370);
  const original=canvas.toDataURL('image/png');
  const cropped=await loadImage(await normalizeThemeImage(original,'crossLayer'));
  assert.equal(cropped.width,52); assert.equal(cropped.height,500);
  const foreground=await loadImage(await normalizeThemeImage(original,'foreground'));
  assert.equal(foreground.width,200); assert.equal(foreground.height,500);
  const store=new ThemeStore(dir), theme=await store.save({name:'边界',crossLayer:{X01:{image:original,width:260,span:2}}},true);
  assert.equal(theme.crossLayer.X01.imageWidth,52);
  assert.equal(theme.crossLayer.X01.width,260);
  assert.equal((await store.save({name:'新主题'},true)).foreground.length,0);
  const empty=await store.save({name:'无前景',foreground:[]},true);
  assert.equal(empty.foreground.length,0);
}));

test('runtime theme URLs reuse immutable pixels; edits, copies and ZIP remain independent', () => fixture(async dir => {
  const store = new ThemeStore(dir, {assetURLs:true});
  const canvas=createCanvas(64,256);canvas.getContext('2d').fillStyle='#2468ac';canvas.getContext('2d').fillRect(0,0,64,256);
  const first=await store.save({name:'缓存资源',spines:cycleSlots([{image:canvas.toDataURL()}]),decorations:{D01:{image:canvas.toDataURL(),span:1}}},true);
  assert.ok(first.spines.B01.image.startsWith(`themeasset://${first.id}/`));
  assert.ok(JSON.stringify(first).length<40000, 'Runtime state should contain references, not image payloads');
  const ref=store.parseAssetURL(first.spines.B01.image),bytes=await store.loadAsset(ref.id,ref.file);
  const modified=await readFile(join(dir,first.id,ref.file));assert.deepEqual(bytes,modified);
  const stamp=(await stat(join(dir,first.id,ref.file))).mtimeMs;
  assert.equal(await store.loadAsset(ref.id,ref.file),bytes);
  const edited=await store.save({...first,name:'只改配置',spines:{...first.spines,B01:{...first.spines.B01,color:'#abcdef'}}});
  assert.equal(edited.spines.B01.image,first.spines.B01.image);
  assert.equal((await stat(join(dir,first.id,ref.file))).mtimeMs,stamp,'Unchanged images were rewritten');
  const copied=await store.save({...edited,name:'独立副本'},true);
  await store.remove(first.id);
  await assert.rejects(store.loadAsset(ref.id,ref.file));
  const copyRef=store.parseAssetURL(copied.spines.B01.image);
  assert.deepEqual(await store.loadAsset(copyRef.id,copyRef.file),bytes);
  const zip=new AdmZip(await store.export(copied.id));
  assert.ok(!zip.readAsText('theme.json').includes('themeasset:'),'Runtime URLs leaked into portable ZIP');
  const imported=await store.import(zip.toBuffer());
  assert.notEqual(imported.id,copied.id);
  const importedRef=store.parseAssetURL(imported.spines.B01.image);
  assert.deepEqual(await store.loadAsset(importedRef.id,importedRef.file),bytes);
  for(const url of ['themeasset://invalid/a.png',`themeasset://${copied.id}/../preferences.json`,`${copied.spines.B01.image}?cross=2`]) assert.throws(()=>store.parseAssetURL(url));
  await assert.rejects(store.save({...copied,spines:{B01:{...copied.spines.B01,image:imported.spines.B01.image}}}));
}));

test('derived cross-layer pixels survive a restart; corrupt and stale caches rebuild without altering source pixels', () => fixture(async dir => {
  const canvas=createCanvas(200,500),context=canvas.getContext('2d');context.fillStyle='#2468ac';context.fillRect(70,80,50,370);
  const store=new ThemeStore(dir,{assetURLs:true});
  const theme=await store.save({name:'跨层缓存',crossLayer:{X01:{image:canvas.toDataURL(),span:2}}},true);
  const ref=store.parseAssetURL(theme.crossLayer.X01.image),original=await readFile(join(dir,theme.id,ref.file));
  const pixels=await store.loadAsset(ref.id,ref.file,true),cache=join(dir,theme.id,'.cache','cross-v2-uhd',ref.file+'.bin');
  const stamp=(await stat(cache)).mtimeMs;
  const restarted=new ThemeStore(dir,{assetURLs:true});
  assert.deepEqual(await restarted.loadAsset(ref.id,ref.file,true),pixels);
  assert.equal((await stat(cache)).mtimeMs,stamp,'A valid derived cache was rewritten on restart');
  assert.deepEqual(await readFile(join(dir,theme.id,ref.file)),original);
  const zip=new AdmZip(await store.export(theme.id));assert.ok(zip.getEntries().every(entry=>!entry.entryName.includes('.cache')));
  await writeFile(cache,Buffer.from('broken derived cache'));
  assert.deepEqual(await new ThemeStore(dir,{assetURLs:true}).loadAsset(ref.id,ref.file,true),pixels);
  // Detect a source changed outside the App, even under its previous filename.
  context.fillStyle='#ac6824';context.fillRect(70,80,50,370);await writeFile(join(dir,theme.id,ref.file),canvas.toBuffer('image/png'));
  const changed=await new ThemeStore(dir,{assetURLs:true}).loadAsset(ref.id,ref.file,true);
  assert.notDeepEqual(changed,pixels);const image=await loadImage(changed);
  assert.equal(image.width,52);assert.equal(image.height,500);
  // The loader can rebuild a derived cache, but changed source bytes are damage
  // to the applied revision. Restore the source before testing normal editing.
  assert.equal((await new ThemeStore(dir).state()).list.find(item=>item.id===theme.id).damaged,true);
  await writeFile(join(dir,theme.id,ref.file),original);
  await store.save({...theme,crossLayer:{}});
  assert.deepEqual(await readdir(join(dir,theme.id,'.cache','cross-v2-uhd')),[]);
  await store.remove(theme.id);await assert.rejects(stat(join(dir,theme.id)),{code:'ENOENT'});
}));

test('an unwritable derived cache never prevents loading a theme', () => fixture(async dir => {
  const canvas=createCanvas(20,40);canvas.getContext('2d').fillRect(5,0,10,40);
  const legacy=new ThemeStore(dir),theme=await legacy.save({name:'无缓存也可用',crossLayer:{X01:{image:canvas.toDataURL()}}},true);
  await writeFile(join(dir,theme.id,'.cache'),'not a directory');
  const view=await new ThemeStore(dir,{assetURLs:true}).view(theme.id);
  assert.equal(view.crossLayer.X01.imageWidth,12);assert.equal(view.crossLayer.X01.imageHeight,40);
}));

test('concurrent cross-layer loads share processing and theme deletion cannot leave cache folders behind', () => fixture(async dir => {
  const canvas=createCanvas(20,40);canvas.getContext('2d').fillRect(5,0,10,40);
  const theme=await new ThemeStore(dir).save({name:'并发缓存',crossLayer:{X01:{image:canvas.toDataURL()}}},true);
  const store=new ThemeStore(dir,{assetURLs:true}),file=(await store.read(theme.id)).crossLayer.X01.asset,process=store.crossAsset.bind(store);
  let release,started,count=0;const gate=new Promise(resolve=>release=resolve),began=new Promise(resolve=>started=resolve);
  store.crossAsset=async(...args)=>{count++;started();await gate;return process(...args)};
  const loads=Array.from({length:6},()=>store.loadAsset(theme.id,file,true));
  await began;const deletion=store.remove(theme.id);
  for(let i=0;i<100&&!store.removing.has(theme.id);i++)await delay(5);
  assert.equal(store.removing.has(theme.id),true);release();
  await Promise.all([...loads,deletion]);assert.equal(count,1);
  await assert.rejects(stat(join(dir,theme.id)),{code:'ENOENT'});
  await assert.rejects(store.loadAsset(theme.id,file,true));
}));

test('cross-layer resources and interactive foreground survive ZIP, copies and deletion', () => fixture(async dir => {
  const store = new ThemeStore(dir), canvas=createCanvas(240,1200);
  canvas.getContext('2d').fillRect(0,0,120,1200);
  const image=canvas.toDataURL('image/png');
  const theme=await store.save({name:'互动资源',crossLayer:{X02:{image,width:320,span:3,interaction:'sway'}},foreground:[{image:sceneTestImages().foreground,interaction:'natural',x:95,y:100,width:25,opacity:1},{image,interaction:'bounce',x:10,y:90,width:12,opacity:.7}]},true);
  assert.deepEqual(theme.crossLayer.X01,theme.crossLayer.X02);
  assert.equal(theme.crossLayer.X02.span,3);
  assert.equal(theme.crossLayer.X02.width,320);
  const config=JSON.parse(await readFile(join(dir,theme.id,'theme.json'),'utf8'));
  assert.ok(config.crossLayer.X02.asset);
  assert.equal(config.crossLayer.X02.image,undefined);
  assert.ok(config.foreground[0].asset);assert.equal(config.foreground[0].visual,undefined);
  const imported=await store.import(await store.export(theme.id));
  await store.remove(theme.id);
  const restored=await new ThemeStore(dir).view(imported.id);
  assert.deepEqual(restored.crossLayer,theme.crossLayer);
  assert.deepEqual(restored.foreground,theme.foreground);
  assert.equal((await store.view('simple')).foreground.length,0);
}));

test('invalid theme images and unsafe imported paths cannot replace saved themes', () => fixture(async dir => {
  const store = new ThemeStore(dir); const theme = await store.save({ name: '保留' }, true);
  await assert.rejects(store.save({ ...theme, spines: { B01: { image: 'not-an-image' } } }));
  assert.equal((await store.view(theme.id)).name, '保留');
  const zip = new AdmZip(); zip.addFile('theme.json', Buffer.from(JSON.stringify({ version: 1, name: '非法', background: { asset: '../outside.png' } })));
  await assert.rejects(store.import(zip.toBuffer()), /路径/);
  assert.equal((await store.state()).list.length, 2);
}));

async function fixture(run) {
  const base = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const dir = await mkdtemp(join(base, '.smoke-regression-'));
  try { return await run(dir); }
  finally {
    await flushFileWrites();
    const rel = relative(base, resolve(dir));
    assert.ok(!isAbsolute(rel) && !rel.startsWith('..') && rel.startsWith('.smoke-regression-'));
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

test('concurrent JSON saves stay valid and finish with the latest snapshot', () => fixture(async (dir) => {
  store.initStore(dir);
  await store.saveSettings({ revision: -1 });
  let running = true;
  let reads = 0;
  const reader = (async () => {
    while (running) {
      JSON.parse(await readFile(join(dir, 'bookshelf-settings.json'), 'utf8'));
      reads++;
      // Leave an unlocked interval on Windows; a continuously open external
      // reader may legitimately exhaust the bounded sharing-lock retries.
      await delay(5);
    }
  })();
  try {
    await Promise.all(Array.from({ length: 30 }, (_, revision) => store.saveSettings({
      revision, backgroundImage: 'x'.repeat(revision % 2 ? 16 : 524288),
    })));
  } finally { running = false; await reader; }
  assert.equal((await store.loadSettings()).revision, 29);
  assert.ok(reads > 0);
  assert.deepEqual(await readdir(dir), ['bookshelf-settings.json']);
}));

test('queued saves capture values at invocation rather than later mutation', () => fixture(async (dir) => {
  store.initStore(dir);
  const settings = { shelfStyle: { background: '#112233' } };
  const saving = store.saveSettings(settings);
  settings.shelfStyle.background = '#ffffff';
  await saving;
  assert.equal((await store.loadSettings()).shelfStyle.background, '#112233');
}));

test('save failures reject and the same file queue can recover', () => fixture(async (dir) => {
  const blocked = join(dir, 'blocked');
  await writeFile(blocked, 'not a directory');
  store.initStore(blocked);
  await assert.rejects(store.saveShelf([], []));
  await rm(blocked);
  await store.saveShelf(['L'], [{ path: 'book.txt' }]);
  assert.equal((await store.loadShelf()).spines.length, 1);
}));

test('corrupt JSON is reported and cannot be silently overwritten', () => fixture(async (dir) => {
  store.initStore(dir);
  const file = join(dir, 'bookshelf-shelf.json');
  const original = '{"layers": [';
  await writeFile(file, original);
  await assert.rejects(store.loadShelf(), /无法读取/);
  await assert.rejects(store.saveShelf([], []), /未覆盖/);
  assert.equal(await readFile(file, 'utf8'), original);
}));

test('invalid shelf structure is reported, while legacy optional layers still load', () => fixture(async (dir) => {
  store.initStore(dir);
  const file = join(dir, 'bookshelf-shelf.json');
  await writeFile(file, '{"spines": "bad"}');
  await assert.rejects(store.loadShelf(), /格式无效/);
  await writeFile(file, '{"spines": [{"path":"old.txt"}]}');
  assert.equal((await store.loadShelf()).spines[0].path, 'old.txt');
}));

test('deleting a layer after a pending save does not resurrect it', () => fixture(async (dir) => {
  store.initStore(dir);
  await Promise.all([store.saveLayer({ id: 'L', name: 'layer' }), store.deleteLayerFile('L')]);
  assert.deepEqual(await store.loadLayers(), []);
}));

test('an unsuccessful atomic replacement preserves the previous target', () => fixture(async (dir) => {
  const destination = join(dir, 'target');
  await mkdir(destination);
  await writeFile(join(destination, 'keep.txt'), 'keep');
  await assert.rejects(writeAtomic(destination, 'new'));
  assert.equal(await readFile(join(destination, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(await readdir(dir), ['target']);
}));

test('offline folders retain book records and become readable again on reconnect', () => fixture(async (dir) => {
  const folder = join(dir, 'library');
  await mkdir(folder);
  const file = join(folder, 'book.txt');
  await writeFile(file, 'book');
  const spines = [{ path: file, spineColor: '#123456' }];
  await rename(folder, join(dir, 'offline'));
  const offline = await inspectFolder(folder, spines);
  assert.deepEqual(offline.missing, []);
  assert.match(offline.warning, /已保留/);
  await rename(join(dir, 'offline'), folder);
  const connected = await inspectFolder(folder, spines);
  assert.equal(connected.warning, null);
  assert.deepEqual(connected.files, [file]);
  assert.deepEqual(connected.missing, []);
}));

test('a denied child directory invalidates the entire scan', async () => {
  const folder = resolve('library');
  const spines = [{ path: join(folder, 'visible.txt') }, { path: join(folder, 'private', 'hidden.txt') }];
  const readDirectory = async (path) => {
    if (path !== folder) throw Object.assign(new Error('access denied'), { code: 'EACCES' });
    return [
      { name: 'visible.txt', isDirectory: () => false, isFile: () => true },
      { name: 'private', isDirectory: () => true, isFile: () => false },
    ];
  };
  const scan = (dir) => walkFiles(dir, [], readDirectory);
  await assert.rejects(scan(folder), { code: 'EACCES' });
  const result = await inspectFolder(folder, spines, scan);
  assert.deepEqual(result.missing, []);
  assert.match(result.warning, /EACCES/);
});

test('a complete scan still removes truly missing books and ignores decorations', () => fixture(async (dir) => {
  const file = join(dir, 'present.txt');
  await writeFile(file, 'present');
  await writeFile(join(dir, 'ignored.png'), 'not a book');
  const gone = join(dir, 'deleted.epub');
  const result = await inspectFolder(dir, [{ path: file }, { path: gone }, { path: join(dir, 'decoration'), decoration: true }]);
  assert.equal(result.warning, null);
  assert.deepEqual(result.missing, [gone]);
}));

const image = (payload) => `data:image/png;base64,${Buffer.from(payload).toString('base64')}`;
const book = (path) => ({ path, descriptor: { path, title: 'Same', fileName: 'Same.epub' } });

test('legacy spine migration preserves exact bytes, book filenames and volume references',()=>fixture(async dir=>{
  const old=join(dir,'legacy'),destination=join(dir,'userData','spine');
  const target=book(resolve('迁移测试.epub'));
  target.descriptor.volumes={enabled:true,count:1,items:[{}]};
  const main=await saveBookImage(old,target,image('whole'));
  const volume=await saveBookImage(old,target,image('volume'),0);
  await writeFile(join(old,'旧版同名.JPG'),Buffer.from([0,1,2,255]));
  await writeFile(join(old,'notes.txt'),'not an image');await mkdir(join(old,'folder.png'));
  const result=await migrateSpineImages(old,destination);
  assert.deepEqual(new Set(result.copied),new Set([main,volume,'旧版同名.JPG']));
  assert.deepEqual(new Set(result.skipped),new Set(['notes.txt','folder.png']));
  for(const name of result.copied)assert.deepEqual(await readFile(join(destination,name)),await readFile(join(old,name)));
  assert.equal(await readFile(join(destination,volume),'utf8'),'volume');
  const before=(await stat(join(destination,main))).mtimeMs;
  const again=await migrateSpineImages(old,destination);
  assert.equal(again.copied.length,0);assert.equal(again.existing.length,3);
  assert.equal((await stat(join(destination,main))).mtimeMs,before);
  assert.deepEqual((await readdir(destination)).sort(),result.copied.sort());
}));

test('migration keeps newer destination images and safely retries concurrent migrations',()=>fixture(async dir=>{
  const old=join(dir,'legacy'),destination=join(dir,'userData','spine');
  await mkdir(old);await mkdir(destination,{recursive:true});
  await writeFile(join(old,'conflict.png'),'older');await writeFile(join(destination,'conflict.png'),'newer');
  await writeFile(join(old,'new.png'),'new image');
  const results=await Promise.all([migrateSpineImages(old,destination),migrateSpineImages(old,destination)]);
  assert.equal(results.reduce((n,r)=>n+r.copied.length,0),1);
  assert.ok(results.every(r=>r.conflicts.includes('conflict.png')));
  assert.equal(await readFile(join(destination,'conflict.png'),'utf8'),'newer');
  assert.equal(await readFile(join(old,'conflict.png'),'utf8'),'older');
  assert.equal(await readFile(join(destination,'new.png'),'utf8'),'new image');
  assert.deepEqual((await readdir(destination)).sort(),['conflict.png','new.png']);
}));

test('migration errors preserve original files; missing and identical directories are harmless',()=>fixture(async dir=>{
  const old=join(dir,'legacy'),destination=join(dir,'blocked');await mkdir(old);
  await writeFile(join(old,'book.png'),'original');await writeFile(destination,'keep');
  await assert.rejects(migrateSpineImages(old,destination));
  assert.equal(await readFile(join(old,'book.png'),'utf8'),'original');
  assert.equal(await readFile(destination,'utf8'),'keep');
  assert.equal((await migrateSpineImages(join(dir,'absent'),join(dir,'unused'))).copied.length,0);
  assert.equal((await migrateSpineImages(old,old)).copied.length,0);
}));

test('volume images never overwrite the whole spine or other volumes', () => fixture(async (dir) => {
  const target = book(resolve('a.epub'));
  target.descriptor.volumes={enabled:true,count:2,items:[{},{}]};
  const original = await saveBookImage(dir, target, image('original'));
  const first = await saveBookImage(dir, target, image('first'), 0);
  const second = await saveBookImage(dir, target, image('second'), 1);
  assert.equal(new Set([original, first, second]).size, 3);
  assert.equal(await readFile(join(dir, original), 'utf8'), 'original');
  assert.equal(await readFile(join(dir, first), 'utf8'), 'first');
  assert.equal(await readFile(join(dir, second), 'utf8'), 'second');
}));

test('volume images accept 1, 12, 13 and the layout maximum, and reject actual-count or width overflow',()=>fixture(async dir=>{
  const target=book(resolve('many.epub'));
  const count=maxVolumeCount(1000);assert.equal(count,199);
  target.descriptor.spinePages=99999;
  target.descriptor.volumes={enabled:true,count,items:Array.from({length:count},()=>({}))};
  for(const index of [0,11,12,count-1]){
    const name=await saveBookImage(dir,target,image('first '+index),index);
    assert.equal(await readFile(join(dir,name),'utf8'),'first '+index);
    assert.equal(await saveBookImage(dir,target,image('replacement '+index),index),name);
    assert.equal(await readFile(join(dir,name),'utf8'),'replacement '+index);
  }
  for(const index of [-1,.5,count,NaN])await assert.rejects(saveBookImage(dir,target,image('bad'),index),/分卷序号/);
  target.descriptor.volumes={enabled:true,count:13,items:Array.from({length:13},()=>({}))};
  await assert.rejects(saveBookImage(dir,target,image('bad'),13),/分卷序号/);
  target.descriptor.spinePages=1;
  await assert.rejects(saveBookImage(dir,target,image('bad'),12),/最多容纳/);
  assert.equal((await readdir(dir)).length,4);
}));

test('same-title books in different folders or formats keep independent images', () => fixture(async (dir) => {
  const targets = ['a/Same.epub', 'b/Same.epub', 'a/Same.pdf'].map((p) => book(resolve(p)));
  const names = await Promise.all(targets.map((target, i) => saveBookImage(dir, target, image(`image-${i}`))));
  assert.equal(new Set(names).size, 3);
  for (let i = 0; i < names.length; i++) assert.equal(await readFile(join(dir, names[i]), 'utf8'), `image-${i}`);
  assert.equal(await saveBookImage(dir, targets[0], image('new')), names[0]);
  assert.equal(await readFile(join(dir, names[1]), 'utf8'), 'image-1');
}));

test('image failures propagate and invalid images are rejected before writing', () => fixture(async (dir) => {
  const blocked = join(dir, 'blocked');
  await writeFile(blocked, 'blocker');
  await assert.rejects(saveBookImage(blocked, book('A'), image('new')));
  await assert.rejects(saveBookImage(dir, book('A'), 'invalid'), /格式无效/);
  await assert.rejects(saveBookImage(dir, book('A'), image('new'), -1), /序号无效/);
  assert.deepEqual(await readdir(dir), ['blocked']);
}));

test('saving a style refreshes every dialog target, including images and volumes', () => {
  const old = { id: 'A', spineColor: '#111111', spinePages: 10 };
  const updated = { id: 'A', spineColor: '#222222', spinePages: 200, spineDataUrl: image('new'), volumes: { enabled: true, count: 2 } };
  const [cover, editor] = reconcileBookReferences([updated], old, old);
  assert.equal(cover, updated);
  assert.equal(editor, updated);
  assert.equal(cover.spinePages, 200);
  assert.equal(editor.spineDataUrl, image('new'));
  assert.deepEqual(reconcileBookReferences([], cover, editor), [null, null]);
});

test('all zoom levels survive a settings round trip, including index zero', () => fixture(async (dir) => {
  store.initStore(dir);
  for (let zoomIndex = 0; zoomIndex < 5; zoomIndex++) {
    await store.saveSettings({ zoomIndex });
    assert.equal(normalizeZoomIndex((await store.loadSettings()).zoomIndex), zoomIndex);
  }
  for (const invalid of [undefined, null, '', 'bad', NaN, Infinity]) assert.equal(normalizeZoomIndex(invalid), 2);
  assert.equal(normalizeZoomIndex(-2), 0);
  assert.equal(normalizeZoomIndex(99), 4);
}));


test('animation frames remain aligned through save, copy and ZIP; no uploaded original survives', () => fixture(async dir => {
  const store=new ThemeStore(dir), canvas=createCanvas(32,64), context=canvas.getContext('2d');
  const frames=['#ff0000','#00ff00','#0000ff'].map((color,i)=>{
    context.clearRect(0,0,32,64);context.fillStyle=color;context.fillRect(i*8,0,8,64);
    return {image:canvas.toDataURL('image/png'),duration:100+i*20};
  });
  const item={image:frames[0].image,animation:{frames},useBuiltinInteraction:false,interaction:'bounce',span:3,backgroundLayer:3};
  const theme=await store.save({name:'GIF 回归',decorations:{D01:item},crossLayer:{X01:item},foreground:[{...item,width:20}]},true);
  for(const resource of [theme.decorations.D01,theme.crossLayer.X01,theme.foreground[0]]) {
    assert.equal(resource.useBuiltinInteraction,false);
    assert.equal(resource.animation.frames.length,3);
    assert.equal(resource.imageWidth,32); // Never crop each frame independently.
    assert.deepEqual(resource.animation.frames.map(f=>f.duration),[100,120,140]);
    assert.equal(resource.animation.frames[0].image,resource.image);
  }
  assert.equal(theme.decorations.D01.span,3);assert.equal(theme.crossLayer.X01.backgroundLayer,3);
  const text=await readFile(join(dir,theme.id,'theme.json'),'utf8');
  assert.ok(!text.includes('data:image'));
  assert.deepEqual((await readdir(join(dir,theme.id))).filter(file=>file!=='theme.json').map(file=>file.slice(-4)),['.png','.png','.png']);
  const copied=await store.save({...theme,name:'复制动画'},true);
  const imported=await store.import(await store.export(theme.id));
  assert.deepEqual(copied.crossLayer.X01,theme.crossLayer.X01);
  assert.deepEqual(imported.foreground,theme.foreground);
  await assert.rejects(store.save({...theme,crossLayer:{X01:{...item,animation:{frames:[...frames,{...frames[0],duration:-1}]}}}}),/时长/);
  assert.equal((await store.view(theme.id)).crossLayer.X01.animation.frames.length,3);
  await store.save({...theme,decorations:{},crossLayer:{},foreground:[]});
  assert.ok((await readdir(join(dir,theme.id))).some(f=>f.endsWith('.png')));
  await store.setPreferences({activeId:theme.id});
  assert.deepEqual(await readdir(join(dir,theme.id)),['theme.json']);
}));


test('theme artwork, hidden foreground, shelf width and imported font survive ZIP and cleanup', () => fixture(async dir => {
  const store=new ThemeStore(dir);
  const font=await readFile(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',import.meta.url));
  const fontData='data:font/ttf;base64,'+font.toString('base64');
  const theme=await store.save({name:'编辑主题',shelf:{widthScale:.8},decorations:{D01:{image:sceneTestImages().decoration,span:3,defaultSize:.7,defaultX:20,artwork:{left:10,right:15,x:3,scale:1.2,scaleY:.8,padding:{right:20}},backgroundTitles:['自定义一','自定义二']}},foreground:[{image:sceneTestImages().foreground,hidden:true}],typography:{family:'serif',fontData,fontName:'测试字体'}},true);
  const imported=await store.import(await store.export(theme.id));
  assert.deepEqual(imported.decorations,theme.decorations);assert.deepEqual(imported.typography,theme.typography);
  assert.equal(imported.shelf.widthScale,.8);assert.equal(imported.foreground[0].hidden,true);
  assert.equal(imported.decorations.D01.artwork.left,10);
  assert.equal(imported.decorations.D01.artwork.scaleY,.8);assert.deepEqual(imported.decorations.D01.artwork.padding,{right:20});
  const config=JSON.parse(await readFile(join(dir,theme.id,'theme.json'),'utf8'));
  assert.equal(config.typography.fontData,undefined);assert.match(config.typography.fontAsset,/\.ttf$/);
  await assert.rejects(store.save({...theme,typography:{fontData:'data:font/ttf;base64,YmFk'}}),/无效/);
  assert.equal((await store.view(theme.id)).typography.fontData,fontData);
  await store.save({...theme,typography:{family:'sans-serif'}});
  assert.ok((await readdir(join(dir,theme.id))).some(file=>file.endsWith('.ttf')));
  await store.setPreferences({activeId:theme.id});
  assert.ok(!(await readdir(join(dir,theme.id))).some(file=>file.endsWith('.ttf')));
}));


test('single-layer and D00 background books survive saving and theme packages',()=>fixture(async dir=>{
  const store=new ThemeStore(dir);
  const theme=await store.save({name:'单层背景',decorations:{D00:{color:'#ffffff',image:sceneTestImages().decoration,span:4,backgroundLayer:3,backgroundTitles:['透明背景'],defaultX:30},D36:{span:1,backgroundLayer:1,backgroundTitles:['末尾背景']}}},true);
  assert.equal(theme.decorations.D00.color,'transparent');assert.equal(theme.decorations.D00.visual,undefined);
  assert.equal(theme.decorations.D00.span,1);assert.equal(theme.decorations.D00.backgroundLayer,1);
  assert.deepEqual(theme.decorations.D00.backgroundTitles,['透明背景']);assert.equal(theme.decorations.D00.defaultX,30);
  const imported=await store.import(await store.export(theme.id));assert.deepEqual(imported.decorations,theme.decorations);
  await store.save({...theme,decorations:{D00:{color:'transparent'}}});
  assert.deepEqual((await store.view(theme.id)).decorations.D00,{color:'transparent'});
}));


test('shelf wheel jumping follows measured rows, partial scrolls and scroll limits',()=>{
  const rows=[0,240.5,510,800];
  assert.equal(nextShelfScroll(rows,0,650,120),240.5);
  assert.equal(nextShelfScroll(rows,240,650,120),510);
  assert.equal(nextShelfScroll(rows,510,650,120),650);
  assert.equal(nextShelfScroll(rows,650,650,120),650);
  assert.equal(nextShelfScroll(rows,650,650,-120),510);
  assert.equal(nextShelfScroll(rows,380,650,-120),240.5);
  assert.equal(nextShelfScroll(rows,380,650,120),510);
  assert.equal(nextShelfScroll(rows,0,650,-120),0);
  assert.equal(nextShelfScroll([0],0,0,120),0);
});

test('shelf jump preference defaults off and survives copy, ZIP and reload',()=>fixture(async dir=>{
  const store=new ThemeStore(dir),theme=await store.save({name:'逐层跳转',shelf:{jumpScroll:true}},true);
  assert.equal(theme.shelf.jumpScroll,true);
  const imported=await store.import(await store.export(theme.id));assert.equal(imported.shelf.jumpScroll,true);
  const copied=await store.save({...theme,name:'跳转副本'},true);assert.equal(copied.shelf.jumpScroll,true);
  await store.save({...theme,shelf:{...theme.shelf,jumpScroll:false}});
  assert.equal((await new ThemeStore(dir).view(theme.id)).shelf.jumpScroll,false);
  assert.equal((await store.save({name:'旧主题'},true)).shelf.jumpScroll,false);
}));


test('uniform shelf view uses one scale for both axes and keeps safe margins outside the scroll area',()=>{
  const raw={widthScale:1,visibleRows:2,safeInsets:{top:6,bottom:8,left:5,right:5}};
  const a=shelfView({width:1440,height:834},raw,1),b=shelfView({width:1440,height:834},raw,1.5);
  assert.ok(Math.abs(b.scale/a.scale-1.5)<1e-12);
  assert.equal(a.insets.top,834*.06);assert.equal(a.insets.left,72);
  assert.ok(Math.abs(a.height-834*(1-.06-.08))<1e-10);assert.equal(a.width,1296);
  assert.ok(a.referenceHeight*a.scale<=a.height);
  for(const [w,h]of [[18,353],[1000,398],[260,620]])assert.ok(Math.abs((w*b.scale)/(h*b.scale)-w/h)<1e-12);
  const clamped=normalizeShelfView({visibleRows:99,safeInsets:{top:99,bottom:-1}});
  assert.equal(clamped.visibleRows,4);assert.equal(clamped.safeInsets.top,35);assert.equal(clamped.safeInsets.bottom,0);
  const viewport={left:0,top:66,width:1440,height:834},frame={left:160,top:130,width:1000};
  const item={anchor:'shelf',width:10,x:50,y:100};
  const stage=foregroundStage(item,viewport,frame,a.scale,a.referenceHeight),rect=foregroundRect(item,stage,.5);
  assert.ok(Math.abs(rect.width-stage.width*.1)<1e-10);assert.ok(Math.abs(rect.top+rect.height-stage.top-stage.height)<1e-10);
  assert.equal(foregroundStage({},viewport,frame,a.scale,a.referenceHeight),viewport);
  assert.deepEqual(foregroundStage(item,viewport,{...frame,left:frame.left-60,top:frame.top-240},a.scale,a.referenceHeight,{left:60,top:240}),stage,'Shelf foreground must use the zero-scroll origin even after repaint');
});

test('more than twelve foreground pieces and shared view settings survive save, copy, ZIP and reopen',()=>fixture(async dir=>{
  const store=new ThemeStore(dir);
  const shelf={widthScale:.8,visibleRows:3,safeInsets:{top:6,right:4,bottom:8,left:5}};
  const foreground=Array.from({length:40},(_,i)=>({image:sceneTestImages().foreground,anchor:i%2?'shelf':'viewport',width:6,x:i===1?-4:i%100,y:i===1?120:100,hidden:i===39,useBuiltinInteraction:true,interaction:i===0?'fade-out':'natural'}));
  const theme=await store.save({name:'四十景片',shelf,foreground},true);
  assert.equal(theme.foreground.length,40);assert.equal(theme.foreground[39].hidden,true);
  assert.equal(theme.foreground[1].anchor,'shelf');assert.deepEqual(theme.shelf.safeInsets,shelf.safeInsets);assert.equal(theme.shelf.visibleRows,3);
  assert.equal(theme.foreground[1].x,-4);assert.equal(theme.foreground[1].y,120);
  assert.equal(theme.foreground[0].interaction,'fade-out');
  const copy=await store.save({...theme,name:'完整副本'},true),restored=await store.import(await store.export(copy.id));
  assert.deepEqual(restored.foreground,theme.foreground);assert.deepEqual(restored.shelf,theme.shelf);
  assert.equal((await new ThemeStore(dir).view(restored.id)).foreground.length,40);
}));

test('every-layer decoration backgrounds survive theme save, copy and native ZIP',()=>fixture(async dir=>{
  const store=new ThemeStore(dir);
  const theme=await store.save({name:'逐层假书脊',decorations:{D00:{backgroundLayers:[1],backgroundCount:2},D01:{span:3,backgroundLayers:[1,2,3],backgroundCount:3}},crossLayer:{X01:{span:4,backgroundLayers:[1,2,3,4],backgroundCount:4}}},true);
  assert.deepEqual(theme.decorations.D00.backgroundLayers,[1]);assert.deepEqual(theme.decorations.D01.backgroundLayers,[1,2,3]);
  const copy=await store.save({...theme,name:'副本'},true),restored=await store.import(await store.export(copy.id));
  assert.deepEqual(restored.crossLayer.X01.backgroundLayers,[1,2,3,4]);assert.deepEqual(restored.decorations,theme.decorations);
  assert.equal(restored.decorations.D00.backgroundCount,2);assert.equal(restored.decorations.D01.backgroundCount,3);assert.equal(restored.crossLayer.X01.backgroundCount,4);
  await assert.rejects(store.save({name:'无效数目',decorations:{D00:{backgroundCount:68}}},true),/绘制数目/);
}));

test('single-shelf cross-layer rendering mode survives save, copy and native ZIP',()=>fixture(async dir=>{
  const store=new ThemeStore(dir),theme=await store.save({name:'单层跨层模式',decorations:{D01:{span:1,crossLayerEnabled:true}},crossLayer:{X01:{span:1,crossLayerEnabled:true}}},true);
  assert.equal(theme.decorations.D01.span,1);assert.equal(theme.decorations.D01.crossLayerEnabled,true);
  const copy=await store.save({...theme,name:'单层模式副本'},true),restored=await store.import(await store.export(copy.id));
  assert.equal(restored.crossLayer.X01.span,1);assert.equal(restored.crossLayer.X01.crossLayerEnabled,true);
}));

// Spine aliases never replace file identity or metadata used by readers.
test('spine display preferences keep legacy defaults, empty names and literal text', async () => {
  const {spineLabel,spineLabelPatch}=await import('../renderer/js/spine-label.mjs');
  const book={id:'D:/books/名字.v2.TXT',path:'D:/books/名字.v2.TXT',fileName:'名字.v2.TXT',title:'名字.v2'};
  assert.equal(spineLabel(book),'名字.v2');
  assert.equal(spineLabel({...book,spineText:''}),'');
  assert.equal(spineLabel({...book,spineText:'<b>自定 名字</b> & 📖'}),'<b>自定 名字</b> & 📖');
  assert.deepEqual(spineLabelPatch({mode:'color'}),{});
  assert.deepEqual(spineLabelPatch({spineText:'书名',showExtension:false,path:'other'}),{spineText:'书名',showExtension:false});
  for(const spineText of [null,12,{},[]])assert.throws(()=>spineLabelPatch({spineText}),/文本/);
  for(const showExtension of [null,0,'false',{}])assert.throws(()=>spineLabelPatch({showExtension}),/勾选状态/);
  assert.deepEqual({...book,...spineLabelPatch({spineText:'别名',showExtension:true})},{...book,spineText:'别名',showExtension:true});
});
