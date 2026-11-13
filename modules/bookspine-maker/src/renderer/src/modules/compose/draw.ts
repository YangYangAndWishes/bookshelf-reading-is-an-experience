import type { ImageLayer, Layer, ShapeLayer, SpineDoc, TextLayer } from './model'
import { deg2rad } from './model'

export type ImageMap = Map<string, HTMLImageElement>

/* ------------------------------------------------------------------ *
 * 路径助手
 * ------------------------------------------------------------------ */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2))
  ctx.beginPath()
  if (rr <= 0.01) {
    ctx.rect(x, y, w, h)
    return
  }
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

/** 在 (-w/2..w/2, -h/2..h/2) 的局部坐标里构造形状路径 */
function shapePath(ctx: CanvasRenderingContext2D, layer: ShapeLayer): void {
  const hw = layer.w / 2
  const hh = layer.h / 2
  switch (layer.kind) {
    case 'rect':
      roundRectPath(ctx, -hw, -hh, layer.w, layer.h, layer.radius)
      break
    case 'ellipse':
      ctx.beginPath()
      ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2)
      break
    case 'triangle':
      ctx.beginPath()
      ctx.moveTo(0, -hh)
      ctx.lineTo(hw, hh)
      ctx.lineTo(-hw, hh)
      ctx.closePath()
      break
  }
}

/* ------------------------------------------------------------------ *
 * 文字排版
 * ------------------------------------------------------------------ */

interface LineBox {
  text: string
  width: number
  height: number
}

function layoutText(ctx: CanvasRenderingContext2D, layer: TextLayer): LineBox[] {
  const lines = layer.text.split('\n')
  return lines.map((text) => {
    if (layer.vertical) {
      // 竖排：每个字一格，宽度取最大字宽
      const chars = [...text]
      const w = ctx.measureText('字').width
      return { text, width: w, height: chars.length * (layer.fontSize + layer.letterSpacing) }
    }
    return { text, width: ctx.measureText(text).width, height: layer.fontSize * layer.lineHeight }
  })
}

function drawText(ctx: CanvasRenderingContext2D, layer: TextLayer): void {
  const weight = layer.fontWeight
  ctx.font = `${weight} ${layer.fontSize}px ${layer.fontFamily}`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  // letterSpacing 是较新的 Canvas 特性（Chromium 99+），Electron 33 已支持
  const supportsSpacing = 'letterSpacing' in ctx
  if (supportsSpacing && !layer.vertical) {
    ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
      `${layer.letterSpacing}px`
  }

  const boxes = layoutText(ctx, layer)
  const hw = layer.w / 2
  const hh = layer.h / 2

  const paint = (text: string, x: number, y: number): void => {
    if (layer.strokeWidth > 0) {
      ctx.lineWidth = layer.strokeWidth
      ctx.strokeStyle = layer.stroke
      ctx.lineJoin = 'round'
      ctx.strokeText(text, x, y)
    }
    ctx.fillStyle = layer.color
    ctx.fillText(text, x, y)
  }

  if (layer.vertical) {
    // 竖排：每一行变成一列，依次从上往下排字
    const colGap = layer.fontSize * 0.35
    const totalW = boxes.reduce((s, b) => s + b.width, 0) + colGap * Math.max(0, boxes.length - 1)
    let colStart: number
    switch (layer.align) {
      case 'left':
        colStart = -hw
        break
      case 'right':
        colStart = hw - totalW
        break
      default:
        colStart = -totalW / 2
    }

    let cx = colStart
    for (const box of boxes) {
      const colX = cx + (box.width - ctx.measureText('字').width) / 2
      let y = -hh
      for (const ch of [...box.text]) {
        paint(ch, colX, y)
        y += layer.fontSize + layer.letterSpacing
      }
      cx += box.width + colGap
    }
    return
  }

  const totalH = boxes.reduce((s, b) => s + b.height, 0)
  let y = -totalH / 2
  for (const box of boxes) {
    let x: number
    switch (layer.align) {
      case 'left':
        x = -hw
        break
      case 'right':
        x = hw - box.width
        break
      default:
        x = -box.width / 2
    }
    // 行高大于字高时，把字在行内垂直居中
    const pad = (box.height - layer.fontSize) / 2
    paint(box.text, x, y + pad)
    y += box.height
  }
}

/* ------------------------------------------------------------------ *
 * 图片
 * ------------------------------------------------------------------ */

function drawImageLayer(ctx: CanvasRenderingContext2D, layer: ImageLayer, images: ImageMap): void {
  const img = images.get(layer.src)
  const hw = layer.w / 2
  const hh = layer.h / 2

  ctx.save()
  if (layer.clip) {
    roundRectPath(ctx, -hw, -hh, layer.w, layer.h, layer.radius)
    ctx.clip()
  }

  if (!img || !img.complete || img.naturalWidth === 0) {
    // 未就绪时画个占位，避免空白让人以为出错
    ctx.fillStyle = 'rgba(120, 140, 165, 0.25)'
    ctx.fillRect(-hw, -hh, layer.w, layer.h)
    ctx.restore()
    return
  }

  const iw = img.naturalWidth
  const ih = img.naturalHeight
  let dw = layer.w
  let dh = layer.h

  if (layer.fit !== 'stretch') {
    const s =
      layer.fit === 'contain'
        ? Math.min(layer.w / iw, layer.h / ih)
        : Math.max(layer.w / iw, layer.h / ih)
    dw = iw * s
    dh = ih * s
  }

  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
}

/* ------------------------------------------------------------------ *
 * 图层与文档
 * ------------------------------------------------------------------ */

export function drawLayer(ctx: CanvasRenderingContext2D, layer: Layer, images: ImageMap): void {
  if (!layer.visible || layer.opacity <= 0) return

  ctx.save()
  ctx.globalAlpha = layer.opacity
  ctx.translate(layer.x, layer.y)
  if (layer.rotation !== 0) ctx.rotate(deg2rad(layer.rotation))

  if (layer.kind === 'image') {
    drawImageLayer(ctx, layer, images)
  } else if (layer.kind === 'text') {
    drawText(ctx, layer)
  } else {
    shapePath(ctx, layer)
    if (layer.fill && layer.fill !== 'none') {
      ctx.fillStyle = layer.fill
      ctx.fill()
    }
    if (layer.strokeWidth > 0 && layer.stroke) {
      ctx.lineWidth = layer.strokeWidth
      ctx.strokeStyle = layer.stroke
      ctx.stroke()
    }
  }

  ctx.restore()
}

export function drawBackground(ctx: CanvasRenderingContext2D, doc: SpineDoc): void {
  const bg = doc.background
  if (bg.kind === 'solid') {
    ctx.fillStyle = bg.color
  } else {
    const rad = deg2rad(bg.angle - 90)
    const cx = doc.width / 2
    const cy = doc.height / 2
    const len = Math.abs(doc.width * Math.cos(rad)) + Math.abs(doc.height * Math.sin(rad))
    const dx = (Math.cos(rad) * len) / 2
    const dy = (Math.sin(rad) * len) / 2
    const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
    g.addColorStop(0, bg.from)
    g.addColorStop(1, bg.to)
    ctx.fillStyle = g
  }
  ctx.fillRect(0, 0, doc.width, doc.height)
}

export function drawDocument(ctx: CanvasRenderingContext2D, doc: SpineDoc, images: ImageMap): void {
  ctx.save()
  ctx.clearRect(0, 0, doc.width, doc.height)
  drawBackground(ctx, doc)
  for (const layer of doc.layers) drawLayer(ctx, layer, images)
  ctx.restore()
}
