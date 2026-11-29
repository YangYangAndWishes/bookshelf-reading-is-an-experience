import { normalizeArtwork } from './artwork-model.mjs';
import {THEME_RESOURCE_POLICY} from './theme-resource-limits.mjs';
import {normalizePlaceholderSpines,normalizeRenderTitles} from './placeholder-spines.mjs';
import {SPINE_METRICS} from './spine-metrics.mjs';
import {decorationReservationsOverlap,groupKeyOf} from '../../src/shelf-layout.mjs';
export {freeShelfIntervals} from '../../src/shelf-layout.mjs';
// Coordinates use the same 1408-unit shelf as book layout, independent of theme/zoom.
export const SCENE_WIDTH = 1408;
export const CROSS_SLOTS = Array.from({length: 12}, (_, i) => `X${String(i + 1).padStart(2, '0')}`);
export const emptyScene = () => ({ version: 2, initialized: true, items: [] });
export const sceneForStorage=scene=>({...scene,items:scene.items.map(({parts,imageSize,display,...item})=>item)});
// A single shelf uses the same upper rendering plane; only span >= 2 is
// presented as cross-layer in the editor. Keep the old flag readable in themes.
export const isCrossLayerDecoration = resource => (Number(resource.span)||1)===1 || (typeof resource.crossLayerEnabled==='boolean'?resource.crossLayerEnabled:true);


export function coreLayers(item,span=item.span||1) {
  return Array.isArray(item.coreLayers)?[...new Set(item.coreLayers.filter(n=>Number.isInteger(n)&&n>=1&&n<=span))].sort((a,b)=>a-b):Array.from({length:span},(_,i)=>i+1);
}

export function resizeCoreLayers(selected,before,after) {
  const next=coreLayers({coreLayers:selected},before).filter(n=>n<=after);
  for(let i=before+1;i<=after;i++)next.push(i);
  if(after<before&&selected?.length&&!next.length)next.push(after);
  return next;
}

export function validateSceneCount(items){
  if(!Array.isArray(items)||items.length>24)throw Error('跨层装饰物最多 24 个');
}

