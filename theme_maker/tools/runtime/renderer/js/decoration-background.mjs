import { SPINE_METRICS, realSpineWidth } from '../../src/shelf-layout.mjs';

// Explicit widths reserve space; untouched neighbours share the remaining room.
// Theme/size changes may narrow the whole group, without changing saved settings.
export function backgroundSpineWidths(width,count,overrides={},layer=1,{strict=false,defaults}={}) {
  const room=Math.max(1,width-2-(count-1)*SPINE_METRICS.gap);
  const fixed=Array.from({length:count},(_,i)=>overrides[`${layer}:${i}`]?.spinePages!=null?realSpineWidth(overrides[`${layer}:${i}`]):null);
  const used=fixed.reduce((s,w)=>s+(w||0),0),free=fixed.filter(w=>w===null).length,min=SPINE_METRICS.minBase*SPINE_METRICS.scale;
  if(strict&&used+free*min>room+.01)throw new Error('假书脊总宽度超过装饰物占位，请减少页数或绘制数目');
  const weights=fixed.map((w,i)=>w===null?(defaults?.[i]||1):0),total=weights.reduce((s,w)=>s+w,0)||1;
  const result=fixed.map((w,i)=>w??Math.max(free*min,room-used)*weights[i]/total);
  const sum=result.reduce((s,w)=>s+w,0),scale=Math.min(1,room/sum);
  return result.map(w=>w*scale);
}

// Explicit counts use equal widths in logical shelf coordinates, independent of zoom.
export function backgroundSpinePlan(width, count = Math.max(1, Math.round(width / 43))) {
  const gap=SPINE_METRICS.gap, spineWidth=(width-2-(count-1)*gap)/count;
  const error=!Number.isInteger(count)||count<1?'下限':spineWidth>SPINE_METRICS.maxWidth?'上限':spineWidth<SPINE_METRICS.minBase*SPINE_METRICS.scale?'下限':null;
  return {count,width:spineWidth,gap,error};
}

// New arrays take priority, including [] (an explicit per-instance opt-out).
export function decorationBackgroundLayers(resource={},span=resource.span||1) {
  if(Array.isArray(resource.backgroundLayers))return [...new Set(resource.backgroundLayers.map(Number).filter(n=>Number.isInteger(n)&&n>=1&&n<=span))].sort((a,b)=>a-b);
  const fallback=resource.backgroundBooks ?? (!resource.image && resource.visual==='pothos');
  const layer=Number(resource.backgroundLayer ?? (fallback?Math.min(2,span):0));
  return layer>=1&&layer<=span?[layer]:[];
}

export function setDecorationBackgroundLayers(resource,layers,span=resource.span||1) {
  resource.backgroundLayers=decorationBackgroundLayers({backgroundLayers:layers},span);
  resource.backgroundLayer=resource.backgroundLayers[0]||0; // Compatibility with older readers.
  resource.backgroundBooks=resource.backgroundLayers.length>0;
  return resource;
}

export function backgroundLayerSelection(layers,span) {
  return layers.length===0?'0':span>1&&layers.length===span?'all':layers.length===1?String(layers[0]):'custom';
}
