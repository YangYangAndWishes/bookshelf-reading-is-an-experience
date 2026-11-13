import { normalizeArtwork } from './artwork-model.mjs';
import {THEME_RESOURCE_POLICY} from './theme-resource-limits.mjs';
import {normalizePlaceholderSpines,normalizeRenderTitles} from './placeholder-spines.mjs';
// Coordinates use the same 1408-unit shelf as book layout, independent of theme/zoom.
export const SCENE_WIDTH = 1408;
export const CROSS_SLOTS = Array.from({length: 12}, (_, i) => `X${String(i + 1).padStart(2, '0')}`);
export const emptyScene = () => ({ version: 2, initialized: true, items: [] });
// A single shelf uses the same upper rendering plane; only span >= 2 is
// presented as cross-layer in the editor. Keep the old flag readable in themes.
export const isCrossLayerDecoration = resource => (Number(resource.span)||1)===1 || (typeof resource.crossLayerEnabled==='boolean'?resource.crossLayerEnabled:true);

export function normalizeScene(raw, layers) {
  const scene = emptyScene();
  if (!Array.isArray(raw?.items) || raw.items.length > 24) throw new Error('跨层装饰物最多 24 个');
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
    if (!Number.isFinite(x) || x < 0 || x > SCENE_WIDTH - width) throw new Error('装饰物位置超出书架范围');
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
    if(item.artwork) geometry.artwork=normalizeArtwork(item.artwork);
    if(item.spanOverride===true)geometry.spanOverride=true;
    if(item.backgroundLayers!==undefined) {
      if(!Array.isArray(item.backgroundLayers)||item.backgroundLayers.length>4||item.backgroundLayers.some(n=>!Number.isInteger(n)||n<1||n>span))throw new Error('假书脊层号必须在当前装饰物覆盖的书层内');
      geometry.backgroundLayers=[...new Set(item.backgroundLayers)].sort((a,b)=>a-b);
    }
    if(item.image) {
      if(typeof item.image!=='string' || item.image.length>THEME_RESOURCE_POLICY.maxImageDataURLLength || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(item.image)) throw new Error('装饰物图片无效');
      geometry.image=item.image;
    }
    scene.items.push({ id: item.id, styleId, layerId: item.layerId, x: Math.min(Math.round(x),SCENE_WIDTH-width), width, span, ...geometry });
  }
  const reserved = sceneReservations(layers, scene.items);
  for (const regions of reserved.values()) {
    for (let i = 1; i < regions.length; i++) if (regions[i].start < regions[i - 1].end + 3) throw new Error('跨层装饰物占位重叠，请调整位置');
  }
  return scene;
}

export function sceneReservations(layers, items = []) {
  const reserved = new Map();
  for (const item of items) {
    const span = item.span || 2, width = item.width || 260;
    const first = layers.findIndex(l => l.id === item.layerId);
    if (first < 0 || first + span > layers.length) continue;
    for (let part = 0; part < span; part++) {
      const id = layers[first + part].id;
      const list = reserved.get(id) || [];
      list.push({ id: item.id, start: item.x, end: item.x + width, part });
      reserved.set(id, list);
    }
  }
  for (const list of reserved.values()) list.sort((a, b) => a.start - b.start);
  return reserved;
}

export function freeShelfIntervals(regions = [], width = SCENE_WIDTH, gap = 3) {
  let start = 0;
  const result = [];
  for (const region of regions) {
    const end = Math.max(0, region.start - gap);
    if (end > start) result.push({ start, end });
    start = Math.max(start, Math.min(width, region.end + gap));
  }
  if (start < width) result.push({ start, end: width });
  return result;
}

// Instance geometry is saved separately from a theme, so switching themes cannot move books.
export function decorationGeometry(resource, rowDistance, ratio) {
  const span=Math.max(1,Math.min(4,Math.round(Number(resource.span)||1)));
  const anchorFraction=resource.visual==='pothos' && span>1 ? 180/620 : (span>1 ? 353/(353+419*(span-1)) : 1);
  const singleCross=span===1&&isCrossLayerDecoration(resource),size=Math.max(.1,Math.min(2,Number(resource.defaultSize)||1));
  const height=(span===1 ? 353+(singleCross?22:0) : rowDistance/(1-anchorFraction))*size;
  const width=height*ratio;
  if(!Number.isFinite(width) || width<1 || width>SCENE_WIDTH) throw new Error('按比例缩放后的装饰物宽度超出书架，请减少层数或使用更窄的素材');
  return {span,width,height,anchorHeight:singleCross?353*size:height*anchorFraction,crossLayerEnabled:isCrossLayerDecoration(resource)};
}
