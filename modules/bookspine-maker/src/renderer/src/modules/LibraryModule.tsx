import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LibraryEntry } from '@shared/ipc'
import { Empty } from '../components/controls'
import { toast } from '../lib/toast'
import { formatBytes, formatDate, formatDims, stripExt } from '../lib/format'
import type { RegisterActions } from '../types'
import './Library.css'

type SortKey = 'name' | 'mtime' | 'size' | 'dims'

interface Props {
  active: boolean
  items: LibraryEntry[]
  setItems: React.Dispatch<React.SetStateAction<LibraryEntry[]>>
  restoring: boolean
  onImportFiles: () => void
  onImportFolder: () => void
  onSendToRectify: (e: LibraryEntry) => void
  registerActions: RegisterActions
}

export default function LibraryModule(props: Props): JSX.Element {
  const { items, setItems, active, restoring } = props

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('name')
  const [cardW, setCardW] = useState(176)
  const [busy, setBusy] = useState(false)

  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const itemsRef = useRef(items)
  itemsRef.current = items

  /* ---------------- 过滤 + 排序 ---------------- */

  const view = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? items.filter(
          (x) => x.name.toLowerCase().includes(q) || x.path.toLowerCase().includes(q)
        )
      : items.slice()

    list.sort((a, b) => {
      switch (sortKey) {
        case 'mtime':
          return b.mtime - a.mtime
        case 'size':
          return b.size - a.size
        case 'dims':
          return b.width * b.height - a.width * a.height
        default:
          return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
      }
    })
    return list
  }, [items, query, sortKey])

  const selectedItems = useMemo(() => items.filter((x) => selected.has(x.id)), [items, selected])
  const sole = selectedItems.length === 1 ? selectedItems[0] : null

  /* ---------------- 选择交互 ---------------- */

  const handleCardClick = useCallback(
    (e: React.MouseEvent, id: string): void => {
      const list = view
      setSelected((prev) => {
        const next = new Set(prev)
        if (e.shiftKey && anchor) {
          const i0 = list.findIndex((x) => x.id === anchor)
          const i1 = list.findIndex((x) => x.id === id)
          if (i0 >= 0 && i1 >= 0) {
            const [lo, hi] = i0 < i1 ? [i0, i1] : [i1, i0]
            for (let i = lo; i <= hi; i++) next.add(list[i].id)
            return next
          }
        }
        if (e.ctrlKey || e.metaKey) {
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        }
        return new Set([id])
      })
      setAnchor(id)
    },
    [anchor, view]
  )

  /* ---------------- 列表维护 ---------------- */

  const removeFromList = useCallback(
    (ids: string[]) => {
      const set = new Set(ids)
      setItems((prev) => prev.filter((x) => !set.has(x.id)))
      setSelected((prev) => {
        const next = new Set(prev)
        for (const id of ids) next.delete(id)
        return next
      })
    },
    [setItems]
  )

  const refreshAll = useCallback(async () => {
    if (itemsRef.current.length === 0) return
    setBusy(true)
    try {
      const results = await Promise.all(
        itemsRef.current.map((x) => window.bsm.refreshEntry(x.path).catch(() => null))
      )
      const alive: LibraryEntry[] = []
      let dropped = 0
      results.forEach((r, i) => {
        if (r && r.width > 0) alive.push(r)
        else {
          dropped++
          // 文件可能只是暂时不可读；标成 missing 而不是直接删除
          alive.push({ ...itemsRef.current[i], missing: true, thumb: '' })
        }
      })
      setItems(alive)
      toast[dropped > 0 ? 'warn' : 'ok'](
        dropped > 0 ? `刷新完成，${dropped} 个文件已不可读` : `已刷新 ${alive.length} 个条目`
      )
    } finally {
      setBusy(false)
    }
  }, [setItems])

  const trashSelected = useCallback(async () => {
    const targets = itemsRef.current.filter((x) => selectedRef.current.has(x.id))
    if (targets.length === 0) return
    const ok = window.confirm(
      `将 ${targets.length} 个文件移入回收站？\n\n` +
        targets
          .slice(0, 8)
          .map((x) => '· ' + x.name)
          .join('\n') +
        (targets.length > 8 ? `\n… 还有 ${targets.length - 8} 个` : '')
    )
    if (!ok) return
    const res = await window.bsm.trash(targets.map((x) => x.path))
    if (res.ok) {
      removeFromList(targets.map((x) => x.id))
      toast.ok(`已移入回收站 ${targets.length} 个文件`)
    } else {
      toast.error(`删除失败：${res.error ?? '未知错误'}`)
    }
  }, [removeFromList])

  const exportSelected = useCallback(async () => {
    const targets = itemsRef.current.filter((x) => selectedRef.current.has(x.id))
    if (targets.length === 0) return
    const one = targets[0]
    const res = await window.bsm.readImage(one.path)
    if (!res.ok || !res.dataUrl) {
      toast.error('读取图片失败')
      return
    }
    const ext = one.ext === 'png' ? 'png' : 'jpeg'
    const saved = await window.bsm.saveImageDialog({
      dataUrl: res.dataUrl,
      defaultName: `${stripExt(one.name)}_副本`,
      format: ext as 'png' | 'jpeg'
    })
    if (saved.canceled) return
    if (saved.error) toast.error(`保存失败：${saved.error}`)
    else toast.ok(`已保存到 ${saved.filePath}`)
  }, [])

  /* ---------------- 键盘 ---------------- */

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      const typing =
        !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (typing) {
        if (e.key === 'Escape') (t as HTMLInputElement).blur()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(view.map((x) => x.id)))
        return
      }
      if (e.key === 'Escape') {
        setSelected(new Set())
        return
      }
      if (e.key === 'Delete') {
        e.preventDefault()
        if (e.shiftKey) void trashSelected()
        else {
          removeFromList([...selectedRef.current])
          toast.info('已从列表移除（文件未删除）')
        }
        return
      }
      if (e.key === 'Enter' && sole) {
        e.preventDefault()
        props.onSendToRectify(sole)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, view, sole, removeFromList, trashSelected, props])

  /* ---------------- 菜单动作注册 ---------------- */

  useEffect(() => {
    return props.registerActions('library', {
      save: () => void exportSelected(),
      reset: () => {
        if (items.length === 0) return
        if (!window.confirm('清空图库列表？（不会删除磁盘上的文件）')) return
        setItems([])
        setSelected(new Set())
        toast.info('图库列表已清空')
      }
    })
  }, [props, exportSelected, items.length, setItems])

  /* ---------------- 汇总统计 ---------------- */

  const totalBytes = view.reduce((s, x) => s + x.size, 0)
  const extKinds = useMemo(() => new Set(view.map((x) => x.ext)).size, [view])

  return (
    <div className="module-pane" hidden={!active}>
      <div className="toolbar">
        <button className="btn primary" onClick={props.onImportFiles}>
          ⤓ 导入图片
        </button>
        <button className="btn" onClick={props.onImportFolder}>
          📁 导入文件夹
        </button>
        <span className="sep" />
        <button className="btn sm" onClick={() => void refreshAll()} disabled={busy || items.length === 0}>
          {busy ? <span className="spinner" /> : '⟳'} 刷新
        </button>

        <span className="spacer" />

        <div className="search">
          <span className="ico">🔍</span>
          <input
            className="input"
            placeholder="搜索文件名或路径"
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <select
          className="select"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          title="排序方式"
        >
          <option value="name">按名称</option>
          <option value="mtime">按修改时间</option>
          <option value="size">按文件大小</option>
          <option value="dims">按像素总数</option>
        </select>

        <div className="toolbar-slider" title="缩略图大小">
          <span>▭</span>
          <input
            type="range"
            min={120}
            max={320}
            step={4}
            value={cardW}
            onChange={(e) => setCardW(Number(e.target.value))}
          />
          <span>▬</span>
        </div>

        <span className="sep" />
        <button
          className="btn sm danger"
          disabled={selected.size === 0}
          onClick={() => void trashSelected()}
          title="移入回收站（Shift+Delete）"
        >
          🗑 删除
        </button>
      </div>

      <div className="lib-body">
        <div className="lib-scroll">
          {restoring && items.length === 0 ? (
            <Empty icon="⏳" title="正在恢复上次的图库…" />
          ) : view.length === 0 ? (
            <Empty
              icon="🖼"
              title={items.length === 0 ? '图库还是空的' : '没有匹配的图片'}
              desc={
                items.length === 0
                  ? '把书籍图片（倒扣拍摄、含书脊的照片）拖到这里，或点击「导入图片」从资源管理器中选取。导入后双击图片即可进入透视矫正。'
                  : '换个关键词试试，或清空搜索框。'
              }
            >
              {items.length === 0 && (
                <div className="row" style={{ marginTop: 4 }}>
                  <button className="btn primary" onClick={props.onImportFiles}>
                    ⤓ 导入图片
                  </button>
                  <button className="btn" onClick={props.onImportFolder}>
                    📁 导入文件夹
                  </button>
                </div>
              )}
            </Empty>
          ) : (
            <div className="lib-grid" style={{ ['--card-w' as string]: `${cardW}px` }}>
              {view.map((it) => {
                const isSel = selected.has(it.id)
                return (
                  <article
                    key={it.id}
                    className={`card ${isSel ? 'selected' : ''}`}
                    data-testid={`card-${it.id}`}
                    onClick={(e) => handleCardClick(e, it.id)}
                    onDoubleClick={() => props.onSendToRectify(it)}
                    title={`${it.name}\n双击进入透视矫正`}
                  >
                    <div className="card-thumb">
                      {it.thumb ? (
                        <img src={it.thumb} alt={it.name} draggable={false} />
                      ) : (
                        <span className="broken">{it.missing ? '⚠' : '▨'}</span>
                      )}
                      {it.missing && (
                        <div className="card-badge">
                          <span className="badge danger">文件缺失</span>
                        </div>
                      )}
                      {isSel && <div className="card-check">✓</div>}
                      <div className="card-actions">
                        <button
                          className="btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            props.onSendToRectify(it)
                          }}
                        >
                          透视矫正
                        </button>
                        <button
                          className="btn icon"
                          title="在资源管理器中显示"
                          onClick={(e) => {
                            e.stopPropagation()
                            window.bsm.showItemInFolder(it.path)
                          }}
                        >
                          📂
                        </button>
                      </div>
                    </div>
                    <div className="card-info">
                      <div className="card-name" title={it.name}>
                        {it.name}
                      </div>
                      <div className="card-meta">
                        <span>{formatDims(it.width, it.height)}</span>
                        <span>{formatBytes(it.size)}</span>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>

        <aside className="side">
          {sole ? (
            <>
              <div className="side-section">
                <div className="lib-detail-preview">
                  {sole.thumb ? (
                    <img src={sole.thumb} alt={sole.name} draggable={false} />
                  ) : (
                    <span style={{ color: 'var(--fg-mute)' }}>无法预览</span>
                  )}
                </div>
                <div className="divider" />
                <div className="kv">
                  <span className="k">文件名</span>
                  <span className="v selectable" title={sole.name}>
                    {sole.name}
                  </span>
                </div>
                <div className="kv">
                  <span className="k">尺寸</span>
                  <span className="v">{formatDims(sole.width, sole.height)} 像素</span>
                </div>
                <div className="kv">
                  <span className="k">大小</span>
                  <span className="v">{formatBytes(sole.size)}</span>
                </div>
                <div className="kv">
                  <span className="k">格式</span>
                  <span className="v">{sole.ext.toUpperCase()}</span>
                </div>
                <div className="kv">
                  <span className="k">修改时间</span>
                  <span className="v">{formatDate(sole.mtime)}</span>
                </div>
                <div className="lib-path" title="完整路径">
                  {sole.path}
                </div>
              </div>

              <div className="side-section">
                <button
                  className="btn primary block"
                  onClick={() => props.onSendToRectify(sole)}
                  disabled={sole.missing}
                >
                  ⬚ 送入透视矫正
                </button>
                <div style={{ height: 6 }} />
                <div className="row">
                  <button
                    className="btn sm"
                    style={{ flex: 1 }}
                    onClick={() => window.bsm.showItemInFolder(sole.path)}
                  >
                    📂 定位文件
                  </button>
                  <button className="btn sm" style={{ flex: 1 }} onClick={() => void exportSelected()}>
                    ⤒ 另存为
                  </button>
                </div>
                <div style={{ height: 6 }} />
                <button
                  className="btn sm block danger"
                  onClick={() => {
                    setSelected(new Set([sole.id]))
                    void trashSelected()
                  }}
                >
                  🗑 移入回收站
                </button>
              </div>
            </>
          ) : (
            <div className="side-section">
              <div className="section-title">图库概览</div>
              <div className="kv">
                <span className="k">条目总数</span>
                <span className="v">{items.length}</span>
              </div>
              <div className="kv">
                <span className="k">当前筛选</span>
                <span className="v">{view.length}</span>
              </div>
              <div className="kv">
                <span className="k">已选中</span>
                <span className="v">{selected.size}</span>
              </div>
              <div className="kv">
                <span className="k">合计大小</span>
                <span className="v">{formatBytes(totalBytes)}</span>
              </div>
              <div className="kv">
                <span className="k">格式种类</span>
                <span className="v">{extKinds}</span>
              </div>
              <div className="divider" />
              <div style={{ fontSize: 11, color: 'var(--fg-mute)', lineHeight: 1.8 }}>
                单击选中 · Ctrl 加选 · Shift 连选
                <br />
                双击进入透视矫正
                <br />
                Delete 移出列表 · Shift+Delete 移入回收站
                <br />
                可直接从资源管理器拖入图片
              </div>
            </div>
          )}
        </aside>
      </div>

      <div className="statusbar">
        <span className="item">共 {items.length} 张</span>
        {query && <span className="item">筛选出 {view.length} 张</span>}
        {selected.size > 0 && <span className="item">选中 {selected.size} 张</span>}
        <span className="spacer" />
        <span className="item">{formatBytes(totalBytes)}</span>
      </div>
    </div>
  )
}
