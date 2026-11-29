import {normalizeRenderTitles,normalizePlaceholderSpines} from '../renderer/js/placeholder-spines.mjs';
import { normalizeArtwork } from '../renderer/js/artwork-model.mjs';
import { mkdir, rm } from 'node:fs/promises';
import {readTransactional as readFile,readdirTransactional as readdir,statTransactional,fileTransactionScope,hasStagedFile,inLibraryTransaction,afterLibraryCommit,afterLibraryRollback} from './file-transaction-context.mjs';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import {parseProcesses} from './parse-process.mjs';
import AdmZip from 'adm-zip';
import { writeAtomic as writeFileAtomic,removeAtomic } from './atomic-file.mjs';
import { CROSS_SLOTS, isCrossLayerDecoration } from '../renderer/js/scene-model.mjs';
import { SIMPLE_THEME, slotIds, fillDecorationSlots,removeExampleResources } from '../renderer/js/theme-model.mjs';
import { normalizeShelfView } from '../renderer/js/shelf-view.mjs';
import { clearInactiveBackgrounds, selectedBackgroundLayers, setDecorationBackgroundLayers } from '../renderer/js/decoration-background.mjs';
import {THEME_RESOURCE_POLICY, themeImageCategory, themeImageLimits, assertThemeAnimation, assertThemeImageInput} from '../renderer/js/theme-resource-limits.mjs';
export {THEME_RESOURCE_POLICY} from '../renderer/js/theme-resource-limits.mjs';

const clone = value => structuredClone(value);
const isColor = value => typeof value === 'string' && (/^#[\da-f]{6}$/i.test(value) || value === 'transparent');
const assetName = /^[a-f0-9]{64}\.(png|ttf|otf|woff2)$/;
const fontName = /^[a-f0-9]{64}\.(ttf|otf|woff2)$/;
const idPattern = /^theme-[a-f0-9-]{36}$/;
const crossCacheVersion='cross-v2-uhd'; // Derived pixels use the current resource policy.
const digest=bytes=>createHash('sha256').update(bytes).digest();
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);

function parseConfig(bytes,id) {
  const theme=JSON.parse(bytes);
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  if(!object(theme)||theme.version!==1||theme.id!==id||typeof theme.name!=='string'||!theme.name.trim()||
    ['spines','decorations','shelf','background','plaque','typography'].some(key=>!object(theme[key]))||!Array.isArray(theme.foreground)||theme.foreground.some(item=>!object(item))||
    theme.crossLayer!==undefined&&!object(theme.crossLayer))throw new Error('主题配置无效');
  for(const category of ['spines','decorations'])for(const slot of slotIds(category==='decorations'))if(!object(theme[category][slot]))throw new Error('主题配置缺少有效资源：'+slot);
  theme.crossLayer={...clone(SIMPLE_THEME.crossLayer),...theme.crossLayer};
  if(CROSS_SLOTS.some(slot=>!object(theme.crossLayer[slot])))throw new Error('主题跨层资源配置无效');
  return theme;
}

export const normalizeThemeImage=(data,category)=>parseProcesses.run({kind:'theme-image',data,category});

