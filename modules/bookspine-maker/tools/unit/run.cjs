/**
 * 共享算法层的单元测试（纯 Node，不需要 Electron）。
 *
 * 思路：src/shared 是纯函数、无 DOM 依赖，用 esbuild 打成 CJS 后直接在
 * Node 里跑；参照实现（squareToQuad）取自 tools/e2e/fixtures.cjs —— 那是
 * 一份刻意重写的独立实现，避免测试与被测代码共享同一个 bug。
 *
 * 运行： node tools/unit/run.cjs   （或 pnpm test:unit）
 */
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')

const ROOT = path.resolve(__dirname, '..', '..')
const OUT_DIR = path.join(ROOT, '.e2e', 'unit')
const BUNDLE = path.join(OUT_DIR, 'shared.cjs')

/* ============================ 构建被测代码 ============================ */

function buildShared() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src', 'shared', 'index-entry.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    outfile: BUNDLE,
    logLevel: 'warning'
  })
  return require(BUNDLE)
}

/* ============================ 迷你测试框架 ============================ */

const results = []
let currentSection = ''

function section(name) {
  currentSection = name
  console.log(`\n\u25b6 ${name}`)
}

function test(name, fn) {
  const t0 = Date.now()
  try {
    fn()
    results.push({ section: currentSection, name, ok: true, ms: Date.now() - t0 })
    console.log(`  \u2713 ${name}  (${Date.now() - t0}ms)`)
  } catch (e) {
    results.push({ section: currentSection, name, ok: false, err: e.message })
    console.log(`  \u2717 ${name}`)
    console.log(`      ${e.message}`)
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败')
}

function assertEq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || '值不相等'}：期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)
}

function assertNear(a, b, tol, msg) {
  if (!(Math.abs(a - b) <= tol)) {
    throw new Error(`${msg || '数值超出容差'}：期望 ${b} ±${tol}，实际 ${a}`)
  }
}

function assertClose(a, b, msg) {
  const tol = Math.max(1e-6, Math.abs(b) * 1e-6)
  assertNear(a, b, tol, msg)
}

/* ============================ 工具 ============================ */

function makeRaw(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4)
  const out = { r: 0, g: 0, b: 0, a: 255 }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out.r = 0
      out.g = 0
      out.b = 0
      out.a = 255
      fn(x + 0.5, y + 0.5, out)
      const i = (y * width + x) * 4
      data[i] = out.r
      data[i + 1] = out.g
      data[i + 2] = out.b
      data[i + 3] = out.a
    }
  }
  return { data, width, height }
}

function pixelAt(img, x, y) {
  const i = (Math.round(y) * img.width + Math.round(x)) * 4
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]
}

function meanOf(img, channel = 0) {
  let s = 0
  const n = img.width * img.height
  for (let i = 0; i < n; i++) s += img.data[i * 4 + channel]
  return s / n
}

function stdOf(img, channel = 0) {
  const m = meanOf(img, channel)
  let s = 0
  const n = img.width * img.height
  for (let i = 0; i < n; i++) {
    const d = img.data[i * 4 + channel] - m
    s += d * d
  }
  return Math.sqrt(s / n)
}

/** 在还原结果里按 (u,v) 相对位置取色 */
function sampleUV(img, u, v, channel) {
  const x = Math.min(img.width - 1, Math.max(0, Math.round(u * img.width - 0.5)))
  const y = Math.min(img.height - 1, Math.max(0, Math.round(v * img.height - 0.5)))
  return pixelAt(img, x, y)[channel]
}

function colorClose(actual, expected, tol, label) {
  const maxDiff = Math.max(
    Math.abs(actual[0] - expected[0]),
    Math.abs(actual[1] - expected[1]),
    Math.abs(actual[2] - expected[2])
  )
  if (maxDiff > tol) {
    throw new Error(
      `${label}：期望 rgb(${expected.join(',')})，实际 rgb(${actual.slice(0, 3).join(',')})，最大偏差 ${maxDiff}`
    )
  }
}

/* ============================ 测试开始 ============================ */

console.log('='.repeat(64))
console.log('共享算法层单元测试')
console.log('='.repeat(64))

const S = buildShared()
const F = require(path.join(ROOT, 'tools', 'e2e', 'fixtures.cjs'))
console.log(`已构建被测模块: ${path.relative(ROOT, BUNDLE)}`)

/* ---------- 单应矩阵 ---------- */

section('单应矩阵')

// 一个明显带透视的四边形（四点顺序 TL, TR, BR, BL）
const QUAD = [
  { x: 170, y: 150 },
  { x: 252, y: 118 },
  { x: 236, y: 586 },
  { x: 152, y: 602 }
]

