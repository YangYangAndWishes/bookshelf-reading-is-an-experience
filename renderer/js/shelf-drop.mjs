import {decorationReservationsOverlap,groupKeyOf,orderSpinesForMove,planGroupFlow} from '../../src/shelf-layout.mjs';
import {freeShelfIntervals,sceneItemParts,sceneReservations} from './scene-model.mjs';
import {shelfSpineWidth,SPINE_METRICS} from './spine-metrics.mjs';
import {shelfPresentation} from './shelf-drop-flow.mjs';
import {indexBy} from './shelf-index.mjs';

const key=book=>book.path||book.id;
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const epsilon=1e-7;

function shelfBookPositions(books,metrics){
  const result=new Map(),ends=new Map();
  for(const book of books){
    if(!book.layer||book.organizerOrder)continue;
    const id=key(book),start=book.flowX??Math.max(book.flowRegion?.start||0,ends.get(book.layer)||0);
    const end=start+shelfSpineWidth(book,metrics);
    result.set(id,{id,layerId:book.layer,start,end});ends.set(book.layer,end+metrics.gap);
  }
  return result;
}

export function ordinaryDropItem(book,x=book.flowX,width=shelfSpineWidth(book)) {
  return {id:key(book),layerId:book.layer,x,width,span:1,ordinary:true};
}

export function prepareShelfDrop({layers,books,scene,metrics=SPINE_METRICS}){
  const positions=shelfBookPositions(books,metrics);
  const ordinary=books.filter(b=>b.decoration&&positions.has(key(b))).map(b=>{
    const p=positions.get(key(b));
    return ordinaryDropItem(b,p.start,p.end-p.start);
  });
  return {layers,books,scene,metrics,positions,ordinary,bookRows:indexBy([...positions.values()],e=>e.layerId),
    visual:shelfPresentation(layers,positions,scene.items,metrics,ordinary)};
}

// Work on a copy: rows acquire persistent IDs only when a drop is committed.
export function planShelfRows(layers){
  const plannedLayers=layers.slice(),extra=[];
  function ensureRow(groupId,index){
    const rows=plannedLayers.filter(l=>groupKeyOf(l)===groupId);
    while(rows.length<=index){
      const last=rows.at(-1),row={...last,id:'drop-row:'+groupId+':'+rows.length,group:groupId};
      plannedLayers.splice(plannedLayers.indexOf(last)+1,0,row);rows.push(row);extra.push(row);
    }
    return rows[index];
  }
  function coveredRows({layerId,span}){
    const first=plannedLayers.findIndex(row=>row.id===layerId);
    // Editor drafts are measured before normalization. Leave invalid drafts to
    // the scene validator and never allocate rows for an unvalidated span.
    if(first<0||!Number.isInteger(span)||span<1||span>4)return [];
    // Cross-group spans follow physical rows. Extend the origin group only
    // when the complete shelf has too few rows below the requested anchor.
    const missing=first+span-plannedLayers.length;
    if(missing>0){
      const gid=groupKeyOf(plannedLayers[first]),count=plannedLayers.filter(row=>groupKeyOf(row)===gid).length;
      ensureRow(gid,count+missing-1);
    }
    return plannedLayers.slice(first,first+span);
  }
  return {plannedLayers,extra,ensureRow,coveredRows};
}

