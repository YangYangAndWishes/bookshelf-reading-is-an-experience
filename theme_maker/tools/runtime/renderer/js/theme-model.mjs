import { SPINE_PALETTE, spineColor } from './book-appearance.mjs';
import { CROSS_SLOTS, isCrossLayerDecoration } from './scene-model.mjs';
import {mergePlaceholderSpines} from './placeholder-spines.mjs';
import { volumeLayout } from './volume-layout.mjs';

export const SLOT_COUNT = 36;
export const slotIds = (decoration = false) => Array.from({ length: SLOT_COUNT }, (_, i) => `${decoration ? 'D' : 'B'}${String(i + 1).padStart(2, '0')}`);
export const validSlot = (id, decoration = false) => (decoration && id === 'D00') || slotIds(decoration).includes(id);
export const visibleDecorationSlots = theme => Object.entries(theme?.decorations || {}).filter(([,r])=>r.enabled!==false).map(([id])=>id);
export const SIMPLE_THEME = {
  version: 1, id: 'simple', name: '简洁', builtin: true,
  spines: Object.fromEntries(slotIds().map((id, i) => [id, { color: SPINE_PALETTE[i] }])),
  decorations: Object.fromEntries(['D00',...slotIds(true)].map(id=>[id,{color:'transparent',enabled:false}])),
  shelf: { color: '#656565', fit: 'tile' },
  background: { color: '#fdf9ee', fit: 'cover' },
  crossLayer: Object.fromEntries(CROSS_SLOTS.map(id => [id, {color:'transparent',enabled:false,width:260,span:2}])),
  foreground: [],
  plaque: { color: '#e8d6b2', textColor: '#3a3428' },
  typography: { family: 'sans-serif', color: 'auto' },
};

export function sceneObjectResource(theme,item) {
  const category=item.styleId.startsWith('D')?'decorations':'crossLayer';
  const style=theme?.[category]?.[item.styleId]||SIMPLE_THEME[category][item.styleId];
  return {...style,...item,placeholderSeed:item.placeholderSeed||item.id,
    crossLayerEnabled:isCrossLayerDecoration(item),artwork:item.artwork,coreLayers:item.coreLayers,noOccupation:!!item.noOccupation,
    backgroundSpines:mergePlaceholderSpines(style?.backgroundSpines,item.backgroundSpines,item.clearedBackgroundLayers),
    ...(item.image?{visual:undefined,animation:undefined}:{}),
    ...item.imageSize};
}

// Retired built-in artwork is removed from legacy themes, never user images.
export function removeExampleResources(theme) {
  const retired=r=>['pothos','chair-cat'].includes(r?.visual),removed=[];
  for(const category of ['decorations','crossLayer'])for(const [id,r] of Object.entries(theme[category]||{}))if(retired(r)){
    if(r.image||r.asset)delete r.visual;
    else {theme[category][id]={color:'transparent',enabled:false};removed.push(id);}
  }
  if(Array.isArray(theme.foreground))theme.foreground=theme.foreground.filter(r=>{
    if(!retired(r))return true;
    if(r.image||r.asset){delete r.visual;return true;}
    return false;
  });
  return removed;
}

// Resolve vacant legacy slots deterministically within their semantic family.
// Copies are independent so replacing one repeated slot never edits its donor.
export function fillDecorationSlots(theme) {
  for (const [category, ids] of [['decorations', slotIds(true)], ['crossLayer', CROSS_SLOTS]]) {
    const resources = theme[category] || {};
    const donors = ids.map(id => resources[id]).filter(r => r && typeof r === 'object' && r.enabled !== false);
    let next = 0;
    theme[category] = Object.fromEntries(ids.map(id => {
      const resource = resources[id];
      return [id, resource && resource.enabled !== false ? resource : structuredClone(donors.length ? donors[next++ % donors.length] : SIMPLE_THEME[category][id])];
    }));
    if (category === 'decorations') theme.decorations = {D00: resources.D00 || {color:'transparent'}, ...theme.decorations};
  }
  return theme;
}

export function styleIdOf(book = {}) {
  if (validSlot(book.styleId, !!book.decoration)) return book.styleId;
  if (book.decoration && book.spineColor === 'transparent') return 'D00';
  const color = book.spineColor || spineColor(book.title || book.fileName || 'unknown');
  let i = SPINE_PALETTE.indexOf(color);
  if (i < 0) {
    const rgb = (c) => [1, 3, 5].map(n => parseInt(c.slice(n, n + 2), 16) || 0);
    const source = rgb(color);
    i = SPINE_PALETTE.map(c => rgb(c).reduce((sum, x, n) => sum + (x - source[n]) ** 2, 0)).reduce((best, d, n, all) => d < all[best] ? n : best, 0);
  }
  return slotIds(!!book.decoration)[i];
}

