import { groupKeyOf, planGroupFlow } from './shelf-layout.mjs';
import { normalizeScene, sceneReservations } from '../renderer/js/scene-model.mjs';
import {isOrganizing} from './organizer-state.mjs';

// A preview may need different reservations, but must never write library files.
export function previewShelf(snapshot, layout) {
  const result=structuredClone(snapshot);
  if(!layout)return result;
  result.scene=normalizeScene(layout,result.layers);
  let previous,sequence=0;
  do {
    previous=result.layers.length;
    for(const group of new Set(result.layers.map(groupKeyOf))) {
      const rows=result.layers.filter(row=>groupKeyOf(row)===group);
      const books=result.books.filter(book=>!isOrganizing(book)&&groupKeyOf(book)===group);
      if(!books.length)continue;
      const plan=planGroupFlow(rows,books,result.metrics,sceneReservations(result.layers,result.scene.items));
      let last=rows.at(-1);
      for(let i=0;i<plan.extraLayers;i++) {
        let id;
        do{id=`preview-layer-${++sequence}`;}while(result.layers.some(row=>row.id===id));
        const row={id,name:rows[0].name,style:{},group};
        result.layers.splice(result.layers.indexOf(last)+1,0,row);rows.push(row);last=row;
      }
      for(const book of books) {
        const key=book.path||book.id;
        book.layer=rows[plan.layerIndex.get(key)]?.id||book.layer;
        book.flowRegion=plan.regions?.get(key)||null;
      }
    }
  }while(result.scene.items.length && previous!==result.layers.length);
  return result;
}
