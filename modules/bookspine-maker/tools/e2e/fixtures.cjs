/**
 * 合成测试图片生成器（纯 Node，不依赖 Electron）。
 *
 * 生成三类 fixture：
 *  1. calibration.png —— 精确的四点标定图。书脊区域按 (u,v) 参数化
 *     划成四个纯色象限，透视还原之后只要颜色落错象限，
 *     就说明单应矩阵或角点顺序有问题。
 *  2. noisy.png / gradient.png —— 给亮度、对比度、降噪滑块做数值验证。
 *  3. book_photo.png —— 视觉上像真实拍照的书籍倒扣图，用于界面截图。
 *
 * 注意：这里的单应实现是**刻意重写**的一份，不复用 src/shared 的代码，
 * 免得测试和被测试代码共享同一个 bug 而互相掩盖。
 */
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

/* ============================ 最小 PNG 编码器 ============================ */
// 实现在 tools/lib/png.cjs，供测试图片与应用图标共用
const { encodePNG } = require('../lib/png.cjs')

/* ============================ 渲染辅助 ============================ */

/** box 降采样，用于超采样抗锯齿 */
function boxDownsample(src, sw, sh, k) {
  const dw = Math.floor(sw / k)
  const dh = Math.floor(sh / k)
  const out = Buffer.alloc(dw * dh * 4)
  const n = k * k
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let dy = 0; dy < k; dy++) {
        for (let dx = 0; dx < k; dx++) {
          const i = ((y * k + dy) * sw + (x * k + dx)) * 4
          r += src[i]
          g += src[i + 1]
          b += src[i + 2]
          a += src[i + 3]
        }
      }
      const o = (y * dw + x) * 4
      out[o] = Math.round(r / n)
      out[o + 1] = Math.round(g / n)
      out[o + 2] = Math.round(b / n)
      out[o + 3] = Math.round(a / n)
    }
  }
  return { buf: out, width: dw, height: dh }
}

/**
 * 用回调绘制一张图。
 * shade(x, y, out) 里 out 是 {r,g,b,a}，使用浮点图像坐标（像素中心为 .5）。
 */
function render(width, height, shade, ssaa = 3) {
  const W = width * ssaa
  const H = height * ssaa
  const hi = Buffer.alloc(W * H * 4)
  const out = { r: 0, g: 0, b: 0, a: 255 }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      out.r = 0
      out.g = 0
      out.b = 0
      out.a = 255
      shade((x + 0.5) / ssaa, (y + 0.5) / ssaa, out)
      const i = (y * W + x) * 4
      hi[i] = out.r
      hi[i + 1] = out.g
      hi[i + 2] = out.b
      hi[i + 3] = out.a
    }
  }
  const { buf, width: dw, height: dh } = boxDownsample(hi, W, H, ssaa)
  return encodePNG(dw, dh, buf)
}

/* ============================ 独立单应实现 ============================ */

/**
 * 单位正方形 → 四边形，返回 3x3 矩阵系数。
 * 四点顺序 (0,0)(1,0)(1,1)(0,1) 对应 quad[0..3]（TL, TR, BR, BL）。
 */
function squareToQuadMatrix(quad) {
  const [p0, p1, p2, p3] = quad
  const dx1 = p1[0] - p2[0]
  const dx2 = p3[0] - p2[0]
  const dx3 = p0[0] - p1[0] + p2[0] - p3[0]
  const dy1 = p1[1] - p2[1]
  const dy2 = p3[1] - p2[1]
  const dy3 = p0[1] - p1[1] + p2[1] - p3[1]

  if (dx3 === 0 && dy3 === 0) {
    // 仿射特例
    return {
      a: p1[0] - p0[0],
      b: p3[0] - p0[0],
      c: p0[0],
      d: p1[1] - p0[1],
      e: p3[1] - p0[1],
      f: p0[1],
      g: 0,
      h: 0
    }
  }

  const den = dx1 * dy2 - dx2 * dy1
  const g = (dx3 * dy2 - dx2 * dy3) / den
  const h = (dx1 * dy3 - dx3 * dy1) / den

  return {
    a: p1[0] - p0[0] + g * p1[0],
    b: p3[0] - p0[0] + h * p3[0],
    c: p0[0],
    d: p1[1] - p0[1] + g * p1[1],
    e: p3[1] - p0[1] + h * p3[1],
    f: p0[1],
    g,
    h
  }
}

