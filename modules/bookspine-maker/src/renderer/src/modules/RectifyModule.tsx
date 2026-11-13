import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_ADJUST, applyAdjustments, isDefaultAdjust, warpPerspective, type AdjustParams, type RawImage } from '@shared/imageOps'
import { insetQuad, isQuadUsable, suggestOutputSize, type Quad } from '@shared/homography'
import { Check, Empty, NumberField, Slider } from '../components/controls'
import { imageToRaw, loadImage, makePreview, rawToCanvas, rawToDataURL } from '../lib/canvas'
import { formatDims } from '../lib/format'
import { toast } from '../lib/toast'
import type { ComposeSeed, RectifyJob, RegisterActions } from '../types'
import RectifyCanvas from './RectifyCanvas'
import './Rectify.css'

interface Props {
  active: boolean
  job: RectifyJob | null
  onSendToCompose: (seed: ComposeSeed) => void
  onGoLibrary: () => void
  registerActions: RegisterActions
}

/** 四个角点的语义，与还原后的矩形四角一一对应 */
const CORNER_LABELS = ['左上', '右上', '右下', '左下']

/** 默认选区：整图向内缩 10%，作为用户拖拽的起点 */
function defaultQuad(w: number, h: number): Quad {
  const full: Quad = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h }
  ]
  return insetQuad(full, 0.9)
}

/** 等两帧，让「计算中」的界面先画出来再开始同步重算 */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

