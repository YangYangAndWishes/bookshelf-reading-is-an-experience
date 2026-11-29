import {artworkView,paddedFrame,unionBox} from './artwork-model.mjs';
import {decorationBackgroundLayers,ordinaryBackgroundLayout,sceneBackgroundHeight,sceneBackgroundWidths} from './decoration-background.mjs';
import {SPINE_METRICS} from './spine-metrics.mjs';

export function defaultDecorationRows(span) {
  return Array.from({length:span},(_,index)=>{
    const top=index*451;
    return {top,boardTop:top+397,boardBottom:top+419};
  });
}

function addBounds(parts,index,start,end,top,bottom) {
  if(end<=start) return;
  const prior=parts[index];
  parts[index]={start:Math.min(prior?.start??start,start),end:Math.max(prior?.end??end,end),
    top:Math.min(prior?.top??top,top),bottom:Math.max(prior?.bottom??bottom,bottom)};
}

export function decorationFootprint(item,resource,rasters,rows=defaultDecorationRows(item.span),extent) {
  const parts=Array(item.span).fill(null), {width}=item;
  if(item.styleId==='D00') return parts.map((_,index)=>({start:0,end:width,top:0,bottom:rows[index].boardBottom-rows[index].top}));
  const backgrounds=decorationBackgroundLayers(resource,item.span);
  for(const part of backgrounds) {
    const layout=decorationBackgroundGeometry(item,resource,part);
    const board=rows[part-1].boardTop+layout.boardOffset;
    let left=layout.inset;
    layout.widths.forEach((w,i)=>{
      const top=Math.max(rows[part-1].top,board-layout.heights[i]),right=left+w;
      if(extent)addBounds(extent,'background',left,right,top-rows[0].top,board-rows[0].top);
      rows.forEach((row,index)=>{
        const y=Math.max(top,row.top),bottom=Math.min(board,row.boardBottom);
        if(bottom>y)addBounds(parts,index,left,right,y-row.top,bottom-row.top);
      });
      left=right+layout.gap;
    });
  }
  const anchor=item.anchorHeight??180;
  const height=item.height??(180+rows.at(-1).boardTop-rows[0].boardTop);
  const viewport=sceneSpineViewport(item,resource);
  const artWidth=viewport?.width??width,artHeight=viewport?.height??height;
  const top=rows[0].boardTop-anchor;
  if(!resource.image) {
    if(!resource.visual && !backgrounds.length && resource.color && !/^transparent$/i.test(resource.color)) {
      // The solid fill is drawn in the same SVG viewport as an image.
      rasters=[{width:260,height:item.height?620:height}];
    } else return parts;
  }
  const sourceWidth=resource.imageWidth||260;
  const sourceHeight=resource.imageHeight||(item.height?620:height);
  const {crop,view,mirror,edited,vertical,originY}=artworkView([0,0,sourceWidth,sourceHeight],item.artwork);
  const [vx,vy,vw,vh]=view;
  const stretch=!item.height&&!edited;
  const sx=stretch?artWidth/vw:Math.min(artWidth/vw,artHeight/vh);
  const baseY=stretch?height/vh:sx,sy=baseY*vertical;
  const dx=(viewport?.left??0)+(artWidth-vw*sx)/2-vx*sx,dy=top+(artHeight-vh*baseY)/2+(originY*(1-vertical)-vy)*baseY;
  const mirrorOrigin=2*crop.x+crop.width;
  for(const raster of rasters.length?rasters:[{width:sourceWidth,height:sourceHeight}]) {
    // The nested SVG image itself also uses xMidYMid meet, which matters
    // for personal artwork loaded into an older slot's source viewport.
    const pixel=Math.min(sourceWidth/raster.width,sourceHeight/raster.height);
    const imageX=(sourceWidth-raster.width*pixel)/2,imageY=(sourceHeight-raster.height*pixel)/2;
    const fromX=crop.x,toX=crop.x+crop.width;
    if(toX<=fromX) continue;
    const pixelLeft=Math.max(0,Math.floor((fromX-imageX)/pixel));
    const pixelRight=Math.min(raster.width,Math.ceil((toX-imageX)/pixel));
    if(pixelRight<=pixelLeft) continue;
    const scan=(row,index)=>{
      const fromY=row?Math.max(crop.y,(row.top-dy)/sy):crop.y;
      const toY=row?Math.min(crop.y+crop.height,(row.boardBottom-dy)/sy):crop.y+crop.height;
      if(toY<=fromY) return;
      const first=Math.max(0,Math.floor((fromY-imageY)/pixel));
      const last=Math.min(raster.height,Math.ceil((toY-imageY)/pixel));
      const hasPaint=y=>{
        if(!raster.bitmap)return true;
        for(let x=pixelLeft;x<pixelRight;x++) if(raster.bitmap[(y*raster.width+x)*4+3])return true;
        return false;
      };
      let top=first,bottom=last;
      while(top<bottom&&!hasPaint(top))top++;
      while(bottom>top&&!hasPaint(bottom-1))bottom--;
      if(top===bottom)return;
      let left=pixelRight,right=pixelLeft;
      for(let y=top;y<bottom;y++) {
        if(!raster.bitmap){left=pixelLeft;right=pixelRight;break;}
        const line=y*raster.width;
        for(let x=pixelLeft;x<left;x++) if(raster.bitmap[(line+x)*4+3]){left=x;break;}
        for(let x=pixelRight-1;x>=right;x--) if(raster.bitmap[(line+x)*4+3]){right=x+1;break;}
        if(left===pixelLeft&&right===pixelRight) break;
      }
      if(right<=left) return;
      const a=Math.max(fromX,imageX+left*pixel),b=Math.min(toX,imageX+right*pixel);
      addBounds(row?parts:extent,row?index:'image',dx+(mirror?mirrorOrigin-b:a)*sx,dx+(mirror?mirrorOrigin-a:b)*sx,
        dy+Math.max(fromY,imageY+top*pixel)*sy-(row?.top??rows[0].top),dy+Math.min(toY,imageY+bottom*pixel)*sy-(row?.top??rows[0].top));
    };
    rows.forEach(scan);
    if(extent)scan(null,0);
  }
  return parts;
}