export class ThemeStore {
  constructor(root, { assetURLs = false } = {}) {
    this.root = root; this.tail = Promise.resolve(); this.assetURLs = assetURLs;
    this.assets = new Map(); this.assetBytes = 0;
    this.assetLoads=new Map();this.removing=new Set();
    this.verified=new Map();
    this.transactionLoads=new WeakMap();
  }
  assetURL(id, file, cross = false) {
    this.directory(id);
    if (!assetName.test(file)) throw new Error('主题资源路径无效');
    return `themeasset://${id}/${file}${cross ? '?cross=1' : ''}`;
  }
  parseAssetURL(value) {
    const url = new URL(value);
    const file = url.pathname.slice(1), cross = url.search === '?cross=1';
    if (url.protocol !== 'themeasset:' || url.username || url.password || url.port || url.hash ||
        !assetName.test(file) || (url.search && !cross) || (cross && !file.endsWith('.png')))
      throw new Error('主题资源路径无效');
    this.directory(url.hostname);
    return { id: url.hostname, file, cross };
  }
  async loadAsset(id, file, cross = false) {
    const key = this.assetURL(id, file, cross);
    if(this.removing.has(id))throw new Error('主题正在删除');
    const path=join(this.directory(id),file);
    if(inLibraryTransaction(path)&&(hasStagedFile(path)||cross&&!this.assets.has(key))){
      const scope=fileTransactionScope.getStore(),staged=scope.files.get(path);
      let local=this.transactionLoads.get(scope);
      if(!local){local={entries:new Map(),bytes:0};this.transactionLoads.set(scope,local);}
      const prior=local.entries.get(key);
      if(prior&&prior.staged===staged)return prior.task;
      if(prior)local.bytes-=prior.size;
      const task=this.loadUncachedAsset(id,file,cross,key,false);
      const entry={staged,task,size:0};
      local.entries.set(key,entry);
      try{
        const bytes=await task;
        if(local.entries.get(key)===entry){
          entry.size=bytes.length;local.bytes+=bytes.length;
          for(const [old,record] of local.entries){
            if(local.bytes<=64*1024*1024)break;
            if(record.size){local.entries.delete(old);local.bytes-=record.size;}
          }
        }
        return bytes;
      }catch(error){if(local.entries.get(key)===entry)local.entries.delete(key);throw error;}
    }
    if (this.assets.has(key)) {
      const bytes = this.assets.get(key); this.assets.delete(key); this.assets.set(key, bytes); return bytes;
    }
    if(this.assetLoads.has(key))return this.assetLoads.get(key);
    const task=this.loadUncachedAsset(id,file,cross,key);this.assetLoads.set(key,task);
    try{return await task;}finally{if(this.assetLoads.get(key)===task)this.assetLoads.delete(key);}
  }
  async crossAsset(id,file,source) {
    // Runtime-only derived pixels live inside their owning theme, never in ZIPs.
    // A version and both content hashes make stale, partial or damaged caches
    // disposable. Failure to read/write a cache must not break the source theme.
    const cache=this.assetURLs?join(this.directory(id),'.cache',crossCacheVersion,file+'.bin'):null;
    const sourceHash=digest(source);
    if(cache)try{
      const stored=await readFile(cache),pixels=stored.subarray(64);
      if(stored.length>88&&sourceHash.equals(stored.subarray(0,32))&&
        pngSignature.equals(pixels.subarray(0,8))&&digest(pixels).equals(stored.subarray(32,64)))return pixels;
    }catch{/* Missing or unreadable cache: regenerate from the original pixels. */}
    const pixels=await normalizeThemeImage(`data:image/png;base64,${source.toString('base64')}`,'crossLayer');
    if(cache&&!this.removing.has(id))await afterLibraryCommit(async()=>{
      try{await writeFileAtomic(cache,Buffer.concat([sourceHash,digest(pixels),pixels]));}
      catch{/* Caching is optional, including on read-only volumes. */}
    });
    return pixels;
  }
  async loadUncachedAsset(id,file,cross,key,cacheMemory=true) {
    let bytes = await readFile(join(this.directory(id), file));
    if (cross) bytes = await this.crossAsset(id,file,bytes);
    if(!cacheMemory)return bytes;
    this.cacheAsset(id,key,bytes);
    return bytes;
  }
  cacheAsset(id,key,bytes) {
    // Content-addressed assets are immutable. Keep a bounded LRU, not every theme forever.
    while (this.assetBytes + bytes.length > 64 * 1024 * 1024 && this.assets.size) {
      const oldest = this.assets.keys().next().value;
      this.assetBytes -= this.assets.get(oldest).length; this.assets.delete(oldest);
    }
    if (!this.removing.has(id)&&bytes.length <= 64 * 1024 * 1024) {
      // Another reader may have filled the same entry while this read was pending.
      if (this.assets.has(key)) this.assetBytes -= this.assets.get(key).length;
      this.assets.set(key, bytes); this.assetBytes += bytes.length;
    }
  }
  forgetAssets(id) {
    for(const [file,entry] of this.verified)if(entry.id===id)this.verified.delete(file);
    for (const [key, bytes] of this.assets) if (key.startsWith(`themeasset://${id}/`)) {
      this.assetBytes -= bytes.length; this.assets.delete(key);
    }
  }
  run(action) {
    const next = this.tail.then(action);
    this.tail = next.catch(() => {});
    return next;
  }
  directory(id) {
    if (!idPattern.test(id)) throw new Error('无效主题，简洁主题不能修改或删除');
    return join(this.root, id);
  }
  backupPath(id) { this.directory(id);return join(this.root,'.recovery',id+'.json'); }
  appliedPath(id) { this.directory(id);return join(this.root,'.applied',id+'.json'); }
  appliedBackupPath(id) { this.directory(id);return join(this.root,'.recovery','applied-'+id+'.json'); }
  async removeExampleResources() {
    await mkdir(this.root,{recursive:true});const removed={};
    for(const id of await readdir(this.root))if(idPattern.test(id)){
      let saved=[],applied;
      for(const file of [join(this.directory(id),'theme.json'),this.backupPath(id),this.appliedPath(id),this.appliedBackupPath(id)]){
        let bytes;try{bytes=await readFile(file,'utf8');}catch(error){if(error.code==='ENOENT')continue;throw error;}
        let theme;try{theme=parseConfig(bytes,id);}catch{continue;}
        const before=JSON.stringify(theme),slots=removeExampleResources(theme);
        if(file===join(this.directory(id),'theme.json'))saved=slots;
        if(file===this.appliedPath(id))applied=slots;
        if(JSON.stringify(theme)!==before)await writeFileAtomic(file,JSON.stringify(theme,null,2));
      }
      removed[id]=applied??saved;
    }
    return removed;
  }
  async validConfig(file,id) {
    const bytes=await readFile(file),theme=parseConfig(bytes.toString('utf8'),id);
    await this.checkResources(theme,id);return {bytes,theme};
  }
  async rememberApplied(id,bytes) {
    const theme=parseConfig(bytes.toString('utf8'),id);await this.checkResources(theme,id);
    const file=this.appliedBackupPath(id);
    try{if((await readFile(file)).equals(Buffer.from(bytes)))return;}catch(error){if(error.code!=='ENOENT')throw error;}
    await writeFileAtomic(file,bytes);
  }
  async writeApplied(id,bytes) {
    await this.rememberApplied(id,Buffer.from(bytes));
    await writeFileAtomic(this.appliedPath(id),bytes);
  }
  async applied(id) {
    if(id==='simple')return this.read(id);
    try{return (await this.validConfig(this.appliedPath(id),id)).theme;}
    catch(error){
      // Only a genuinely absent snapshot and backup are a legacy migration.
      if(error.code==='ENOENT'){
        let absent=false;try{await readFile(this.appliedPath(id));}catch(e){if(e.code==='ENOENT')absent=true;else throw e;}
        if(absent){
          let backupAbsent=false;try{await readFile(this.appliedBackupPath(id));}catch(e){if(e.code==='ENOENT')backupAbsent=true;else throw e;}
          if(backupAbsent){const theme=await this.read(id);await this.writeApplied(id,JSON.stringify(theme,null,2));return theme;}
        }
      }
      error.themeAppliedInvalid=true;throw error;
    }
  }
  async recoveryPlan(id) {
    const component=async(file,backup)=>{
      try{return {...await this.validConfig(file,id),file,changed:false};}
      catch{return {...await this.validConfig(backup,id),file,changed:true};}
    };
    const saved=await component(join(this.directory(id),'theme.json'),this.backupPath(id));
    let applied;
    try{applied=await component(this.appliedPath(id),this.appliedBackupPath(id));}
    catch(error){
      // Legacy themes without either application file predate separate drafts.
      const missing=async file=>{try{await readFile(file);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}};
      if(await missing(this.appliedPath(id))&&await missing(this.appliedBackupPath(id)))applied={...saved,file:this.appliedPath(id),changed:true};
      else throw error;
    }
    return {saved,applied};
  }
  async collectAssets(id) {
    const retained=new Set();
    const visit=value=>{if(!value||typeof value!=='object')return;for(const key of ['asset','fontAsset'])if(value[key])retained.add(value[key]);for(const child of Object.values(value))visit(child);};
    visit(await this.read(id));visit(await this.applied(id));
    try{visit(parseConfig(await readFile(this.backupPath(id),'utf8'),id));}catch(error){if(error.code!=='ENOENT')throw error;}
    try{visit(parseConfig(await readFile(this.appliedBackupPath(id),'utf8'),id));}catch(error){if(error.code!=='ENOENT')throw error;}
    for(const file of await readdir(this.directory(id)))if(assetName.test(file)&&!retained.has(file))await removeAtomic(join(this.directory(id),file));
    await afterLibraryCommit(()=>this.forgetAssets(id));
  }
  updateAppliedForeground(id) {
    return this.run(async()=>{
      const applied=await this.applied(id),saved=await this.read(id);
      applied.foreground=saved.foreground;
      await this.writeApplied(id,JSON.stringify(applied,null,2));
      await this.collectAssets(id);return this.state();
    });
  }
  async checkResources(theme,id) {
    const files=new Set();
    const visit=value=>{
      if(!value||typeof value!=='object')return;
      for(const key of ['asset','fontAsset'])if(value[key]){
        if(!assetName.test(value[key]))throw new Error('主题资源路径无效');files.add(value[key]);
      }
      for(const child of Object.values(value))visit(child);
    };visit(theme);
    for(const file of files){
      const path=join(this.directory(id),file),info=await statTransactional(path);
      const revision=info.revision||[info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join('/');
      if(this.verified.get(path)?.revision===revision)continue;
      const bytes=await readFile(path);
      if(digest(bytes).toString('hex')!==file.split('.')[0])throw new Error('主题资源已损坏：'+file);
      const entry={id,revision};
      if(file.endsWith('.png')){entry.width=bytes.readUInt32BE(16);entry.height=bytes.readUInt32BE(20);}
      this.verified.set(path,entry);
    }
  }
  async remember(id,bytes) {
    const file=this.backupPath(id);
    const theme=parseConfig(bytes.toString(),id);
    try{if((await readFile(file)).equals(Buffer.from(bytes)))return;}catch(error){if(error.code!=='ENOENT')throw error;}
    try{await this.checkResources(theme,id);}catch(error){error.themeResourcesInvalid=true;throw error;}
    await writeFileAtomic(file,bytes);
  }
  async damaged(id,error,name) {
    let plan;
    try{plan=await this.recoveryPlan(id);}catch{plan=null;}
    return {id,name:name||plan?.saved.theme.name||'无法读取的主题',builtin:false,damaged:true,error:error.message,
      configPath:error.themeAppliedInvalid?this.appliedPath(id):join(this.directory(id),'theme.json'),recoverable:!!plan};
  }
  async read(id) {
    if (id === 'simple') {
      const theme=clone(SIMPLE_THEME),prefs=await this.preferences();
      if(prefs.simpleShelfView)Object.assign(theme.shelf,normalizeShelfView(prefs.simpleShelfView),{jumpScroll:prefs.simpleShelfView.jumpScroll===true});
      return theme;
    }
    return parseConfig(await readFile(join(this.directory(id), 'theme.json'), 'utf8'),id);
  }
  async preferences() {
    try { return { activeId: 'simple', showImages: true, showForeground: true, matchSpineWidth: false, showShelfScale:false, ...JSON.parse(await readFile(join(this.root, 'preferences.json'), 'utf8')) }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return { activeId: 'simple', showImages: true, showForeground: true, matchSpineWidth: false, showShelfScale:false }; }
  }
  async view(id) {
    return this.hydrate(await this.read(id),id);
  }
  async inspect(id) {
    if(id==='simple')return {theme:await this.view(id)};
    try {
      const theme=await this.read(id);
      await this.checkResources(theme,id);
      const applied=await this.applied(id);
      let backupError;
      try{
        await this.remember(id,await readFile(join(this.directory(id),'theme.json')));
        await this.rememberApplied(id,Buffer.from(JSON.stringify(applied,null,2)));
      }catch(error){backupError=error.message;}
      return {theme:await this.hydrate(theme,id,{deferCross:true}),applied,...(backupError?{backupError}:{})};
    }catch(error){return {problem:await this.damaged(id,error)};}
  }
  async hydrate(theme,id,{deferCross=false}={}) {
    fillDecorationSlots(theme);
    const hydrate = async (value, category = '') => {
      if (!value || typeof value !== 'object') return;
      if(value.fontAsset && fontName.test(value.fontAsset)) {
        if (this.assetURLs) { value.fontData = this.assetURL(id, value.fontAsset); }
        else {
          const bytes = await this.loadAsset(id, value.fontAsset);
          value.fontData=`data:font/${value.fontAsset.split('.').at(-1)};base64,${bytes.toString('base64')}`;
        }
      }
      if (value.asset && /^[a-f0-9]{64}\.png$/.test(value.asset)) {
        const cross = category === 'crossLayer' && !value.animation;
        const source=this.verified.get(join(this.directory(id),value.asset));
        if(this.assetURLs&&source&&(!cross||deferCross)){
          value.image=this.assetURL(id,value.asset,cross);
          value.imageWidth=source.width;value.imageHeight=source.height;
          if(cross){
            const known=this.assets.get(value.image);
            if(known){value.imageWidth=known.readUInt32BE(16);value.imageHeight=known.readUInt32BE(20);}
            else value.crossSizePending=true;
          }
        }else{
          const bytes = await this.loadAsset(id, value.asset, cross);
          value.image = this.assetURLs ? this.assetURL(id, value.asset, cross) : `data:image/png;base64,${bytes.toString('base64')}`;
          value.imageWidth = bytes.readUInt32BE(16);
          value.imageHeight = bytes.readUInt32BE(20);
        }
      }
      for (const [key, child] of Object.entries(value)) if (typeof child === 'object') await hydrate(child, key === 'animation' ? 'animation' : category || key);
    };
    await hydrate(theme);
    return theme;
  }
  async catalog() {
    const list=[{id:'simple',name:'简洁',builtin:true}];
    for(const id of await readdir(this.root)){
      if(!idPattern.test(id))continue;
      const configPath=join(this.directory(id),'theme.json');
      try{list.push({id,name:(await this.read(id)).name,builtin:false,configPath});}
      catch(error){
        let name='无法读取的主题';
        try{name=parseConfig(await readFile(this.backupPath(id),'utf8'),id).name;}catch{}
        list.push({id,name,builtin:false,damaged:true,configPath,error:error.message});
      }
    }
    return {list};
  }
  currentState() {
    return this.shelfState||this.state({shelf:true});
  }
  async state({shelf=false}={}) {
    await mkdir(this.root, { recursive: true });
    const preferences = await this.preferences();
    const {list}=await this.catalog();
    let activeSnapshot;
    for (let i=1;i<list.length;i++) {
      const entry=list[i].id;
      if(shelf&&entry!==preferences.activeId)continue;
      try {
        const theme = await this.read(entry);
        await this.checkResources(theme,entry);
        // Seed recovery for pre-existing themes without rewriting their config.
        // A backup failure is reported separately and cannot hide a healthy item.
        try { await this.remember(entry,await readFile(join(this.directory(entry),'theme.json'))); }
        catch(error) {
          if(error.themeResourcesInvalid)list[i]=await this.damaged(entry,error,theme.name);
          else list[i].backupError=error.message;
        }
        const applied=await this.applied(entry);
        if(entry===preferences.activeId)activeSnapshot=applied;
        try{await this.rememberApplied(entry,Buffer.from(JSON.stringify(applied,null,2)));}
        catch(error){list[i].backupError=error.message;}
      } catch(error) {
        list[i]=await this.damaged(entry,error);
      }
    }
    if (!list.some(t => t.id === preferences.activeId)) preferences.activeId = 'simple';
    const requestedActiveId=preferences.activeId;
    let theme;
    try{
      // Keep the existing damaged-theme recovery UI even with a valid snapshot.
      if(list.find(t=>t.id===requestedActiveId)?.damaged)throw new Error('主题配置或资源损坏');
      theme=await this.hydrate(activeSnapshot||await this.applied(requestedActiveId),requestedActiveId,{deferCross:shelf});
    }
    catch(error){
      if(requestedActiveId==='simple')throw error;
      const index=list.findIndex(t=>t.id===requestedActiveId);
      if(index>=0&&!list[index].damaged)list[index]=await this.damaged(requestedActiveId,error,list[index].name);
      preferences.activeId='simple';theme=await this.view('simple');
    }
    const state={list,preferences,theme,requestedActiveId};
    afterLibraryCommit(()=>{this.shelfState=state;});
    return state;
  }
  setPreferences(patch) {
    return this.run(async () => {
      const prefs = await this.preferences();
      if (patch.activeId !== undefined) {
        await this.view(patch.activeId);prefs.activeId=patch.activeId;
        if(patch.activeId!=='simple'){
          const saved=await this.read(patch.activeId);
          let changed=false;
          for(const slot of [...Object.values(saved.decorations),...Object.values(saved.crossLayer)])
            if(clearInactiveBackgrounds(slot))changed=true;
          const bytes=JSON.stringify(saved,null,2);
          if(changed){
            await writeFileAtomic(join(this.directory(patch.activeId),'theme.json'),bytes);
            await this.remember(patch.activeId,Buffer.from(bytes));
          }
          await this.writeApplied(patch.activeId,bytes);
          await this.collectAssets(patch.activeId);
        }
      }
      for (const key of ['showImages', 'showForeground', 'matchSpineWidth','showShelfScale']) if (typeof patch[key] === 'boolean') prefs[key] = patch[key];
      await mkdir(this.root, { recursive: true });
      await writeFileAtomic(join(this.root, 'preferences.json'), JSON.stringify(prefs, null, 2));
      return this.state();
    });
  }
  setShelfView(patch,id) {
    return this.run(async()=>{
      const prefs=await this.preferences(),target=id||(await this.state()).theme.id,theme=await this.read(target);
      if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(key=>!['widthScale','jumpScroll'].includes(key)))throw new Error('书架显示设置无效');
      if(patch.widthScale!==undefined&&(!Number.isFinite(patch.widthScale)||patch.widthScale<.3||patch.widthScale>2))throw new Error('缩放需在 30%–200% 之间');
      if(patch.jumpScroll!==undefined&&typeof patch.jumpScroll!=='boolean')throw new Error('书架跳转设置无效');
      theme.shelf={...theme.shelf,...patch};
      if(target==='simple') {
        prefs.simpleShelfView={...normalizeShelfView(theme.shelf),jumpScroll:theme.shelf.jumpScroll===true};
        await mkdir(this.root,{recursive:true});await writeFileAtomic(join(this.root,'preferences.json'),JSON.stringify(prefs,null,2));
      } else {
        const bytes=JSON.stringify(theme,null,2);
        await writeFileAtomic(join(this.directory(target),'theme.json'),bytes);
        await this.remember(target,bytes);
        const applied=await this.applied(target);
        applied.shelf={...applied.shelf,...patch};
        await this.writeApplied(target,JSON.stringify(applied,null,2));
      }
      return this.state();
    });
  }
  save(input, create = false) {
    input=clone(input);removeExampleResources(input);input=fillDecorationSlots(input);
    return this.run(async () => {
      const id = create ? `theme-${randomUUID()}` : input.id;
      const dir = this.directory(id);
      if (!create) { await this.read(id);await this.applied(id); }
      let name = String(input.name || '').trim().slice(0, 60);
      if (!name) throw new Error('请填写主题名称');
      await mkdir(this.root, { recursive: true });
      const names = new Set(['简洁']);
      for (const entry of await readdir(this.root)) if (idPattern.test(entry) && entry !== id) {
        try { names.add((await this.read(entry)).name); }
        catch(error) { const problem=await this.damaged(entry,error);if(problem.recoverable)names.add(problem.name); }
      }
      if (create) { const base = name.slice(0, 54); let suffix = 2; while (names.has(name)) name = `${base} ${suffix++}`; }
      else if (names.has(name)) throw new Error('这个主题名称已被使用，请换一个名称');
      if(!inLibraryTransaction(join(dir,'theme.json')))await mkdir(dir, { recursive: true });
      afterLibraryRollback(()=>this.forgetAssets(id));
      const used = new Set();
      const written = new Set();
      let totalAssetBytes=0;
      const useAsset=(file,bytes)=>{
        if(used.has(file))return;
        if(file.endsWith('.png'))assertThemeImageInput(bytes.length,bytes.readUInt32BE(16),bytes.readUInt32BE(20));
        if(used.size>=THEME_RESOURCE_POLICY.archive.maxEntries-1 || totalAssetBytes+bytes.length>THEME_RESOURCE_POLICY.archive.maxAssetBytes)throw new Error('主题资源总量超过 511 MiB 或资源数量过多，请减少图片或动画帧');
        used.add(file);totalAssetBytes+=bytes.length;
      };
      const normalized = new Map();
      const persistAsset = async (filename, bytes, sourceId, sourceFile) => {
        useAsset(filename,bytes);
        if (!written.has(filename) && !(sourceId === id && sourceFile === filename)) await writeFileAtomic(join(dir, filename), bytes);
        written.add(filename); used.add(filename);
      };
      const resource = async (raw, fallback, category) => {
        let src = raw || fallback;

        // Asset-only edits go through the same category checks as uploaded data.
        if(src.asset&&!src.image&&!create&&assetName.test(src.asset))src={...src,image:this.assetURL(id,src.asset)};
        const interactive = ['crossLayer', 'foreground', 'decorations'].includes(category);
        const animated = interactive && Array.isArray(src.animation?.frames) && src.animation.frames.length > 1;
        const ownerCategory=themeImageCategory(category,src);
        const imageCategory = animated ? ownerCategory+'Animation' : ownerCategory;
        const out = { color: isColor(src.color) ? src.color : src.image || src.asset ? 'transparent' : fallback.color || 'transparent' };
        if (['decorations','crossLayer'].includes(category) && src.enabled === false) out.enabled=false;
        if(category==='spines' && src.placeholderTitle!==undefined) {
          if(typeof src.placeholderTitle!=='string'||!src.placeholderTitle.trim()||src.placeholderTitle.trim().length>80)throw new Error('默认假书脊书名需为1–80字符');
          out.placeholderTitle=src.placeholderTitle.trim();
        }
        if (['cover', 'contain', 'stretch', 'tile'].includes(src.fit)) out.fit = src.fit;
        if (isColor(src.textColor)) out.textColor = src.textColor;
        if (typeof src.image === 'string' && src.image.startsWith('themeasset:')) {
          const ref = this.parseAssetURL(src.image);
          if (ref.id !== input.id || ref.file !== src.asset || !ref.file.endsWith('.png')) throw new Error('主题图片引用无效');
          let bytes = await this.loadAsset(ref.id, ref.file, ref.cross);
          const [maxW, maxH] = themeImageLimits(imageCategory);
          if (bytes.readUInt32BE(16) > maxW || bytes.readUInt32BE(20) > maxH || (ownerCategory === 'crossLayer' && !ref.cross && !animated)) {
            const key = `${imageCategory}:${src.image}`;
            if (!normalized.has(key)) normalized.set(key, await normalizeThemeImage(`data:image/png;base64,${bytes.toString('base64')}`, imageCategory));
            bytes = normalized.get(key);
          }
          const filename = `${createHash('sha256').update(bytes).digest('hex')}.png`;
          await persistAsset(filename, bytes, ref.id, ref.file);
          out.asset = filename; out.imageWidth = bytes.readUInt32BE(16); out.imageHeight = bytes.readUInt32BE(20);
        } else if (src.image) {
          const key = `${imageCategory}:${createHash('sha256').update(src.image).digest('hex')}`;
          if (!normalized.has(key)) normalized.set(key, await normalizeThemeImage(src.image, imageCategory));
          const bytes = normalized.get(key);
          const filename = `${createHash('sha256').update(bytes).digest('hex')}.png`;
          await persistAsset(filename, bytes);
          out.asset = filename;
          out.imageWidth = bytes.readUInt32BE(16);
          out.imageHeight = bytes.readUInt32BE(20);
        } else if (src.asset && !create && assetName.test(src.asset)) {
          const bytes = await this.loadAsset(id, src.asset); out.asset = src.asset; useAsset(src.asset,bytes);
          out.imageWidth = bytes.readUInt32BE(16);
          out.imageHeight = bytes.readUInt32BE(20);
        }
        if (animated) {
          assertThemeAnimation(0,0,src.animation.frames.length);
          assertThemeAnimation(out.imageWidth*out.imageHeight*src.animation.frames.length,0,src.animation.frames.length);
          const frames = []; let duration = 0, pixels = 0;
          for (const frame of src.animation.frames) {
            const time = Number(frame.duration);
            if (!Number.isFinite(time) || time < 20 || time > 10000) throw new Error('动画帧时长无效');
            const saved = await resource(frame, {color:'transparent'}, imageCategory);
            if (!saved.asset || saved.imageWidth !== out.imageWidth || saved.imageHeight !== out.imageHeight) throw new Error('动画帧尺寸不一致');
            duration += time; pixels += saved.imageWidth * saved.imageHeight;
            assertThemeAnimation(pixels,duration,src.animation.frames.length);
            frames.push({asset:saved.asset,duration:time});
          }
          out.animation = {frames}; out.asset = frames[0].asset;
        }
        if(category==='shelf') {
          Object.assign(out,normalizeShelfView(src));
          out.jumpScroll=src.jumpScroll===true;
        }
        if (interactive) {
          if(src.artwork) out.artwork=normalizeArtwork(src.artwork);
          out.defaultSize=Math.max(.1,Math.min(2,Number(src.defaultSize)||1));
          out.defaultX=Math.max(0,Math.min(100,Number.isFinite(Number(src.defaultX))?Number(src.defaultX):100));
          if(src.backgroundSpines!==undefined)out.backgroundSpines=normalizePlaceholderSpines(src.backgroundSpines);
          if(src.renderTitles!==undefined)out.renderTitles=normalizeRenderTitles(src.renderTitles);
          if(Array.isArray(src.backgroundTitles)) out.backgroundTitles=src.backgroundTitles.slice(0,60).map(name=>String(name).trim().slice(0,80)).filter(Boolean);
          out.useBuiltinInteraction = typeof src.useBuiltinInteraction === 'boolean' ? src.useBuiltinInteraction : (!!src.interaction && src.interaction !== 'none');
          if (!out.asset && ['pothos', 'chair-cat'].includes(src.visual)) out.visual = src.visual;
          out.interaction = ['none', 'natural', 'sway', 'bounce', ...(category==='foreground'?['fade-out']:[])].includes(src.interaction) ? src.interaction : 'none';
          if (category === 'crossLayer' || category === 'decorations') {
            if(Array.isArray(src.coreLayers))out.coreLayers=[...new Set(src.coreLayers.filter(n=>Number.isInteger(n)&&n>=1&&n<=(src.span??(category==='crossLayer'?2:1))))].sort((a,b)=>a-b);
            if(src.noOccupation===true)out.noOccupation=true;
            if(src.backgroundCount!==undefined) {
              if(!Number.isInteger(src.backgroundCount)||src.backgroundCount<1||src.backgroundCount>67)throw new Error('背景书脊绘制数目无效');
              out.backgroundCount=src.backgroundCount;
            }
            out.backgroundBooks = src.backgroundBooks === true || (!out.asset && out.visual === 'pothos' && src.backgroundBooks !== false);
            out.width = Math.max(40, Math.min(1408, Number(src.width) || 260));
            out.span = Math.max(1, Math.min(4, Math.round(Number(src.span) || (category === 'crossLayer' ? 2 : 1))));
            out.crossLayerEnabled=!!isCrossLayerDecoration({...src,span:out.span});
            if(!out.crossLayerEnabled)out.span=1;
            out.backgroundLayer = Math.max(0, Math.min(out.span, Math.round(Number(src.backgroundLayer ?? (out.backgroundBooks ? 2 : 0))) || 0));
            if(Array.isArray(src.backgroundLayers))setDecorationBackgroundLayers(out,selectedBackgroundLayers(src,out.span),out.span);
          }
        }
        return out;
      };
      try {
        const theme = { version: 1, id, name, builtin: false, spines: {}, decorations: { D00: { color: 'transparent' } } };
        for (const category of ['spines', 'decorations']) {
          for (const slot of slotIds(category === 'decorations')) theme[category][slot] = await resource(input[category]?.[slot], SIMPLE_THEME[category][slot], category);
        }
        const transparent=input.decorations?.D00;
        if(transparent && ['artwork','coreLayers','noOccupation','backgroundSpines','renderTitles','backgroundLayer','backgroundLayers','backgroundTitles','backgroundCount','defaultSize','defaultX'].some(key=>transparent[key]!==undefined)) {
          theme.decorations.D00=await resource({color:'transparent',span:1,coreLayers:transparent.coreLayers,noOccupation:transparent.noOccupation,artwork:transparent.artwork,backgroundLayer:transparent.backgroundLayer,backgroundLayers:transparent.backgroundLayers,backgroundTitles:transparent.backgroundTitles,renderTitles:transparent.renderTitles,backgroundSpines:transparent.backgroundSpines,backgroundCount:transparent.backgroundCount,defaultSize:transparent.defaultSize,defaultX:transparent.defaultX},{color:'transparent'},'decorations');
        }
        for (const category of ['shelf', 'background', 'plaque']) theme[category] = await resource(input[category], SIMPLE_THEME[category], category);
        theme.crossLayer = {};
        for (const slot of CROSS_SLOTS) theme.crossLayer[slot] = await resource(input.crossLayer?.[slot], SIMPLE_THEME.crossLayer[slot], 'crossLayer');
        theme.foreground = [];
        for (const item of (Array.isArray(input.foreground) ? input.foreground : SIMPLE_THEME.foreground)) {
          const res = await resource(item, { color: 'transparent' }, 'foreground');
          if (!res.asset && !res.visual) continue;
          const number = (key, value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(item[key])) ? Number(item[key]) : value));
          const attached=item.anchor==='shelf';
          theme.foreground.push({ ...res, anchor:attached?'shelf':'viewport', hidden:item.hidden===true, x: number('x', 100, attached?-100:0, attached?200:100), y: number('y', 100, attached?-100:0, attached?200:100), width: number('width', 20, 0.1, 100), opacity: number('opacity', 1, 0, 1) });
        }
        theme.typography = { family: ['sans-serif', 'serif', 'monospace'].includes(input.typography?.family) ? input.typography.family : 'sans-serif', color: isColor(input.typography?.color) ? input.typography.color : 'auto' };
        const font=input.typography;
        if (font?.fontData?.startsWith('themeasset:')) {
          const ref = this.parseAssetURL(font.fontData);
          if (ref.id !== input.id || ref.file !== font.fontAsset || !fontName.test(ref.file)) throw new Error('主题字体引用无效');
          await persistAsset(ref.file, await this.loadAsset(ref.id, ref.file), ref.id, ref.file);
          theme.typography.fontAsset = ref.file; theme.typography.fontName = String(font.fontName || '导入字体').slice(0, 100);
        } else if(font?.fontData) {
          const match=/^data:font\/(ttf|otf|woff2);base64,([A-Za-z0-9+/=]+)$/.exec(font.fontData);
          if(!match || font.fontData.length>28*1024*1024) throw new Error('字体需为 TTF、OTF 或 WOFF2，且小于 20 MB');
          const bytes=Buffer.from(match[2],'base64'),signature=bytes.subarray(0,4).toString('hex');
          if(bytes.length>20*1024*1024)throw new Error('字体不能超过 20 MB');
          if(!['00010000','4f54544f','774f4632','74727565'].includes(signature)) throw new Error('字体文件无效');
          const filename=`${createHash('sha256').update(bytes).digest('hex')}.${match[1]}`;
          await persistAsset(filename,bytes);
          theme.typography.fontAsset=filename;theme.typography.fontName=String(font.fontName||'导入字体').slice(0,100);
        } else if(font?.fontAsset && !create && fontName.test(font.fontAsset)) {
          useAsset(font.fontAsset,await this.loadAsset(id,font.fontAsset));
          theme.typography.fontAsset=font.fontAsset;theme.typography.fontName=String(font.fontName||'导入字体').slice(0,100);
        }
        const config=JSON.stringify(theme,null,2);
        if(Buffer.byteLength(config)>THEME_RESOURCE_POLICY.archive.maxConfigBytes)throw new Error('主题配置超过 1 MiB，请减少景片或动画配置');
        await writeFileAtomic(join(dir, 'theme.json'), config);
        if(create)await this.writeApplied(id,config);
        // Applied content can still be displayed after an edit-only save.
        const retained=new Set(used);
        const retain=value=>{
          if(!value||typeof value!=='object')return;
          for(const key of ['asset','fontAsset'])if(value[key])retained.add(value[key]);
          for(const child of Object.values(value))retain(child);
        };
        retain(await this.applied(id));
        try{retain(parseConfig(await readFile(this.appliedBackupPath(id),'utf8'),id));}catch(error){if(error.code!=='ENOENT')throw error;}
        // Journal obsolete source files with the configuration. A prepared
        // rollback restores them; a committed restart cannot miss this cleanup.
        for (const file of await readdir(dir)) if (assetName.test(file) && !retained.has(file)) await removeAtomic(join(dir, file));
        await afterLibraryCommit(async()=>{
        for (const key of this.assets.keys()) {
          const ref = this.parseAssetURL(key);
          if (ref.id === id && !retained.has(ref.file)) { this.assetBytes -= this.assets.get(key).length; this.assets.delete(key); }
        }
        // Discard derived copies of removed/replaced resources as well.
        const cacheDir=join(dir,'.cache',crossCacheVersion);
        try{
          for(const file of await readdir(cacheDir))if(/^[a-f0-9]{64}\.png\.bin$/.test(file)&&!used.has(file.slice(0,-4)))await rm(join(cacheDir,file));
        }catch(error){if(error.code!=='ENOENT')console.warn('[theme cache]',error.message);}
        });
        const view=await this.view(id);
        await this.remember(id,config);
        return view;
      } catch (error) {
        if (create) await rm(dir, { recursive: true, force: true });
        throw error;
      }
    });
  }
  remove(id) {
    return this.run(async () => {
      const dir = this.directory(id);
      let preservedPath;
      // Diagnose source files without waiting for in-flight derived rendering;
      // deletion must still mark the theme as removing before waiting for loads.
      try{await this.checkResources(await this.read(id),id);}catch{preservedPath=await this.preserveDamaged(id);}
      const prefs = await this.preferences();
      if (prefs.activeId === id) {
        prefs.activeId = 'simple';
        await writeFileAtomic(join(this.root, 'preferences.json'), JSON.stringify(prefs, null, 2));
      }
      this.removing.add(id);this.forgetAssets(id);
      try{
        // Finish already-started cache writes before removing the owning folder.
        await Promise.allSettled([...this.assetLoads].filter(([key])=>key.startsWith(`themeasset://${id}/`)).map(([,task])=>task));
        if(inLibraryTransaction(join(dir,'theme.json'))) {
          // The deletion marker also removes a theme whose config is missing.
          await removeAtomic(join(dir,'theme.json'));
          for(const file of await readdir(dir))if(assetName.test(file))await removeAtomic(join(dir,file));
        } else await rm(dir, { recursive: true, force: true });
        await removeAtomic(this.backupPath(id));
        await removeAtomic(this.appliedPath(id));
        await removeAtomic(this.appliedBackupPath(id));
      }finally{this.removing.delete(id);}
      return {...await this.state(),...(preservedPath?{preservedPath}:{})};
    });
  }
  async preserveDamaged(id,source=join(this.directory(id),'theme.json')) {
    let bytes;
    try{bytes=await readFile(source);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    const file=join(this.root,'.recovery',`damaged-${randomUUID()}.json`);
    await writeFileAtomic(file,bytes);return file;
  }
  restore(id,validate=()=>{}) {
    return this.run(async()=>{
      const plan=await this.recoveryPlan(id);
      await validate(clone(plan.applied.theme));
      this.forgetAssets(id);
      await this.hydrate(clone(plan.saved.theme),id);await this.hydrate(clone(plan.applied.theme),id);
      const preservedPaths=[];
      for(const part of [plan.saved,plan.applied])if(part.changed){
        const preserved=await this.preserveDamaged(id,part.file);if(preserved)preservedPaths.push(preserved);
        await writeFileAtomic(part.file,part.bytes);
      }
      await this.rememberApplied(id,plan.applied.bytes);
      this.forgetAssets(id);afterLibraryRollback(()=>this.forgetAssets(id));
      // Do not run save()/normalization: restoration keeps original pixels.
      const state=await this.state();
      if(state.list.find(item=>item.id===id)?.damaged||(state.requestedActiveId===id&&state.theme.id!==id))throw new Error('主题恢复校验未通过，已保留恢复前状态');
      return {...state,preservedPath:preservedPaths[0],preservedPaths};
    });
  }
  async export(id) {
    return this.run(async () => {
      const theme = await this.read(id);
      const zip = new AdmZip();
      zip.addFile('theme.json', Buffer.from(JSON.stringify(theme, null, 2)));
      // Export the current configuration's resources, including animation frames
      // and fonts, never unrelated leftovers from an older interrupted save.
      const referenced=new Set();
      const visit=value=>{
        if(!value||typeof value!=='object')return;
        for(const key of ['asset','fontAsset'])if(value[key]) {
          if(!assetName.test(value[key]))throw new Error('主题资源路径无效');
          referenced.add(value[key]);
        }
        for(const child of Object.values(value))if(child&&typeof child==='object')visit(child);
      };
      visit(theme);
      if (id !== 'simple') for (const file of referenced) zip.addFile(file, await readFile(join(this.directory(id), file)));
      const bytes=zip.toBuffer();
      if(bytes.length>THEME_RESOURCE_POLICY.archive.maxBytes)throw new Error('主题包超过 256 MiB，请减少资源或动画帧');
      return bytes;
    });
  }
  async import(bytes) {
    const theme=await parseProcesses.run({kind:'theme-archive',bytes});
    return this.save(theme,true);
  }
}