export default function RectifyModule(props: Props): JSX.Element {
  const { active, job } = props

  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [srcRaw, setSrcRaw] = useState<RawImage | null>(null)
  const [srcName, setSrcName] = useState('')
  const [srcPath, setSrcPath] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [quad, setQuad] = useState<Quad>(() => defaultQuad(800, 600))
  const [quadVersion, setQuadVersion] = useState(0)
  const [activeCorner, setActiveCorner] = useState<number | null>(null)
  const [fitToken, setFitToken] = useState(0)

  const [outW, setOutW] = useState(600)
  const [outH, setOutH] = useState(900)
  const [autoSize, setAutoSize] = useState(true)
  const [ssaa, setSsaa] = useState(2)

  const [adjust, setAdjust] = useState<AdjustParams>({ ...DEFAULT_ADJUST })

  const [warped, setWarped] = useState<RawImage | null>(null)
  const [previewBase, setPreviewBase] = useState<RawImage | null>(null)
  const [previewRaw, setPreviewRaw] = useState<RawImage | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [warpMs, setWarpMs] = useState<number | null>(null)
  const [quadWarn, setQuadWarn] = useState<string | null>(null)

  const [format, setFormat] = useState<'png' | 'jpeg'>('png')
  const [quality, setQuality] = useState(92)

  const previewCanvasRef = useRef<HTMLCanvasElement>(null)

  // 用 ref 保存最新值，避免重算回调里拿到过期闭包
  const srcRawRef = useRef(srcRaw)
  srcRawRef.current = srcRaw
  const quadRef = useRef(quad)
  quadRef.current = quad
  const outWRef = useRef(outW)
  outWRef.current = outW
  const outHRef = useRef(outH)
  outHRef.current = outH
  const ssaaRef = useRef(ssaa)
  ssaaRef.current = ssaa

  /* ---------------- 载入作业 ---------------- */

  useEffect(() => {
    if (!job) return
    let cancelled = false

    setBusy('正在读取图片…')
    setLoadError(null)
    void (async () => {
      try {
        const image = await loadImage(job.dataUrl)
        if (cancelled) return
        const raw = imageToRaw(image)
        if (cancelled) return

        setImg(image)
        setSrcRaw(raw)
        setSrcName(job.entry.name)
        setSrcPath(job.entry.path)

        const q = defaultQuad(raw.width, raw.height)
        setQuad(q)
        setSsaa(2)
        setAdjust({ ...DEFAULT_ADJUST })
        setAutoSize(true)
        const s = suggestOutputSize(q)
        setOutW(Math.max(4, Math.round(s.width)))
        setOutH(Math.max(4, Math.round(s.height)))
        setWarped(null)
        setPreviewBase(null)
        setPreviewRaw(null)
        setQuadWarn(null)
        setFitToken((t) => t + 1)
        setQuadVersion((v) => v + 1)
      } catch (err) {
        if (cancelled) return
        setLoadError(err instanceof Error ? err.message : String(err))
        setBusy(null)
        toast.error('图片解码失败')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [job])

  /* ---------------- 自动输出尺寸 ---------------- */

  useEffect(() => {
    if (!autoSize || !srcRaw) return
    const s = suggestOutputSize(quad)
    setOutW(Math.max(4, Math.round(s.width)))
    setOutH(Math.max(4, Math.round(s.height)))
    // 只在角点提交后重算，拖动过程中不跳
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quadVersion, autoSize, srcRaw])

  /* ---------------- 透视还原 ---------------- */

  const runWarp = useCallback(async () => {
    const src = srcRawRef.current
    const q = quadRef.current
    if (!src) return

    if (!isQuadUsable(q)) {
      setQuadWarn('四个点几乎在一条直线上，无法构成有效区域，请重新圈选')
      setWarped(null)
      setPreviewBase(null)
      setBusy(null)
      return
    }
    setQuadWarn(null)

    const w = Math.max(4, Math.round(outWRef.current))
    const h = Math.max(4, Math.round(outHRef.current))
    const k = ssaaRef.current

    setBusy(`正在还原书脊（${w}×${h}，超采样 ${k}×）…`)
    await nextPaint()

    try {
      const t0 = performance.now()
      const out = warpPerspective(src, q, w, h, k)
      const ms = performance.now() - t0
      setWarped(out)
      setPreviewBase(makePreview(out, 1100))
      setWarpMs(ms)
    } catch (err) {
      toast.error(`还原失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(null)
    }
  }, [])

  // 角点提交 / 输出尺寸 / 超采样变化后自动重算（去抖）
  useEffect(() => {
    if (!srcRaw) return
    const t = setTimeout(() => void runWarp(), 180)
    return () => clearTimeout(t)
  }, [srcRaw, quadVersion, outW, outH, ssaa, runWarp])

  /* ---------------- 调整滑块 → 预览 ---------------- */

  useEffect(() => {
    if (!previewBase) {
      setPreviewRaw(null)
      return
    }
    if (isDefaultAdjust(adjust)) {
      setPreviewRaw(previewBase)
      return
    }
    let raf = 0
    raf = requestAnimationFrame(() => {
      setPreviewRaw(applyAdjustments(previewBase, adjust))
    })
    return () => cancelAnimationFrame(raf)
  }, [previewBase, adjust])

  /* ---------------- 预览画布 ---------------- */

  useEffect(() => {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    if (!previewRaw) {
      canvas.width = 1
      canvas.height = 1
      return
    }
    rawToCanvas(previewRaw, canvas)
  }, [previewRaw])

  /* ---------------- 导出 ---------------- */

  const buildFinal = useCallback((): RawImage | null => {
    if (!warped) return null
    return isDefaultAdjust(adjust) ? warped : applyAdjustments(warped, adjust)
  }, [warped, adjust])

  const saveImage = useCallback(async () => {
    const final = buildFinal()
    if (!final) {
      toast.warn('还没有可保存的结果，请先圈选书脊并生成')
      return
    }
    setBusy('正在编码图片…')
    await nextPaint()
    try {
      const dataUrl = rawToDataURL(final, format, quality / 100)
      setBusy(null)
      const base = srcName.replace(/\.[^.]+$/, '') || '书脊'
      const res = await window.bsm.saveImageDialog({
        dataUrl,
        defaultName: `${base}_书脊`,
        format
      })
      if (res.canceled) return
      if (res.error) toast.error(`保存失败：${res.error}`)
      else toast.ok(`已保存：${res.filePath}`)
    } catch (err) {
      setBusy(null)
      toast.error(`编码失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [buildFinal, format, quality, srcName])

  /** 上传到「书架」app：与「保存为图片」同样的结果，只是写进双方约定的收件箱 */
  const uploadToShelf = useCallback(async () => {
    let uploadId: string | null | undefined
    try {
      const reservation = await window.bsm.beginShelfUpload()
      if (!reservation.ok) throw new Error(reservation.error)
      uploadId = reservation.uploadId
    const final = buildFinal()
    if (!final) {
      toast.warn('还没有可上传的结果，请先圈选书脊并生成')
      return
    }
    setBusy('正在上传到书架…')
    await nextPaint()
      const dataUrl = rawToDataURL(final, format, quality / 100)
      setBusy(null)
      const base = srcName.replace(/\.[^.]+$/, '') || '书脊'
      const res = await window.bsm.uploadToShelf({ dataUrl, name: base, format, uploadId })
      if (res.ok) toast.ok(res.unbound ? '图片已保留，尚未绑定目标书' : '已交给书架，保存结果见书架通知')
      else toast.error(`上传失败：${res.error ?? '未知错误'}`)
    } catch (err) {
      setBusy(null)
      toast.error(`上传失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (uploadId) await window.bsm.cancelShelfUpload(uploadId).catch(() => {})
    }
  }, [buildFinal, format, quality, srcName])

  const sendToCompose = useCallback(async () => {
    const final = buildFinal()
    if (!final) {
      toast.warn('还没有可用的结果，请先圈选书脊并生成')
      return
    }
    setBusy('正在准备图像…')
    await nextPaint()
    try {
      const dataUrl = rawToDataURL(final, 'png')
      setBusy(null)
      props.onSendToCompose({
        name: `${srcName.replace(/\.[^.]+$/, '')}_书脊`,
        dataUrl,
        width: final.width,
        height: final.height,
        origin: 'rectify'
      })
      toast.ok('已送入书脊绘制')
    } catch (err) {
      setBusy(null)
      toast.error(`生成失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [buildFinal, srcName, props])

  /* ---------------- 重置 / 角点操作 ---------------- */

  const resetQuad = useCallback(() => {
    if (!srcRaw) return
    setQuad(defaultQuad(srcRaw.width, srcRaw.height))
    setQuadVersion((v) => v + 1)
    setFitToken((t) => t + 1)
    setActiveCorner(null)
    // 选区回到初始状态，输出尺寸也一并交回自动推导，
    // 否则会停在上一次手动设定的尺寸上，和新的选区对不上。
    setAutoSize(true)
    toast.info('角点已重置')
  }, [srcRaw])

  const resetAdjust = useCallback(() => {
    setAdjust({ ...DEFAULT_ADJUST })
  }, [])

  const resetAll = useCallback(() => {
    resetQuad()
    resetAdjust()
  }, [resetQuad, resetAdjust])

  useEffect(() => {
    return props.registerActions('rectify', {
      save: () => void saveImage(),
      reset: resetAll
    })
  }, [props, saveImage, resetAll])

  /* ---------------- 方向键微调角点 ---------------- */

  useEffect(() => {
    if (!active || activeCorner === null) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      const step = e.shiftKey ? 10 : 1
      let dx = 0
      let dy = 0
      switch (e.key) {
        case 'ArrowLeft':
          dx = -step
          break
        case 'ArrowRight':
          dx = step
          break
        case 'ArrowUp':
          dy = -step
          break
        case 'ArrowDown':
          dy = step
          break
        default:
          if (e.key === 'Tab') {
            e.preventDefault()
            setActiveCorner((activeCorner + (e.shiftKey ? 3 : 1)) % 4)
          }
          return
      }
      e.preventDefault()
      setQuad((prev) => {
        const next = prev.map((p, i) =>
          i === activeCorner
            ? {
                x: clamp(p.x + dx, 0, srcRaw?.width ?? p.x),
                y: clamp(p.y + dy, 0, srcRaw?.height ?? p.y)
              }
            : p
        ) as Quad
        return next
      })
      setQuadVersion((v) => v + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, activeCorner, srcRaw])

  const onQuadChange = useCallback((q: Quad, committed: boolean) => {
    setQuad(q)
    if (committed) setQuadVersion((v) => v + 1)
  }, [])

  /** 手动输入某个角点的坐标（精确对齐用） */
  const setCornerCoord = useCallback((index: number, axis: 'x' | 'y', value: number) => {
    setQuad((prev) => prev.map((p, i) => (i === index ? { ...p, [axis]: value } : p)) as Quad)
    setQuadVersion((v) => v + 1)
  }, [])

  /* ---------------- 派生信息 ---------------- */

  const quadStats = useMemo(() => {
    const s = suggestOutputSize(quad)
    const usable = isQuadUsable(quad)
    return { suggested: s, usable }
  }, [quad])

  const previewDims = previewRaw ? formatDims(previewRaw.width, previewRaw.height) : '-'

  /* ---------------- 渲染 ---------------- */

  if (!job && !img) {
    return (
      <div className="module-pane" hidden={!active}>
        <Empty
          icon="⬚"
          title="还没有载入图片"
          desc="模块二用来把倒扣拍摄的书籍照片还原成规整的书脊。请先到「图库」导入图片，然后双击一张图片进入这里。"
        >
          <button className="btn primary" onClick={props.onGoLibrary}>
            ▤ 去图库选择图片
          </button>
        </Empty>
      </div>
    )
  }

  return (
    <div className="module-pane" hidden={!active}>
      <div className="toolbar">
        <span className="badge accent" title={srcPath ?? ''}>
          {srcName || '未命名'}
        </span>
        {srcRaw && <span className="badge">{formatDims(srcRaw.width, srcRaw.height)}</span>}
        <span className="sep" />
        <button className="btn sm" onClick={resetQuad} disabled={!srcRaw}>
          ⟲ 重置角点
        </button>
        <button
          className="btn sm"
          onClick={() => setFitToken((t) => t + 1)}
          disabled={!img}
          title="让图片适应窗口"
        >
          ⤢ 适应窗口
        </button>

        <span className="spacer" />

        <span className="hint-inline">输出</span>
        <NumberField
          value={outW}
          min={4}
          max={12000}
          width={72}
          disabled={!srcRaw}
          onChange={(v) => {
            setAutoSize(false)
            setOutW(v)
          }}
        />
        <span className="hint-inline">×</span>
        <NumberField
          value={outH}
          min={4}
          max={12000}
          width={72}
          disabled={!srcRaw}
          onChange={(v) => {
            setAutoSize(false)
            setOutH(v)
          }}
        />
        <Check
          label="自动"
          checked={autoSize}
          disabled={!srcRaw}
          onChange={(v) => setAutoSize(v)}
        />

        <span className="sep" />

        <select
          className="select"
          value={ssaa}
          onChange={(e) => setSsaa(Number(e.target.value))}
          title="超采样：缩小输出时用来消除锯齿与摩尔纹"
          disabled={!srcRaw}
        >
          <option value={1}>超采样 1×</option>
          <option value={2}>超采样 2×</option>
          <option value={3}>超采样 3×</option>
        </select>

        <button className="btn primary" onClick={() => void runWarp()} disabled={!srcRaw || !!busy}>
          生成书脊
        </button>
      </div>

      <div className="rectify-body">
        <div className="workspace">
          <RectifyCanvas
            img={img}
            quad={quad}
            onQuadChange={onQuadChange}
            activeCorner={activeCorner}
            onActiveCorner={setActiveCorner}
            fitToken={fitToken}
          />
          {busy && (
            <div className="busy-overlay">
              <span className="spinner" />
              <span>{busy}</span>
            </div>
          )}
          {!busy && quadWarn && <div className="warn-overlay">⚠ {quadWarn}</div>}
          {loadError && <div className="warn-overlay">⚠ 图片载入失败：{loadError}</div>}
        </div>

        <aside className="side">
          <div className="side-section">
            <div className="section-title">还原结果</div>
            <div className="rectify-preview">
              <canvas ref={previewCanvasRef} />
              {!previewRaw && !busy && (
                <div className="preview-placeholder">拖动四个角点后自动生成</div>
              )}
            </div>
            <div className="kv">
              <span className="k">输出尺寸</span>
              <span className="v">
                {outW} × {outH}
              </span>
            </div>
            <div className="kv">
              <span className="k">预览尺寸</span>
              <span className="v">{previewDims}</span>
            </div>
            <div className="kv">
              <span className="k">建议尺寸</span>
              <span className="v">
                {quadStats.suggested.width} × {quadStats.suggested.height}
              </span>
            </div>
            <div className="kv">
              <span className="k">上次耗时</span>
              <span className="v">{warpMs === null ? '-' : `${warpMs.toFixed(0)} ms`}</span>
            </div>
            {!quadStats.usable && (
              <div className="badge danger" style={{ marginTop: 6 }}>
                选区无效
              </div>
            )}
          </div>

          <div className="side-section">
            <div className="section-title">角点坐标</div>
            <div className="corner-grid">
              {quad.map((p, i) => (
                <div className="corner-row" key={i}>
                  <span className={`corner-tag ${activeCorner === i ? 'active' : ''}`}
                    onClick={() => setActiveCorner(i)}
                    title={`选中角点 ${i + 1}`}
                  >
                    {i + 1}
                  </span>
                  <NumberField
                    value={Math.round(p.x)}
                    min={0}
                    max={srcRaw?.width ?? 100000}
                    width={64}
                    onChange={(v) => setCornerCoord(i, 'x', v)}
                  />
                  <NumberField
                    value={Math.round(p.y)}
                    min={0}
                    max={srcRaw?.height ?? 100000}
                    width={64}
                    onChange={(v) => setCornerCoord(i, 'y', v)}
                  />
                  <span className="corner-order">{CORNER_LABELS[i]}</span>
                </div>
              ))}
            </div>
            <div className="adjust-hint">
              角点按 左上 → 右上 → 右下 → 左下 的顺序首尾相接围成书脊区域，这个顺序决定了还原后书脊的朝向。
            </div>
          </div>

          <div className="side-section">
            <div className="section-title">图像调整</div>

            <Slider
              label="亮度"
              hint="-100 ~ 100"
              bipolar
              min={-100}
              max={100}
              value={adjust.brightness}
              disabled={!previewBase}
              onChange={(v) => setAdjust((a) => ({ ...a, brightness: v }))}
            />
            <Slider
              label="对比度"
              hint="-100 ~ 100"
              bipolar
              min={-100}
              max={100}
              value={adjust.contrast}
              disabled={!previewBase}
              onChange={(v) => setAdjust((a) => ({ ...a, contrast: v }))}
            />
            <Slider
              label="降噪"
              hint="保边平滑"
              min={0}
              max={100}
              value={adjust.denoise}
              disabled={!previewBase}
              onChange={(v) => setAdjust((a) => ({ ...a, denoise: v }))}
            />

            <div className="row">
              <button
                className="btn sm"
                style={{ flex: 1 }}
                onClick={resetAdjust}
                disabled={isDefaultAdjust(adjust)}
              >
                ⟲ 复原调整
              </button>
            </div>
            <div className="adjust-hint">
              调整实时作用于还原后的图像；降噪使用保边平滑，抹平噪点的同时保留文字边缘。
            </div>
          </div>

          <div className="side-section">
            <div className="section-title">导出</div>
            <div className="row">
              <select
                className="select"
                style={{ flex: 1 }}
                value={format}
                onChange={(e) => setFormat(e.target.value as 'png' | 'jpeg')}
              >
                <option value="png">PNG（无损，支持透明）</option>
                <option value="jpeg">JPEG（体积小）</option>
              </select>
              {format === 'jpeg' && (
                <NumberField
                  value={quality}
                  min={10}
                  max={100}
                  width={62}
                  onChange={setQuality}
                />
              )}
            </div>
            <div style={{ height: 8 }} />
            <button
              className="btn primary block"
              onClick={() => void sendToCompose()}
              disabled={!warped || !!busy}
            >
              ✎ 送入书脊绘制
            </button>
            <div style={{ height: 6 }} />
            <button className="btn block" onClick={() => void saveImage()} disabled={!warped || !!busy}>
              ⤒ 保存为图片
            </button>
            <div style={{ height: 6 }} />
            <button
              className="btn block"
              onClick={() => void uploadToShelf()}
              disabled={!warped || !!busy}
              title="把这个结果直接上传给「书架」app，作为当前那本书的书脊"
            >
              📚 上传到书架
            </button>
          </div>
        </aside>
      </div>

      <div className="statusbar">
        <span className="item">角点</span>
        {quad.map((p, i) => (
          <span
            key={i}
            className={`item corner-chip ${activeCorner === i ? 'active' : ''}`}
            onClick={() => setActiveCorner(i)}
            title={`角点 ${i + 1}，点击后可方向键微调`}
          >
            {i + 1}: {Math.round(p.x)},{Math.round(p.y)}
          </span>
        ))}
        <span className="spacer" />
        <span className="item">{quadStats.usable ? '选区有效' : '选区退化'}</span>
        {activeCorner !== null && <span className="item">方向键微调（Shift 加速）</span>}
      </div>
    </div>
  )
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}
