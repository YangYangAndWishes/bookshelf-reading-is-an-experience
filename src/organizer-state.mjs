export const UNFINISHED_SHELF_NAME='未完成整理';
export const isOrganizing=book=>Number.isSafeInteger(book?.organizerOrder)&&book.organizerOrder>0;
export const organizingSpines=spines=>spines.filter(isOrganizing).sort((a,b)=>a.organizerOrder-b.organizerOrder);

// Held books remain in the library, but do not consume real shelf space.
// Persist the marker so a closed/crashed renderer cannot lose the tray contents.
export function createOrganizerStore({read,writeSpines,createLayer,reflow,persist,groupOf}) {
  let tail=Promise.resolve();
  const positionKeys=['group','layer','flowRegion','flowX','placement','organizerOrder'];
  function run(action) {
    const task=tail.then(async()=>{
      const original=read().spines.slice(),snapshots=original.map(book=>structuredClone(Object.fromEntries(positionKeys.filter(key=>key in book).map(key=>[key,book[key]]))));
      try{return await action();}
      catch(error){
        // Roll back only sorting fields; unrelated artwork edits or newly imported
        // books may have completed while an asynchronous write was in flight.
        const current=read().spines,currentSet=new Set(current),prior=new Set(original);
        original.forEach((book,i)=>{if(currentSet.has(book)){for(const key of positionKeys)delete book[key];Object.assign(book,snapshots[i]);}});
        writeSpines([...original.filter(book=>currentSet.has(book)),...current.filter(book=>!prior.has(book))]);
        throw error;
      }
    });
    tail=task.catch(()=>{});return task;
  }
  async function stageNow(ids) {
      const {spines}=read(),known=new Map(spines.map(book=>[book.path||book.id,book]));
      if(!Array.isArray(ids)||!ids.length||ids.some(id=>!known.has(id)))throw Error('书脊已变化，请重新拖动');
      let order=Math.max(0,...organizingSpines(spines).map(book=>book.organizerOrder));
      for(const id of new Set(ids)) {
        const book=known.get(id);if(isOrganizing(book))continue;
        book.organizerOrder=++order;delete book.layer;delete book.flowRegion;delete book.flowX;delete book.placement;
      }
      await reflow();await persist();
  }
  function stage(ids) {return run(()=>stageNow(ids));}
  function begin() {
    return run(async()=>{
      const {spines,layers}=read();
      const groups=new Set(layers.filter(layer=>layer.name===UNFINISHED_SHELF_NAME).map(groupOf));
      const positions=new Map(layers.map((layer,index)=>[layer.id,index]));
      const existing=spines.filter(book=>!isOrganizing(book)&&groups.has(groupOf(book)))
        .sort((a,b)=>(positions.get(a.layer)??Infinity)-(positions.get(b.layer)??Infinity));
      if(existing.length)await stageNow(existing.map(book=>book.path||book.id));
    });
  }
  function finish() {
    return run(async()=>{
      const {spines,layers}=read(),pending=organizingSpines(spines);if(!pending.length)return;
      // Reuse the first matching group in shelf order, including an empty one.
      const target=layers.find(layer=>layer.name===UNFINISHED_SHELF_NAME)||await createLayer(UNFINISHED_SHELF_NAME);
      const group=groupOf(target),held=new Set(pending);
      for(const book of pending){book.group=group;delete book.organizerOrder;}
      // Append in tray order. Existing books in the target group retain their order.
      writeSpines([...spines.filter(book=>!held.has(book)),...pending]);
      await reflow();await persist();
    });
  }
  return {begin,stage,finish,run,get tail(){return tail;}};
}
