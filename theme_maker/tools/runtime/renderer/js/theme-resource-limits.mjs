import {shelfView, SHELF_CANVAS_WIDTH} from './shelf-view.mjs';

// Physical pixels at UHD, default two rows, 100% shelf scale, no safe insets.
// Independent of the importing computer's screen and devicePixelRatio.
const viewport = {width:3840, height:2160};
const {scale, referenceHeight} = shelfView(viewport, {});
const px = value => Math.ceil(value * scale);
export const THEME_RESOURCE_POLICY = Object.freeze({
  version:2,
  reference:{...viewport, visibleRows:2, widthScale:1, scale},
  images:{
    spines:[px(1000), px(Math.round(419 * .95))],
    decorations:[px(1408), px(425)],
    crossLayer:[px(1408), px(referenceHeight)],
    shelf:[px(SHELF_CANVAS_WIDTH), px(22)],
    background:[viewport.width, viewport.height],
    foreground:[viewport.width, viewport.height],
    // Plaque width follows its text/font, so budget the full shelf width.
    plaque:[px(SHELF_CANVAS_WIDTH), px(17)],
  },
  maxImageBytes:64 * 1024 * 1024,
  maxSourcePixels:40_000_000,
  maxImageDataURLLength:4 * Math.ceil(64 * 1024 * 1024 / 3) + 128,
  animation:{maxFrames:240, maxPixels:256_000_000, maxDuration:60_000, minFrameDuration:20, maxFrameDuration:10_000},
  archive:{maxBytes:256 * 1024 * 1024, maxExpandedBytes:512 * 1024 * 1024, maxAssetBytes:511 * 1024 * 1024, maxEntries:4096, maxConfigBytes:1024 * 1024},
});

export function themeImageCategory(category, resource = {}) {
  if (category === 'crossLayer' && Number(resource.span) === 1) return 'decorations';
  return category === 'decorations' && Number(resource.span) >= 2 ? 'crossLayer' : category;
}

export function themeImageLimits(category) {
  // Animation frames retain their owner's spatial budget; no square fallback.
  return THEME_RESOURCE_POLICY.images[String(category).replace(/Animation$/, '')] || THEME_RESOURCE_POLICY.images.decorations;
}

export function themeImageSize(width, height, category) {
  const [maxWidth, maxHeight] = themeImageLimits(category);
  const factor = Math.min(1, maxWidth / width, maxHeight / height);
  return {width:Math.max(1, Math.round(width * factor)), height:Math.max(1, Math.round(height * factor))};
}

export function assertThemeImageInput(bytes, width, height) {
  if (!Number.isFinite(bytes) || bytes > THEME_RESOURCE_POLICY.maxImageBytes) throw new Error('图片不能超过 64 MiB');
  if (width !== undefined && (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > THEME_RESOURCE_POLICY.maxSourcePixels)) throw new Error('图片尺寸无效或超过 4000 万像素');
}

export function assertThemeAnimation(pixels, duration, count) {
  const limit = THEME_RESOURCE_POLICY.animation;
  if (count > limit.maxFrames) throw new Error('GIF 最多 240 帧，请先缩短动画');
  if (duration > limit.maxDuration) throw new Error('GIF 单次播放不能超过 60 秒');
  if (pixels > limit.maxPixels) throw new Error('动画总像素超过 2.56 亿，请减少帧数或主动缩小画面；不会自动降低清晰度');
}
