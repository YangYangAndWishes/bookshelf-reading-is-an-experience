import { useCallback, useEffect, useRef, useState } from 'react'
import type { MenuAction, ModuleId } from '@shared/api'
import type { LibraryEntry } from '@shared/ipc'
import { ToastHost } from './components/controls'
import { toast } from './lib/toast'
import LibraryModule from './modules/LibraryModule'
import RectifyModule from './modules/RectifyModule'
import ComposeModule from './modules/ComposeModule'
import type { ComposeSeed, RectifyJob } from './types'

const MODULES: Array<{ id: ModuleId; glyph: string; label: string }> = [
  { id: 'rectify', glyph: '⬚', label: '透视矫正' },
  { id: 'compose', glyph: '✎', label: '书脊绘制' }
]

/** 每个模块可以注册自己的“保存”和“重置”回调，供菜单调用 */
type ActionRegistry = {
  save?: () => void
  reset?: () => void
}

export default function App(): JSX.Element {
  const [active, setActive] = useState<ModuleId>('rectify')
  const [library, setLibrary] = useState<LibraryEntry[]>([])
  const [restoring, setRestoring] = useState(true)
  const [rectifyJob, setRectifyJob] = useState<RectifyJob | null>(null)
  const [composeSeed, setComposeSeed] = useState<ComposeSeed | null>(null)

  // 各模块注册的菜单动作
  const actions = useRef<Record<ModuleId, ActionRegistry>>({
    library: {},
    rectify: {},
    compose: {}
  })

  const registerActions = useCallback(
    (id: ModuleId, reg: ActionRegistry) => {
      actions.current[id] = reg
      return () => {
        if (actions.current[id] === reg) actions.current[id] = {}
      }
    },
    []
  )

  /* ---------------- 启动时恢复上次的图库 ---------------- */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const items = await window.bsm.restoreLibrary()
        if (!alive) return
        if (items.length > 0) {
          setLibrary(items)
          toast.info(`已恢复上次的 ${items.length} 张图片`)
        }
      } catch {
        // 恢复失败不阻塞启动
      } finally {
        if (alive) setRestoring(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  /* ---------------- 图库变更后持久化 ---------------- */
  const libraryRef = useRef<LibraryEntry[]>([])
  libraryRef.current = library
  useEffect(() => {
    if (restoring) return
    const paths = library.map((x) => x.path)
    const t = setTimeout(() => {
      void window.bsm.persistLibrary(paths)
    }, 350)
    return () => clearTimeout(t)
  }, [library, restoring])

  /* ---------------- 导入 ---------------- */
  const mergeEntries = useCallback((incoming: LibraryEntry[]): number => {
    let added = 0
    setLibrary((prev) => {
      const byId = new Map(prev.map((x) => [x.id, x]))
      for (const e of incoming) {
        if (!byId.has(e.id)) added++
        byId.set(e.id, e)
      }
      return [...byId.values()]
    })
    return added
  }, [])

  const sendToRectify = useCallback(async (entry: LibraryEntry) => {
    const res = await window.bsm.readImage(entry.path)
    if (!res.ok || !res.dataUrl) {
      toast.error(`读取图片失败：${res.error ?? '未知错误'}`)
      return
    }
    setRectifyJob({ entry, dataUrl: res.dataUrl, token: Date.now() })
    setActive('rectify')
    toast.ok(`已载入「${entry.name}」`)
  }, [])

  const importFolder = useCallback(async () => {
    const res = await window.bsm.importFolder(true)
    if (res.canceled) return
    const added = mergeEntries(res.entries)
    if (res.entries[0]) await sendToRectify(res.entries[0])
    if (res.entries.length > 0) toast.ok(`从文件夹导入 ${res.entries.length} 张图片（新增 ${added}）`)
    else toast.warn('该文件夹中没有找到图片')
    if (res.failed.length > 0) toast.warn(`${res.failed.length} 个文件无法解析，已跳过`)
  }, [mergeEntries, sendToRectify])

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      const res = await window.bsm.importPaths(paths)
      const added = mergeEntries(res.entries)
      if (res.entries[0]) await sendToRectify(res.entries[0])
      if (res.entries.length > 0) toast.ok(`导入 ${res.entries.length} 张图片（新增 ${added}）`)
      else toast.warn('拖入的内容里没有可识别的图片')
      if (res.failed.length > 0) toast.warn(`${res.failed.length} 个文件无法解析，已跳过`)
    },
    [mergeEntries, sendToRectify]
  )

  /* ---------------- 跨模块流转 ---------------- */
  const importFiles = useCallback(async () => {
    const res = await window.bsm.importFiles()
    if (res.canceled) return
    const added = mergeEntries(res.entries)
    if (res.entries[0]) await sendToRectify(res.entries[0])
    if (res.entries.length > 0) toast.ok(`导入 ${res.entries.length} 张图片（新增 ${added}）`)
    else toast.warn('没有可读取的图片')
    if (res.failed.length > 0) toast.warn(`${res.failed.length} 个文件无法解析，已跳过`)
  }, [mergeEntries, sendToRectify])

  const sendToCompose = useCallback((seed: ComposeSeed) => {
    setComposeSeed(seed)
    setActive('compose')
  }, [])

  /* ---------------- 菜单动作 ---------------- */
  useEffect(() => {
    return window.bsm.onMenu((action: MenuAction) => {
      switch (action.type) {
        case 'goto':
          setActive(action.module)
          break
        case 'importFiles':
          void importFiles()
          break
        case 'importFolder':
          void importFolder()
          break
        case 'save': {
          const fn = actions.current[active].save
          if (fn) fn()
          else toast.info('当前模块没有可保存的内容')
          break
        }
        case 'reset': {
          const fn = actions.current[active].reset
          if (fn) fn()
          break
        }
      }
    })
  }, [active, importFiles, importFolder])

  /* ---------------- 全局拖放 ---------------- */
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    let depth = 0
    const onOver = (e: DragEvent): void => {
      e.preventDefault()
    }
    const onEnter = (e: DragEvent): void => {
      e.preventDefault()
      depth++
      if (e.dataTransfer?.types.includes('Files')) setDragging(true)
    }
    const onLeave = (): void => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const onDrop = (e: DragEvent): void => {
      e.preventDefault()
      depth = 0
      setDragging(false)
      const files = Array.from(e.dataTransfer?.files ?? [])
      const paths = files.map((f) => window.bsm.getPathForFile(f)).filter((p) => p.length > 0)
      if (paths.length === 0) {
        toast.warn('未能读取拖入文件的路径，请改用「导入图片」按钮')
        return
      }
      void importPaths(paths)
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [importPaths])

  const current = MODULES.find((m) => m.id === active) ?? { label: '图库' }

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-brand">
          <span className="logo">
            <span />
          </span>
          <span className="name">
            书脊生成器
            <small>Book Spine Maker</small>
          </span>
        </div>
        <span className="spacer" />
        <div className="crumb">
                    <span className="current">{current.label}</span>
        </div>
        <span className="spacer" />
        <span className={`badge ${library.length > 0 ? 'accent' : ''}`}>图库 {library.length}</span>
      </header>

      <div className="app-body">
        <nav className="rail">
          {MODULES.map((m) => (
            <button
              key={m.id}
              className={`rail-item ${active === m.id ? 'active' : ''}`}
              onClick={() => setActive(m.id)}
              title={m.label}
            >
              <span className="glyph">{m.glyph}</span>
              <span className="label">{m.label}</span>
              
            </button>
          ))}
          <div className="rail-foot">v0.1.0</div>
        </nav>

        <main className="content">
          <LibraryModule
            active={active === 'library'}
            items={library}
            setItems={setLibrary}
            restoring={restoring}
            onImportFiles={importFiles}
            onImportFolder={importFolder}
            onSendToRectify={sendToRectify}
            registerActions={registerActions}
          />
          <RectifyModule
            active={active === 'rectify'}
            job={rectifyJob}
            onSendToCompose={sendToCompose}
            onGoLibrary={() => setActive('library')}
            onImportFiles={() => void importFiles()}
            registerActions={registerActions}
          />
          <ComposeModule
            active={active === 'compose'}
            seed={composeSeed}
            onConsumeSeed={() => setComposeSeed(null)}
            registerActions={registerActions}
          />
        </main>
      </div>

      {dragging && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(253, 249, 238, 0.9)',
            border: '2px dashed var(--accent)',
            color: 'var(--accent-2)',
            fontSize: 15,
            fontWeight: 600,
            letterSpacing: 1,
            pointerEvents: 'none'
          }}
        >
          📥
        </div>
      )}

      <ToastHost />
    </div>
  )
}
