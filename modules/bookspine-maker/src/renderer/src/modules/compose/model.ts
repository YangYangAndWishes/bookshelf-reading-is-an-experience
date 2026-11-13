/** 书脊文档的数据模型 */

export type ShapeKind = 'rect' | 'ellipse' | 'triangle'
export type LayerKind = ShapeKind | 'text' | 'image'

export interface LayerBase {
  id: string
  name: string
  /** 未旋转时包围盒的中心 */
  x: number
  y: number
  w: number
  h: number
  /** 绕自身中心旋转，单位度 */
  rotation: number
  /** 0~1 */
  opacity: number
  visible: boolean
  locked: boolean
}

export interface ShapeLayer extends LayerBase {
  kind: ShapeKind
  fill: string
  stroke: string
  strokeWidth: number
  /** 仅矩形使用：圆角半径 */
  radius: number
}

export interface TextLayer extends LayerBase {
  kind: 'text'
  text: string
  fontFamily: string
  fontSize: number
  fontWeight: number
  color: string
  align: 'left' | 'center' | 'right'
  /** 行高倍数 */
  lineHeight: number
  letterSpacing: number
  /** 竖排（书脊上常见） */
  vertical: boolean
  stroke: string
  strokeWidth: number
}

export interface ImageLayer extends LayerBase {
  kind: 'image'
  /** dataURL */
  src: string
  fit: 'contain' | 'cover' | 'stretch'
  radius: number
  /** 圆角之外的裁剪 */
  clip: boolean
}

export type Layer = ShapeLayer | TextLayer | ImageLayer

export interface Background {
  kind: 'solid' | 'linear'
  color: string
  from: string
  to: string
  /** 渐变角度，单位度，0 表示从上到下 */
  angle: number
}

export interface SpineDoc {
  width: number
  height: number
  background: Background
  layers: Layer[]
}

/* ------------------------------------------------------------------ *
 * 工厂
 * ------------------------------------------------------------------ */

let seq = 1
export function uid(prefix = 'l'): string {
  return `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`
}

export const FONT_STACKS = [
  { label: '微软雅黑', value: '"Microsoft YaHei", "PingFang SC", sans-serif' },
  { label: '宋体', value: '"SimSun", "Songti SC", serif' },
  { label: '黑体', value: '"SimHei", "Heiti SC", sans-serif' },
  { label: '楷体', value: '"KaiTi", "Kaiti SC", serif' },
  { label: '仿宋', value: '"FangSong", "Fangsong SC", serif' },
  { label: '思源宋体', value: '"Source Han Serif SC", "Noto Serif SC", serif' },
  { label: 'Segoe UI', value: '"Segoe UI", system-ui, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Impact', value: 'Impact, "Arial Black", sans-serif' },
  { label: '等宽', value: '"Cascadia Mono", Consolas, monospace' }
]

export function emptyDoc(width = 320, height = 1200): SpineDoc {
  return {
    width,
    height,
    // 默认给一块「布面精装」的深莫兰迪红棕，配烫金分隔线最像真书脊
    background: { kind: 'solid', color: '#6b5152', from: '#a27e7e', to: '#6b5152', angle: 90 },
    layers: []
  }
}

export function createShape(kind: ShapeKind, doc: SpineDoc): ShapeLayer {
  const w = Math.round(doc.width * 0.6)
  const h = Math.round(doc.height * 0.14)
  const palette: Record<ShapeKind, string> = {
    rect: '#d8caaf',
    ellipse: '#8696a7',
    triangle: '#965454'
  }
  const names: Record<ShapeKind, string> = { rect: '矩形', ellipse: '圆形', triangle: '三角形' }
  return {
    id: uid('s'),
    kind,
    name: names[kind],
    x: doc.width / 2,
    y: doc.height / 2,
    w,
    h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: palette[kind],
    stroke: '#fffff4',
    strokeWidth: 0,
    radius: kind === 'rect' ? 6 : 0
  }
}

export function createText(doc: SpineDoc): TextLayer {
  return {
    id: uid('t'),
    kind: 'text',
    name: '文字',
    x: doc.width / 2,
    y: doc.height / 2,
    w: Math.round(doc.width * 0.7),
    h: Math.round(doc.height * 0.5),
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: '书脊标题',
    fontFamily: FONT_STACKS[0].value,
    fontSize: Math.max(16, Math.round(doc.width * 0.22)),
    fontWeight: 700,
    color: '#f8ebd8',
    align: 'center',
    lineHeight: 1.15,
    letterSpacing: 2,
    vertical: true,
    stroke: '#6b5152',
    strokeWidth: 0
  }
}

export function createImage(
  src: string,
  naturalW: number,
  naturalH: number,
  doc: SpineDoc,
  name = '图片'
): ImageLayer {
  // 按文档高度铺满，宽度按原图比例推导
  const h = doc.height
  const w = naturalH > 0 ? Math.round((naturalW / naturalH) * h) : doc.width
  return {
    id: uid('i'),
    kind: 'image',
    name,
    x: doc.width / 2,
    y: doc.height / 2,
    w: Math.max(1, w),
    h: Math.max(1, h),
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    src,
    fit: 'cover',
    radius: 0,
    clip: true
  }
}

export function cloneLayer(layer: Layer): Layer {
  return { ...layer, id: uid(layer.kind[0]), name: `${layer.name} 副本`, x: layer.x + 12, y: layer.y + 12 }
}

/* ------------------------------------------------------------------ *
 * 几何
 * ------------------------------------------------------------------ */

export function deg2rad(d: number): number {
  return (d * Math.PI) / 180
}

/** 世界坐标 → 图层局部坐标（把旋转撤销掉，得到相对中心的偏移） */
export function worldToLocal(layer: LayerBase, wx: number, wy: number): { x: number; y: number } {
  const dx = wx - layer.x
  const dy = wy - layer.y
  const r = -deg2rad(layer.rotation)
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos }
}

/** 图层局部坐标 → 世界坐标 */
export function localToWorld(layer: LayerBase, lx: number, ly: number): { x: number; y: number } {
  const r = deg2rad(layer.rotation)
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  return { x: layer.x + lx * cos - ly * sin, y: layer.y + lx * sin + ly * cos }
}

/** 命中测试：点是否落在图层包围盒内（考虑旋转） */
export function hitLayer(layer: LayerBase, wx: number, wy: number, pad = 0): boolean {
  const l = worldToLocal(layer, wx, wy)
  return Math.abs(l.x) <= layer.w / 2 + pad && Math.abs(l.y) <= layer.h / 2 + pad
}

/** 轴对齐包围盒（用于导出裁剪与概览） */
export function aabb(layer: LayerBase): { left: number; top: number; right: number; bottom: number } {
  const corners = [
    localToWorld(layer, -layer.w / 2, -layer.h / 2),
    localToWorld(layer, layer.w / 2, -layer.h / 2),
    localToWorld(layer, layer.w / 2, layer.h / 2),
    localToWorld(layer, -layer.w / 2, layer.h / 2)
  ]
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys)
  }
}

/* ------------------------------------------------------------------ *
 * 序列化（另存 / 打开工程）
 * ------------------------------------------------------------------ */

export function serializeDoc(doc: SpineDoc): string {
  return JSON.stringify({ format: 'bookspine-doc', version: 1, doc }, null, 2)
}

export { deserializeDoc } from "./project-document.mjs"