export function normalizeScene(raw, layers, {measure=false, parts}={}) {
  const scene = emptyScene();
  validateSceneCount(raw?.items);
  const ids = new Set();
  for (const item of raw.items) {
    const legacy = item?.kind === 'pothos' && !item.styleId;
    const styleId = legacy ? 'X01' : item?.styleId;
    if (!item || !(CROSS_SLOTS.includes(styleId) || /^D(0[0-9]|[12][0-9]|3[0-6])$/.test(styleId)) || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || ids.has(item.id)) throw new Error('装饰物配置无效');
    ids.add(item.id);
    const span = legacy ? 2 : Number(item.span), width = legacy ? 260 : Number(item.width);
    if (!Number.isInteger(span) || span < 1 || span > 4 || !Number.isFinite(width) || width < 1 || width > SCENE_WIDTH) throw new Error('占位需要 1–4 层，宽度 1–1408');
    const index = layers.findIndex(l => l.id === item.layerId);
    if (index < 0 || index + span > layers.length) throw new Error(`此装饰物需要连续 ${span} 层书架，请先增加书层`);
    const x = Number(item.x);
    if (!Number.isFinite(x) || x < (measure||parts?-width:0) || x > (measure||parts?SCENE_WIDTH:SCENE_WIDTH-width)) throw new Error('装饰物位置超出书架范围');
    const geometry = span===1?{crossLayerEnabled:true}:{};
    if(item.placeholderSeed!==undefined){if(typeof item.placeholderSeed!=='string'||item.placeholderSeed.length>160)throw Error('假书脊随机种子无效');geometry.placeholderSeed=item.placeholderSeed;}
    if(item.backgroundCount!==undefined){if(!Number.isInteger(item.backgroundCount)||item.backgroundCount<1||item.backgroundCount>67)throw Error('绘制数目无效');geometry.backgroundCount=item.backgroundCount;}
    if(item.renderTitles!==undefined)geometry.renderTitles=normalizeRenderTitles(item.renderTitles);
    if(item.backgroundSpines!==undefined)geometry.backgroundSpines=normalizePlaceholderSpines(item.backgroundSpines);
    if(item.crossLayerEnabled!==undefined) {
      if(typeof item.crossLayerEnabled!=='boolean'||(!item.crossLayerEnabled&&span>1))throw new Error('跨层显示设置与层数不一致');
      geometry.crossLayerEnabled=span===1||item.crossLayerEnabled;
    }
    if(item.useBuiltinInteraction!==undefined) {
      if(typeof item.useBuiltinInteraction!=='boolean')throw new Error('装饰物动效开关无效');
      geometry.useBuiltinInteraction=item.useBuiltinInteraction;
    }
    if(item.interaction!==undefined) {
      if(!['none','natural','sway','bounce'].includes(item.interaction))throw new Error('装饰物动效无效');
      geometry.interaction=item.interaction;
    }
    if(item.height !== undefined || item.anchorHeight !== undefined) {
      if(!Number.isFinite(item.height) || item.height < 1 || item.height > 20000 || !Number.isFinite(item.anchorHeight) || item.anchorHeight < 0 || item.anchorHeight > item.height) throw new Error('装饰物尺寸无效');
      geometry.height=item.height; geometry.anchorHeight=item.anchorHeight;
    }
    if(item.sourceSpine!==undefined){
      const {height,originX}=item.sourceSpine||{};
      if(span!==1||!geometry.height||!Number.isFinite(height)||height<1||height>20000||!Number.isFinite(originX))throw Error('普通装饰物绘图区无效');
      geometry.sourceSpine={height,originX,...(item.sourceSpine.background===true?{background:true}:{})};
    }
    if(item.artwork) geometry.artwork=normalizeArtwork(item.artwork);
    if(item.coreLayers!==undefined)geometry.coreLayers=coreLayers(item,span);
    if(item.noOccupation===true)geometry.noOccupation=true;
    if(Number.isSafeInteger(item.stackOrder))geometry.stackOrder=item.stackOrder;
    if(Number.isSafeInteger(item.paintOrder))geometry.paintOrder=item.paintOrder;
    if(item.spanOverride===true)geometry.spanOverride=true;
    if(item.clearedBackgroundLayers!==undefined){
      if(!Array.isArray(item.clearedBackgroundLayers)||item.clearedBackgroundLayers.some(n=>!Number.isInteger(n)||n<1||n>4))throw Error('假书脊层号无效');
      geometry.clearedBackgroundLayers=[...new Set(item.clearedBackgroundLayers)];
    }
    if(item.backgroundLayers!==undefined) {
      if(!Array.isArray(item.backgroundLayers)||item.backgroundLayers.length>4||item.backgroundLayers.some(n=>!Number.isInteger(n)||n<1||n>span))throw new Error('假书脊层号必须在当前装饰物覆盖的书层内');
      geometry.backgroundLayers=[...new Set(item.backgroundLayers)].sort((a,b)=>a-b);
    }
    if(item.image) {
      if(typeof item.image!=='string' || item.image.length>THEME_RESOURCE_POLICY.maxImageDataURLLength || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(item.image)) throw new Error('装饰物图片无效');
      geometry.image=item.image;
    }
    const footprint=parts?.get(item.id);
    scene.items.push({ id: item.id, styleId, layerId: item.layerId, x, width, span, ...geometry, ...(footprint?{parts:footprint}:{}) });
  }
  if(!measure) validateSceneReservations(layers,scene.items);
  return scene;
}

export function validateSceneReservations(layers,items) {
  for(const item of items){
    if(item.display&&(item.x < -1e-7||item.x+item.display.frame.width>SCENE_WIDTH+1e-7))throw Error('装饰物位置超出书架范围');
  }
  for (const regions of sceneReservations(layers,items).values()) {
    const previousByGroup=new Map();
    for (const region of regions) {
      const {start,end,group}=region;
      if(start < -1e-7 || end > SCENE_WIDTH+1e-7) throw Error('装饰物位置超出书架范围');
      const previous=previousByGroup.get(group);
      if(previous&&decorationReservationsOverlap(region,previous)) throw Error('跨层装饰物占位重叠，请调整位置');
      previousByGroup.set(group,region);
    }
  }
}

export function sceneItemParts(item) {
  const parts=item.parts??Array.from({length:item.span||2},()=>({start:0,end:item.artwork?.frameWidth??item.width??260}));
  const core=coreLayers(item,parts.length);
  return parts.map((part,i)=>!item.noOccupation&&core.includes(i+1)?part:null);
}

