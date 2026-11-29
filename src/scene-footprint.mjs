import {normalizeArtwork} from '../renderer/js/artwork-model.mjs';
import {nativeImage} from 'electron';
import {decorationFootprint,ordinaryDecorationFootprint,decorationDisplayBoxes,defaultDecorationRows} from '../renderer/js/decoration-footprint.mjs';
import {decorationBackgroundLayers} from '../renderer/js/decoration-background.mjs';
import {realSpineWidth,SPINE_METRICS} from '../renderer/js/spine-metrics.mjs';
import {normalizeScene,validateSceneReservations} from '../renderer/js/scene-model.mjs';
import {ordinaryDecorationResource,sceneObjectResource,styleIdOf} from '../renderer/js/theme-model.mjs';

export function createSceneMeasurement(themes) {
  const cached=new Map();
  const decoded=new Map();
  let decodedBytes=0;
  async function raster(url) {
    let image;
    if(url.startsWith('themeasset:')) {
      const hit=decoded.get(url);
      if(hit){decoded.delete(url);decoded.set(url,hit);return hit;}
      const {id,file,cross}=themes.parseAssetURL(url);
      image=nativeImage.createFromBuffer(await themes.loadAsset(id,file,cross));
    } else if(url.startsWith('data:image/')) image=nativeImage.createFromDataURL(url);
    if(!image||image.isEmpty()) return null;
    const result={...image.getSize(),bitmap:image.toBitmap()};
    if(url.startsWith('themeasset:')&&result.bitmap.length<=32*1024*1024){
      while(decoded.size&&decodedBytes+result.bitmap.length>32*1024*1024){
        const oldest=decoded.keys().next().value;decodedBytes-=decoded.get(oldest).bitmap.length;decoded.delete(oldest);
      }
      if(decoded.has(url))decodedBytes-=decoded.get(url).bitmap.length;
      decoded.set(url,result);decodedBytes+=result.bitmap.length;
    }
    return result;
  }
  async function measure(item,resource,{ordinary=false,expand=false}={}) {
      const project=ordinary?ordinaryDecorationFootprint:decorationFootprint;
      const result={};
      const builtin=resource.useBuiltinInteraction??(!!resource.interaction&&resource.interaction!=='none');
      const frames=builtin?[]:resource.animation?.frames||[];
      const images=resource.image?[...new Set([resource.image,...frames.map(frame=>frame.image)].filter(Boolean))]:[];
      const instanceSpineSizes=Object.entries(item.backgroundSpines||{}).map(([key,value])=>[key,value.spinePages,value.spineHeight]);
      const backgroundHeights=Object.entries(resource.backgroundSpines||{}).map(([key,value])=>[key,value.spineHeight]);
      const key=JSON.stringify([ordinary,expand,item.x,item.styleId,item.width,item.height,item.anchorHeight,item.sourceSpine,item.span,item.artwork,resource.color,resource.visual,
        decorationBackgroundLayers(resource,item.span),resource.backgroundCount,
        instanceSpineSizes,backgroundHeights,resource.imageWidth,resource.imageHeight,!!resource.crossSizePending]);
      // Embedded images are not stable cache keys; immutable theme URLs are.
      const cacheKey=images.every(url=>url.startsWith('themeasset:'))?JSON.stringify([key,images]):null;
      const prior=cacheKey&&cached.get(cacheKey);
      if(prior)return prior;
      const extent={};
      for(const url of images.length?images:[null]) {
        const pixels=url?await raster(url):null;
        if(!ordinary&&!item.sourceSpine&&pixels&&url===resource.image&&(url.endsWith('?cross=1')||url.startsWith('data:')||!resource.imageWidth||!resource.imageHeight)) {
          result.imageSize={imageWidth:pixels.width,imageHeight:pixels.height};
          Object.assign(resource,result.imageSize);
        }
        const measured=project(item,resource,pixels?[pixels]:[],undefined,extent);
        result.parts=result.parts?measured.map((part,i)=>{
          const previous=result.parts[i];
          if(!part||!previous)return part||previous;
          return {start:Math.min(part.start,previous.start),end:Math.max(part.end,previous.end),
            top:Math.min(part.top,previous.top),bottom:Math.max(part.bottom,previous.bottom)};
        }):measured;
      }
      if(!ordinary){
        const rows=defaultDecorationRows(item.span);
        result.display=decorationDisplayBoxes(item,result.parts,extent,rows,{expand});
        result.parts=rows.map(row=>({start:0,end:result.display.frame.width,top:0,bottom:row.boardBottom-row.top}));
      }
      if(cacheKey) {
        if(cached.size>=96) cached.delete(cached.keys().next().value);
        cached.set(cacheKey,result);
      }
      return result;
  }
  async function measureScene(value,layers,theme,{validate=true,restore=false,expand=false}={}) {
    const scene=normalizeScene(value,layers,{measure:true});
    for(const item of scene.items) {
      const style=(item.styleId.startsWith('D')?theme.decorations:theme.crossLayer)?.[item.styleId];
      if(restore&&!item.artwork)item.artwork=style?.artwork;
      if(restore&&!item.artwork?.frameWidth&&item.noOccupation===undefined)item.noOccupation=!!style?.noOccupation;
      if(restore&&item.coreLayers===undefined&&style?.coreLayers)item.coreLayers=style.coreLayers.slice();
      const resource=sceneObjectResource(theme,item);
      item.backgroundLayers??=decorationBackgroundLayers(resource,item.span);
      const legacy=restore&&!item.artwork?.frameWidth;
      const projected=legacy?{...item,x:0}:item;
      let geometry=await measure(projected,resource,{expand});
      const paintedWidth=geometry.display.image?.width;
      if(paintedWidth>SPINE_METRICS.shelfWidth+1e-6){
        const art=normalizeArtwork({...item.artwork,frameWidth:geometry.display.frame.width,frameLeft:geometry.display.frame.left});
        const factor=SPINE_METRICS.shelfWidth/paintedWidth;
        item.artwork=normalizeArtwork({...art,scale:art.scale*factor,...(art.scaleY===undefined?{}:{scaleY:art.scaleY})});
        geometry=await measure({...projected,artwork:item.artwork},{...resource,artwork:item.artwork},{expand});
        geometry={...geometry,display:{...geometry.display,scale:item.artwork.scale,scaleY:item.artwork.scaleY}};
      }
      Object.assign(item,geometry);
      const {frame}=item.display;
      if(legacy)item.x=Math.max(0,Math.min(SPINE_METRICS.shelfWidth-frame.width,item.x+frame.left));
      item.artwork=normalizeArtwork({...item.artwork,frameWidth:frame.width,frameLeft:frame.left});
      item.coreLayers??=Array.from({length:item.span},(_,i)=>i+1);

    }
    if(validate)validateSceneReservations(layers,scene.items);
    return scene;
  }
  async function measureSpineDecorations(spines,theme) {
    for(const book of spines) {
      if(!book.decoration)continue;
      const resource=ordinaryDecorationResource(theme,book),styleId=styleIdOf(book);
      if(styleId==='D00'||(!resource.image&&!decorationBackgroundLayers(resource,1).length)) {
        delete book.decorationBounds;
        continue;
      }
      const item={styleId,span:1,width:realSpineWidth(book),height:book.spineHeight||353,artwork:book.artwork,backgroundSpines:book.backgroundSpines};
      const {parts}=await measure(item,resource,{ordinary:true});
      const bounds=parts[0]||{start:0,end:0};
      book.decorationBounds={...bounds,start:bounds.start-(book.artwork?.padding?.left||0),end:bounds.end+(book.artwork?.padding?.right||0)};
    }
  }
  return {measureScene,measureSpineDecorations};
}