export function planShelfDrop(state,{ids=[],itemId,layerId,x,offset=0},previousItem){
  const {books,layers,scene,metrics,positions:before,ordinary}=state;
  const {gap,shelfWidth}=metrics;
  const target=layers.find(l=>l.id===layerId);
  if(!target||!Number.isFinite(x)||!Number.isFinite(offset)||x<0||x>shelfWidth)return null;
  const group=groupKeyOf(target),selected=new Set(ids);
  const moving=books.filter(b=>selected.has(key(b)));
  const fromTray=moving.filter(b=>b.decoration&&!before.has(key(b))).map(b=>({
    id:key(b),width:shelfSpineWidth(b,metrics),span:1,x:0,layerId:target.id,ordinary:true
  }));
  const decorations=[...scene.items,...ordinary,...fromTray];
  const dragged=decorations.find(d=>d.id===(itemId??(ids.length===1?ids[0]:null)));
  if(itemId?!dragged:!moving.length||moving.length!==selected.size)return null;
  const affected=new Set([group,...moving.map(groupKeyOf)]);
  const source=previousItem||dragged;
  if(source){
    const start=layers.findIndex(row=>row.id===source.layerId);
    if(start>=0)for(const layer of layers.slice(start,start+(source.span||1)))affected.add(groupKeyOf(layer));
  }
  const {plannedLayers,extra,ensureRow,coveredRows}=planShelfRows(layers);
  const placements=new Map(),objects=new Map(decorations.map(d=>[d.id,d]));
  const invalid=width=>({valid:false,guides:[{layerId,start:clamp(x-offset,0,shelfWidth-width),end:clamp(x-offset,0,shelfWidth-width)+width}]});
  let ordered=books,marker={layerId,x},guides=[],frame;
  if(dragged){
    const parts=sceneItemParts(dragged),paint=parts.filter(Boolean);
    if(!paint.length)paint.push({start:0,end:dragged.display?.frame.width??dragged.width});
    const origin=clamp(x-offset,-Math.min(...paint.map(p=>p.start)),shelfWidth-Math.max(...paint.map(p=>p.end)));
    const pinned={...dragged,layerId,x:origin};
    const covered=coveredRows(pinned);
    const width=pinned.display?.frame.width??pinned.width;
    frame={first:covered[0].id,last:covered.at(-1).id,start:origin,width};
    guides=parts.flatMap((p,i)=>p?[{...p,layerId:covered[i].id,start:origin+p.start,end:origin+p.end}]:[]);
    marker.x=guides[0]?.start??origin;
    objects.set(pinned.id,pinned);
    const retained=[pinned],carried=new Map();
    let reserved=sceneReservations(plannedLayers,retained),reservationRowCount=plannedLayers.length;
    const rest=decorations.filter(d=>d.id!==dragged.id);
    const moved=!previousItem||previousItem.layerId!==layerId||Math.abs(x-previousItem.x)>epsilon;
    const oldWidth=previousItem?.display?.frame.width??previousItem?.width;
    const resized=previousItem&&Math.abs(width-oldWidth)>epsilon;
    if(moved&&resized&&(x-offset < -epsilon||x-offset+oldWidth>shelfWidth+epsilon))
      return {valid:false,error:'原显示框在新位置超出书架范围',frame,guides,extra,layers:plannedLayers};
    if(moved||!resized){
      const obstacles=sceneReservations(plannedLayers,rest);
      const conflicts=guides.filter(guide=>{
        const candidate={group,start:guide.start,end:resized?guide.start+oldWidth:guide.end};
        return (obstacles.get(guide.layerId)||[]).some(other=>decorationReservationsOverlap(candidate,other,gap));
      });
      if(conflicts.length)return {valid:false,error:'装饰物核心层占位重叠，请调整位置',frame,guides,conflicts,extra,layers:plannedLayers};
    }
    // Only resizing may displace neighbours. A combined edit has already passed its move check.
    const neighbours=resized?rest.sort((a,b)=>layers.findIndex(l=>l.id===a.layerId)-layers.findIndex(l=>l.id===b.layerId)||a.x-b.x):[];
    for(const item of neighbours){
      const shape=sceneItemParts(item),occupiedParts=shape.filter(Boolean);
      if(!occupiedParts.length)continue;
      const gid=groupKeyOf(layers.find(row=>row.id===item.layerId));
      const original=plannedLayers.filter(row=>groupKeyOf(row)===gid).findIndex(row=>row.id===item.layerId);
      const minimum=-Math.min(...occupiedParts.map(p=>p.start));
      const prior=carried.get(gid);
      let index=Math.max(original,prior?.index??0);
      let left=index===original?item.x:minimum;
      if(prior?.index===index)left=Math.max(left,prior.end+gap+minimum);
      for(;;){
        const row=ensureRow(gid,index),candidate={...item,layerId:row.id,x:left||0};
        const covered=coveredRows(candidate);
        if(reservationRowCount!==plannedLayers.length){
          reserved=sceneReservations(plannedLayers,retained);reservationRowCount=plannedLayers.length;
        }
        let next=left;
        shape.forEach((part,i)=>{
          if(!part)return;
          for(const r of reserved.get(covered[i].id)||[]){
            if(decorationReservationsOverlap({group:gid,start:left+part.start,end:left+part.end},r,gap))
              next=Math.max(next,r.end+gap-part.start);
          }
        });
        if(next>left+epsilon){left=next;continue;}
        if(occupiedParts.some(part=>left+part.end>shelfWidth+epsilon)){index++;left=minimum;continue;}
        retained.push(candidate);objects.set(item.id,candidate);
        shape.forEach((part,i)=>{
          if(!part)return;
          const id=covered[i].id,list=reserved.get(id)||[];
          list.push({group:gid,start:left+part.start,end:left+part.end});reserved.set(id,list);
        });
        if(row.id!==item.layerId||left!==item.x){
          affected.add(gid);
          if(shape[0])carried.set(gid,{index,end:left+shape[0].end});
        }
        break;
      }
    }
    for(const row of covered)affected.add(groupKeyOf(row));
  }else{
    const reserved=sceneReservations(layers,decorations.filter(d=>!selected.has(d.id)));
    const lanes=freeShelfIntervals(reserved.get(layerId),shelfWidth,gap);
    const lane=lanes.reduce((best,v)=>!best||Math.abs(clamp(x,v.start,v.end)-x)<Math.abs(clamp(x,best.start,best.end)-x)?v:best,null);
    const width=moving.reduce((n,b)=>n+shelfSpineWidth(b,metrics)+gap,-gap);
    if(!lane||width>lane.end-lane.start+epsilon)return invalid(width);
    const residents=(state.bookRows.get(layerId)||[]).filter(p=>!selected.has(p.id)&&!ordinary.some(d=>d.id===p.id)).sort((a,b)=>a.start-b.start);
    const right=residents.find(p=>x<(p.start+p.end)/2);
    const neighbor=right||residents.at(-1);
    ordered=orderSpinesForMove(layers,books,ids,layerId,neighbor?{targetId:neighbor.id,before:!!right}:{});
    marker.x=clamp(right?right.start-gap/2:neighbor?neighbor.end+gap/2:x,lane.start,lane.end);
    placements.set(key(moving[0]),{kind:'slot',layerId,x:lane.start});
  }
  const items=scene.items.map(d=>objects.get(d.id));
  for(const d of [...ordinary,...fromTray]){
    if(!dragged&&selected.has(d.id))continue;
    const item=objects.get(d.id);
    if(affected.has(groupKeyOf(plannedLayers.find(l=>l.id===item.layerId))))
      placements.set(d.id,{kind:'decoration',layerId:item.layerId,x:item.x});
  }
  const positions=new Map(),reservations=sceneReservations(plannedLayers,items);
  for(const gid of affected){
    const rows=plannedLayers.filter(l=>groupKeyOf(l)===gid);
    if(!rows.length)continue;
    const list=ordered.filter(b=>(selected.has(key(b))?group:groupKeyOf(b))===gid&&(!b.organizerOrder||selected.has(key(b))))
      .map(b=>({...b,placement:placements.get(key(b))}));
    const plan=planGroupFlow(rows,list,metrics,reservations);
    for(let i=0;i<plan.extraLayers;i++)ensureRow(gid,rows.length+i);
    const finalRows=plannedLayers.filter(l=>groupKeyOf(l)===gid);
    for(const b of list){
      const id=key(b),start=plan.positions.get(id);
      positions.set(id,{id,layerId:finalRows[plan.layerIndex.get(id)].id,start,end:start+shelfSpineWidth(b,metrics)});
    }
  }
  if(!dragged){
    for(const b of moving){
      const p=positions.get(key(b)),last=guides.at(-1);
      if(b.decoration)placements.set(key(b),{layerId:p.layerId,x:p.start,kind:'decoration'});
      if(last?.layerId===p.layerId&&Math.abs(last.end+gap-p.start)<epsilon)last.end=p.end;
      else guides.push({layerId:p.layerId,start:p.start,end:p.end});
    }
  }
  return {valid:true,group,frame,affected,positions,ordered,placements,items,extra,layers:plannedLayers,item:dragged&&objects.get(dragged.id),guides,marker};
}

export function shelfDropSignature(plan){
  return JSON.stringify([plan.guides,plan.marker,[...plan.positions],plan.items.map(d=>[d.id,d.layerId,d.x]),plan.group]);
}
