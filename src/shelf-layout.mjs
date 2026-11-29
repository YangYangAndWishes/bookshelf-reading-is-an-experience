// ---------------------------------------------------------------------------
// 书架布局：真实宽度度量 + 架组流动（纯函数，方便单测，不依赖 Electron）
//
// 概念
//   书架（layer）：实际渲染出来的一层，带自己的标牌与样式。
//   架组（group）：一组书架，内部书脊按用户顺序依次填入；一层放满就填下一层，
//                  组内最后一层也放不下时，在组内最下方新建一层。架组本身不渲染。
//   书脊属于「架组」，具体落到哪一层由本文件的流动算法决定（不是用户数据）。
//
// 真实宽度（关键）
//   以 1080p 全屏（1920×1080）为基准：那时一层书架的可用宽度 = REAL_SHELF_WIDTH，
//   与当时的缩放档（正常）一起构成"真实宽度"。书脊能否放下**完全按真实宽度判断**，
//   与当前窗口大小、当前缩放档无关（窗口变化时书架与书脊同比缩放，视觉上仍是一体的）。
// ---------------------------------------------------------------------------

import { shelfSpineWidth, SPINE_METRICS } from '../renderer/js/spine-metrics.mjs';

export { REAL_SHELF_WIDTH, SPINE_METRICS, spinePagesOf, realSpineWidth, widthFromPages, pagesFromWidth }
  from '../renderer/js/spine-metrics.mjs';

// 一层书架放了这些书脊占多少真实宽度
export function usedWidth(list, metrics = SPINE_METRICS) {
  let used = 0;
  for (const [index,s] of list.entries()) {
    used += shelfSpineWidth(s, metrics) + (index ? metrics.gap : 0);
  }
  return used;
}

// 架组归属：层上显式存的 group；没有则退化为「自己就是一组」
export function groupKeyOf(layer) {
  return (layer && layer.group) || (layer && layer.id) || null;
}

// Untagged intervals from layout callers are physical obstacles for every group.
export function decorationReservationsOverlap(a,b,gap=SPINE_METRICS.gap) {
  if(a.group!==undefined&&b.group!==undefined&&a.group!==b.group)return false;
  return a.start < b.end+gap-1e-7 && b.start < a.end+gap-1e-7;
}

export function freeShelfIntervals(regions = [], width = SPINE_METRICS.shelfWidth, gap = SPINE_METRICS.gap) {
  let start = 0;
  const result = [];
  for (const region of regions) {
    const end = Math.max(0, region.start - gap);
    if (end > start) result.push({ start, end });
    start = Math.max(start, Math.min(width, region.end + gap));
  }
  if (start < width) result.push({ start, end: width });
  return result;
}

// ---------------------------------------------------------------------------
// 迁移：老数据没有架组，按「标牌名相同」归为一组（与旧版「点击放大显示同标牌层」一致）
// 返回 { layerGroups: Map<layerId, groupId>, spineGroups: Map<spineId, groupId> }
// ---------------------------------------------------------------------------
export function migrateGroups(layers, spines) {
  const byName = new Map(); // 标牌名 -> groupId
  const layerGroups = new Map();
  const spineGroups = new Map();
  for (const l of layers) {
    const name = String((l && l.name) || '书架').trim() || '书架';
    if (!byName.has(name)) byName.set(name, `group-${l.id}`);
    layerGroups.set(l.id, l.group || byName.get(name));
  }
  for (const s of spines) {
    if (!s) continue;
    const key = s.path || s.id;
    const own = s.group || layerGroups.get(s.layer);
    spineGroups.set(key, own || (layers[0] ? layerGroups.get(layers[0].id) : null));
  }
  return { layerGroups, spineGroups };
}

