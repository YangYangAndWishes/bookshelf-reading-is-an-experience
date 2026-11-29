import {planShelfDrop,planShelfRows} from './shelf-drop.mjs';
import {sceneItemParts} from './scene-model.mjs';
import {shelfPresentation} from './shelf-drop-flow.mjs';

const epsilon=1e-7;
const frameWidth=item=>item.display?.frame.width??item.width;

function snapStops(state,item,layerId){
  const stops=new Map(),width=frameWidth(item),{gap,shelfWidth}=state.metrics;
  const layout=planShelfRows(state.layers),rows=layout.coveredRows({...item,layerId});
  const core=new Set(sceneItemParts(item).flatMap((part,i)=>part?[rows[i].id]:[]));
  if(!core.size)return stops;
  function edge(id,row,start,end,book){
    for(const [left,side] of [[start-gap-width,'start'],[end+gap,'end']]){
      if(left<0||left+width>shelfWidth)continue;
      const targets=stops.get(left)??[];
      targets.push({id,layerId:row,side,book});stops.set(left,targets);
    }
  }
  const ordinaryIds=new Set(state.ordinary.map(d=>d.id));
  for(const row of core){
    for(const {id} of state.bookRows.get(row)??[]){
      if(ordinaryIds.has(id))continue;
      const p=state.visual.books.get(id);
      edge(id,row,p.start,p.end,true);
    }
  }
  for(const target of [...state.scene.items,...state.ordinary]){
    if(target.id===item.id)continue;
    const first=layout.plannedLayers.findIndex(row=>row.id===target.layerId);
    sceneItemParts(target).forEach((part,i)=>{
      const row=layout.plannedLayers[first+i]?.id;
      if(part&&core.has(row))edge(target.id,row,target.x,target.x+frameWidth(target),false);
    });
  }
  return stops;
}

// Only the drag preview calls this. Editor and host still validate the same
// final left coordinate with the regular drop planner.
export function planDecorationDrag(state,request,grab,zoom){
  const id=request.itemId??request.ids?.[0],layerId=request.layerId;
  if(grab.snap?.state!==state||grab.snap.layerId!==layerId){
    const item=state.scene.items.find(d=>d.id===id)??state.ordinary.find(d=>d.id===id);
    grab.snap={state,layerId,stops:item?snapStops(state,item,layerId):new Map(),held:null};
  }
  const snap=grab.snap,free=request.x-(request.offset??0),direction=grab.direction;
  if(snap.held&&Math.abs(free-snap.held.plan.frame.start)*zoom<=10+epsilon)return snap.held;
  snap.held=null;
  const near=[...snap.stops.keys()].filter(left=>
    direction&&(left-free)*direction>=-epsilon&&Math.abs(left-free)*zoom<=6+epsilon);
  near.sort((a,b)=>(a-b)*direction);
  for(const left of near){
    const placement={...request,x:left,offset:0};
    const plan=planShelfDrop(state,placement);
    if(!plan?.valid||Math.abs(plan.frame.start-left)>epsilon)continue;
    const ordinary=state.ordinary.map(item=>{
      const p=plan.positions.get(item.id);
      return p?{...item,x:p.start,layerId:p.layerId}:item;
    });
    const visual=shelfPresentation(plan.layers,plan.positions,plan.items,state.metrics,ordinary);
    const aligned=[];
    const targets=near.filter(x=>Math.abs(x-left)<epsilon).flatMap(x=>snap.stops.get(x));
    for(const target of targets){
      const x=target.side==='start'?left+plan.frame.width+state.metrics.gap:left-state.metrics.gap;
      if(target.book){
        const p=visual.books.get(target.id);
        if(p?.layerId!==target.layerId||Math.abs(p[target.side]-x)>epsilon)continue;
      }else{
        const other=plan.items.find(d=>d.id===target.id)??ordinary.find(d=>d.id===target.id);
        const layer=plan.layers.findIndex(r=>r.id===target.layerId)-plan.layers.findIndex(r=>r.id===other.layerId);
        const edge=other.x+(target.side==='end'?frameWidth(other):0);
        if(!sceneItemParts(other)[layer]||Math.abs(edge-x)>epsilon)continue;
      }
      aligned.push({...target,x});
    }
    if(aligned.length){
      snap.held={request:placement,plan,aligned,visualPositions:visual.books};
      return snap.held;
    }
  }
  return {request,plan:planShelfDrop(state,request)};
}