export function themeStyle(theme, book) {
  const category = book.decoration ? 'decorations' : 'spines';
  const id = styleIdOf(book);
  const resource=theme?.[category]?.[id] || SIMPLE_THEME[category][id];
  return resource.enabled===false?{color:'transparent',enabled:false}:resource;
}

export function ordinaryDecorationResource(theme,book) {
  const image=Object.hasOwn(book,'spineDataUrl')?book.spineDataUrl:book.spineImageData;
  return {...themeStyle(theme,book),...(book.backgroundLayers?{backgroundLayers:book.backgroundLayers}:{}),...(image?{image,visual:undefined,animation:undefined}:{}),artwork:book.artwork,coreLayers:book.coreLayers??[1],noOccupation:!!book.noOccupation};
}

export function manualStyle(book) {
  return book.styleSelection === 'manual' || (book.styleSelection !== 'auto' && !!book.spineColor);
}

export function closestSpineStyle(theme, ratio, fallback) {
  if (!(ratio > 0) || !Number.isFinite(ratio)) return fallback;
  let best = fallback, distance = Infinity;
  // Prefer the stored slot on ties, so repeated assets don't shuffle books.
  const ids = [fallback, ...slotIds().filter(id => id !== fallback)];
  for (const id of ids) {
    const resource = theme.spines[id];
    if (!(resource?.image || resource?.asset) || !(resource.imageWidth > 0 && resource.imageHeight > 0)) continue;
    const next = Math.abs(Math.log(resource.imageWidth / resource.imageHeight / ratio));
    if (next < distance - 1e-10) { best = id; distance = next; }
  }
  return best;
}

// Automatic matching is theme-specific display state. Stored slot IDs remain
// available when matching is switched off; geometry and file images never change.
export function resolveBookStyles(book, theme, enabled) {
  if (!enabled || book.decoration) return book;
  const fallback = styleIdOf(book);
  const width = Number(book.spineRealWidth), height = Number(book.spineHeight) || 353;
  if (!(width > 0 && height > 0)) return book;
  const volumes = book.volumes;
  let ratio = width / height;
  if (volumes?.enabled && volumes.items?.length) {
    const layout = volumeLayout(width, volumes.items.map(item => item.w));
    // A shared style for automatic volumes preserves the series appearance.
    ratio = Math.exp(layout.widths.reduce((sum, w) => sum + Math.log(w / Math.max(1, height - layout.frame * 2)), 0) / layout.widths.length);
  }
  const id = manualStyle(book) ? fallback : closestSpineStyle(theme, ratio, fallback);
  const result = { ...book, styleId: id };
  if (volumes?.enabled && volumes.items?.length) result.volumes = { ...volumes, items: volumes.items.map(item => {
    const manual = item.styleSelection === 'manual' || (item.styleSelection !== 'auto' && validSlot(item.styleId) && item.styleId !== fallback);
    return manual ? item : { ...item, styleId: id };
  }) };
  return result;
}

// Rendering is a projection: do not write theme colors/images back to book data.
export function bookAppearance(book, theme, showImages = true) {
  const style = themeStyle(theme, book);
  const personal = (showImages || book.decoration) && book.spineMode === 'image' && book.spineDataUrl;
  return { style, personal, image: personal || style.image || null, color: style.color || '#c5b8a5' };
}

export function cycleSlots(resources, decoration = false) {
  if (!resources.length) return structuredClone(decoration ? SIMPLE_THEME.decorations : SIMPLE_THEME.spines);
  return { ...(decoration ? { D00: { color: 'transparent' } } : {}), ...Object.fromEntries(slotIds(decoration).map((id, i) => [id, structuredClone(resources[i % resources.length])])) };
}
// Dimensions in old configs can include transparent margins trimmed by the
// cross-layer image protocol. Resolve the rendered size when that slot is used.
export async function resolveCrossSize(resource) {
  if(!resource?.crossSizePending)return resource;
  const image=new Image();image.src=resource.image;
  await image.decode();
  resource.imageWidth=image.naturalWidth;resource.imageHeight=image.naturalHeight;
  delete resource.crossSizePending;
  return resource;
}
