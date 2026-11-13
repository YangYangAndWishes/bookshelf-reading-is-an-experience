export function normalizeArtwork(value = {}) {
  const number=(key,fallback,min,max)=>Number.isFinite(Number(value[key]))?Math.max(min,Math.min(max,Number(value[key]))):fallback;
  const left=number('left',0,0,95),top=number('top',0,0,95);
  return {x:number('x',0,-100,100),y:number('y',0,-100,100),scale:number('scale',1,.1,4),
    left,top,right:number('right',0,0,95-left),bottom:number('bottom',0,0,95-top)};
}


// Crop coordinates are percentages of the source image, independent of display size.
export function cropFromPoints(start,end) {
  const clamp=n=>Math.max(0,Math.min(100,n));
  let left=Math.min(clamp(start.x),clamp(end.x)),right=Math.max(clamp(start.x),clamp(end.x));
  let top=Math.min(clamp(start.y),clamp(end.y)),bottom=Math.max(clamp(start.y),clamp(end.y));
  if(right-left<5){left=Math.min(left,95);right=left+5;}
  if(bottom-top<5){top=Math.min(top,95);bottom=top+5;}
  return {left,top,right:100-right,bottom:100-bottom};
}
export function moveCrop(value,dx,dy) {
  dx=Math.max(-value.left,Math.min(value.right,dx));dy=Math.max(-value.top,Math.min(value.bottom,dy));
  return {left:value.left+dx,right:value.right-dx,top:value.top+dy,bottom:value.bottom-dy};
}
