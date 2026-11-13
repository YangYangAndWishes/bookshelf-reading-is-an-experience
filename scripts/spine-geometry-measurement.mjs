// Browser-side untransformed border geometry. Preserve hover visuals and undo
// only this element's 2D transform mathematically; never change product styles.
export function measureSpineGeometry(element,scale){
  const style=getComputedStyle(element),visual=element.getBoundingClientRect();
  const dimension=(key,extras)=>parseFloat(style[key])+(style.boxSizing==='border-box'?0:extras.reduce((sum,key)=>sum+(parseFloat(style[key])||0),0));
  const width=dimension('width',['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth']);
  const height=dimension('height',['paddingTop','paddingBottom','borderTopWidth','borderBottomWidth']);
  const matrix=new DOMMatrixReadOnly(style.transform==='none'?undefined:style.transform);
  if(!matrix.is2D)throw Error('Unsupported 3D spine measurement');
  const [ox,oy]=style.transformOrigin.split(' ').map(Number.parseFloat);
  const corners=[[0,0],[width,0],[0,height],[width,height]].map(([x,y])=>({x:matrix.a*(x-ox)+matrix.c*(y-oy)+matrix.e+ox,y:matrix.b*(x-ox)+matrix.d*(y-oy)+matrix.f+oy}));
  return {left:visual.left-Math.min(...corners.map(p=>p.x))*scale,top:visual.top-Math.min(...corners.map(p=>p.y))*scale,width:width*scale,height:height*scale,
    visual:{left:visual.left,top:visual.top,width:visual.width,height:visual.height},hovered:element.matches(':hover'),transform:style.transform,origin:style.transformOrigin,offset:{left:element.offsetLeft,top:element.offsetTop,width:element.offsetWidth,height:element.offsetHeight},animations:element.getAnimations().map(a=>({state:a.playState,time:a.currentTime}))};
}