function applyM(m, x, y, out) {
  const w = m.g * x + m.h * y + 1
  const iw = w === 0 ? 0 : 1 / w
  out.x = (m.a * x + m.b * y + m.c) * iw
  out.y = (m.d * x + m.e * y + m.f) * iw
  return out
}

/** 3x3 单应矩阵解析求逆（末项归一化为 1）；奇异时返回 null */
function invertM(m) {
  const { a, b, c, d, e, f, g, h } = m
  const det = a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g)
  if (Math.abs(det) < 1e-12) return null
  const I = (a * e - b * d) / det
  if (Math.abs(I) < 1e-12) return null
  return {
    a: (e - f * h) / det / I,
    b: (c * h - b) / det / I,
    c: (b * f - c * e) / det / I,
    d: (f * g - d) / det / I,
    e: (a - c * g) / det / I,
    f: (c * d - a * f) / det / I,
    g: (d * h - e * g) / det / I,
    h: (b * g - a * h) / det / I
  }
}

function squareToQuad(quad) {
  const m = squareToQuadMatrix(quad)
  const scratch = { x: 0, y: 0 }
  return (u, v) => {
    applyM(m, u, v, scratch)
    return { x: scratch.x, y: scratch.y }
  }
}

/** 预先算好「图像坐标 → (u,v)」的逆矩阵，供逐像素复用 */
function makeQuadInverse(quad) {
  return invertM(squareToQuadMatrix(quad))
}

// 复用的 scratch，避免逐像素分配对象
const UV = { u: 0, v: 0, inside: false, x: 0, y: 0 }

/**
 * 反解像素落在四边形内的参数坐标 (u,v)。
 * 返回复用的 UV 对象；inside 为 false 表示不在四边形内。
 * 注意：返回值会被下一次调用覆盖，调用方需立刻取用。
 */
function quadUV(inv, x, y) {
  const w = inv.g * x + inv.h * y + 1
  const iw = w === 0 ? Infinity : 1 / w
  const u = (inv.a * x + inv.b * y + inv.c) * iw
  const v = (inv.d * x + inv.e * y + inv.f) * iw
  UV.u = u
  UV.v = v
  UV.inside = u >= 0 && u <= 1 && v >= 0 && v <= 1 && Number.isFinite(u) && Number.isFinite(v)
  return UV
}

/* ============================ 随机数（可复现） ============================ */

