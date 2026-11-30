// Shared logical width and page-count conversions for shelf layout and editing previews.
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

// A decoration can have a narrower painted footprint than its editable width.
export function shelfSpineWidth(spine, metrics = SPINE_METRICS) {
  const bounds=spine.decoration&&spine.decorationBounds;
  return bounds?bounds.end-bounds.start:realSpineWidth(spine,metrics);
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

