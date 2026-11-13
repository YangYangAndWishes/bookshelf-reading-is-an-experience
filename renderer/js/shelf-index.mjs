export function indexBy(items,key){
  const index=new Map();
  for(const item of items){const id=key(item);let group=index.get(id);if(!group)index.set(id,group=[]);group.push(item);}
  return index;
}
const bookIndexes=new WeakMap();
export function booksByLayer(books){
  let index=bookIndexes.get(books);if(!index){index=indexBy(books,book=>book.layer);bookIndexes.set(books,index);}
  return index;
}
