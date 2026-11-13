import { useCallback, useEffect, useRef, useState } from 'react'
import { drawDocument, type ImageMap } from './draw'
import { deg2rad, localToWorld, hitLayer, worldToLocal, type Layer, type SpineDoc } from './model'

interface Props {
  doc: SpineDoc
  images: ImageMap
  /** 图片加载完成后自增，用来触发重绘 */
  imagesVersion: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  onUpdateLayer: (id: string, patch: Partial<Layer>, committed: boolean) => void
  fitToken: number
}

interface View {
  scale: number
  tx: number
  ty: number
}

/** 8 个缩放手柄在局部坐标里的方向（-1 / 0 / 1） */
const HANDLES: Array<{ hx: number; hy: number }> = [
  { hx: -1, hy: -1 },
  { hx: 0, hy: -1 },
  { hx: 1, hy: -1 },
  { hx: 1, hy: 0 },
  { hx: 1, hy: 1 },
  { hx: 0, hy: 1 },
  { hx: -1, hy: 1 },
  { hx: -1, hy: 0 }
]

const HANDLE_SIZE = 8
const HIT_PAD = 7
const ROTATE_OFFSET = 26
const MIN_SIZE = 4

type Drag =
  | { kind: 'none' }
  | { kind: 'move'; layerId: string; startWorld: { x: number; y: number }; orig: Layer }
  | { kind: 'resize'; layerId: string; handle: number; orig: Layer }
  | { kind: 'rotate'; layerId: string; orig: Layer; startAngle: number }
  | { kind: 'pan'; lastX: number; lastY: number }

