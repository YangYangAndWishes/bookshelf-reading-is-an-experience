import {sceneSpineViewport} from './decoration-footprint.mjs';
import {coreLayers} from './scene-model.mjs';
import {ordinaryDropItem,prepareShelfDrop,planShelfDrop} from './shelf-drop.mjs';
import { updateArtwork, fitCrossArtwork } from './scene-art.mjs';

// The dialog projects a disposable layout. Only metadata enters the layout
// clone; large image strings stay shared with the live shelf's asset cache.
export function createDecorationShelfPreview({read,makeItem,excludeBookId,resourceOf,measure,paintRow,drawObjects,paintSurface}) {
  let layoutKey,objectKey,canvas,state,region,scale=1,requested,measured,measuring=false;
  async function measureLatest() {
    if(measuring||!requested?.host.isConnected||requested.key===measured?.key)return;
    const pending=requested;
    measuring=true;
    let result;
    try{result={value:await measure(pending.item)};}
    catch(error){result={error};}
    measuring=false;
    if(requested.key===pending.key) {
      measured={key:pending.key,...result};
      if(requested.host.isConnected)requested.repaint?.();
    } else measureLatest();
  }
  return (host,edit,repaint)=>{
    const draft=makeItem(edit),snapshot=read();
    const geometry=Object.entries(draft.backgroundSpines||{}).map(([key,value])=>[key,value.spinePages,value.spineHeight]);
    const key=JSON.stringify([draft.id,draft.styleId,draft.layerId,draft.x,draft.coreLayers,draft.noOccupation,draft.width,draft.height,draft.anchorHeight,draft.span,draft.artwork,
      draft.backgroundLayers,draft.backgroundCount,geometry,draft.useBuiltinInteraction,draft.interaction]);
    requested={key,item:draft,repaint,host};
    if(measured?.key!==key) {
      host.setAttribute('aria-busy','true');
      measureLatest();
      return region;
    }
    host.removeAttribute('aria-busy');
    if(measured.error)throw measured.error;
    const {parts:footprint,imageSize,display}=measured.value;
    const item={...draft,display,parts:footprint,...(imageSize?{imageSize}:{})};
    const resource=resourceOf(item);
    const nextKey=JSON.stringify([item.id,item.layerId,item.x,item.width,item.height,item.anchorHeight,item.span,item.coreLayers,item.noOccupation,footprint,display,sceneSpineViewport(item,resource),host.clientWidth,host.clientHeight]);
    const nextObjectKey=JSON.stringify([item.backgroundLayers,item.backgroundCount,item.backgroundSpines,item.placeholderSeed,item.useBuiltinInteraction,item.interaction]);
    if(nextKey!==layoutKey) {
      const items=snapshot.scene.items.slice(),indexOfItem=items.findIndex(entry=>entry.id===item.id);
      if(indexOfItem<0)items.push(item);else items[indexOfItem]=item;
      const input={...snapshot,books:snapshot.books.filter(book=>book.id!==excludeBookId),scene:{...snapshot.scene,items}};
      const previous=indexOfItem<0?ordinaryDropItem(snapshot.books.find(book=>book.id===excludeBookId)):snapshot.scene.items[indexOfItem];
      const plan=planShelfDrop(prepareShelfDrop(input),{itemId:item.id,layerId:item.layerId,x:item.x},previous);
      const valid=plan?.valid&&Math.abs(plan.item.x-item.x)<1e-7;
      host.dataset.layoutError=valid?'':(plan?.error||'装饰物位置超出书架范围');
      const projected=valid?{...input,layers:plan.layers,scene:{...input.scene,items:plan.items},books:input.books.map(book=>{
        const p=plan.positions.get(book.path||book.id);
        return p?{...book,layer:p.layerId,flowX:p.start}:book;
      })}:{...input,layers:plan?.layers??input.layers};
      const index=projected.layers.findIndex(layer=>layer.id===item.layerId);
      const visible=projected.layers.slice(Math.max(0,index-1),Math.min(projected.layers.length,index+item.span+1));
      const nextCanvas=document.createElement('div');nextCanvas.className='shelves decoration-preview-canvas';nextCanvas.style.width='1440px';
      paintSurface(host);
      for(const layer of visible) {
        const row=document.createElement('div');row.className='shelf';row.dataset.layerId=layer.id;
        paintRow(row,layer,projected);nextCanvas.append(row);
      }
      host.replaceChildren(nextCanvas);canvas=nextCanvas;state=projected;
      const height=canvas.offsetHeight;
      scale=Math.min(host.clientWidth/1440,host.clientHeight/Math.max(1,height));
      Object.assign(canvas.style,{left:`${(host.clientWidth-1440*scale)/2}px`,top:`${(host.clientHeight-height*scale)/2}px`,transform:`scale(${scale})`});
      drawObjects(canvas,state,scale);
      layoutKey=nextKey;objectKey=nextObjectKey;
      region=undefined;
    } else {
      state.scene.items=state.scene.items.map(value=>value.id===item.id?{...item,parts:footprint}:value);
      if(nextObjectKey!==objectKey) {
        for(const object of canvas.querySelectorAll(':scope > .scene-cross-object'))object.remove();
        drawObjects(canvas,state,scale);objectKey=nextObjectKey;region=undefined;
      } else {
        const art=canvas.querySelector(`[data-object-id="${item.id}"] > .scene-art`);
        if(art){updateArtwork(art,resource.artwork);fitCrossArtwork(art);if(item.height)art.setAttribute('preserveAspectRatio','xMidYMid meet');}
      }
    }
    const object=canvas.querySelector(`[data-object-id="${item.id}"]`);
    if(object){object.classList.add('decoration-preview-selected');object.dataset.previewSpan=String(item.span);object.dataset.previewX=String(item.x);}
    if (!region && object && scale>0) {
      const first=state.layers.findIndex(layer=>layer.id===item.layerId);
      const rows=[...canvas.querySelectorAll(':scope > .shelf')];
      const covered=state.layers.slice(first,first+item.span)
        .map(layer=>rows.find(row=>row.dataset.layerId===layer.id));
      const boards=covered.map(row=>row.querySelector('.shelf-board'));
      const top=covered[0].querySelector('.shelf-books').getBoundingClientRect().top;
      const bottom=boards.at(-1).getBoundingClientRect().bottom;
      const bounds=object.getBoundingClientRect();
      const artBounds=object.querySelector(':scope > .scene-art').getBoundingClientRect();
      region={
        coreBands:(item.noOccupation?[]:coreLayers(item)).map(n=>{
          const topY=covered[n-1].querySelector('.shelf-books').getBoundingClientRect().top;
          return {top:(topY-top)/scale,height:(boards[n-1].getBoundingClientRect().bottom-topY)/scale};
        }),
        display,imageSize,maxWidth:1408-item.x,
        width:bounds.width/scale,
        height:(bottom-top)/scale,
        artTop:(artBounds.top-top)/scale,
        artLeft:(artBounds.left-bounds.left)/scale,
        artWidth:artBounds.width/scale,artHeight:artBounds.height/scale,
        boards:[...boards,...object.querySelectorAll(':scope > .scene-painted-background')].map(board=>{
          const box=board.getBoundingClientRect();
          return {
            element:board.cloneNode(true),
            left:(box.left-bounds.left)/scale,
            top:(box.top-top)/scale,
            width:box.width/scale,
            height:box.height/scale,
          };
        }),
      };
    }
    if(region)region.error=host.dataset.layoutError;
    else if(host.dataset.layoutError)throw Error(host.dataset.layoutError);
    return region;
  };
}
