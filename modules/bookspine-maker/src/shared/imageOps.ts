/**
 * 纯像素运算工具：透视反向采样（warp）、降噪、亮度/对比度。
 *
 * 这里刻意不依赖任何 DOM / Canvas API，只操作
 * `{ data, width, height }` 结构，因此同一份代码既能跑在
 * Web Worker（不阻塞界面），也能跑在主线程做实时预览。
 */

export interface RawImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface AdjustParams {
  /** 亮度，-100 ~ 100 */
  brightness: number
  /** 对比度，-100 ~ 100 */
  contrast: number
  /** 降噪强度，0 ~ 100 */
  denoise: number
}

export const DEFAULT_ADJUST: AdjustParams = { brightness: 0, contrast: 0, denoise: 0 }

import { buildRectToQuad, type Quad } from './homography'

/* ------------------------------------------------------------------ *
 * 亮度 / 对比度：用 256 项查找表，一次遍历即可完成
 * ------------------------------------------------------------------ */

/** 生成亮度/对比度合并后的 256 级查找表 */
export function buildToneLUT(brightness: number, contrast: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256)

  // 亮度：滑块 -100~100 线性映射为 -255~255 的偏移
  const offset = (brightness / 100) * 255

  // 对比度：经典公式，滑块 -100~100 映射为 -128~128
  const cc = (contrast / 100) * 128
  const factor = (259 * (cc + 255)) / (255 * (259 - cc))

  for (let i = 0; i < 256; i++) {
    const v = factor * (i + offset - 128) + 128
    lut[i] = v < 0 ? 0 : v > 255 ? 255 : v
  }
  return lut
}

/** 就地应用亮度/对比度 */
export function applyTone(img: RawImage, brightness: number, contrast: number): void {
  if (brightness === 0 && contrast === 0) return
  const lut = buildToneLUT(brightness, contrast)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]]
    d[i + 1] = lut[d[i + 1]]
    d[i + 2] = lut[d[i + 2]]
  }
}

/** 用查找表生成新数据（不修改入参） */
export function applyToneCopy(img: RawImage, brightness: number, contrast: number): RawImage {
  const out: RawImage = {
    data: new Uint8ClampedArray(img.data),
    width: img.width,
    height: img.height
  }
  applyTone(out, brightness, contrast)
  return out
}

/* ------------------------------------------------------------------ *
 * 降噪
 *
 * 三步走，目标是「抹平噪点、留住边缘与文字」：
 *   1. 3×3 中值 —— 先打掉孤立噪点，得到一张可靠的基准图。
 *      这一步很关键：直接拿原图去判断“这里是不是边缘”，
 *      噪声的极端值会被误判成边缘而被原样保留，降噪就会失效。
 *   2. 对基准图做可分离盒式模糊（滑动窗口求和，复杂度与半径无关）。
 *   3. 用「基准图 vs 模糊图」的差异衡量边缘强度：
 *      差异小 → 平坦区（含噪点）→ 大量采纳模糊结果；
 *      差异大 → 真边缘 → 保留中值结果。
 * ------------------------------------------------------------------ */

