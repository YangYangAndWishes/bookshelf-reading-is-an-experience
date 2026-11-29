import {freeShelfIntervals,sceneReservations} from './scene-model.mjs';
import {indexBy} from './shelf-index.mjs';

export function shelfPresentation(layers,positions,items,{gap,shelfWidth},ordinary=[]) {
  const books=new Map(positions),objects=new Map(items.map(item=>[item.id,item.x]));
  const fixed=new Set(ordinary.map(item=>item.id));
  const byRow=indexBy([...positions.values()].filter(entry=>!fixed.has(entry.id)),entry=>entry.layerId);
  const reservations=sceneReservations(layers,[...items,...ordinary]);
  for(const [layerId,entries] of byRow){
    const obstacles=reservations.get(layerId)||[];
    for(const lane of freeShelfIntervals(obstacles,shelfWidth,gap)){
      const group=entries.filter(e=>e.start>=lane.start-1e-7&&e.end<=lane.end+1e-7).sort((a,b)=>a.start-b.start);
      const used=group.reduce((width,e)=>width+e.end-e.start+gap,-gap);
      const spare=lane.end-lane.start-used;
      const left=lane.start>0,right=lane.end<shelfWidth;
      let x=lane.start+(left===right?spare/2:right?spare:0);
      for(const entry of group){
        const end=x+entry.end-entry.start;
        books.set(entry.id,{...entry,start:x,end});x=end+gap;
      }
    }
  }
  return {books,objects};
}