function makeRandom(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/* ============================ fixture 定义 ============================ */

const CAL_W = 900
const CAL_H = 700

/** 书脊四边形，顺序 TL → TR → BR → BL */
const CAL_QUAD = [
  [170, 150],
  [252, 118],
  [236, 586],
  [152, 602]
]

/** 书脊外的书封面四边形（左边缘与书脊右边缘重合） */
const CAL_COVER = [
  [252, 118],
  [836, 186],
  [806, 648],
  [236, 586]
]

/** 四个象限的纯色，用于验证方向映射 */
const CAL_COLORS = {
  tl: [220, 40, 40], // u<0.5, v<0.5
  tr: [40, 190, 60], // u>=0.5, v<0.5
  bl: [40, 70, 220], // u<0.5, v>=0.5
  br: [235, 205, 35] // u>=0.5, v>=0.5
}

/** 落在四边形内时返回复用的 (u,v)（inside 为 true），否则返回 null。
 *  返回值立即取用，下一次调用会覆盖。 */
function pointInQuad(inv, x, y) {
  const r = quadUV(inv, x, y)
  return r.inside ? r : null
}

/* 预先算好各四边形的逆矩阵，逐像素时不再重复求逆 */
const CAL_SPINE_INV = makeQuadInverse(CAL_QUAD)
const CAL_COVER_INV = makeQuadInverse(CAL_COVER)
const CAL_SHADOW_INV = makeQuadInverse([
  [CAL_QUAD[0][0] - 26, CAL_QUAD[0][1] + 8],
  [CAL_QUAD[1][0] - 26, CAL_QUAD[1][1] + 8],
  [CAL_QUAD[2][0] - 26, CAL_QUAD[2][1] + 8],
  [CAL_QUAD[3][0] - 26, CAL_QUAD[3][1] + 8]
])

function buildCalibration() {
  const rand = makeRandom(20240918)

  return render(
    CAL_W,
    CAL_H,
    (x, y, out) => {
      // 背景：深灰桌面 + 轻微噪点
      const n = (rand() - 0.5) * 10
      out.r = 58 + n
      out.g = 62 + n
      out.b = 70 + n
      out.a = 255

      // 书脊：四个纯色象限
      const spine = pointInQuad(CAL_SPINE_INV, x, y)
      if (spine) {
        const right = spine.u >= 0.5
        const bottom = spine.v >= 0.5
        const c = bottom
          ? right
            ? CAL_COLORS.br
            : CAL_COLORS.bl
          : right
            ? CAL_COLORS.tr
            : CAL_COLORS.tl
        out.r = c[0]
        out.g = c[1]
        out.b = c[2]
        return
      }

      // 封面
      const cv = pointInQuad(CAL_COVER_INV, x, y)
      if (cv) {
        out.r = 232
        out.g = 228
        out.b = 216
        // 几道“文字”横条，让封面不那么单调
        const inBar = (v0, v1) => cv.v > v0 && cv.v < v1
        if (inBar(0.08, 0.14) || inBar(0.18, 0.26) || inBar(0.62, 0.68)) {
          out.r = 92
          out.g = 88
          out.b = 84
        }
        if (cv.u > 0.86) {
          out.r = 196
          out.g = 152
          out.b = 60
        }
        return
      }

      // 书左侧的投影
      if (pointInQuad(CAL_SHADOW_INV, x, y)) {
        out.r = 40
        out.g = 43
        out.b = 49
      }
    },
    2
  )
}

const CAL_ROT_W = 700
const CAL_ROT_H = 700

/**
 * 一段明显被旋转过的书脊：以 (360,350) 为中心、120×340 的矩形绕中心转 25°。
 * 目的是验证「还原旋转」而不只是「还原透视」。
 */
const CAL_ROT_QUAD = (() => {
  const cx = 360
  const cy = 350
  const hw = 60
  const hh = 170
  const rad = (25 * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const map = (lx, ly) => [cx + lx * cos - ly * sin, cy + lx * sin + ly * cos]
  return [map(-hw, -hh), map(hw, -hh), map(hw, hh), map(-hw, hh)]
})()

function buildCalibrationRot() {
  const rand = makeRandom(5150)
  const inv = makeQuadInverse(CAL_ROT_QUAD)
  return render(
    CAL_ROT_W,
    CAL_ROT_H,
    (x, y, out) => {
      const n = (rand() - 0.5) * 10
      out.r = 58 + n
      out.g = 62 + n
      out.b = 70 + n
      out.a = 255

      const r = quadUV(inv, x, y)
      if (!r.inside) return
      const right = r.u >= 0.5
      const bottom = r.v >= 0.5
      const c = bottom ? (right ? CAL_COLORS.br : CAL_COLORS.bl) : right ? CAL_COLORS.tr : CAL_COLORS.tl
      out.r = c[0]
      out.g = c[1]
      out.b = c[2]
    },
    2
  )
}

function buildNoisy() {
  const rand = makeRandom(777)
  const W = 480
  const H = 320
  return render(
    W,
    H,
    (x, y, out) => {
      // 均匀中灰 + 强均匀噪声
      const n = (rand() - 0.5) * 120
      out.r = 128 + n
      out.g = 128 + n
      out.b = 128 + n
      out.a = 255
      // 中间放一条高对比竖条，用来检验降噪是否会糊掉边缘
      if (x > W * 0.45 && x < W * 0.55) {
        out.r = 20
        out.g = 20
        out.b = 20
      }
    },
    1
  )
}

function buildGradient() {
  const W = 256
  const H = 96
  return render(
    W,
    H,
    (x, y, out) => {
      const v = Math.round(((x - 0.5) / W) * 255)
      out.r = v
      out.g = v
      out.b = v
      out.a = 255
    },
    1
  )
}

/* 真实感摆位：书略微倾斜 */
const PHOTO_SPINE = [
  [214, 178],
  [300, 150],
  [282, 640],
  [196, 664]
]
const PHOTO_COVER = [
  [300, 150],
  [906, 236],
  [872, 700],
  [282, 640]
]
const PHOTO_SPINE_INV = makeQuadInverse(PHOTO_SPINE)
const PHOTO_COVER_INV = makeQuadInverse(PHOTO_COVER)
const PHOTO_SHADOW_INV = makeQuadInverse([
  [PHOTO_SPINE[0][0] - 34, PHOTO_SPINE[0][1] + 16],
  [PHOTO_COVER[1][0] + 26, PHOTO_COVER[1][1] + 26],
  [PHOTO_COVER[2][0] + 24, PHOTO_COVER[2][1] + 24],
  [PHOTO_SPINE[3][0] - 34, PHOTO_SPINE[3][1] + 16]
])

function buildBookPhoto() {
  const rand = makeRandom(31415)
  const W = 1000
  const H = 760

  return render(
    W,
    H,
    (x, y, out) => {
      // 桌面：暖色木纹渐变 + 噪点
      const t = y / H
      const grain = Math.sin((x * 0.06 + y * 0.9) * 0.35) * 6
      const n = (rand() - 0.5) * 9
      out.r = 96 + grain + n - t * 26
      out.g = 74 + grain * 0.8 + n - t * 22
      out.b = 56 + grain * 0.6 + n - t * 16
      out.a = 255

      // 书的投影
      const sh = pointInQuad(PHOTO_SHADOW_INV, x, y)
      if (sh) {
        const k = 0.52 + 0.18 * sh.v
        out.r *= k
        out.g *= k
        out.b *= k
      }

      // 封面：深蓝布纹 + 烫金标题块
      const cv = pointInQuad(PHOTO_COVER_INV, x, y)
      if (cv) {
        const cu = cv.u
        const cvv = cv.v
        const weave = Math.sin(cu * 260) * Math.sin(cvv * 200) * 4
        out.r = 32 + weave
        out.g = 46 + weave
        out.b = 86 + weave
        if (cvv > 0.12 && cvv < 0.2 && cu > 0.12 && cu < 0.62) {
          out.r = 206
          out.g = 174
          out.b = 92
        }
        if (cvv > 0.28 && cvv < 0.33 && cu > 0.12 && cu < 0.44) {
          out.r = 198
          out.g = 168
          out.b = 96
        }
        if (cvv > 0.78 && cvv < 0.92 && cu > 0.6 && cu < 0.88) {
          out.r = 214
          out.g = 186
          out.b = 108
        }
        return
      }

      // 书脊：暗红布面 + 烫金横带 + 书名区 + 圆柱高光
      const sp = pointInQuad(PHOTO_SPINE_INV, x, y)
      if (sp) {
        const su = sp.u
        const sv = sp.v

        const weave = Math.sin(sv * 300) * 5 + Math.cos(su * 90) * 3
        out.r = 128 + weave
        out.g = 38 + weave * 0.4
        out.b = 42 + weave * 0.4

        // 圆柱面高光：中间比两侧亮
        const shade = 0.82 + 0.34 * Math.sin(Math.PI * su)
        out.r *= shade
        out.g *= shade
        out.b *= shade

        // 上下两条烫金带
        if (
          (sv > 0.045 && sv < 0.075 && su > 0.06 && su < 0.94) ||
          (sv > 0.93 && sv < 0.96 && su > 0.06 && su < 0.94)
        ) {
          out.r = 214
          out.g = 180
          out.b = 96
          return
        }
        // 书名区：模拟竖向排列的文字块
        if (sv > 0.18 && sv < 0.62 && su > 0.28 && su < 0.72) {
          const rows = 7
          const t2 = ((sv - 0.18) / 0.44) * rows
          const inRow = t2 - Math.floor(t2)
          if (inRow > 0.12 && inRow < 0.85) {
            out.r = 226
            out.g = 198
            out.b = 128
          }
        }
        // 底部出版社小标
        if (sv > 0.7 && sv < 0.76 && su > 0.36 && su < 0.64) {
          out.r = 210
          out.g = 182
          out.b = 104
        }
        return
      }
    },
    2
  )
}

function buildFlatCover() {
  const W = 420
  const H = 580
  return render(W, H, (x, y, out) => {
    const u = x / W
    const v = y / H
    // 纵向渐变底
    out.r = 28 + 40 * u
    out.g = 34 + 56 * v
    out.b = 62 + 90 * (1 - v)
    out.a = 255
    // 边框
    if (u < 0.03 || u > 0.97 || v < 0.02 || v > 0.98) {
      out.r = 220
      out.g = 190
      out.b = 110
    }
    // 中央菱形
    const d = Math.abs(u - 0.5) + Math.abs(v - 0.5)
    if (d > 0.14 && d < 0.19) {
      out.r = 226
      out.g = 198
      out.b = 120
    }
  })
}

/* ============================ 导出 ============================ */

/**
 * 用 (u,v) 四象限纯色填充指定四边形区域，返回 RGBA 原始像素。
 * 单元测试直接用它造标定图，避免逐像素做网格搜索。
 */
function paintQuadrantsRaw(width, height, quad, colors, bg = [58, 62, 70]) {
  const inv = makeQuadInverse(quad.map((p) => [p.x, p.y]))
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = quadUV(inv, x + 0.5, y + 0.5)
      const i = (y * width + x) * 4
      if (r.inside) {
        const right = r.u >= 0.5
        const bottom = r.v >= 0.5
        const c = bottom ? (right ? colors.br : colors.bl) : right ? colors.tr : colors.tl
        data[i] = c[0]
        data[i + 1] = c[1]
        data[i + 2] = c[2]
      } else {
        data[i] = bg[0]
        data[i + 1] = bg[1]
        data[i + 2] = bg[2]
      }
      data[i + 3] = 255
    }
  }
  return data
}