test('unitSquareToQuad 把单位正方形的四角精确映到四边形四角', () => {
  const m = S.unitSquareToQuad(QUAD)
  const corners = [
    [{ x: 0, y: 0 }, QUAD[0]],
    [{ x: 1, y: 0 }, QUAD[1]],
    [{ x: 1, y: 1 }, QUAD[2]],
    [{ x: 0, y: 1 }, QUAD[3]]
  ]
  for (const [uv, expect] of corners) {
    const p = S.applyMatrix(m, uv.x, uv.y)
    assertNear(p.x, expect.x, 1e-9, 'x')
    assertNear(p.y, expect.y, 1e-9, 'y')
  }
})

test('与独立实现的 squareToQuad 结果一致', () => {
  const ref = F.squareToQuad(QUAD.map((p) => [p.x, p.y]))
  const m = S.unitSquareToQuad(QUAD)
  for (const [u, v] of [
    [0.13, 0.77],
    [0.5, 0.5],
    [0.92, 0.05],
    [0.31, 0.42]
  ]) {
    const a = S.applyMatrix(m, u, v)
    const b = ref(u, v)
    assertNear(a.x, b.x, 1e-9, `u=${u} v=${v} 的 x`)
    assertNear(a.y, b.y, 1e-9, `u=${u} v=${v} 的 y`)
  }
})

test('invertMatrix3 与正变换互为逆运算', () => {
  const m = S.unitSquareToQuad(QUAD)
  const inv = S.invertMatrix3(m)
  assert(inv, '矩阵不可逆')
  for (const [x, y] of [
    [170, 150],
    [236, 586],
    [200, 400],
    [0, 0],
    [900, 700]
  ]) {
    const f = S.applyMatrix(m, x / 1000, y / 1000)
    const back = S.applyMatrix(inv, f.x, f.y)
    assertNear(back.x, x / 1000, 1e-9, 'x 往返')
    assertNear(back.y, y / 1000, 1e-9, 'y 往返')
  }
})

test('buildRectToQuad 把矩形四角映到四边形的对应角', () => {
  const W = 84
  const H = 470
  const m = S.buildRectToQuad(QUAD, W, H)
  const pairs = [
    [{ x: 0, y: 0 }, QUAD[0], '左上'],
    [{ x: W, y: 0 }, QUAD[1], '右上'],
    [{ x: W, y: H }, QUAD[2], '右下'],
    [{ x: 0, y: H }, QUAD[3], '左下']
  ]
  for (const [src, expect, label] of pairs) {
    const p = S.applyMatrix(m, src.x, src.y)
    assertNear(p.x, expect.x, 1e-6, `${label} x`)
    assertNear(p.y, expect.y, 1e-6, `${label} y`)
  }
})

test('pointToQuadUV 反解出正确的参数坐标', () => {
  const cases = [
    [QUAD[0], 0, 0],
    [QUAD[1], 1, 0],
    [QUAD[2], 1, 1],
    [QUAD[3], 0, 1]
  ]
  for (const [p, eu, ev] of cases) {
    const uv = S.pointToQuadUV(QUAD, p.x, p.y)
    assert(uv, '无法反解')
    assertNear(uv.x, eu, 1e-6, 'u')
    assertNear(uv.y, ev, 1e-6, 'v')
  }
  // 内部一点：四个角点坐标的平均应对应 (0.5, 0.5) 附近
  const cx = (QUAD[0].x + QUAD[1].x + QUAD[2].x + QUAD[3].x) / 4
  const cy = (QUAD[0].y + QUAD[1].y + QUAD[2].y + QUAD[3].y) / 4
  const uv = S.pointToQuadUV(QUAD, cx, cy)
  assertNear(uv.x, 0.5, 0.02, '中心 u')
  assertNear(uv.y, 0.5, 0.02, '中心 v')
})

test('建议输出尺寸等于对边平均长度', () => {
  const s = S.suggestOutputSize(QUAD)
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  const wExpect = Math.round((d(QUAD[0], QUAD[1]) + d(QUAD[3], QUAD[2])) / 2)
  const hExpect = Math.round((d(QUAD[0], QUAD[3]) + d(QUAD[1], QUAD[2])) / 2)
  assertEq(s.width, wExpect, '宽度')
  assertEq(s.height, hExpect, '高度')
})

