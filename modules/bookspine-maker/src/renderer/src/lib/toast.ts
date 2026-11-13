import { useSyncExternalStore } from 'react'

export type ToastKind = 'info' | 'ok' | 'warn' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()
const timers = new Map<number, ReturnType<typeof setTimeout>>()

function emit(): void {
  for (const l of listeners) l()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function getSnapshot(): Toast[] {
  return toasts
}

/** 弹出一条提示，ttl 毫秒后自动消失；ttl <= 0 表示需要手动关闭 */
export function pushToast(kind: ToastKind, message: string, ttl = 3600): number {
  const id = nextId++
  toasts = [...toasts, { id, kind, message }]
  emit()
  if (ttl > 0) {
    timers.set(
      id,
      setTimeout(() => dismissToast(id), ttl)
    )
  }
  return id
}

export function dismissToast(id: number): void {
  const t = timers.get(id)
  if (t) {
    clearTimeout(t)
    timers.delete(id)
  }
  toasts = toasts.filter((x) => x.id !== id)
  emit()
}

export const toast = {
  info: (m: string) => pushToast('info', m),
  ok: (m: string) => pushToast('ok', m),
  warn: (m: string) => pushToast('warn', m),
  error: (m: string) => pushToast('error', m, 6000)
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
