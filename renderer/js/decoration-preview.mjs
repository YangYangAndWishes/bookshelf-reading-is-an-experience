import { previewShelf } from '../../src/preview-layout.mjs';
import { updateArtwork, fitCrossArtwork } from './scene-art.mjs';

// The dialog projects a disposable layout. Only metadata enters the layout
// clone; large image strings stay shared with the live shelf's asset cache.
export function createDecorationShelfPreview({read,makeItem,excludeBookId,resourceOf,paintRow,drawObjects,paintSurface}) {
  let layoutKey,objectKey,canvas,state,scale=1;
  return (host,edit)=>{
    const item=makeItem(edit),snapshot=read();
    const nextKey=JSON.stringify([item.id,item.layerId,item.x,item.width,item.height,item.anchorHeight,item.span,host.clientWidth,host.clientHeight]);
    const resource=resourceOf(item);
    const nextObjectKey=JSON.stringify([item.backgroundLayers,item.backgroundCount,item.backgroundSpines,item.placeholderSeed,item.useBuiltinInteraction,item.interaction]);
    if(nextKey!==layoutKey) {
      const items=snapshot.scene.items.filter(value=>value.id!==item.id).concat(item);
      const originalItems=new Map(items.map(value=>[value.id,value]));
      const originalBooks=new Map(snapshot.books.map(book=>[book.id,book]));
      const input={...snapshot,books:snapshot.books.filter(book=>book.id!==excludeBookId&&!book.organizerOrder).map(({id,path,group,layer,spinePages,pageCount})=>({id,path,group,layer,spinePages,pageCount})),scene:{...snapshot.scene,items:[]}};
      const projected=previewShelf(input,{...snapshot.scene,items:items.map(({image,...metadata})=>metadata)});
      projected.books=projected.books.map(book=>({...originalBooks.get(book.id),...book}));
      projected.scene.items=projected.scene.items.map(value=>({...originalItems.get(value.id),...value}));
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
    } else {
      state.scene.items=state.scene.items.map(value=>value.id===item.id?item:value);
      if(nextObjectKey!==objectKey) {
        for(const object of canvas.querySelectorAll(':scope > .scene-cross-object'))object.remove();
        drawObjects(canvas,state,scale);objectKey=nextObjectKey;
      } else {
        const art=canvas.querySelector(`[data-object-id="${item.id}"] > .scene-art`);
        if(art){updateArtwork(art,resource.artwork);fitCrossArtwork(art);art.setAttribute('preserveAspectRatio','xMidYMid meet');}
      }
    }
    const object=canvas.querySelector(`[data-object-id="${item.id}"]`);
    if(object){object.classList.add('decoration-preview-selected');object.dataset.previewSpan=String(item.span);object.dataset.previewX=String(item.x);}
  };
}
