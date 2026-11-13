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

// 一层书架在 1080p 全屏时的可用真实宽度（= 渲染层 layoutScale 的基准）
export const REAL_SHELF_WIDTH = 1408;

// 书脊真实宽度 = clamp(30 + 0.21 × 页数, 30, 上限/0.6) × 0.6
export const SPINE_METRICS = {
  shelfWidth: REAL_SHELF_WIDTH, // 一层书架的可用真实宽度
  minBase: 30, // 真实宽度下限（换算前）
  perPage: 0.21, // 每页增加的宽度（换算前）
  scale: 0.6, // 宽度 = 换算值的 60%
  maxWidth: 1000, // 真实宽度上限（书脊宽度上限；一层书架真实宽度是 1408）
  gap: 3, // 书脊之间的间距（真实宽度单位）
};

// 取一本书脊/装饰物的页数（用户设定优先，其次文件页数）
export function spinePagesOf(spine) {
  const set = Number(spine && spine.spinePages) > 0 ? Number(spine.spinePages) : 0;
  if (set) return set;
  return Number(spine && spine.pageCount) || 0;
}

// 书脊的「真实宽度」：按页数换算、受上限（1000）约束；
// 唯一允许的压缩是「一根比整层还宽」时压到整层宽度（1000 < 1408，实际上不会触发）。
export function realSpineWidth(spine, metrics = SPINE_METRICS) {
  const pages = spinePagesOf(spine);
  const capBase = metrics.maxWidth / metrics.scale;
  const base = Math.max(
    metrics.minBase,
    Math.min(capBase, metrics.minBase + pages * metrics.perPage),
  );
  const w = Math.round(base * metrics.scale);
  return Math.min(Math.max(w, 1), metrics.shelfWidth);
}

// 由页数反推真实宽度（样式窗的滑块 ←→ 页数换算用）
export function widthFromPages(pages, metrics = SPINE_METRICS) {
  return realSpineWidth({ spinePages: pages }, metrics);
}

// 由真实宽度反推页数
export function pagesFromWidth(width, metrics = SPINE_METRICS) {
  const raw = (Number(width) / metrics.scale - metrics.minBase) / metrics.perPage;
  return Math.max(0, Math.min(99999, Math.round(raw)));
}

// 一层书架放了这些书脊占多少真实宽度
export function usedWidth(list, metrics = SPINE_METRICS) {
  let used = 0;
  for (const s of list) {
    used += realSpineWidth(s, metrics) + (used > 0 ? metrics.gap : 0);
  }
  return used;
}

// 架组归属：层上显式存的 group；没有则退化为「自己就是一组」
export function groupKeyOf(layer) {
  return (layer && layer.group) || (layer && layer.id) || null;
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
  if (reservations.size) return planReservedFlow(layers, spines, metrics, reservations);
  const layerIndex = new Map();
  const layerUse = [];
  if (!layers.length) {
    spines.forEach((s) => layerIndex.set(s.path || s.id, 0));
    return { layerIndex, extraLayers: spines.length ? 1 : 0, layerUse };
  }
  let index = 0;
  let used = 0;
  let extraLayers = 0;
  for (const s of spines) {
    const w = realSpineWidth(s, metrics);
    const add = used > 0 ? metrics.gap + w : w;
    if (used > 0 && used + add > metrics.shelfWidth) {
      index += 1;
      used = 0;
      if (index >= layers.length + extraLayers) extraLayers += 1;
    }
    layerIndex.set(s.path || s.id, index);
    layerUse[index] = (layerUse[index] || 0) + (used > 0 ? metrics.gap + w : w);
    used = layerUse[index];
  }
  return { layerIndex, extraLayers, layerUse };
}

import { freeShelfIntervals } from '../renderer/js/scene-model.mjs';

function planReservedFlow(layers, spines, metrics, reservations) {
  const layerIndex = new Map(), regions = new Map(), layerUse = [];
  let index = 0, lane = 0, used = 0;
  const intervals = () => freeShelfIntervals(reservations.get(layers[index]?.id), metrics.shelfWidth, metrics.gap);
  let available = intervals();
  for (const spine of spines) {
    const width = realSpineWidth(spine, metrics);
    while (!available[lane] || used + (used ? metrics.gap : 0) + width > available[lane].end - available[lane].start) {
      lane++; used = 0;
      if (lane >= available.length) { index++; lane = 0; available = intervals(); }
    }
    const key = spine.path || spine.id;
    layerIndex.set(key, index);
    regions.set(key, available[lane]);
    const added = (used ? metrics.gap : 0) + width;
    used += added;
    layerUse[index] = (layerUse[index] || 0) + added;
  }
  return { layerIndex, regions, layerUse, extraLayers: spines.length ? Math.max(0, index + 1 - layers.length) : 0 };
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
