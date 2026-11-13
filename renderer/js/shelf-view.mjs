export const SHELF_CANVAS_WIDTH = 1440; // 1408 content + 32 horizontal insets.
export function normalizeShelfView(raw = {}) {
  const clamp=(value,min,max,fallback)=>Number.isFinite(Number(value))?Math.max(min,Math.min(max,Number(value))):fallback;
  return {
    widthScale:clamp(raw.widthScale,.3,2,1),
    visibleRows:Math.round(clamp(raw.visibleRows,1,4,2)),
    safeInsets:Object.fromEntries(['top','right','bottom','left'].map(side=>[side,clamp(raw.safeInsets?.[side],0,35,0)])),
  };
}
export function shelfView(viewport, raw, zoom=1) {
  const options=normalizeShelfView(raw),w=Math.max(1,viewport.width),h=Math.max(1,viewport.height);
  const insets=Object.fromEntries(Object.entries(options.safeInsets).map(([side,value])=>[side,value/100*(['left','right'].includes(side)?w:h)]));
  const width=Math.max(1,w-insets.left-insets.right),height=Math.max(1,h-insets.top-insets.bottom);
  const referenceHeight=425*options.visibleRows+26*(options.visibleRows-1);
  const fit=Math.min(width*.75/SHELF_CANVAS_WIDTH,height/referenceHeight);
  return {width,height,insets,referenceHeight,scale:Math.max(.01,fit*options.widthScale*zoom)};
}

export function foregroundStage(item, viewport, frame, scale, referenceHeight, scroll={left:0,top:0}) {
  // A shelf reference describes the composition at zero scroll, not a moving layer.
  return item.anchor==='shelf' && frame?.width>0
    ? {left:frame.left+scroll.left,top:frame.top+scroll.top,width:SHELF_CANVAS_WIDTH*scale,height:referenceHeight*scale}
    : viewport;
}

export function foregroundRect(item, stage, ratio) {
  const width=stage.width*item.width/100,height=width/ratio;
  return {left:stage.left+(stage.width-width)*item.x/100,top:stage.top+(stage.height-height)*item.y/100,width,height};
}