// ---------------------------------------------------------------------------
// 架组流动：把组内书脊按当前顺序依次填入组内各层（真实宽度判断）。
//   layers / spines 都是「本组内、按渲染顺序」的数组。
// 返回 { layerIndex: Map<spineId, number>, extraLayers: number, layerUse: number[] }
//   layerIndex  = 每根书脊落在组内第几层（0 起；≥ layers.length 的层需要新建）
//   extraLayers = 需要在组内最下方补建几层
//   layerUse    = 每层用掉的真实宽度（便于自检与展示）
// ---------------------------------------------------------------------------
export function planGroupFlow(layers, spines, metrics = SPINE_METRICS, reservations = new Map()) {
  const layerIndex=new Map(), positions=new Map(), regions=new Map(), layerUse=[];
  const indices=new Map(layers.map((layer,index)=>[layer.id,index]));
  const occupied=new Map(reservations);
  const anchored=new Set();
  for(const book of spines) {
    const place=book.placement, index=indices.get(place?.layerId);
    if(!book.decoration||index===undefined||!Number.isFinite(place.x))continue;
    const width=shelfSpineWidth(book,metrics), id=book.path||book.id;
    const start=Math.max(0,Math.min(metrics.shelfWidth-width,place.x));
    const obstacles=occupied.get(place.layerId)||[];
    const anchor={id,start,end:start+width,group:groupKeyOf(layers[index])};
    if(obstacles.some(other=>decorationReservationsOverlap(anchor,other,metrics.gap)))continue;
    occupied.set(place.layerId,[...obstacles,anchor].sort((a,b)=>a.start-b.start));
    positions.set(id,start);layerIndex.set(id,index);anchored.add(id);
    layerUse[index]=(layerUse[index]||0)+width;
  }
  let row=0,lane=0,cursor=0;
  const intervals=index=>freeShelfIntervals(occupied.get(layers[index]?.id),metrics.shelfWidth,metrics.gap);
  let available=intervals(0);
  for(const book of spines) {
    const id=book.path||book.id;
    if(anchored.has(id))continue;
    const width=shelfSpineWidth(book,metrics),place=book.placement;
    if(width>metrics.shelfWidth+1e-7)throw Error('书脊超过书层净宽');
    if(place?.kind==='slot'&&indices.has(place.layerId)) {
      const target=indices.get(place.layerId);
      if(target>row){row=target;available=intervals(row);lane=0;cursor=0;}
      if(target===row){
        const next=available.findIndex(slot=>slot.end>=place.x-1e-7);
        if(next>lane){lane=next;cursor=0;}
      }
      anchored.add(id);
    }
    while(!available[lane]||Math.max(cursor,available[lane].start)+width>available[lane].end+1e-7){
      lane++;cursor=0;
      if(lane>=available.length){row++;lane=0;available=intervals(row);}
    }
    const start=Math.max(cursor,available[lane].start);
    layerUse[row]=(layerUse[row]||0)+width+(cursor?metrics.gap:0);
    cursor=start+width+metrics.gap;
    positions.set(id,start);layerIndex.set(id,row);regions.set(id,available[lane]);
  }
  return {layerIndex,positions,regions,anchored,layerUse,extraLayers:Math.max(0,layerUse.length-layers.length)};
}

// Insert at the requested row, not at the end of the entire shelf group.
// Pure ordering: the caller changes group membership and then computes all regions once.
export function orderSpinesForMove(layers, spines, ids, layerId, placement = {}) {
  const targetLayer = layers.find(layer => layer.id === layerId);
  if (!targetLayer) throw new Error('目标书层已不存在，请重新拖动');
  const selected = new Set(ids), key = spine => spine.path || spine.id;
  const moving = spines.filter(spine => selected.has(key(spine)));
  if (!moving.length) return spines.slice();
  const rest = spines.filter(spine => !selected.has(key(spine)));
  let at = -1;
  if (placement.targetId) {
    at = rest.findIndex(spine => key(spine) === placement.targetId);
    if (at < 0) throw new Error('目标书脊已改变，请重新拖动');
    if (!placement.before) at++;
  } else {
    const row = rest.filter(spine => spine.layer === layerId);
    if (row.length) at = rest.indexOf(row.at(-1)) + 1;
    else {
      const targetIndex = layers.indexOf(targetLayer), group = groupKeyOf(targetLayer);
      at = rest.findIndex(spine => spine.group === group && layers.findIndex(layer => layer.id === spine.layer) > targetIndex);
      if (at < 0) {
        const previous = rest.filter(spine => spine.group === group);
        if (previous.length) at = rest.indexOf(previous.at(-1)) + 1;
      }
    }
  }
  if (at < 0) at = rest.length;
  rest.splice(at, 0, ...moving);
  return rest;
}
