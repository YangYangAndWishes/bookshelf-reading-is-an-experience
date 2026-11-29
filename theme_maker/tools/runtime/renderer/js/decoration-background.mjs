import {coreLayers} from './scene-model.mjs';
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
export function selectedBackgroundLayers(resource={},span=resource.span||1) {
  if(Array.isArray(resource.backgroundLayers))return [...new Set(resource.backgroundLayers.map(Number).filter(n=>Number.isInteger(n)&&n>=1&&n<=span))].sort((a,b)=>a-b);
  const fallback=resource.backgroundBooks ?? (!resource.image && resource.visual==='pothos');
  const layer=Number(resource.backgroundLayer ?? (fallback?Math.min(2,span):0));
  return layer>=1&&layer<=span?[layer]:[];
}

export function decorationBackgroundLayers(resource={},span=resource.span||1) {
  const core=coreLayers(resource,span);
  return resource.noOccupation?[]:selectedBackgroundLayers(resource,span).filter(n=>core.includes(n));
}

// A draft keeps hidden settings. Discard them only when applying that draft.
export function clearInactiveBackgrounds(resource,{instance=false}={}) {
  const span=resource.span||1,core=resource.noOccupation?[]:coreLayers(resource,span);
  const selected=selectedBackgroundLayers(resource,span),visible=selected.filter(n=>core.includes(n));
  let changed=false;
  if(selected.length!==visible.length){
    setDecorationBackgroundLayers(resource,visible,span);changed=true;
  }
  for(const key of Object.keys(resource.backgroundSpines||{})){
    if(!core.includes(Number(key.split(':')[0]))){delete resource.backgroundSpines[key];changed=true;}
  }
  if(instance){
    // A cleared layer may still have per-book defaults in the source theme.
    // Remember this for that layer alone, including after editing and restart.
    const cleared=new Set(resource.clearedBackgroundLayers);
    for(let n=1;n<=span;n++)if(!core.includes(n))cleared.add(n);
    if(cleared.size)resource.clearedBackgroundLayers=[...cleared].sort((a,b)=>a-b);
  }
  return changed;
}

export function sceneBackgroundWidths(item,resource,part) {
  const count=resource.backgroundCount??Math.max(1,Math.round(item.width/43));
  const defaults=resource.backgroundCount===undefined
    ? Array.from({length:count},(_,i)=>[36,45,32,48,40,35][i%6])
    : undefined;
  return backgroundSpineWidths(item.width,count,item.backgroundSpines,part,{defaults});
}

export function sceneBackgroundHeight(resource,part,index) {
  return resource.backgroundSpines?.[`${part}:${index}`]?.spineHeight||Math.round(353*[1,.94,.98,.9,1,.96][index%6]);
}

export function ordinaryBackgroundLayout(width,resource,overrides,spineHeight) {
  const plan=resource.backgroundCount===undefined?null:backgroundSpinePlan(width,resource.backgroundCount);
  const widths=backgroundSpineWidths(width,plan?.count??Math.max(1,Math.round(width/43)),overrides,1);
  const heights=widths.map((_,i)=>overrides?.[`1:${i}`]?.spineHeight||resource.backgroundSpines?.[`1:${i}`]?.spineHeight||spineHeight*[1,.94,.98,.9][i%4]);
  return {inset:plan?1:0,gap:plan?.gap??2,widths,heights};
}

export function setDecorationBackgroundLayers(resource,layers,span=resource.span||1) {
  resource.backgroundLayers=selectedBackgroundLayers({backgroundLayers:layers},span);
  resource.backgroundLayer=resource.backgroundLayers[0]||0; // Compatibility with older readers.
  resource.backgroundBooks=resource.backgroundLayers.length>0;
  return resource;
}

export function backgroundLayerSelection(layers,span) {
  return layers.length===0?'0':span>1&&layers.length===span?'all':layers.length===1?String(layers[0]):'custom';
}