test('退化四边形（四点共线）被判定为不可用且不产生 NaN', () => {
  const bad = [
    { x: 10, y: 10 },
    { x: 20, y: 10 },
    { x: 30, y: 10 },
    { x: 40, y: 10 }
  ]
  assertEq(S.isQuadUsable(bad), false, '应判定为不可用')
  const m = S.unitSquareToQuad(bad)
  const p = S.applyMatrix(m, 0.5, 0.5)
  assert(Number.isFinite(p.x) && Number.isFinite(p.y), '产生了 NaN/Infinity')
})

test('insetQuad 保持中心不变并按比例缩放', () => {
  const q = S.insetQuad(QUAD, 0.5)
  const c0x = (QUAD[0].x + QUAD[1].x + QUAD[2].x + QUAD[3].x) / 4
  const c1x = (q[0].x + q[1].x + q[2].x + q[3].x) / 4
  assertNear(c1x, c0x, 1e-9, '中心 x')
  assertNear(q[0].x, c0x + (QUAD[0].x - c0x) * 0.5, 1e-9, '角点 x')
})

/* ---------- 透视还原 ---------- */

section('透视还原 warpPerspective')

/** 用独立实现按 (u,v) 四象限上色，造一张标定图（复用 fixtures 里的解析逆映射） */
function makeCalibrationSource(width, height, quad, colors, bg = [58, 62, 70]) {
  const data = F.paintQuadrantsRaw(width, height, quad, colors, bg)
  return { data, width, height }
}

const CAL_COLORS = {
  tl: [220, 40, 40],
  tr: [40, 190, 60],
  bl: [40, 70, 220],
  br: [235, 205, 35]
}

test('四个象限的颜色落到正确位置（方向与角点顺序）', () => {
  const src = makeCalibrationSource(900, 700, QUAD, CAL_COLORS)
  const outW = 120
  const outH = 480
  const out = S.warpPerspective(src, QUAD, outW, outH, 1)

  assertEq(out.width, outW, '输出宽度')
  assertEq(out.height, outH, '输出高度')

  colorClose(pixelAt(out, outW * 0.25, outH * 0.25), CAL_COLORS.tl, 12, '左上象限')
  colorClose(pixelAt(out, outW * 0.75, outH * 0.25), CAL_COLORS.tr, 12, '右上象限')
  colorClose(pixelAt(out, outW * 0.25, outH * 0.75), CAL_COLORS.bl, 12, '左下象限')
  colorClose(pixelAt(out, outW * 0.75, outH * 0.75), CAL_COLORS.br, 12, '右下象限')
})

test('竖直方向的渐变按 v 单调递增（不会上下颠倒）', () => {
  // 上白下黑
  const src = makeRaw(200, 200, (x, y, out) => {
    const v = y / 200
    out.r = out.g = out.b = 255 * (1 - v)
  })
  const rect = [
    { x: 40, y: 40 },
    { x: 160, y: 40 },
    { x: 160, y: 160 },
    { x: 40, y: 160 }
  ]
  const out = S.warpPerspective(src, rect, 100, 100, 1)
  const top = sampleUV(out, 0.5, 0.08, 0)
  const bottom = sampleUV(out, 0.5, 0.92, 0)
  assert(top > bottom + 100, `上方应明显更亮：top=${top} bottom=${bottom}`)
})

test('水平方向的渐变按 u 递增（左右不镜像）', () => {
  // 左黑右白
  const src = makeRaw(200, 200, (x, y, out) => {
    out.r = out.g = out.b = (x / 200) * 255
  })
  const rect = [
    { x: 20, y: 20 },
    { x: 180, y: 20 },
    { x: 180, y: 180 },
    { x: 20, y: 180 }
  ]
  const out = S.warpPerspective(src, rect, 100, 100, 1)
  const left = sampleUV(out, 0.05, 0.5, 0)
  const right = sampleUV(out, 0.95, 0.5, 0)
  assert(right > left + 100, `右侧应明显更亮：left=${left} right=${right}`)
})

test('选区等于整幅图时输出与输入基本一致', () => {
  const src = makeRaw(64, 48, (x, y, out) => {
    out.r = (x / 64) * 255
    out.g = (y / 48) * 255
    out.b = 128
  })
  const rect = [
    { x: 0, y: 0 },
    { x: 64, y: 0 },
    { x: 64, y: 48 },
    { x: 0, y: 48 }
  ]
  const out = S.warpPerspective(src, rect, 64, 48, 1)
  let maxDiff = 0
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) {
      const a = pixelAt(src, x, y)
      const b = pixelAt(out, x, y)
      for (let c = 0; c < 3; c++) maxDiff = Math.max(maxDiff, Math.abs(a[c] - b[c]))
    }
  }
  assert(maxDiff <= 2, `恒等映射偏差过大: ${maxDiff}`)
})

