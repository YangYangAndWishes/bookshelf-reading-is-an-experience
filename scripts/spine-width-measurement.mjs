// Browser-side layout measurement. A hovered spine rotates: its visual axis-
// aligned rectangle includes part of its height and is not its layout width.
export function measureSpineWidth(element) {
  const borderWidth=node=>{
    const style=getComputedStyle(node);let width=parseFloat(style.width);
    if(style.boxSizing!=='border-box')for(const key of ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'])width+=parseFloat(style[key])||0;
    return width;
  };
  const parent=element.parentElement,scale=parent.getBoundingClientRect().width/borderWidth(parent),style=getComputedStyle(element);
  return {width:borderWidth(element)*scale,visualWidth:element.getBoundingClientRect().width,scale,transform:style.transform,hovered:element.matches(':hover'),height:style.height,inlineWidth:element.style.width,flexShrink:style.flexShrink};
}