/** 对 RGB 三通道做 3×3 中值滤波，alpha 原样保留 */
function median3RGB(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src)
  const win = new Float64Array(9)

  for (let y = 0; y < h; y++) {
    const yUp = y > 0 ? y - 1 : 0
    const yDn = y < h - 1 ? y + 1 : h - 1
    for (let x = 0; x < w; x++) {
      const xLf = x > 0 ? x - 1 : 0
      const xRt = x < w - 1 ? x + 1 : w - 1
      const j = (y * w + x) * 4

      // 九个邻居的行偏移，避免内层重复算索引
      const r0 = yUp * w
      const r1 = y * w
      const r2 = yDn * w
      const c0 = xLf * 4
      const c1 = x * 4
      const c2 = xRt * 4
      const idx = [r0 + c0, r0 + c1, r0 + c2, r1 + c0, r1 + c1, r1 + c2, r2 + c0, r2 + c1, r2 + c2]

      for (let c = 0; c < 3; c++) {
        win[0] = src[idx[0] + c]
        win[1] = src[idx[1] + c]
        win[2] = src[idx[2] + c]
        win[3] = src[idx[3] + c]
        win[4] = src[idx[4] + c]
        win[5] = src[idx[5] + c]
        win[6] = src[idx[6] + c]
        win[7] = src[idx[7] + c]
        win[8] = src[idx[8] + c]
        // 9 个元素的插入排序，取中位
        for (let i = 1; i < 9; i++) {
          const v = win[i]
          let k = i - 1
          while (k >= 0 && win[k] > v) {
            win[k + 1] = win[k]
            k--
          }
          win[k + 1] = v
        }
        out[j + c] = win[4]
      }
    }
  }
  return out
}

/**
 * 保边降噪。就地修改 img.data。
 * @param strength 0~100
 */
export function denoise(img: RawImage, strength: number): void {
  if (strength <= 0) return
  const { width: w, height: h, data } = img
  const amount = Math.min(1, strength / 100)

  // 1) 中值基准图
  const med = median3RGB(data, w, h)

  // 2) alpha 预乘后做盒式模糊（预乘可避免透明区域污染模糊结果）
  const radius = Math.max(1, Math.round(amount * 5) + 1)
  const n = w * h
  const pm = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const j = i * 4
    const a = med[j + 3] / 255
    pm[j] = med[j] * a
    pm[j + 1] = med[j + 1] * a
    pm[j + 2] = med[j + 2] * a
    pm[j + 3] = med[j + 3]
  }
  const blurred = boxBlurPremultiplied(pm, w, h, radius)

  // 3) 按边缘强度混合
  const edgeThreshold = 6 + amount * 26

  for (let i = 0; i < n; i++) {
    const j = i * 4
    const ba = blurred[j + 3]
    if (ba <= 0.5) {
      // 全透明区域：直接把中值结果搬过去
      data[j] = med[j]
      data[j + 1] = med[j + 1]
      data[j + 2] = med[j + 2]
      continue
    }
    const inv = 255 / ba
    const br = blurred[j] * inv
    const bg = blurred[j + 1] * inv
    const bb = blurred[j + 2] * inv

    const mr = med[j]
    const mg = med[j + 1]
    const mb = med[j + 2]

    const dr = mr - br < 0 ? br - mr : mr - br
    const dg = mg - bg < 0 ? bg - mg : mg - bg
    const db = mb - bb < 0 ? bb - mb : mb - bb
    let diff = dr > dg ? dr : dg
    if (db > diff) diff = db

    // 差异小 → 平坦区 → 采纳模糊；差异大 → 边缘 → 保留中值
    let wgt = 1 - diff / edgeThreshold
    if (wgt < 0) wgt = 0
    else if (wgt > 1) wgt = 1
    wgt = wgt * wgt * (3 - 2 * wgt)
    wgt *= amount

    data[j] = mr + (br - mr) * wgt
    data[j + 1] = mg + (bg - mg) * wgt
    data[j + 2] = mb + (bb - mb) * wgt
  }
}

/**
 * 对 RGBA 做 alpha 预乘后的可分离盒式模糊。
 * 预乘可以让书脊四边形之外的透明区域不污染模糊结果。
 */