const FIXTURE_DEFS = [
  { name: 'calibration', build: buildCalibration, width: CAL_W, height: CAL_H },
  { name: 'calibration_rot', build: buildCalibrationRot, width: CAL_ROT_W, height: CAL_ROT_H },
  { name: 'noisy', build: buildNoisy, width: 480, height: 320 },
  { name: 'gradient', build: buildGradient, width: 256, height: 96 },
  { name: 'book_photo', build: buildBookPhoto, width: 1000, height: 760 },
  { name: 'flat_cover', build: buildFlatCover, width: 420, height: 580 }
]

function generate(outDir) {
  fs.mkdirSync(outDir, { recursive: true })
  const manifest = {
    generatedAt: new Date().toISOString(),
    calibration: {
      file: 'calibration.png',
      width: CAL_W,
      height: CAL_H,
      spineQuad: CAL_QUAD,
      coverQuad: CAL_COVER,
      colors: CAL_COLORS
    },
    calibration_rot: {
      file: 'calibration_rot.png',
      width: CAL_ROT_W,
      height: CAL_ROT_H,
      spineQuad: CAL_ROT_QUAD,
      /** 书脊原图的旋转角度（度） */
      rotationDeg: 25,
      colors: CAL_COLORS
    }
  }

  for (const def of FIXTURE_DEFS) {
    const png = def.build()
    const file = path.join(outDir, `${def.name}.png`)
    fs.writeFileSync(file, png)
    manifest[def.name] = manifest[def.name] || {}
    manifest[def.name].file = `${def.name}.png`
    manifest[def.name].width = def.width
    manifest[def.name].height = def.height
    manifest[def.name].bytes = png.length
    console.log(`  生成 ${path.basename(file)}  ${def.width}x${def.height}  ${png.length} 字节`)
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  return manifest
}

module.exports = {
  generate,
  encodePNG,
  render,
  squareToQuad,
  squareToQuadMatrix,
  invertM,
  makeQuadInverse,
  quadUV,
  paintQuadrantsRaw,
  makeRandom,
  CAL_QUAD,
  CAL_COLORS
}

if (require.main === module) {
  const out = path.resolve(__dirname, '..', '..', '.e2e', 'fixtures')
  console.log('生成测试图片到', out)
  generate(out)
  console.log('完成')
}