test('选区之外的像素保持透明', () => {
  const src = makeRaw(100, 100, (x, y, out) => {
    out.r = 200
    out.g = 100
    out.b = 50
  })
  // 只选左上角 30x30 的区域，输出 40x40 —— 边缘会落到原图之外
  const quad = [
    { x: -20, y: -20 },
    { x: 40, y: -20 },
    { x: 40, y: 40 },
    { x: -20, y: 40 }
  ]
  const out = S.warpPerspective(src, quad, 60, 60, 1)
  // 左下角对应源图 (-20, 40) 附近，横向越界 → 透明
  const a = pixelAt(out, 2, 58)
  assertEq(a[3], 0, '越界像素的 alpha 应为 0')
  // 中心仍在图内 → 不透明
  const b = pixelAt(out, 40, 40)
  assertEq(b[3], 255, '图内像素应不透明')
})

test('超采样能抑制降采样时的锯齿（方差明显下降）', () => {
  // 高频正弦光栅：周期与降采样倍数不成整数关系，
  // 单点采样会产生摩尔纹（虚假的低频起伏），而超采样会把它们平均掉。
  const src = makeRaw(400, 400, (x, y, out) => {
    const v = 128 + 127 * Math.sin(x * 2.1) * Math.sin(y * 1.9)
    out.r = out.g = out.b = v
  })
  const rect = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 400, y: 400 },
    { x: 0, y: 400 }
  ]
  const a = S.warpPerspective(src, rect, 100, 100, 1)
  const b = S.warpPerspective(src, rect, 100, 100, 3)
  const sa = stdOf(a)
  const sb = stdOf(b)
  assert(sa > 8, `单点采样本应产生明显摩尔纹，实测方差仅 ${sa.toFixed(2)}（测试前提不成立）`)
  assert(sb < sa * 0.6, `3× 超采样的方差应显著低于 1×：1×=${sa.toFixed(2)} 3×=${sb.toFixed(2)}`)
})

/* ---------- 图像调整 ---------- */

section('图像调整')

test('亮度滑块单调抬升 / 压低整体亮度', () => {
  const src = makeRaw(64, 64, (x, y, out) => {
    out.r = out.g = out.b = 128
  })
  const m0 = meanOf(S.applyAdjustments(src, { brightness: 0, contrast: 0, denoise: 0 }))
  const mUp = meanOf(S.applyAdjustments(src, { brightness: 50, contrast: 0, denoise: 0 }))
  const mDn = meanOf(S.applyAdjustments(src, { brightness: -50, contrast: 0, denoise: 0 }))
  assertNear(m0, 128, 0.5, '原始均值')
  assert(mUp > m0 + 80, `+50 亮度应明显变亮：${mUp.toFixed(1)}`)
  assert(mDn < m0 - 80, `-50 亮度应明显变暗：${mDn.toFixed(1)}`)
})

test('对比度滑块以 128 为轴：提升方差、且中灰保持不变', () => {
  const src = makeRaw(64, 64, (x, y, out) => {
    const v = x < 32 ? 100 : 156
    out.r = out.g = out.b = v
  })
  const mid = makeRaw(16, 16, (x, y, out) => {
    out.r = out.g = out.b = 128
  })

  const base = stdOf(src)
  const up = stdOf(S.applyAdjustments(src, { brightness: 0, contrast: 60, denoise: 0 }))
  const down = stdOf(S.applyAdjustments(src, { brightness: 0, contrast: -60, denoise: 0 }))
  assert(up > base * 1.5, `+60 对比度应显著拉开反差：${base.toFixed(1)} → ${up.toFixed(1)}`)
  assert(down < base * 0.7, `-60 对比度应收敛反差：${base.toFixed(1)} → ${down.toFixed(1)}`)

  for (const c of [-80, -30, 30, 80]) {
    const out = S.applyAdjustments(mid, { brightness: 0, contrast: c, denoise: 0 })
    assertNear(meanOf(out), 128, 1.5, `对比度 ${c} 时中灰应保持 128`)
  }
})

test('亮度/对比度全为 0 时结果与原图逐字节一致', () => {
  const src = makeRaw(32, 32, (x, y, out) => {
    out.r = (x * 8) % 256
    out.g = (y * 8) % 256
    out.b = 77
  })
  const out = S.applyAdjustments(src, { brightness: 0, contrast: 0, denoise: 0 })
  for (let i = 0; i < src.data.length; i++) {
    if (src.data[i] !== out.data[i]) throw new Error(`第 ${i} 个字节不一致`)
  }
})

