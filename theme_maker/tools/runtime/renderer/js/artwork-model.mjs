export function normalizeArtwork(value = {}) {
  const number=(key,fallback,min,max)=>Number.isFinite(Number(value[key]))?Math.max(min,Math.min(max,Number(value[key]))):fallback;
  const left=number('left',0,0,95),top=number('top',0,0,95);
  const framed=Number.isFinite(value.frameWidth)&&value.frameWidth>0;
  const minScale=framed ? .000001 : .1,maxScale=framed?100000:4;
  const scale=number('scale',1,minScale,maxScale),scaleY=number('scaleY',scale,minScale,maxScale);
  const padding={};
  for(const side of ['left','top','right','bottom']){
    const n=Number(value.padding?.[side]);
    if(Number.isFinite(n)&&n>0)padding[side]=n;
  }
  return {x:number('x',0,framed?-1e8:-100,framed?1e8:100),y:number('y',0,framed?-1e8:-100,framed?1e8:100),scale,...(scaleY!==scale?{scaleY}:{}),
    ...(Number.isFinite(value.frameWidth)&&value.frameWidth>0?{frameWidth:Math.min(1408,value.frameWidth),frameLeft:number('frameLeft',0,-100000,100000)}:{}),
    ...(value.syncRange===false?{syncRange:false}:{}),
    ...(Object.keys(padding).length?{padding}:{}),
    left,top,right:number('right',0,0,95-left),bottom:number('bottom',0,0,95-top),
    ...(value.mirror === true ? {mirror:true} : {})};
}

// SVG viewBox and crop in source coordinates. Shelf occupancy projects the
// same viewBox into logical shelf coordinates before measuring painted pixels.
export function artworkView([vx,vy,vw,vh], value) {
  const {x,y,scale,scaleY=scale,left,top,right,bottom,mirror}=normalizeArtwork(value||{});
  const width=vw*(1-(left+right)/100),height=vh*(1-(top+bottom)/100);
  const crop={x:vx+vw*left/100,y:vy+vh*top/100,width,height};
  const view=[crop.x+(width-width/scale)/2-x*width/100,
    crop.y+height-height/scale-y*height*scaleY/scale/100,width/scale,height/scale];
  return {crop,view,mirror,vertical:scaleY/scale,originY:crop.y+height,cropped:!!(left||top||right||bottom),edited:!!(left||top||right||bottom||x||y||scale!==1||scaleY!==1)};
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

export function unionBox(a,b) {
  if(!a||!b)return a||b;
  const left=Math.min(a.left,b.left),top=Math.min(a.top,b.top);
  return {left,top,width:Math.max(a.left+a.width,b.left+b.width)-left,height:Math.max(a.top+a.height,b.top+b.height)-top};
}

export function paddedFrame(content,padding={}) {
  const {left=0,top=0,right=0,bottom=0}=padding;
  return {left:content.left-left,top:content.top-top,width:content.width+left+right,height:content.height+top+bottom};
}

// The SVG scales about the crop's bottom midpoint. Solve for the pan that
// leaves the opposite handle fixed, including transparent space around pixels.
export function resizeArtwork(value,edge,dx,dy,box,crop,locked) {
  const west=edge.includes('w'),north=edge.includes('n');
  const horizontal=west||edge.includes('e'),vertical=north||edge.includes('s');
  let rx=horizontal?1+(west?-dx:dx)/box.width:1,ry=vertical?1+(north?-dy:dy)/box.height:1;
  const sx=value.scale,sy=value.scaleY??sx,min=value.frameWidth ? .000001 : .1,max=value.frameWidth?100000:4;
  if(locked){
    const factor=horizontal&&vertical?(rx*box.width**2+ry*box.height**2)/(box.width**2+box.height**2):horizontal?rx:ry;
    rx=ry=Math.max(min/Math.min(sx,sy),Math.min(max/Math.max(sx,sy),factor));
  }else{
    rx=Math.max(min/sx,Math.min(max/sx,rx));ry=Math.max(min/sy,Math.min(max/sy,ry));
  }
  const ax=box.left+box.width*(horizontal?(west?1:0):.5);
  const ay=box.top+box.height*(vertical?(north?1:0):.5);
  const kx=(ax-crop.left-crop.width/2)*100/crop.width,ky=(ay-crop.top-crop.height)*100/crop.height;
  // If an anchor would require more pan than the model supports, stop the
  // resize at that point instead of letting the opposite handle slide.
  const minRatio=(pan,k)=>pan+k>0?(pan+k)/(100+k):pan+k<0?(pan+k)/(k-100):0;
  if(!value.frameWidth){rx=Math.max(rx,minRatio(value.x,kx));ry=Math.max(ry,minRatio(value.y,ky));}
  if(locked)rx=ry=Math.max(rx,ry);
  return normalizeArtwork({...value,scale:sx*rx,scaleY:sy*ry,
    x:(value.x+kx*(1-rx))/rx,y:(value.y+ky*(1-ry))/ry});
}
