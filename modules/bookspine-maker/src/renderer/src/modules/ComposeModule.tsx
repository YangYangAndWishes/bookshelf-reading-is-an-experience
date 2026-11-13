import { prepareProject } from './compose/project-document.mjs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ColorField,
  NumberField,
  Slider
} from '../components/controls'
import { toast } from '../lib/toast'
import { loadImage } from '../lib/canvas'
import ComposeCanvas from './compose/ComposeCanvas'
import { drawDocument, type ImageMap } from './compose/draw'
import {
  FONT_STACKS,
  cloneLayer,
  createImage,
  createShape,
  createText,
  emptyDoc,
  serializeDoc,
  type ImageLayer,
  type Layer,
  type ShapeKind,
  type ShapeLayer,
  type SpineDoc,
  type TextLayer
} from './compose/model'
import type { ComposeSeed, RegisterActions } from '../types'
import './Compose.css'

interface Props {
  active: boolean
  seed: ComposeSeed | null
  onConsumeSeed: () => void
  registerActions: RegisterActions
}

/** 书脊常用预设尺寸（像素） */
const PRESETS: Array<{ label: string; width: number; height: number }> = [
  { label: '窄书脊 200×1200', width: 200, height: 1200 },
  { label: '常规 320×1200', width: 320, height: 1200 },
  { label: '厚书 480×1200', width: 480, height: 1200 },
  { label: '横版 1200×400', width: 1200, height: 400 },
  { label: '方形 800×800', width: 800, height: 800 }
]