test('降噪显著降低噪声方差', () => {
  // 可复现的伪随机噪声
  let s = 12345
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const src = makeRaw(200, 200, (x, y, out) => {
    const v = 128 + (rand() - 0.5) * 80
    out.r = out.g = out.b = v
  })
  const before = stdOf(src)
  const out = S.applyAdjustments(src, { brightness: 0, contrast: 0, denoise: 80 })
  const after = stdOf(out)
  assert(after < before * 0.5, `降噪后方差应明显下降：${before.toFixed(1)} → ${after.toFixed(1)}`)
  assertNear(meanOf(out), meanOf(src), 3, '降噪不应明显改变整体均值')
})

test('降噪保留强边缘（不会把边界糊掉）', () => {
  let s = 999
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  // 左半边暗、右半边亮，各带噪声
  const src = makeRaw(200, 200, (x, y, out) => {
    const base = x < 100 ? 40 : 215
    const v = base + (rand() - 0.5) * 40
    out.r = out.g = out.b = v
  })
  const out = S.applyAdjustments(src, { brightness: 0, contrast: 0, denoise: 80 })
  const left = sampleUV(out, 0.25, 0.5, 0)
  const right = sampleUV(out, 0.75, 0.5, 0)
  assert(right - left > 140, `边缘两侧的对比应基本保留：左=${left} 右=${right}`)
})

test('透明区域在降噪后仍保持透明', () => {
  const src = makeRaw(64, 64, (x, y, out) => {
    out.r = 200
    out.g = 200
    out.b = 200
    out.a = x < 32 ? 255 : 0
  })
  const out = S.applyAdjustments(src, { brightness: 10, contrast: 10, denoise: 60 })
  assertEq(pixelAt(out, 50, 32)[3], 0, '右半边应仍为全透明')
})

test('isDefaultAdjust 判定正确', () => {
  assertEq(S.isDefaultAdjust({ brightness: 0, contrast: 0, denoise: 0 }), true)
  assertEq(S.isDefaultAdjust({ brightness: 1, contrast: 0, denoise: 0 }), false)
  assertEq(S.isDefaultAdjust({ brightness: 0, contrast: 0, denoise: 1 }), false)
})

test('buildToneLUT 输出恒在 0..255 且单调不减', () => {
  for (const [b, c] of [
    [0, 0],
    [100, 100],
    [-100, -100],
    [100, -100],
    [-100, 100]
  ]) {
    const lut = S.buildToneLUT(b, c)
    for (let i = 0; i < 256; i++) {
      assert(lut[i] >= 0 && lut[i] <= 255, `亮${b} 对比${c} 时 lut[${i}]=${lut[i]} 越界`)
      if (i > 0) assert(lut[i] >= lut[i - 1], `亮${b} 对比${c} 时查找表不单调`)
    }
  }
})

/* ---------- 缩放 ---------- */

section('缩放')

test('resizeBox 对常量图保持不变', () => {
  const src = makeRaw(120, 90, (x, y, out) => {
    out.r = 33
    out.g = 66
    out.b = 99
  })
  const out = S.resizeBox(src, 40, 30)
  assertEq(out.width, 40)
  assertEq(out.height, 30)
  colorClose(pixelAt(out, 20, 15), [33, 66, 99], 1, '常量图缩放')
})

test('resizeBox 的均值与自绘积分一致', () => {
  // 横向线性渐变，缩小后整体均值应基本不变
  const src = makeRaw(256, 64, (x, y, out) => {
    out.r = out.g = out.b = (x / 256) * 255
  })
  const out = S.resizeBox(src, 64, 16)
  assertNear(meanOf(out), meanOf(src), 2, '缩小后均值')
})

test('resizeBox 正确处理 alpha 预乘（透明边缘不发黑）', () => {
  const src = makeRaw(64, 64, (x, y, out) => {
    out.a = x < 32 ? 255 : 0
    out.r = out.g = out.b = 255
  })
  const out = S.resizeBox(src, 16, 16)
  // 左半边应仍是亮的白色，而不是被透明像素拉暗
  const left = pixelAt(out, 4, 8)
  assert(left[0] > 240, `左半边应保持白色：${left[0]}`)
  assertEq(pixelAt(out, 13, 8)[3], 0, '右半边应仍透明')
})

/* ============================ 汇总 ============================ */

const failed = results.filter((r) => !r.ok)
console.log('\n' + '='.repeat(64))
console.log(`总计 ${results.length} 项：通过 ${results.length - failed.length}，失败 ${failed.length}`)
if (failed.length > 0) {
  console.log('\n失败项：')
  for (const f of failed) console.log(`  \u2717 [${f.section}] ${f.name}\n      ${f.err}`)
}
console.log('='.repeat(64))
process.exit(failed.length === 0 ? 0 : 1)
