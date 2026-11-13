import { useCallback, useEffect, useRef, useState } from 'react'
import type { Point, Quad } from '@shared/homography'
import {
  fitTransform,
  imageToView,
  sizeCanvasToDisplay,
  viewToImage,
  zoomAt,
  type ViewTransform
} from '../lib/canvas'

interface Props {
  img: HTMLImageElement | null
  quad: Quad
  /** committed=false 表示还在拖动中，true 表示一次交互结束 */
  onQuadChange: (q: Quad, committed: boolean) => void
  activeCorner: number | null
  onActiveCorner: (i: number | null) => void
  /** 自增这个值会让视图重新适应窗口 */
  fitToken: number
}

const HANDLE_R = 7
const HIT_R = 15
const LOUPE_SIZE = 136
const LOUPE_ZOOM = 4

type DragMode =
  | { kind: 'none' }
  | { kind: 'corner'; index: number }
  | { kind: 'quad'; lastImg: Point }
  | { kind: 'pan'; lastX: number; lastY: number }

export default function RectifyCanvas(props: Props): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<ViewTransform>({ scale: 1, tx: 0, ty: 0 })
  const dragRef = useRef<DragMode>({ kind: 'none' })
  /** 上一次观察到的容器像素尺寸，用来识别「面板从隐藏变为可见」 */
  const lastSizeRef = useRef({ w: 0, h: 0 })
  const [zoomPct, setZoomPct] = useState(100)
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null)
  const [spaceDown, setSpaceDown] = useState(false)

  const img = props.img
  const quad = props.quad
  const activeCorner = props.activeCorner

  /* ---------------- 绘制 ---------------- */

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const { width: cssW, height: cssH } = sizeCanvasToDisplay(canvas)
    const dpr = canvas.width / Math.max(1, cssW)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    ctx.fillStyle = '#afb0b2'
    ctx.fillRect(0, 0, cssW, cssH)

    if (!img) {
      ctx.fillStyle = '#656565'
      ctx.font = '13px "Microsoft YaHei UI", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('请先从「图库」选择一张书籍图片', cssW / 2, cssH / 2)
      return
    }

    const v = viewRef.current

    // 底图
    ctx.save()
    ctx.translate(v.tx, v.ty)
    ctx.scale(v.scale, v.scale)
    ctx.imageSmoothingEnabled = v.scale < 1
    ctx.drawImage(img, 0, 0)
    ctx.restore()

    // 四边形（首尾相接的闭合区域）
    const pts = quad.map((p) => imageToView(v, p.x, p.y))

    // 四边形之外压暗，突出选区
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, cssW, cssH)
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.closePath()
    ctx.fillStyle = 'rgba(101, 101, 101, 0.58)'
    ctx.fill('evenodd')
    ctx.restore()

    // 轮廓
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.closePath()
    ctx.strokeStyle = '#77899c'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.restore()

    // 角点手柄
    for (let i = 0; i < 4; i++) {
      const p = pts[i]
      const isActive = activeCorner === i
      ctx.beginPath()
      ctx.arc(p.x, p.y, isActive ? HANDLE_R + 2 : HANDLE_R, 0, Math.PI * 2)
      ctx.fillStyle = isActive ? '#77899c' : '#fffff4'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = isActive ? '#fffff4' : '#77899c'
      ctx.stroke()

      // 角点序号
      ctx.font = '600 10px "Cascadia Mono", monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = isActive ? '#fffff4' : '#77899c'
      ctx.fillText(String(i + 1), p.x, p.y + 0.5)
    }
    ctx.textBaseline = 'alphabetic'

    // 放大镜：拖动角点时出现，自动避开角点所在的一侧
    if (draggingCorner !== null && img) {
      const target = quad[draggingCorner]
      const vp = imageToView(v, target.x, target.y)
      const size = LOUPE_SIZE
      const margin = 12
      const lx = vp.x < cssW / 2 ? cssW - size - margin : margin
      const ly = vp.y < cssH / 2 ? cssH - size - margin : margin
      const srcSize = size / LOUPE_ZOOM

      ctx.save()
      ctx.beginPath()
      ctx.rect(lx, ly, size, size)
      ctx.clip()
      ctx.fillStyle = '#656565'
      ctx.fillRect(lx, ly, size, size)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(
        img,
        target.x - srcSize / 2,
        target.y - srcSize / 2,
        srcSize,
        srcSize,
        lx,
        ly,
        size,
        size
      )
      ctx.imageSmoothingEnabled = true

      // 十字准星
      const cx = lx + size / 2
      const cy = ly + size / 2
      ctx.strokeStyle = 'rgba(253, 249, 238, 0.9)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(lx, cy)
      ctx.lineTo(lx + size, cy)
      ctx.moveTo(cx, ly)
      ctx.lineTo(cx, ly + size)
      ctx.stroke()
      // 中心点
      ctx.beginPath()
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2)
      ctx.strokeStyle = '#d8caaf'
      ctx.lineWidth = 1.4
      ctx.stroke()
      ctx.restore()

      ctx.save()
      ctx.strokeStyle = 'rgba(253, 249, 238, 0.85)'
      ctx.lineWidth = 1
      ctx.strokeRect(lx + 0.5, ly + 0.5, size - 1, size - 1)
      ctx.fillStyle = 'rgba(253, 249, 238, 0.95)'
      ctx.font = '10px "Cascadia Mono", monospace'
      ctx.textAlign = 'left'
      ctx.fillText(
        `角点 ${draggingCorner + 1}  (${Math.round(target.x)}, ${Math.round(target.y)})`,
        lx + 6,
        ly + size - 7
      )
      ctx.restore()
    }
  }, [img, quad, activeCorner, draggingCorner])

  /* ---------------- 视图自适应 ---------------- */

  const fitView = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap || !img) return
    const rect = wrap.getBoundingClientRect()
    lastSizeRef.current = { w: rect.width, h: rect.height }
    viewRef.current = fitTransform(img.naturalWidth, img.naturalHeight, rect.width, rect.height)
    setZoomPct(Math.round(viewRef.current.scale * 100))
    draw()
  }, [img, draw])

  // 下面这些 ref 是为了让「适应窗口」effect 与 ResizeObserver 不必把
  // draw / fitView 放进依赖数组 —— 原因见紧接着的注释。
  const fitViewRef = useRef(fitView)
  fitViewRef.current = fitView
  const drawRef = useRef(draw)
  drawRef.current = draw
  const imgRef = useRef(img)
  imgRef.current = img

  /**
   * 只在「换了一张图」或显式请求适应窗口时重新适应。
   *
   * 这里刻意不把 fitView 放进依赖数组：fitView 依赖 draw，而 draw 依赖
   * quad / activeCorner / draggingCorner，拖动角点时这些值每帧都在变，
   * fitView 的身份也就每帧都在变 —— 一旦把它写进依赖，
   * 这个 effect 会在拖动过程中反复执行，把用户放大后的视图一次次拉回
   * 「适应窗口」，表现为「一拖角点就缩回去」。
   */
  useEffect(() => {
    fitViewRef.current()
  }, [props.fitToken, img])

  // 容器尺寸变化时重绘（并保持适应状态下的缩放）
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onResize = (): void => {
      const el = wrapRef.current
      if (!el) return
      const currentImg = imgRef.current
      const rect = el.getBoundingClientRect()
      const prev = lastSizeRef.current

      // 面板从「隐藏（尺寸 0）」变为可见时必须重新适应窗口，
      // 否则会沿用隐藏期间基于 0 尺寸算出的缩放，图片会小到看不见。
      if ((prev.w <= 0 || prev.h <= 0) && rect.width > 0 && rect.height > 0) {
        fitViewRef.current()
        return
      }
      lastSizeRef.current = { w: rect.width, h: rect.height }

      if (!currentImg) return
      const v = viewRef.current
      const fitted = fitTransform(
        currentImg.naturalWidth,
        currentImg.naturalHeight,
        rect.width,
        rect.height
      )
      // 只有当前本来就处于「适应窗口」状态时，尺寸变化才重新适应；
      // 用户手动缩放过的视图一律保持不动。
      if (Math.abs(v.scale - fitted.scale) < 0.02) {
        viewRef.current = fitted
        setZoomPct(Math.round(viewRef.current.scale * 100))
      }
      drawRef.current()
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    draw()
  }, [draw])

  /* ---------------- 缩放/平移交互 ---------------- */

  const applyZoom = useCallback(
    (factor: number, anchorX: number, anchorY: number) => {
      viewRef.current = zoomAt(viewRef.current, anchorX, anchorY, factor)
      setZoomPct(Math.round(viewRef.current.scale * 100))
      draw()
    },
    [draw]
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
      applyZoom(factor, e.clientX - rect.left, e.clientY - rect.top)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [applyZoom])

  // 空格键临时切成抓手
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        const t = e.target as HTMLElement | null
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
        setSpaceDown(true)
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') setSpaceDown(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!img) return
    const cp = toCanvasPoint(e)
    const v = viewRef.current
    const ip = viewToImage(v, cp.x, cp.y)

    // 空格或中键 → 平移
    if (spaceDown || e.button === 1) {
      dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0) return

    // 先找角点
    let best = -1
    let bestD = HIT_R
    const pts = quad.map((p) => imageToView(v, p.x, p.y))
    for (let i = 0; i < 4; i++) {
      const d = Math.hypot(pts[i].x - cp.x, pts[i].y - cp.y)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    if (best >= 0) {
      dragRef.current = { kind: 'corner', index: best }
      props.onActiveCorner(best)
      setDraggingCorner(best)
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    // 点进四边形内部 → 整体拖动
    if (pointInPolygon(ip, quad)) {
      dragRef.current = { kind: 'quad', lastImg: ip }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    // 其它地方 → 平移
    dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = dragRef.current
    if (d.kind === 'none') return
    const cp = toCanvasPoint(e)
    const v = viewRef.current

    if (d.kind === 'pan') {
      viewRef.current = { ...v, tx: v.tx + (cp.x - d.lastX), ty: v.ty + (cp.y - d.lastY) }
      dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
      draw()
      return
    }

    const ip = viewToImage(v, cp.x, cp.y)

    if (d.kind === 'corner') {
      const next = quad.map((p, i) =>
        i === d.index
          ? { x: clamp(ip.x, 0, img!.naturalWidth), y: clamp(ip.y, 0, img!.naturalHeight) }
          : p
      ) as Quad
      props.onQuadChange(next, false)
      return
    }

    if (d.kind === 'quad') {
      const dx = ip.x - d.lastImg.x
      const dy = ip.y - d.lastImg.y
      const next = quad.map((p) => ({
        x: clamp(p.x + dx, 0, img!.naturalWidth),
        y: clamp(p.y + dy, 0, img!.naturalHeight)
      })) as Quad
      dragRef.current = { kind: 'quad', lastImg: ip }
      props.onQuadChange(next, false)
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = dragRef.current
    if (d.kind === 'none') return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    dragRef.current = { kind: 'none' }
    setDraggingCorner(null)
    if (d.kind === 'corner' || d.kind === 'quad') {
      props.onQuadChange(quad, true)
    }
  }

  const cursor = spaceDown ? 'grab' : draggingCorner !== null ? 'grabbing' : 'crosshair'

  return (
    <div className="rectify-canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="rectify-canvas"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="canvas-hud">
        <button
          className="btn sm icon"
          title="缩小"
          onClick={() => {
            const rect = canvasRef.current?.getBoundingClientRect()
            if (rect) applyZoom(1 / 1.25, rect.width / 2, rect.height / 2)
          }}
        >
          −
        </button>
        <button className="btn sm" title="适应窗口" onClick={fitView}>
          {zoomPct}%
        </button>
        <button
          className="btn sm icon"
          title="放大"
          onClick={() => {
            const rect = canvasRef.current?.getBoundingClientRect()
            if (rect) applyZoom(1.25, rect.width / 2, rect.height / 2)
          }}
        >
          +
        </button>
      </div>
      <div className="canvas-hint">拖动 4 个角点圈出书脊 · 滚轮缩放 · 空格拖动画布</div>
    </div>
  )
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** 射线法判断点是否在四边形内 */
function pointInPolygon(p: Point, quad: Quad): boolean {
  let inside = false
  for (let i = 0, j = 3; i < 4; j = i++) {
    const xi = quad[i].x
    const yi = quad[i].y
    const xj = quad[j].x
    const yj = quad[j].y
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}