function boxBlurPremultiplied(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const n = w * h
  const tmp = new Float32Array(n * 4)
  const dst = new Float32Array(n * 4)
  const win = radius * 2 + 1

  // 水平方向
  for (let y = 0; y < h; y++) {
    const row = y * w
    const acc = [0, 0, 0, 0]
    // 初始化窗口（左侧越界用边缘像素补齐）
    for (let k = -radius; k <= radius; k++) {
      const x = k < 0 ? 0 : k >= w ? w - 1 : k
      const i = (row + x) * 4
      acc[0] += src[i]
      acc[1] += src[i + 1]
      acc[2] += src[i + 2]
      acc[3] += src[i + 3]
    }
    for (let x = 0; x < w; x++) {
      const o = (row + x) * 4
      tmp[o] = acc[0] / win
      tmp[o + 1] = acc[1] / win
      tmp[o + 2] = acc[2] / win
      tmp[o + 3] = acc[3] / win
      // 滑出 x-radius，滑入 x+radius+1
      const xOut = x - radius < 0 ? 0 : x - radius
      const xIn = x + radius + 1 >= w ? w - 1 : x + radius + 1
      const io = (row + xOut) * 4
      const ii = (row + xIn) * 4
      acc[0] += src[ii] - src[io]
      acc[1] += src[ii + 1] - src[io + 1]
      acc[2] += src[ii + 2] - src[io + 2]
      acc[3] += src[ii + 3] - src[io + 3]
    }
  }

  // 垂直方向
  for (let x = 0; x < w; x++) {
    const acc = [0, 0, 0, 0]
    for (let k = -radius; k <= radius; k++) {
      const y = k < 0 ? 0 : k >= h ? h - 1 : k
      const i = (y * w + x) * 4
      acc[0] += tmp[i]
      acc[1] += tmp[i + 1]
      acc[2] += tmp[i + 2]
      acc[3] += tmp[i + 3]
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 4
      dst[o] = acc[0] / win
      dst[o + 1] = acc[1] / win
      dst[o + 2] = acc[2] / win
      dst[o + 3] = acc[3] / win
      const yOut = y - radius < 0 ? 0 : y - radius
      const yIn = y + radius + 1 >= h ? h - 1 : y + radius + 1
      const io = (yOut * w + x) * 4
      const ii = (yIn * w + x) * 4
      acc[0] += tmp[ii] - tmp[io]
      acc[1] += tmp[ii + 1] - tmp[io + 1]
      acc[2] += tmp[ii + 2] - tmp[io + 2]
      acc[3] += tmp[ii + 3] - tmp[io + 3]
    }
  }

  return dst
}

/* ------------------------------------------------------------------ *
 * 透视反向采样
 * ------------------------------------------------------------------ */

/**
 * 把源图上的四边形 warp 成 outW × outH 的矩形。
 *
 * 采用反向映射：遍历输出像素，用单应矩阵求出它在源图中的位置，
 * 再做双线性采样。这样输出图不会出现空洞。
 *
 * @param ssaa 超采样倍数（1/2/3）。>1 时先在高分辨率下采样再平均，
 *             可显著改善缩小时的锯齿与摩尔纹。
 */
export function warpPerspective(
  src: RawImage,
  quad: Quad,
  outW: number,
  outH: number,
  ssaa = 1
): RawImage {
  const W = Math.max(1, Math.round(outW))
  const H = Math.max(1, Math.round(outH))
  const k = Math.max(1, Math.min(3, Math.round(ssaa)))

  const hiW = W * k
  const hiH = H * k
  const m = buildRectToQuad(quad, hiW, hiH)

  const hi = new Uint8ClampedArray(hiW * hiH * 4)
  const sd = src.data
  const sw = src.width
  const sh = src.height

  for (let y = 0; y < hiH; y++) {
    const vy = y + 0.5
    let rowBase = y * hiW * 4
    for (let x = 0; x < hiW; x++) {
      const vx = x + 0.5
      const den = m.g * vx + m.h * vy + 1
      let o = rowBase
      rowBase += 4
      if (den === 0) {
        hi[o + 3] = 0
        continue
      }
      const iw = 1 / den
      const sx = (m.a * vx + m.b * vy + m.c) * iw
      const sy = (m.d * vx + m.e * vy + m.f) * iw

      if (sx < -0.5 || sy < -0.5 || sx > sw - 0.5 || sy > sh - 0.5) {
        hi[o + 3] = 0 // 落在原图之外 → 透明
        continue
      }

      sampleBilinearInto(sd, sw, sh, sx, sy, hi, o)
    }
  }

  if (k === 1) return { data: hi, width: W, height: H }
  return boxDownsample(hi, hiW, hiH, W, H)
}