export function sceneReservations(layers, items = []) {
  const reserved = new Map();
  for (const item of items) {
    const parts=sceneItemParts(item),span=parts.length;
    const first = layers.findIndex(l => l.id === item.layerId);
    if (first < 0 || first + span > layers.length) continue;
    const group=groupKeyOf(layers[first]);
    for (let part = 0; part < span; part++) {
      const bounds=parts[part];
      if(!bounds) continue;
      const id = layers[first + part].id;
      const list = reserved.get(id) || [];
      list.push({ id:item.id,group,start:item.x+bounds.start,end:item.x+bounds.end,part });
      reserved.set(id, list);
    }
  }
  for (const list of reserved.values()) list.sort((a, b) => a.start - b.start);
  return reserved;
}

// Keep the legacy tie-breaker for identical coordinates. Manual paintOrder is visual only.
export function recoverSceneOverlaps(layers,items) {
  const row=new Map(layers.map((layer,i)=>[layer.id,i]));
  const ordered=items.slice().sort((a,b)=>a.x-b.x||row.get(a.layerId)-row.get(b.layerId)||(a.stackOrder??0)-(b.stackOrder??0));
  const occupied=new Map(),removed=new Map();
  for(const item of ordered){
    const regions=sceneReservations(layers,[item]);
    let winner;
    for(const [id,[region]] of regions){
      winner=occupied.get(id)?.find(other=>decorationReservationsOverlap(region,other));
      if(winner){removed.set(item.id,{kept:winner.item,removed:item,layer:row.get(id)+1});break;}
    }
    if(!winner)for(const [id,[region]] of regions){
      const list=occupied.get(id)||[];list.push({...region,item});occupied.set(id,list);
    }
  }
  return {items:items.filter(item=>!removed.has(item.id)),conflicts:[...removed.values()]};
}

// The nearest allowed origin is either the requested point or a boundary of
// the available intervals. Each painted row adds horizontal constraints.
export function nearestSceneOrigin(layers,items,item) {
  const reserved=sceneReservations(layers,items.filter(entry=>entry.id!==item.id));
  const first=layers.findIndex(layer=>layer.id===item.layerId),gap=SPINE_METRICS.gap;
  let min=item.display?0:-item.width,max=item.display?SCENE_WIDTH-item.display.frame.width:SCENE_WIDTH;
  const blocked=[];
  sceneItemParts(item).forEach((part,index)=>{
    if(!part)return;
    min=Math.max(min,-part.start);
    max=Math.min(max,SCENE_WIDTH-part.end);
    for(const entry of reserved.get(layers[first+index].id)||[]) {
      blocked.push({start:entry.start-gap-part.end,end:entry.end+gap-part.start});
    }
  });
  const desired=item.x, options=[Math.max(min,Math.min(max,desired)),min,max,...blocked.flatMap(({start,end})=>[start,end])];
  return options.filter(x=>x>=min&&x<=max&&!blocked.some(({start,end})=>x>start+1e-7&&x<end-1e-7))
    .sort((a,b)=>Math.abs(a-desired)-Math.abs(b-desired))[0];
}

// Instance geometry is saved separately from a theme, so switching themes cannot move books.
export function decorationGeometry(resource, rowDistance, ratio) {
  const span=Math.max(1,Math.min(4,Math.round(Number(resource.span)||1)));
  const anchorFraction=resource.visual==='pothos' && span>1 ? 180/620 : (span>1 ? 353/(353+419*(span-1)) : 1);
  const singleCross=span===1&&isCrossLayerDecoration(resource),size=Math.max(.1,Math.min(2,Number(resource.defaultSize)||1));
  const height=(span===1 ? 353+(singleCross?22:0) : rowDistance/(1-anchorFraction))*size;
  const width=height*ratio;
  if(!Number.isFinite(width)||width<1)throw Error('装饰物尺寸无效');
  const fit=Math.min(1,SCENE_WIDTH/width);
  return {span,width:Math.min(width,SCENE_WIDTH),height:height*fit,anchorHeight:(singleCross?353*size:height*anchorFraction)*fit,crossLayerEnabled:isCrossLayerDecoration(resource)};
}
