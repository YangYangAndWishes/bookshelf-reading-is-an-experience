import type { ModuleId } from '@shared/api'
import type { LibraryEntry } from '@shared/ipc'

/** 从图库送入模块二的作业 */
export interface RectifyJob {
  entry: LibraryEntry
  dataUrl: string
  /** 每次送入都换一个 token，模块二靠它判断是新作业 */
  token: number
}

/** 送入模块三的种子图片 */
export interface ComposeSeed {
  name: string
  dataUrl: string
  width: number
  height: number
  origin: 'rectify' | 'library' | 'file'
}

export interface ActionRegistry {
  save?: () => void
  reset?: () => void
}

export type RegisterActions = (id: ModuleId, reg: ActionRegistry) => () => void

export type { LibraryEntry }