export default function ComposeCanvas(props: Props): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<View>({ scale: 1, tx: 0, ty: 0 })
  const dragRef = useRef<Drag>({ kind: 'none' })
  /** 上一次观察到的容器像素尺寸，用来识别「面板从隐藏变为可见」 */
  const lastSizeRef = useRef({ w: 0, h: 0 })
  const [zoomPct, setZoomPct] = useState(100)
  const [spaceDown, setSpaceDown] = useState(false)

  const doc = props.doc
  const selected = doc.layers.find((l) => l.id === props.selectedId) ?? null

  const docToScreen = useCallback(
    (x: number, y: number): { x: number; y: number } => {
      const v = viewRef.current
      return { x: x * v.scale + v.tx, y: y * v.scale + v.ty }
    },
    []
  )

  const screenToDoc = useCallback((x: number, y: number): { x: number; y: number } => {
    const v = viewRef.current
    return { x: (x - v.tx) / v.scale, y: (y - v.ty) / v.scale }
  }, [])

  /* ---------------- 绘制 ---------------- */

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const cw = Math.max(1, Math.round(rect.width * dpr))
    const ch = Math.max(1, Math.round(rect.height * dpr))
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, rect.width, rect.height)
    ctx.fillStyle = '#afb0b2'
    ctx.fillRect(0, 0, rect.width, rect.height)

    const v = viewRef.current

    // 文档本体
    ctx.save()
    ctx.translate(v.tx, v.ty)
    ctx.scale(v.scale, v.scale)
    drawDocument(ctx, doc, props.images)
    ctx.restore()

    // 文档边框
    const tl = docToScreen(0, 0)
    const br = docToScreen(doc.width, doc.height)
    ctx.save()
    ctx.strokeStyle = 'rgba(101, 101, 101, 0.55)'
    ctx.lineWidth = 1
    ctx.strokeRect(tl.x - 0.5, tl.y - 0.5, br.x - tl.x + 1, br.y - tl.y + 1)
    ctx.restore()

    // 选中框与手柄（画在屏幕空间，保证手柄大小恒定）
    if (selected) {
      const corners = [
        localToWorld(selected, -selected.w / 2, -selected.h / 2),
        localToWorld(selected, selected.w / 2, -selected.h / 2),
        localToWorld(selected, selected.w / 2, selected.h / 2),
        localToWorld(selected, -selected.w / 2, selected.h / 2)
      ].map((p) => docToScreen(p.x, p.y))

      ctx.save()
      ctx.beginPath()
      ctx.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y)
      ctx.closePath()
      ctx.strokeStyle = selected.locked ? '#a29988' : '#77899c'
      ctx.lineWidth = 1.5
      ctx.stroke()

      if (!selected.locked) {
        // 旋转手柄：顶边中点再往上一点
        const topMidLocal = localToWorld(selected, 0, -selected.h / 2)
        const topMid = docToScreen(topMidLocal.x, topMidLocal.y)
        const center = docToScreen(selected.x, selected.y)
        const dirLen = Math.hypot(topMid.x - center.x, topMid.y - center.y) || 1
        const ux = (topMid.x - center.x) / dirLen
        const uy = (topMid.y - center.y) / dirLen
        const rotPt = { x: topMid.x + ux * ROTATE_OFFSET, y: topMid.y + uy * ROTATE_OFFSET }

        ctx.beginPath()
        ctx.moveTo(topMid.x, topMid.y)
        ctx.lineTo(rotPt.x, rotPt.y)
        ctx.strokeStyle = 'rgba(119, 137, 156, 0.75)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(rotPt.x, rotPt.y, 5, 0, Math.PI * 2)
        ctx.fillStyle = '#fdf9ee'
        ctx.fill()
        ctx.strokeStyle = '#77899c'
        ctx.lineWidth = 1.5
        ctx.stroke()

        // 8 个缩放手柄
        for (const h of HANDLES) {
          const lp = localToWorld(selected, (h.hx * selected.w) / 2, (h.hy * selected.h) / 2)
          const sp = docToScreen(lp.x, lp.y)
          ctx.beginPath()
          ctx.rect(
            sp.x - HANDLE_SIZE / 2,
            sp.y - HANDLE_SIZE / 2,
            HANDLE_SIZE,
            HANDLE_SIZE
          )
          ctx.fillStyle = '#fffff4'
          ctx.fill()
          ctx.strokeStyle = '#77899c'
          ctx.lineWidth = 1.5
          ctx.stroke()
        }
      }
      ctx.restore()
    }
  }, [doc, selected, props.images, docToScreen])

  /* ---------------- 视图自适应 ---------------- */

  const fitView = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    lastSizeRef.current = { w: rect.width, h: rect.height }
    const pad = 40
    const scale = Math.min(
      (rect.width - pad * 2) / doc.width,
      (rect.height - pad * 2) / doc.height
    )
    const s = Math.max(0.02, Math.min(8, scale))
    viewRef.current = {
      scale: s,
      tx: (rect.width - doc.width * s) / 2,
      ty: (rect.height - doc.height * s) / 2
    }
    setZoomPct(Math.round(s * 100))
    draw()
  }, [doc.width, doc.height, draw])

  // 用 ref 断开「重绘 → 重新适应窗口」这条链，见下面的注释。
  const fitViewRef = useRef(fitView)
  fitViewRef.current = fitView
  const drawRef = useRef(draw)
  drawRef.current = draw

  /**
   * 只在显式请求适应窗口时执行。
   *
   * 不能把 fitView 写进依赖数组：fitView 依赖 draw，而 draw 依赖 doc，
   * 拖动图层时 doc 每帧都在变 → fitView 身份每帧在变 → 这个 effect
   * 会跟着每帧重跑，把用户放大后的视图一次次拉回「适应窗口」。
   * （模块二的角点拖动是同一个毛病。）
   */
  useEffect(() => {
    fitViewRef.current()
  }, [props.fitToken])

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onResize = (): void => {
      const el = wrapRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const prev = lastSizeRef.current

      // 三个模块面板都常驻 DOM，隐藏的那些尺寸为 0。
      // 如果不处理「从 0 变为可见」这一次跳变，就会一直沿用隐藏期间
      // 算出来的极小缩放（被钳到 0.02），面板打开后画布看上去是空的。
      if ((prev.w <= 0 || prev.h <= 0) && rect.width > 0 && rect.height > 0) {
        fitViewRef.current()
        return
      }
      lastSizeRef.current = { w: rect.width, h: rect.height }
      drawRef.current()
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    draw()
  }, [draw, props.imagesVersion])

  /* ---------------- 缩放与平移 ---------------- */

  const applyZoom = useCallback(
    (factor: number, ax: number, ay: number) => {
      const v = viewRef.current
      const next = Math.max(0.05, Math.min(16, v.scale * factor))
      const k = next / v.scale
      viewRef.current = { scale: next, tx: ax - (ax - v.tx) * k, ty: ay - (ay - v.ty) * k }
      setZoomPct(Math.round(next * 100))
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
      applyZoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left, e.clientY - rect.top)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [applyZoom])

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code !== 'Space') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      setSpaceDown(true)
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

  /* ---------------- 指针交互 ---------------- */

  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  /** 找出指针落在哪个手柄上（屏幕空间判定） */
  const pickHandle = (cp: { x: number; y: number }, layer: Layer): number | -2 | -1 => {
    const topMidLocal = localToWorld(layer, 0, -layer.h / 2)
    const topMid = docToScreen(topMidLocal.x, topMidLocal.y)
    const center = docToScreen(layer.x, layer.y)
    const d = Math.hypot(topMid.x - center.x, topMid.y - center.y) || 1
    const rot = {
      x: topMid.x + ((topMid.x - center.x) / d) * ROTATE_OFFSET,
      y: topMid.y + ((topMid.y - center.y) / d) * ROTATE_OFFSET
    }
    if (Math.hypot(rot.x - cp.x, rot.y - cp.y) <= 9) return -2 // 旋转手柄

    for (let i = 0; i < HANDLES.length; i++) {
      const h = HANDLES[i]
      const lp = localToWorld(layer, (h.hx * layer.w) / 2, (h.hy * layer.h) / 2)
      const sp = docToScreen(lp.x, lp.y)
      if (Math.abs(sp.x - cp.x) <= HANDLE_SIZE && Math.abs(sp.y - cp.y) <= HANDLE_SIZE) return i
    }
    return -1
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const cp = canvasPoint(e)

    if (spaceDown || e.button === 1) {
      dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0) return

    const world = screenToDoc(cp.x, cp.y)

    // 先看选中图层的手柄
    if (selected && !selected.locked) {
      const h = pickHandle(cp, selected)
      if (h === -2) {
        dragRef.current = {
          kind: 'rotate',
          layerId: selected.id,
          orig: { ...selected },
          startAngle: Math.atan2(world.y - selected.y, world.x - selected.x)
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }
      if (h >= 0) {
        dragRef.current = { kind: 'resize', layerId: selected.id, handle: h, orig: { ...selected } }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }
    }

    // 从上往下找第一个命中的图层
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const layer = doc.layers[i]
      if (!layer.visible) continue
      if (hitLayer(layer, world.x, world.y, HIT_PAD / viewRef.current.scale)) {
        props.onSelect(layer.id)
        if (!layer.locked) {
          dragRef.current = {
            kind: 'move',
            layerId: layer.id,
            startWorld: world,
            orig: { ...layer }
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }
        return
      }
    }

    props.onSelect(null)
    dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = dragRef.current
    if (d.kind === 'none') return
    const cp = canvasPoint(e)
    const world = screenToDoc(cp.x, cp.y)

    if (d.kind === 'pan') {
      const v = viewRef.current
      viewRef.current = { ...v, tx: v.tx + (cp.x - d.lastX), ty: v.ty + (cp.y - d.lastY) }
      dragRef.current = { kind: 'pan', lastX: cp.x, lastY: cp.y }
      draw()
      return
    }

    if (d.kind === 'move') {
      const dx = world.x - d.startWorld.x
      const dy = world.y - d.startWorld.y
      let nx = d.orig.x + dx
      let ny = d.orig.y + dy
      if (e.shiftKey) {
        // 按住 Shift 约束到水平 / 垂直
        if (Math.abs(dx) > Math.abs(dy)) ny = d.orig.y
        else nx = d.orig.x
      }
      props.onUpdateLayer(d.layerId, { x: nx, y: ny }, false)
      return
    }

    if (d.kind === 'resize') {
      const h = HANDLES[d.handle]
      const orig = d.orig
      // 把指针换算到「原始图层」的局部坐标系
      const local = worldToLocal(orig, world.x, world.y)
      const ax = (-h.hx * orig.w) / 2
      const ay = (-h.hy * orig.h) / 2

      let newW = h.hx !== 0 ? Math.max(MIN_SIZE, Math.abs(local.x - ax)) : orig.w
      let newH = h.hy !== 0 ? Math.max(MIN_SIZE, Math.abs(local.y - ay)) : orig.h

      // 按住 Shift 时保持长宽比（仅对角手柄）
      if (e.shiftKey && h.hx !== 0 && h.hy !== 0) {
        const ratio = orig.w / orig.h
        if (newW / newH > ratio) newW = newH * ratio
        else newH = newW / ratio
      }

      // 让被拖动手柄的对角保持不动
      const signX = h.hx !== 0 ? Math.sign(local.x - ax) || 1 : 0
      const signY = h.hy !== 0 ? Math.sign(local.y - ay) || 1 : 0
      const centerLocalX = h.hx !== 0 ? ax + (signX * newW) / 2 : 0
      const centerLocalY = h.hy !== 0 ? ay + (signY * newH) / 2 : 0

      const rot = deg2rad(orig.rotation)
      const cos = Math.cos(rot)
      const sin = Math.sin(rot)
      const newCenterX = orig.x + centerLocalX * cos - centerLocalY * sin
      const newCenterY = orig.y + centerLocalX * sin + centerLocalY * cos

      props.onUpdateLayer(
        d.layerId,
        { x: newCenterX, y: newCenterY, w: newW, h: newH },
        false
      )
      return
    }

    if (d.kind === 'rotate') {
      const angle = Math.atan2(world.y - d.orig.y, world.x - d.orig.x)
      let deg = d.orig.rotation + ((angle - d.startAngle) * 180) / Math.PI
      if (e.shiftKey) deg = Math.round(deg / 15) * 15
      deg = ((deg % 360) + 360) % 360
      props.onUpdateLayer(d.layerId, { rotation: deg }, false)
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const d = dragRef.current
    if (d.kind === 'none') return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    dragRef.current = { kind: 'none' }
    if (d.kind !== 'pan') {
      const layer = doc.layers.find((l) => l.id === d.layerId)
      if (layer) props.onUpdateLayer(d.layerId, {}, true)
    }
  }

  const cursor = spaceDown ? 'grab' : selected && !selected.locked ? 'move' : 'default'

  return (
    <div className="compose-canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="compose-canvas"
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
      <div className="canvas-hint">
        拖动移动 · 角点缩放 · 顶部圆点旋转 · Shift 约束 · 滚轮缩放
      </div>
    </div>
  )
}
