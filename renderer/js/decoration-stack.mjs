import {shelfSpineWidth} from './spine-metrics.mjs';

// Logical frame edges are independent of artwork opacity and of core reservations.
export function decorationStack(layers,books,items){
  const rows=new Map(layers.map((row,i)=>[row.id,i]));
  const stack=[];
  function add(item,layerId,x,width,span){
    const first=rows.get(layerId);
    if(first!==undefined)stack.push({item,first,last:first+span-1,left:x,right:x+width});
  }
  for(const book of books){
    if(book.decoration&&!book.organizerOrder)add(book,book.layer,book.flowX,shelfSpineWidth(book),1);
  }
  for(const item of items)add(item,item.layerId,item.x,item.display?.frame.width??item.width,item.span);
  const order=entry=>entry.item.paintOrder??entry.item.stackOrder??0;
  return stack.sort((a,b)=>order(a)-order(b));
}

export function adjacentDecoration(stack,id,direction){
  if(direction!==1&&direction!==-1)return;
  const index=stack.findIndex(entry=>entry.item.id===id),source=stack[index];
  if(!source)return;
  for(let i=index+direction;i>=0&&i<stack.length;i+=direction){
    const entry=stack[i];
    if(source.first<=entry.last&&entry.first<=source.last&&source.left<entry.right&&entry.left<source.right)return entry.item.id;
  }
}