// Keep the original spine-shaped SVG viewport and CSS padding even when only
// a strip of its image participates in the shelf layout.
export function ordinaryArtworkViewport(width,height,resource,padding=4,bottomPadding=12,extension=24) {
  const innerWidth=Math.max(1,width-2*padding);
  const {view}=artworkView([0,0,resource.imageWidth||260,resource.imageHeight||620],resource.artwork);
  return {left:padding,width:innerWidth,height:Math.max(height-bottomPadding,Math.min(height+extension,innerWidth*view[3]/view[2]))};
}

// An edited spine keeps its nominal object box for placement and backgrounds.
// Its SVG stays inside the same inset viewport used on the original shelf.
export function spineSceneGeometry(width,spineHeight) {
  return {width,height:spineHeight+24,anchorHeight:spineHeight+2};
}

export function sceneSpineViewport(item,resource) {
  if(!item.sourceSpine||!resource.image)return;
  const scale=item.height/(item.sourceSpine.height+24);
  const viewport=ordinaryArtworkViewport(item.width/scale,item.sourceSpine.height,resource);
  return {left:(viewport.left-item.sourceSpine.originX)*scale,width:viewport.width*scale,height:viewport.height*scale};
}

export function decorationBackgroundGeometry(item,resource,part) {
  const scale=item.sourceSpine?item.height/(item.sourceSpine.height+24):1;
  const offset=(item.sourceSpine?.originX??0)*scale;
  if(item.sourceSpine?.background){
    const layout=ordinaryBackgroundLayout(item.width,resource,item.backgroundSpines,item.sourceSpine.height*scale);
    return {...layout,inset:layout.inset-offset,boardOffset:-2*scale};
  }
  const widths=sceneBackgroundWidths(item,resource,part);
  return {inset:1-offset,gap:SPINE_METRICS.gap,widths,heights:widths.map((_,i)=>sceneBackgroundHeight(resource,part,i)),boardOffset:0};
}

export function ordinaryDecorationFootprint(item,resource,rasters) {
  const [row]=defaultDecorationRows(1);
  const geometry=spineSceneGeometry(item.width,item.height);
  const rows=[{...row,top:Math.min(0,row.boardTop-geometry.anchorHeight)}];
  return decorationFootprint({...item,...geometry,sourceSpine:{height:item.height,originX:0,background:true}},resource,rasters,rows);
}

// Absolute vertical coordinates use the top of the first covered shelf row.
// Only parts are layout reservations. The editing frame may include padding.
export function decorationDisplayBoxes(item,parts,extent,rows=defaultDecorationRows(item.span),{expand=true}={}) {
  const box=(part,offset)=>({left:part.start,top:part.top+offset,width:part.end-part.start,height:part.bottom-part.top});
  const image=extent.image?box(extent.image,0):null;
  const foregroundAndBackground=unionBox(image,extent.background?box(extent.background,0):null);
  const content=parts.reduce((bounds,part,i)=>part?unionBox(bounds,box(part,rows[i].top-rows[0].top)):bounds,foregroundAndBackground);
  const natural=paddedFrame(content||{left:0,top:0,width:item.width,height:0},item.artwork?.padding);
  const art=item.artwork||{}, explicit=Number.isFinite(art.frameWidth);
  let left=explicit?art.frameLeft??0:natural.left;
  let right=left+(explicit?art.frameWidth:natural.width);
  if(expand&&explicit&&art.syncRange!==false&&image){
    left=Math.min(left,image.left);
    right=Math.max(right,image.left+image.width);
  }
  // Moving a saved frame preserves its size; the placement planner handles the shelf edge.
  const maxWidth=Math.max(explicit?art.frameWidth:1,SPINE_METRICS.shelfWidth-Math.max(0,item.x||0));
  const requested=Math.max(1,right-left);
  const frame={left,top:0,width:Math.min(requested,maxWidth),height:rows.at(-1).boardBottom-rows[0].top};
  return {image,frame,limited:requested>maxWidth+1e-7};

}
