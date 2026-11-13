import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { dismissToast, useToasts } from '../lib/toast'

/* ---------------------------- 面板 ---------------------------- */

export function Panel(props: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  flush?: boolean
}): JSX.Element {
  return (
    <section className={['panel', props.className ?? ''].join(' ').trim()}>
      {props.title !== undefined && (
        <header className="panel-head">
          <span>{props.title}</span>
          <span className="spacer" />
          {props.actions}
        </header>
      )}
      <div className={props.flush ? 'panel-body flush' : 'panel-body'}>{props.children}</div>
    </section>
  )
}

/* ---------------------------- 滑块 ---------------------------- */

export function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  hint?: string
  suffix?: string
  /** 中点为中性值的双向滑块，轨道会画一条中心刻度 */
  bipolar?: boolean
  disabled?: boolean
  /** 拖动过程中的实时回调 */
  onChange: (v: number) => void
  /** 松开鼠标 / 键盘操作结束后的回调 */
  onCommit?: (v: number) => void
}): JSX.Element {
  // 完全受控：值直接来自 props.value。
  // 早期版本在这里存了一份 local state 并用 dragging 标志判断是否同步，
  // 结果程序化触发的 input 事件会把 dragging 永久置位，
  // 导致「复原调整」这类外部改值被静默忽略。
  return (
    <div className={['slider', props.bipolar ? 'bipolar' : ''].join(' ').trim()}>
      <div className="slider-head">
        <span className="label">{props.label}</span>
        {props.hint && <span className="hint">{props.hint}</span>}
      </div>
      <div className="slider-track">
        <input
          type="range"
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          value={props.value}
          disabled={props.disabled}
          aria-label={props.label}
          onChange={(e) => props.onChange(Number(e.target.value))}
          onPointerUp={(e) => props.onCommit?.(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => props.onCommit?.(Number((e.target as HTMLInputElement).value))}
        />
        <span className="slider-value">
          {props.value}
          {props.suffix ?? ''}
        </span>
      </div>
    </div>
  )
}

/* ---------------------------- 数值输入 ---------------------------- */

export function NumberField(props: {
  label?: string
  value: number
  min?: number
  max?: number
  step?: number
  width?: number
  disabled?: boolean
  onChange: (v: number) => void
}): JSX.Element {
  const [text, setText] = useState(String(props.value))
  const focused = useRef(false)

  useEffect(() => {
    if (!focused.current) setText(String(props.value))
  }, [props.value])

  const clamp = (v: number): number => {
    let out = v
    if (props.min !== undefined && out < props.min) out = props.min
    if (props.max !== undefined && out > props.max) out = props.max
    return out
  }

  const apply = (raw: string): void => {
    const v = Number(raw)
    if (!Number.isFinite(v)) {
      setText(String(props.value))
      return
    }
    const c = clamp(v)
    setText(String(c))
    if (c !== props.value) props.onChange(c)
  }

  const input = (
    <input
      className="input num"
      type="number"
      value={text}
      min={props.min}
      max={props.max}
      step={props.step}
      disabled={props.disabled}
      style={props.width ? { width: props.width } : undefined}
      onFocus={() => {
        focused.current = true
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        focused.current = false
        apply(e.target.value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
    />
  )

  if (!props.label) return input
  return (
    <label className="field">
      <span>{props.label}</span>
      {input}
    </label>
  )
}

/* ---------------------------- 颜色 ---------------------------- */

export function ColorField(props: {
  label?: string
  value: string
  onChange: (v: string) => void
}): JSX.Element {
  const body = (
    <div className="color-field">
      <input
        type="color"
        value={/^#[0-9a-fA-F]{6}$/.test(props.value) ? props.value : '#000000'}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <input
        className="hex"
        value={props.value}
        spellCheck={false}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={(e) => {
          const v = e.target.value.trim()
          if (!/^#[0-9a-fA-F]{6}$/.test(v)) props.onChange('#000000')
        }}
      />
    </div>
  )
  if (!props.label) return body
  return (
    <div className="field">
      <label>{props.label}</label>
      {body}
    </div>
  )
}

/* ---------------------------- 复选框 ---------------------------- */

export function Check(props: {
  label: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
}): JSX.Element {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  )
}

/* ---------------------------- 空状态 ---------------------------- */

export function Empty(props: { icon?: string; title: string; desc?: ReactNode; children?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      {props.icon && <div className="icon">{props.icon}</div>}
      <div className="title">{props.title}</div>
      {props.desc && <div className="desc">{props.desc}</div>}
      {props.children}
    </div>
  )
}

/* ---------------------------- 提示宿主 ---------------------------- */

const ICONS: Record<string, string> = { info: 'ℹ', ok: '✓', warn: '!', error: '✕' }

export function ToastHost(): JSX.Element {
  const toasts = useToasts()
  return (
    <div className="toast-wrap">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status" onClick={() => dismissToast(t.id)}>
          <span>{ICONS[t.kind]}</span>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}
