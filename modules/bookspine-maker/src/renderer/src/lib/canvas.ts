import type { RawImage } from '@shared/imageOps'
import { resizeBox } from '@shared/imageOps'

/* ------------------------------------------------------------------ *
 * 图片 ↔ 像素数据 的转换助手
 * ------------------------------------------------------------------ */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = src
  })
}

/** 把 HTMLImageElement 画到离屏 canvas 上再取回像素 */
export function imageToRaw(img: HTMLImageElement | HTMLCanvasElement | ImageBitmap): RawImage {
  const w = 'naturalWidth' in img ? img.naturalWidth : img.width
  const h = 'naturalHeight' in img ? img.naturalHeight : img.height
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('无法创建 2D 上下文')
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, w, h)
  return { data: data.data, width: w, height: h }
}

export function rawToImageData(raw: RawImage): ImageData {
  return new ImageData(new Uint8ClampedArray(raw.data), raw.width, raw.height)
}

/** 把像素数据放进（或新建）一个 canvas */
export function rawToCanvas(raw: RawImage, target?: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = target ?? document.createElement('canvas')
  canvas.width = raw.width
  canvas.height = raw.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 2D 上下文')
  ctx.putImageData(rawToImageData(raw), 0, 0)
  return canvas
}

export function rawToDataURL(raw: RawImage, format: 'png' | 'jpeg', quality = 0.92): string {
  const canvas = rawToCanvas(raw)
  return canvas.toDataURL(format === 'jpeg' ? 'image/jpeg' : 'image/png', quality)
}

/**
 * 把像素数据按最长边限制缩小，作为交互预览用。
 * 缩小时用盒式平均，避免摩尔纹。
 */
export function makePreview(raw: RawImage, maxSide: number): RawImage {
  const longest = Math.max(raw.width, raw.height)
  if (longest <= maxSide) return raw
  const k = maxSide / longest
  return resizeBox(raw, Math.max(1, Math.round(raw.width * k)), Math.max(1, Math.round(raw.height * k)))
}

/* ------------------------------------------------------------------ *
 * 视图变换：适应窗口 / 缩放 / 平移
 * ------------------------------------------------------------------ */

export interface ViewTransform {
  scale: number
  tx: number
  ty: number
}

export function fitTransform(
  contentW: number,
  contentH: number,
  viewW: number,
  viewH: number,
  padding = 24
): ViewTransform {
  if (contentW <= 0 || contentH <= 0 || viewW <= 0 || viewH <= 0) {
    return { scale: 1, tx: 0, ty: 0 }
  }
  const scale = Math.min((viewW - padding * 2) / contentW, (viewH - padding * 2) / contentH)
  const s = Math.max(0.01, scale)
  return {
    scale: s,
    tx: (viewW - contentW * s) / 2,
    ty: (viewH - contentH * s) / 2
  }
}

export function viewToImage(v: ViewTransform, x: number, y: number): { x: number; y: number } {
  return { x: (x - v.tx) / v.scale, y: (y - v.ty) / v.scale }
}

export function imageToView(v: ViewTransform, x: number, y: number): { x: number; y: number } {
  return { x: x * v.scale + v.tx, y: y * v.scale + v.ty }
}

/** 以某个视图坐标为锚点缩放 */
export function zoomAt(v: ViewTransform, anchorX: number, anchorY: number, factor: number): ViewTransform {
  const next = Math.max(0.05, Math.min(32, v.scale * factor))
  const k = next / v.scale
  return {
    scale: next,
    tx: anchorX - (anchorX - v.tx) * k,
    ty: anchorY - (anchorY - v.ty) * k
  }
}

/* ------------------------------------------------------------------ *
 * 尺寸自适应 canvas（处理 devicePixelRatio）
 * ------------------------------------------------------------------ */

export function sizeCanvasToDisplay(canvas: HTMLCanvasElement): { width: number; height: number } {
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(1, Math.round(rect.width * dpr))
  const h = Math.max(1, Math.round(rect.height * dpr))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  return { width: rect.width, height: rect.height }
}