export default function ComposeModule(props: Props): JSX.Element {
  const { active, seed } = props

  const [doc, setDoc] = useState<SpineDoc>(() => {
    const d = emptyDoc(320, 1200)
    // 打开就有一个可用起点：深色底 + 一条烫金分隔线
    const line = createShape('rect', d)
    line.name = '烫金分隔线'
    line.fill = '#d8caaf'
    line.x = d.width / 2
    line.y = d.height * 0.18
    line.w = Math.round(d.width * 0.72)
    line.h = 8
    line.radius = 4
    const title = createText(d)
    title.y = d.height * 0.45
    title.text = '书脊标题'
    d.layers = [line, title]
    return d
  })

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fitToken, setFitToken] = useState(0)
  const [exportScale, setExportScale] = useState(2)
  const [format, setFormat] = useState<'png' | 'jpeg'>('png')
  const [quality, setQuality] = useState(92)
  const [busy, setBusy] = useState<string | null>(null)
  const [seedInfo, setSeedInfo] = useState<string>('')

  // 图片缓存：图层里用 src（dataURL）作 key
  const imagesRef = useRef<ImageMap>(new Map())
  const projectLoadRef = useRef(0)
  const currentDocRef = useRef(doc)
  currentDocRef.current = doc
  const [imagesVersion, setImagesVersion] = useState(0)

  const selected = useMemo(
    () => doc.layers.find((l) => l.id === selectedId) ?? null,
    [doc.layers, selectedId]
  )

  /* ---------------- 图片加载 ---------------- */

  useEffect(() => {
    let cancelled = false
    const pending = doc.layers.filter(
      (l): l is ImageLayer => l.kind === 'image' && !imagesRef.current.has(l.src)
    )
    if (pending.length === 0) return
    void (async () => {
      let added = false
      for (const l of pending) {
        try {
          const img = await loadImage(l.src)
          if (cancelled) return
          imagesRef.current.set(l.src, img)
          added = true
        } catch {
          // 单张失败不影响其它图层
        }
      }
      if (added && !cancelled) setImagesVersion((v) => v + 1)
    })()
    return () => {
      cancelled = true
    }
  }, [doc.layers])

  /* ---------------- 接收模块二送来的图片 ---------------- */

  // onConsumeSeed 每次渲染都是新函数，用 ref 固定住，
  // 让下面的 effect 只依赖 seed 本身，避免被无关重渲染反复触发。
  const consumeSeedRef = useRef(props.onConsumeSeed)
  consumeSeedRef.current = props.onConsumeSeed

  useEffect(() => {
    if (!seed) return
    const ratio = seed.height > 0 ? seed.width / seed.height : 0.3
    setDoc((prev) => {
      // 保持换算后的高度，按种子图比例推导文档宽度，让书脊比例与原图一致
      const height = prev.height
      const width = Math.max(40, Math.round(height * ratio))
      const next: SpineDoc = {
        ...prev,
        width,
        height,
        layers: prev.layers.map((l) => (l.kind === 'text' ? { ...l, x: width / 2 } : l))
      }
      const layer = createImage(seed.dataUrl, seed.width, seed.height, next, seed.name)
      layer.x = next.width / 2
      layer.y = next.height / 2
      return { ...next, layers: [...next.layers, layer] }
    })
    setSeedInfo(`已接收：${seed.name}（${seed.width} × ${seed.height} 像素）`)
    setSelectedId(null)
    setFitToken((t) => t + 1)
    toast.ok(`已导入书脊图 ${seed.width} × ${seed.height}`)
    consumeSeedRef.current()
  }, [seed])

  /* ---------------- 图层操作 ---------------- */

  const updateLayer = useCallback((id: string, patch: Partial<Layer>) => {
    setDoc((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l))
    }))
  }, [])

  const handleUpdateFromCanvas = useCallback(
    (id: string, patch: Partial<Layer>, _committed: boolean) => {
      updateLayer(id, patch)
    },
    [updateLayer]
  )

  const addLayer = useCallback((layer: Layer) => {
    setDoc((prev) => ({ ...prev, layers: [...prev.layers, layer] }))
    setSelectedId(layer.id)
  }, [])

  const removeLayer = useCallback((id: string) => {
    setDoc((prev) => ({ ...prev, layers: prev.layers.filter((l) => l.id !== id) }))
    setSelectedId((cur) => (cur === id ? null : cur))
  }, [])

  const duplicateLayer = useCallback((id: string) => {
    setDoc((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id)
      if (idx < 0) return prev
      const copy = cloneLayer(prev.layers[idx])
      const layers = [...prev.layers]
      layers.splice(idx + 1, 0, copy)
      setSelectedId(copy.id)
      return { ...prev, layers }
    })
  }, [])

  const moveLayer = useCallback((id: string, dir: -1 | 1) => {
    setDoc((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id)
      const to = idx + dir
      if (idx < 0 || to < 0 || to >= prev.layers.length) return prev
      const layers = [...prev.layers]
      const [item] = layers.splice(idx, 1)
      layers.splice(to, 0, item)
      return { ...prev, layers }
    })
  }, [])

  /* ---------------- 添加元素 ---------------- */

  const addShape = (kind: ShapeKind): void => addLayer(createShape(kind, doc))
  const addText = (): void => addLayer(createText(doc))

  const importImage = useCallback(async () => {
    const res = await window.bsm.importFiles()
    if (res.canceled || res.entries.length === 0) return
    const entry = res.entries[0]
    const read = await window.bsm.readImage(entry.path)
    if (!read.ok || !read.dataUrl) {
      toast.error(`读取图片失败：${read.error ?? '未知错误'}`)
      return
    }
    addLayer(createImage(read.dataUrl, entry.width, entry.height, doc, entry.name))
    toast.ok(`已导入图片图层「${entry.name}」`)
  }, [doc, addLayer])

  /* ---------------- 导出 ---------------- */

  const buildCanvas = useCallback(
    (scale: number): HTMLCanvasElement => {
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(doc.width * scale))
      canvas.height = Math.max(1, Math.round(doc.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建 2D 上下文')
      ctx.scale(scale, scale)
      drawDocument(ctx, doc, imagesRef.current)
      return canvas
    },
    [doc]
  )

  const exportImage = useCallback(async () => {
    setBusy('正在导出…')
    try {
      const canvas = buildCanvas(exportScale)
      const dataUrl = canvas.toDataURL(
        format === 'jpeg' ? 'image/jpeg' : 'image/png',
        quality / 100
      )
      setBusy(null)
      const res = await window.bsm.saveImageDialog({
        dataUrl,
        defaultName: `书脊_${canvas.width}x${canvas.height}`,
        format
      })
      if (res.canceled) return
      if (res.error) toast.error(`保存失败：${res.error}`)
      else toast.ok(`已保存：${res.filePath}`)
    } catch (err) {
      setBusy(null)
      toast.error(`导出失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [buildCanvas, exportScale, format, quality])

  /** 上传到「书架」app：与「导出书脊图片」同样的结果，只是写进双方约定的收件箱 */
  const uploadToShelf = useCallback(async () => {
    let uploadId: string | null | undefined
    try {
      const reservation = await window.bsm.beginShelfUpload()
      if (!reservation.ok) throw new Error(reservation.error)
      uploadId = reservation.uploadId
    setBusy('正在上传到书架…')
      const canvas = buildCanvas(exportScale)
      const dataUrl = canvas.toDataURL(
        format === 'jpeg' ? 'image/jpeg' : 'image/png',
        quality / 100
      )
      setBusy(null)
      const res = await window.bsm.uploadToShelf({
        dataUrl,
        uploadId,
        name: `书脊_${canvas.width}x${canvas.height}`,
        format
      })
      if (res.ok) toast.ok(res.unbound ? '图片已保留，尚未绑定目标书' : '已交给书架，保存结果见书架通知')
      else toast.error(`上传失败：${res.error ?? '未知错误'}`)
    } catch (err) {
      setBusy(null)
      toast.error(`上传失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (uploadId) await window.bsm.cancelShelfUpload(uploadId).catch(() => {})
    }
  }, [buildCanvas, exportScale, format, quality])

  /* ---------------- 工程存取 ---------------- */

  const saveProject = useCallback(async () => {
    const res = await window.bsm.saveTextDialog('书脊工程.bspine', serializeDoc(doc))
    if (res.canceled) return
    if (res.error) toast.error(`保存失败：${res.error}`)
    else toast.ok(`工程已保存：${res.filePath}`)
  }, [doc])

  const openProject = useCallback(async () => {
    const loadId = ++projectLoadRef.current
    const previousDoc = currentDocRef.current
    const res = await window.bsm.openTextDialog()
    if (res.canceled) return
    if (res.error || !res.text) {
      toast.error(`打开失败：${res.error ?? '文件为空'}`)
      return
    }
    try {
      const draft = await prepareProject(res.text, { loadImage, drawDocument })
      if (loadId !== projectLoadRef.current) return
      if (currentDocRef.current !== previousDoc) throw new Error('载入期间当前工程已修改，请重新打开文件')
      imagesRef.current = draft.images
      setImagesVersion((v) => v + 1)
      setDoc(draft.doc)
      setSelectedId(null)
      setFitToken((t) => t + 1)
      toast.ok('工程已载入')
    } catch (err) {
      if (loadId === projectLoadRef.current) toast.error(`解析失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [])

  /* ---------------- 菜单动作 ---------------- */

  const resetAll = useCallback(() => {
    if (!window.confirm('清空所有图层并恢复默认书脊？')) return
    const d = emptyDoc(doc.width, doc.height)
    setDoc(d)
    setSelectedId(null)
    setSeedInfo('')
    setFitToken((t) => t + 1)
    toast.info('已重置')
  }, [doc.width, doc.height])

  useEffect(() => {
    return props.registerActions('compose', {
      save: () => void exportImage(),
      reset: resetAll
    })
  }, [props, exportImage, resetAll])

  /* ---------------- 键盘 ---------------- */

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        if (selectedId) duplicateLayer(selectedId)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        setSelectedId(null)
        return
      }
      if (!selectedId) return

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        removeLayer(selectedId)
        return
      }
      const step = e.shiftKey ? 10 : 1
      let dx = 0
      let dy = 0
      if (e.key === 'ArrowLeft') dx = -step
      else if (e.key === 'ArrowRight') dx = step
      else if (e.key === 'ArrowUp') dy = -step
      else if (e.key === 'ArrowDown') dy = step
      else return
      e.preventDefault()
      const layer = doc.layers.find((l) => l.id === selectedId)
      if (!layer || layer.locked) return
      updateLayer(selectedId, { x: layer.x + dx, y: layer.y + dy })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, selectedId, doc.layers, removeLayer, duplicateLayer, updateLayer])

  /* ---------------- 渲染 ---------------- */

  return (
    <div className="module-pane" hidden={!active}>
      <div className="toolbar">
        <span className="hint-inline">添加</span>
        <div className="btn-group">
          <button className="btn sm" onClick={() => addShape('rect')} title="添加矩形">
            ▭ 矩形
          </button>
          <button className="btn sm" onClick={() => addShape('ellipse')} title="添加圆形">
            ◯ 圆形
          </button>
          <button className="btn sm" onClick={() => addShape('triangle')} title="添加三角形">
            △ 三角形
          </button>
        </div>
        <button className="btn sm" onClick={addText} title="添加文字图层">
          T 文字
        </button>
        <button className="btn sm" onClick={() => void importImage()} title="导入图片作为图层">
          🖼 导入图片
        </button>

        <span className="sep" />

        <span className="hint-inline">画布</span>
        <NumberField
          value={doc.width}
          min={8}
          max={8000}
          width={68}
          onChange={(v) => setDoc((d) => ({ ...d, width: v }))}
        />
        <span className="hint-inline">×</span>
        <NumberField
          value={doc.height}
          min={8}
          max={8000}
          width={68}
          onChange={(v) => setDoc((d) => ({ ...d, height: v }))}
        />

        <span className="spacer" />

        {seedInfo && <span className="badge accent compose-seed-info">{seedInfo}</span>}

        <button className="btn sm" onClick={() => void openProject()}>
          📂 打开工程
        </button>
        <button className="btn sm" onClick={() => void saveProject()}>
          💾 保存工程
        </button>
        <button className="btn primary" onClick={() => void exportImage()} disabled={!!busy}>
          {busy ? <span className="spinner" /> : '⤒'} 导出书脊图片
        </button>
      </div>

      <div className="compose-body">
        <aside className="compose-left">
          <div className="section-title">图层</div>
          <div className="layer-list">
            {doc.layers.length === 0 && (
              <div className="layer-empty">还没有图层，用上方按钮添加</div>
            )}
            {[...doc.layers].reverse().map((l) => (
              <div
                key={l.id}
                className={`layer-row ${l.id === selectedId ? 'active' : ''} ${l.visible ? '' : 'off'}`}
                onClick={() => setSelectedId(l.id)}
                data-testid={`layer-${l.id}`}
              >
                <button
                  className="layer-toggle"
                  title={l.visible ? '隐藏' : '显示'}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateLayer(l.id, { visible: !l.visible })
                  }}
                >
                  {l.visible ? '◉' : '○'}
                </button>
                <button
                  className="layer-toggle"
                  title={l.locked ? '解锁' : '锁定'}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateLayer(l.id, { locked: !l.locked })
                  }}
                >
                  {l.locked ? '🔒' : '🔓'}
                </button>
                <span className="layer-kind">{KIND_GLYPH[l.kind]}</span>
                <span className="layer-name" title={l.name}>
                  {l.kind === 'text' ? l.text.split('\n')[0] || '文字' : l.name}
                </span>
                <span className="layer-actions">
                  <button
                    className="btn icon sm ghost"
                    title="上移一层"
                    onClick={(e) => {
                      e.stopPropagation()
                      moveLayer(l.id, 1)
                    }}
                  >
                    ▲
                  </button>
                  <button
                    className="btn icon sm ghost"
                    title="下移一层"
                    onClick={(e) => {
                      e.stopPropagation()
                      moveLayer(l.id, -1)
                    }}
                  >
                    ▼
                  </button>
                  <button
                    className="btn icon sm ghost"
                    title="复制图层（Ctrl+D）"
                    onClick={(e) => {
                      e.stopPropagation()
                      duplicateLayer(l.id)
                    }}
                  >
                    ⧉
                  </button>
                  <button
                    className="btn icon sm ghost danger"
                    title="删除图层（Delete）"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeLayer(l.id)
                    }}
                  >
                    ✕
                  </button>
                </span>
              </div>
            ))}
          </div>

          <div className="side-section">
            <div className="section-title">背景</div>
            <div className="field">
              <label>类型</label>
              <select
                className="select"
                value={doc.background.kind}
                onChange={(e) =>
                  setDoc((d) => ({
                    ...d,
                    background: { ...d.background, kind: e.target.value as 'solid' | 'linear' }
                  }))
                }
              >
                <option value="solid">纯色</option>
                <option value="linear">线性渐变</option>
              </select>
            </div>
            {doc.background.kind === 'solid' ? (
              <ColorField
                label="颜色"
                value={doc.background.color}
                onChange={(v) =>
                  setDoc((d) => ({ ...d, background: { ...d.background, color: v } }))
                }
              />
            ) : (
              <>
                <ColorField
                  label="起点颜色"
                  value={doc.background.from}
                  onChange={(v) => setDoc((d) => ({ ...d, background: { ...d.background, from: v } }))}
                />
                <ColorField
                  label="终点颜色"
                  value={doc.background.to}
                  onChange={(v) => setDoc((d) => ({ ...d, background: { ...d.background, to: v } }))}
                />
                <Slider
                  label="渐变角度"
                  min={0}
                  max={360}
                  suffix="°"
                  value={doc.background.angle}
                  onChange={(v) =>
                    setDoc((d) => ({ ...d, background: { ...d.background, angle: v } }))
                  }
                />
              </>
            )}
          </div>

          <div className="side-section">
            <div className="section-title">画布预设</div>
            <div className="preset-grid">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  className="btn sm"
                  onClick={() => {
                    setDoc((d) => ({ ...d, width: p.width, height: p.height }))
                    setFitToken((t) => t + 1)
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className="workspace">
          <ComposeCanvas
            doc={doc}
            images={imagesRef.current}
            imagesVersion={imagesVersion}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onUpdateLayer={handleUpdateFromCanvas}
            fitToken={fitToken}
          />
          {busy && (
            <div className="busy-overlay">
              <span className="spinner" />
              <span>{busy}</span>
            </div>
          )}
        </div>

        <aside className="side wide">
          {!selected ? (
            <div className="side-section">
              <div className="section-title">文档</div>
              <div className="kv">
                <span className="k">尺寸</span>
                <span className="v">
                  {doc.width} × {doc.height}
                </span>
              </div>
              <div className="kv">
                <span className="k">图层数</span>
                <span className="v">{doc.layers.length}</span>
              </div>
              <div className="divider" />
              <div className="adjust-hint">
                在画布上点击即可选中图层；选中后可拖动移动、拖角点缩放、拖顶部圆点旋转。
                <br />
                方向键微调位置（Shift 加速）· Delete 删除 · Ctrl+D 复制 · 空格拖动画布。
              </div>
            </div>
          ) : (
            <LayerProps
              layer={selected}
              onChange={(patch) => updateLayer(selected.id, patch)}
            />
          )}

          <div className="side-section">
            <div className="section-title">导出</div>
            <div className="row">
              <select
                className="select"
                style={{ flex: 1 }}
                value={format}
                onChange={(e) => setFormat(e.target.value as 'png' | 'jpeg')}
              >
                <option value="png">PNG（无损）</option>
                <option value="jpeg">JPEG</option>
              </select>
              <select
                className="select"
                value={exportScale}
                onChange={(e) => setExportScale(Number(e.target.value))}
                title="导出倍数"
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={3}>3×</option>
                <option value={4}>4×</option>
              </select>
            </div>
            {format === 'jpeg' && (
              <>
                <div style={{ height: 8 }} />
                <NumberField label="JPEG 质量" value={quality} min={10} max={100} onChange={setQuality} />
              </>
            )}
            <div style={{ height: 8 }} />
            <div className="kv">
              <span className="k">导出像素</span>
              <span className="v">
                {Math.round(doc.width * exportScale)} × {Math.round(doc.height * exportScale)}
              </span>
            </div>
            <button className="btn primary block" onClick={() => void exportImage()} disabled={!!busy}>
              ⤒ 导出书脊图片
            </button>
            <div style={{ height: 6 }} />
            <button
              className="btn block"
              onClick={() => void uploadToShelf()}
              disabled={!!busy}
              title="把这个书脊直接上传给「书架」app，作为当前那本书的书脊"
            >
              📚 上传到书架
            </button>
          </div>
        </aside>
      </div>

      <div className="statusbar">
        <span className="item">
          画布 {doc.width} × {doc.height}
        </span>
        <span className="item">图层 {doc.layers.length}</span>
        {selected && (
          <span className="item">
            选中：{selected.kind === 'text' ? selected.text.split('\n')[0] : selected.name}
          </span>
        )}
        <span className="spacer" />
        {seedInfo && <span className="item">{seedInfo}</span>}
      </div>
    </div>
  )
}

const KIND_GLYPH: Record<Layer['kind'], string> = {
  rect: '▭',
  ellipse: '◯',
  triangle: '△',
  text: 'T',
  image: '🖼'
}

/* ------------------------------------------------------------------ *
 * 选中图层的属性面板
 * ------------------------------------------------------------------ */

function LayerProps(props: {
  layer: Layer
  onChange: (patch: Partial<Layer>) => void
}): JSX.Element {
  const { layer } = props

  return (
    <>
      <div className="side-section">
        <div className="section-title">
          位置与大小
          <span className="badge">{KIND_GLYPH[layer.kind]}</span>
        </div>
        <div className="two-col">
          <NumberField
            label="中心 X"
            value={Math.round(layer.x)}
            width={72}
            onChange={(v) => props.onChange({ x: v })}
          />
          <NumberField
            label="中心 Y"
            value={Math.round(layer.y)}
            width={72}
            onChange={(v) => props.onChange({ y: v })}
          />
          <NumberField
            label="宽度"
            value={Math.round(layer.w)}
            min={1}
            width={72}
            onChange={(v) => props.onChange({ w: v })}
          />
          <NumberField
            label="高度"
            value={Math.round(layer.h)}
            min={1}
            width={72}
            onChange={(v) => props.onChange({ h: v })}
          />
        </div>
        <Slider
          label="旋转"
          suffix="°"
          min={0}
          max={360}
          value={Math.round(layer.rotation)}
          onChange={(v) => props.onChange({ rotation: v })}
        />
        <Slider
          label="不透明度"
          suffix="%"
          min={0}
          max={100}
          value={Math.round(layer.opacity * 100)}
          onChange={(v) => props.onChange({ opacity: v / 100 })}
        />
        <div className="row">
          <Check
            label="显示"
            checked={layer.visible}
            onChange={(v) => props.onChange({ visible: v })}
          />
          <Check
            label="锁定"
            checked={layer.locked}
            onChange={(v) => props.onChange({ locked: v })}
          />
        </div>
      </div>

      {layer.kind === 'text' && <TextProps layer={layer} onChange={props.onChange} />}
      {layer.kind === 'image' && <ImageProps layer={layer} onChange={props.onChange} />}
      {(layer.kind === 'rect' || layer.kind === 'ellipse' || layer.kind === 'triangle') && (
        <ShapeProps layer={layer} onChange={props.onChange} />
      )}
    </>
  )
}

function ShapeProps(props: {
  layer: ShapeLayer
  onChange: (patch: Partial<Layer>) => void
}): JSX.Element {
  const { layer } = props
  return (
    <div className="side-section">
      <div className="section-title">形状样式</div>
      <ColorField label="填充颜色" value={layer.fill} onChange={(v) => props.onChange({ fill: v })} />
      <ColorField
        label="描边颜色"
        value={layer.stroke}
        onChange={(v) => props.onChange({ stroke: v })}
      />
      <Slider
        label="描边宽度"
        min={0}
        max={40}
        value={layer.strokeWidth}
        onChange={(v) => props.onChange({ strokeWidth: v })}
      />
      {layer.kind === 'rect' && (
        <Slider
          label="圆角半径"
          min={0}
          max={120}
          value={layer.radius}
          onChange={(v) => props.onChange({ radius: v })}
        />
      )}
    </div>
  )
}

function TextProps(props: {
  layer: TextLayer
  onChange: (patch: Partial<Layer>) => void
}): JSX.Element {
  const { layer } = props
  return (
    <div className="side-section">
      <div className="section-title">文字</div>
      <div className="field">
        <label>内容（换行可分多行）</label>
        <textarea
          className="input"
          rows={3}
          value={layer.text}
          spellCheck={false}
          onChange={(e) => props.onChange({ text: e.target.value })}
        />
      </div>
      <div className="field">
        <label>字体</label>
        <select
          className="select"
          value={layer.fontFamily}
          onChange={(e) => props.onChange({ fontFamily: e.target.value })}
        >
          {FONT_STACKS.map((f) => (
            <option key={f.label} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <Slider
        label="字号"
        min={6}
        max={400}
        value={layer.fontSize}
        onChange={(v) => props.onChange({ fontSize: v })}
      />
      <Slider
        label="字重"
        min={100}
        max={900}
        step={100}
        value={layer.fontWeight}
        onChange={(v) => props.onChange({ fontWeight: v })}
      />
      <Slider
        label="行高"
        min={0.8}
        max={3}
        step={0.05}
        value={layer.lineHeight}
        onChange={(v) => props.onChange({ lineHeight: v })}
      />
      <Slider
        label="字间距"
        hint="竖排时同样生效"
        min={-20}
        max={60}
        value={layer.letterSpacing}
        onChange={(v) => props.onChange({ letterSpacing: v })}
      />
      <ColorField label="文字颜色" value={layer.color} onChange={(v) => props.onChange({ color: v })} />
      <div className="field">
        <label>水平对齐</label>
        <div className="btn-group">
          {(['left', 'center', 'right'] as const).map((a) => (
            <button
              key={a}
              className={`btn sm ${layer.align === a ? 'active' : ''}`}
              onClick={() => props.onChange({ align: a })}
            >
              {a === 'left' ? '左' : a === 'center' ? '中' : '右'}
            </button>
          ))}
        </div>
      </div>
      <div className="row wrap">
        <Check
          label="竖排（书脊常用）"
          checked={layer.vertical}
          onChange={(v) => props.onChange({ vertical: v })}
        />
      </div>
      <div className="divider" />
      <ColorField
        label="文字描边颜色"
        value={layer.stroke}
        onChange={(v) => props.onChange({ stroke: v })}
      />
      <Slider
        label="文字描边宽度"
        min={0}
        max={20}
        value={layer.strokeWidth}
        onChange={(v) => props.onChange({ strokeWidth: v })}
      />
    </div>
  )
}

function ImageProps(props: {
  layer: ImageLayer
  onChange: (patch: Partial<Layer>) => void
}): JSX.Element {
  const { layer } = props
  return (
    <div className="side-section">
      <div className="section-title">图片</div>
      <div className="compose-thumb">
        <img src={layer.src} alt={layer.name} draggable={false} />
      </div>
      <div className="field">
        <label>填充方式</label>
        <select
          className="select"
          value={layer.fit}
          onChange={(e) => props.onChange({ fit: e.target.value as ImageLayer['fit'] })}
        >
          <option value="cover">覆盖（裁切填满）</option>
          <option value="contain">适应（完整显示）</option>
          <option value="stretch">拉伸（变形填满）</option>
        </select>
      </div>
      <Slider
        label="圆角半径"
        min={0}
        max={200}
        value={layer.radius}
        onChange={(v) => props.onChange({ radius: v })}
      />
      <Check
        label="按圆角裁剪"
        checked={layer.clip}
        onChange={(v) => props.onChange({ clip: v })}
      />
    </div>
  )
}
