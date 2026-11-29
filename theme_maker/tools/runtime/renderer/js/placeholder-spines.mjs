// Display records belong to their decoration instance, never to the file library.
export const placeholderKey = (layer, index) => `${layer}:${index}`;
export const validPlaceholderKey = key => /^[1-4]:(?:[0-9]|[1-5][0-9]|6[0-6])$/.test(key);
const legacyTitles = ['植物小记','山间来信','四季草木','漫步花园','阅读随笔','午后时光'];
export function placeholderTitle(theme, styleId, resource = {}, index = 0) {
  const rendered = resource.renderTitles?.[styleId];
  if (typeof rendered === 'string' && rendered.trim()) return rendered.trim();
  const bound = theme?.spines?.[styleId]?.placeholderTitle;
  if (typeof bound === 'string' && bound.trim()) return bound.trim();
  const titles = resource.backgroundTitles?.length ? resource.backgroundTitles : legacyTitles;
  return titles[index % titles.length];
}
export function placeholderBook(theme, resource, index, layer = 1, override = {}) {
  override={...resource.backgroundSpines?.[placeholderKey(layer,index)],...override};
  if(override.useDefaultTitle===true)delete override.spineText;
  const styleId = override.styleId || randomPlaceholderStyle(resource.placeholderSeed||'default',index,layer);
  return {type:'txt', showExtension:false, styleSelection:'manual', ...override, styleId,
    title:placeholderTitle(theme,styleId,override.useDefaultTitle===true?{}:resource,index), decoration:false};
}
export function normalizePlaceholderSpines(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 268) throw new Error('假书脊设置无效');
  if (JSON.stringify(raw).length > 64 * 1024 * 1024) throw new Error('假书脊图片总量超过64MiB');
  const result = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!validPlaceholderKey(key) || !value || typeof value !== 'object' || Array.isArray(value)) throw new Error('假书脊位置无效');
    const out = {};
    for (const k of ['useDefaultTitle','styleId','styleSelection','spineMode','spineColor','spinePages','spineHeight','spineText','showExtension','spineDataUrl','volumes','volumeDataUrls']) if (value[k] !== undefined) out[k]=structuredClone(value[k]);
    if (out.useDefaultTitle !== undefined && typeof out.useDefaultTitle !== 'boolean') throw new Error('假书脊书名来源无效');
    if (out.styleId !== undefined && !/^B(?:0[1-9]|[12][0-9]|3[0-6])$/.test(out.styleId)) throw new Error('假书脊样式无效');
    if (out.styleSelection !== undefined && !['auto','manual'].includes(out.styleSelection)) throw new Error('假书脊样式选择无效');
    if (out.spineMode !== undefined && !['color','image'].includes(out.spineMode)) throw new Error('假书脊显示模式无效');
    if (out.spineText !== undefined && (typeof out.spineText !== 'string' || out.spineText.length > 200)) throw new Error('假书脊书名最多200字符');
    if (out.showExtension !== undefined && typeof out.showExtension !== 'boolean') throw new Error('假书脊拓展名开关无效');
    for (const k of ['spinePages','spineHeight']) if (out[k] != null && (!Number.isFinite(out[k]) || out[k] < 0 || out[k] > (k==='spinePages'?99999:796))) throw new Error('假书脊尺寸无效');
    if (out.spineColor != null && !/^(?:#[a-f\d]{6}|transparent)$/i.test(out.spineColor)) throw new Error('假书脊颜色无效');
    const images=[out.spineDataUrl,...(Array.isArray(out.volumeDataUrls)?out.volumeDataUrls:[])];
    if (out.volumeDataUrls != null && (!Array.isArray(out.volumeDataUrls)||out.volumeDataUrls.length>67)) throw new Error('假书脊分卷图片无效');
    for(const image of images) if(image != null && (typeof image!=='string'||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image))) throw new Error('假书脊图片无效');
    if(out.volumes != null && (typeof out.volumes!=='object'||!Array.isArray(out.volumes.items)||out.volumes.items.length>67)) throw new Error('假书脊分卷无效');
    result[key]=out;
  }
  return result;
}

// Decoration-local names override a style binding without modifying that binding.
export function normalizeRenderTitles(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 36) throw new Error('渲染书名设置无效');
  const out = {};
  for (const [id, title] of Object.entries(raw)) {
    if (!/^B(?:0[1-9]|[12][0-9]|3[0-6])$/.test(id) || typeof title !== 'string' || title.trim().length > 80) throw new Error('渲染书名需对应 B01–B36，每项最多80字符');
    if (title.trim()) out[id] = title.trim();
  }
  return out;
}

// Persisted object IDs seed a shuffled deck: repaint and restart never reroll it.
export function randomPlaceholderStyle(seed,index,layer=1) {
  let n=2166136261;
  for(const c of `${seed}/${layer}/${Math.floor(index/36)}`)n=Math.imul(n^c.charCodeAt(0),16777619)>>>0;
  const next=()=>{n=(n+0x6D2B79F5)>>>0;let t=Math.imul(n^(n>>>15),1|n);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};
  const deck=Array.from({length:36},(_,i)=>`B${String(i+1).padStart(2,'0')}`);
  for(let i=35;i>0;i--){const j=Math.floor(next()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
  return deck[index%36];
}
export function formatRenderingTitles(entries) {
  return entries.map(e=>`"${e.title}"`).join(', ');
}
export function parseRenderingTitles(text,entries) {
  const out=[],pattern=/\s*["“”＂]([^"“”＂\r\n]*)["“”＂]\s*/y;
  let offset=0;
  while(offset<text.length && text.slice(offset).trim()) {
    pattern.lastIndex=offset;const m=pattern.exec(text);
    if(!m||!m[1].trim()||m[1].trim().length>200)throw Error('渲染书名格式错误');
    out.push({title:m[1].trim()});offset=pattern.lastIndex;
    if(offset<text.length){if(![',','，'].includes(text[offset]))throw Error('渲染书名格式错误');offset++;}
  }
  if(out.length!==entries.length)throw Error('渲染书名格式错误');
  return out;
}
export function parseRenderingStyles(text,count) {
  const values=text.normalize('NFKC').trim().split(',').map(s=>s.trim().toUpperCase());
  if(!count&&!text.trim())return [];
  if(values.length!==count||values.some(s=>!/^B(?:0?[1-9]|[12][0-9]|3[0-6])$/.test(s)))throw Error('渲染样式格式错误');
  return values.map(s=>`B${s.slice(1).padStart(2,'0')}`);
}

export function mergePlaceholderSpines(defaults={},overrides={},clearedLayers=[]) {
  if(clearedLayers.length)defaults=Object.fromEntries(Object.entries(defaults).filter(([key])=>!clearedLayers.includes(Number(key.split(':')[0]))));
  return Object.fromEntries([...new Set([...Object.keys(defaults),...Object.keys(overrides)])].map(key=>[key,{...defaults[key],...overrides[key]}]));
}
