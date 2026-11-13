import {basename,dirname} from 'node:path';
import {isUnder} from './library-files.mjs';
import {createHash} from 'node:crypto';
import {isOrganizing} from './organizer-state.mjs';

export function libraryLists(snapshot,ignored={},unsubscribed=[]) {
  const layers=new Map(snapshot.layers.map((layer,index)=>[layer.id,{number:index+1,name:layer.name||'书架'}]));
  const books=snapshot.books.filter(book=>!book.decoration&&book.path).map(book=>({id:book.id,path:book.path,fileName:basename(book.path),folder:dirname(book.path),subscriptions:snapshot.folders.filter(folder=>isUnder(folder,book.path)),layer:isOrganizing(book)?{number:0,name:'整理栏'}:layers.get(book.layer)||{number:0,name:'未分配'}}));
  const blocked=[...new Set(Object.values(ignored).flatMap(paths=>Array.isArray(paths)?paths:[]))];
  const result={books,folders:[...snapshot.folders],subscribed:Object.fromEntries(snapshot.folders.map(path=>[path,!unsubscribed.includes(path)])),blacklist:blocked.map(path=>({path,fileName:basename(path),folder:dirname(path)}))};
  result.revision=createHash('sha256').update(JSON.stringify(result)).digest('hex');return result;
}

// Validate the whole submitted selection before any existing remove operation
// changes data. An unchecked folder keeps the existing take-off-folder behavior.
export function listChanges(payload,current) {
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('文件列表设置无效');
  const allowed={books:new Map(current.books.map(book=>[book.id,book.path])),folders:new Map(current.folders.map(path=>[path,path])),blacklist:new Map(current.blacklist.map(book=>[book.path,book.path]))};
  const selected={};
  for(const key of Object.keys(allowed)) {
    const list=payload[key];
    if(!Array.isArray(list)||list.length>allowed[key].size||list.some(value=>typeof value!=='string'||!allowed[key].has(value))||new Set(list).size!==list.length)throw new Error('文件列表已变化，请关闭后重新打开再应用');
    selected[key]=list.map(value=>allowed[key].get(value));
  }
  const subscriptions=payload.subscriptions||[];
  if(!Array.isArray(subscriptions)||subscriptions.length>current.folders.length||new Set(subscriptions.map(item=>item?.folder)).size!==subscriptions.length||subscriptions.some(item=>!item||!allowed.folders.has(item.folder)||typeof item.subscribed!=='boolean'))throw new Error('订阅设置无效');
  return {files:selected.books,folders:selected.folders,unblock:selected.blacklist,subscriptions:subscriptions.map(({folder,subscribed})=>({folder,subscribed}))};
}