/** 双线性采样，结果写入 out[o..o+3] */
export function sampleBilinearInto(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  o: number
): void {
  const fx = x - 0.5
  const fy = y - 0.5
  let x0 = Math.floor(fx)
  let y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0

  let x1 = x0 + 1
  let y1 = y0 + 1
  if (x0 < 0) x0 = 0
  if (y0 < 0) y0 = 0
  if (x1 > w - 1) x1 = w - 1
  if (y1 > h - 1) y1 = h - 1
  if (x0 > w - 1) x0 = w - 1
  if (y0 > h - 1) y0 = h - 1
  if (x1 < 0) x1 = 0
  if (y1 < 0) y1 = 0

  const i00 = (y0 * w + x0) * 4
  const i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4
  const i11 = (y1 * w + x1) * 4

  const w00 = (1 - tx) * (1 - ty)
  const w10 = tx * (1 - ty)
  const w01 = (1 - tx) * ty
  const w11 = tx * ty

  out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11
  out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11
  out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11
  out[o + 3] = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11
}

/** 整数倍盒式降采样，用于超采样抗锯齿 */
export function boxDownsample(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  dw: number,
  dh: number
): RawImage {
  const out = new Uint8ClampedArray(dw * dh * 4)
  const kx = sw / dw
  const ky = sh / dh

  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * ky)
    const y1 = Math.min(sh, Math.max(y0 + 1, Math.floor((y + 1) * ky)))
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * kx)
      const x1 = Math.min(sw, Math.max(x0 + 1, Math.floor((x + 1) * kx)))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let cnt = 0
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * sw + x0) * 4
        for (let xx = x0; xx < x1; xx++) {
          const al = src[i + 3] / 255
          // 按 alpha 预乘，避免透明边缘把颜色拉黑
          r += src[i] * al
          g += src[i + 1] * al
          b += src[i + 2] * al
          a += src[i + 3]
          cnt++
          i += 4
        }
      }
      const o = (y * dw + x) * 4
      if (cnt === 0) continue
      const aAvg = a / cnt
      if (aAvg <= 0.5) {
        out[o + 3] = 0
        continue
      }
      const scale = 255 / a
      out[o] = r * scale
      out[o + 1] = g * scale
      out[o + 2] = b * scale
      out[o + 3] = aAvg
    }
  }
  return { data: out, width: dw, height: dh }
}

/** 通用降采样（非整数倍也能用），用于把大图缩成预览 */
export function resizeBox(src: RawImage, dw: number, dh: number): RawImage {
  return boxDownsample(src.data, src.width, src.height, Math.max(1, dw), Math.max(1, dh))
}

/* ------------------------------------------------------------------ *
 * 总调度
 * ------------------------------------------------------------------ */

/**
 * 对已经 warp 好的图施加调整。
 * 顺序：先降噪，再亮度/对比度 —— 因为对比度会放大噪点，
 * 先降噪能拿到更干净的结果。
 */
export function applyAdjustments(img: RawImage, p: AdjustParams): RawImage {
  const hasTone = p.brightness !== 0 || p.contrast !== 0
  if (p.denoise <= 0 && !hasTone) return img
  const out: RawImage = { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height }
  if (p.denoise > 0) denoise(out, p.denoise)
  if (hasTone) applyTone(out, p.brightness, p.contrast)
  return out
}

export function isDefaultAdjust(p: AdjustParams): boolean {
  return p.brightness === 0 && p.contrast === 0 && p.denoise === 0
}
