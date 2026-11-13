/**
 * 单应矩阵（Homography）与四点透视矫正。
 *
 * 模块二的核心：用户在原图上依次点出 4 个角点（首尾相接围成书脊四边形），
 * 我们把该四边形映射为标准矩形，同时复原旋转、透视与镜头畸变。
 *
 * 采用 Heckbert 的「单位正方形 → 四边形」闭式解，再反解成
 * 「矩形 → 源四边形」的映射，从而对每个输出像素做反向采样
 * （inverse mapping），不会在输出图上留下空洞。
 */

export interface Point {
  x: number
  y: number
}

/** 3x3 矩阵，行主序： [a b c; d e f; g h 1] */
export interface Matrix3 {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
  g: number
  h: number
}

/** 源四边形，顺序：左上 → 右上 → 右下 → 左下（与矩形四角一一对应） */
export type Quad = [Point, Point, Point, Point]

/**
 * 求把单位正方形 (0,0)(1,0)(1,1)(0,1) 映射到给定四边形的单应矩阵。
 * 四边形顶点顺序必须与上述正方形顶点一一对应。
 */
export function unitSquareToQuad(q: Quad): Matrix3 {
  const [p0, p1, p2, p3] = q
  const dx1 = p1.x - p2.x
  const dx2 = p3.x - p2.x
  const dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y
  const dy2 = p3.y - p2.y
  const dy3 = p0.y - p1.y + p2.y - p3.y

  if (dx3 === 0 && dy3 === 0) {
    // 仿射特例（四边形仍是平行四边形）
    return {
      a: p1.x - p0.x,
      b: p3.x - p0.x,
      c: p0.x,
      d: p1.y - p0.y,
      e: p3.y - p0.y,
      f: p0.y,
      g: 0,
      h: 0
    }
  }

  const den = dx1 * dy2 - dx2 * dy1
  if (Math.abs(den) < 1e-12) {
    // 退化四边形，退化为仿射，避免产生 NaN
    return {
      a: p1.x - p0.x,
      b: p3.x - p0.x,
      c: p0.x,
      d: p1.y - p0.y,
      e: p3.y - p0.y,
      f: p0.y,
      g: 0,
      h: 0
    }
  }

  const g = (dx3 * dy2 - dx2 * dy3) / den
  const h = (dx1 * dy3 - dx3 * dy1) / den

  return {
    a: p1.x - p0.x + g * p1.x,
    b: p3.x - p0.x + h * p3.x,
    c: p0.x,
    d: p1.y - p0.y + g * p1.y,
    e: p3.y - p0.y + h * p3.y,
    f: p0.y,
    g,
    h
  }
}

export function applyMatrix(m: Matrix3, x: number, y: number): Point {
  const w = m.g * x + m.h * y + 1
  const iw = w === 0 ? 0 : 1 / w
  return {
    x: (m.a * x + m.b * y + m.c) * iw,
    y: (m.d * x + m.e * y + m.f) * iw
  }
}

/**
 * 求 3x3 单应矩阵的逆。
 *
 * 行主序展开为 [[a,b,c],[d,e,f],[g,h,1]]，求逆后把最后一格归一化成 1。
 * 若矩阵奇异（四边形退化成一条线），返回 null，调用方需要自行兜底。
 */
export function invertMatrix3(m: Matrix3): Matrix3 | null {
  const { a, b, c, d, e, f, g, h } = m

  const det = a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g)
  if (Math.abs(det) < 1e-12) return null

  const A = (e - f * h) / det
  const B = (c * h - b) / det
  const C = (b * f - c * e) / det
  const D = (f * g - d) / det
  const E = (a - c * g) / det
  const F = (c * d - a * f) / det
  const G = (d * h - e * g) / det
  const H = (b * g - a * h) / det
  const I = (a * e - b * d) / det

  if (Math.abs(I) < 1e-12) return null

  return {
    a: A / I,
    b: B / I,
    c: C / I,
    d: D / I,
    e: E / I,
    f: F / I,
    g: G / I,
    h: H / I
  }
}

/**
 * 把图像坐标映射回四边形的参数化坐标 (u, v)。
 * u 沿 左上→右上 方向（书脊宽度方向），v 沿 上→下 方向（书脊长度方向）。
 * 返回 null 表示该点无法映射。
 */
export function pointToQuadUV(quad: Quad, x: number, y: number): Point | null {
  const inv = invertMatrix3(unitSquareToQuad(quad))
  if (!inv) return null
  return applyMatrix(inv, x, y)
}


/**
 * 构造「输出矩形坐标 → 源图坐标」的映射矩阵。
 * @param quad  源图上的四边形（TL, TR, BR, BL）
 * @param outW  输出矩形宽
 * @param outH  输出矩形高
 */
export function buildRectToQuad(quad: Quad, outW: number, outH: number): Matrix3 {
  const m = unitSquareToQuad(quad)
  // 先归一化到单位正方形： u = x / outW, v = y / outH
  // 合成后： p = M * (x/outW, y/outH)
  return {
    a: m.a / outW,
    b: m.b / outH,
    c: m.c,
    d: m.d / outW,
    e: m.e / outH,
    f: m.f,
    g: m.g / outW,
    h: m.h / outH
  }
}

export function quadSideLengths(quad: Quad): { top: number; right: number; bottom: number; left: number } {
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  return {
    top: dist(quad[0], quad[1]),
    right: dist(quad[1], quad[2]),
    bottom: dist(quad[2], quad[3]),
    left: dist(quad[3], quad[0])
  }
}

/** 依据四边形边长给出建议的输出尺寸（宽 = 上下边均值，高 = 左右边均值） */
export function suggestOutputSize(quad: Quad): { width: number; height: number } {
  const s = quadSideLengths(quad)
  return {
    width: Math.max(1, Math.round((s.top + s.bottom) / 2)),
    height: Math.max(1, Math.round((s.left + s.right) / 2))
  }
}

/** 四边形是否有面积（可解算），用于禁用「生成」按钮 */
export function isQuadUsable(quad: Quad): boolean {
  let area = 0
  for (let i = 0; i < 4; i++) {
    const p = quad[i]
    const n = quad[(i + 1) % 4]
    area += p.x * n.y - n.x * p.y
  }
  return Math.abs(area / 2) > 16
}

/** 把四边形按中心缩放，用于自动初始选区 */
export function insetQuad(quad: Quad, ratio: number): Quad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4
  return quad.map((p) => ({
    x: cx + (p.x - cx) * ratio,
    y: cy + (p.y - cy) * ratio
  })) as Quad
}
