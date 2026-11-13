/** 主进程 ↔ 渲染进程之间共享的类型定义 */

export interface FileInfo {
  path: string
  name: string
  size: number
  mtime: number
}

/** 图库条目：主进程在导入时就把缩略图和尺寸算好，渲染层只负责展示 */
export interface LibraryEntry extends FileInfo {
  id: string
  ext: string
  width: number
  height: number
  /** 缩略图 dataURL（JPEG，体积小） */
  thumb: string
  /** 文件已不存在时为 true */
  missing?: boolean
}

export interface ImportResult {
  canceled: boolean
  entries: LibraryEntry[]
  /** 无法解析的图片路径，用于给出提示 */
  failed: string[]
}

export interface SaveImageRequest {
  /** canvas.toDataURL() 的结果 */
  dataUrl: string
  defaultName: string
  /** 'png' | 'jpeg' */
  format: 'png' | 'jpeg'
}

export interface SaveImageResult {
  canceled: boolean
  filePath?: string
  error?: string
}

export interface ReadImageResult {
  ok: boolean
  dataUrl?: string
  error?: string
}

/** 上传书脊到「书架」app（bookshelf）：主进程把它写进共享收件箱，书架那边监听到就自动收下 */
export interface UploadSpineRequest {
  uploadId?: string | null
  /** canvas.toDataURL() 的结果 */
  dataUrl: string
  /** 文件名词干（书名或书脊名），非法字符会被替换 */
  name?: string
  /** 'png' | 'jpeg' */
  format: 'png' | 'jpeg'
}

export interface UploadSpineResult {
  unbound?: boolean
  ok: boolean
  /** 写入的收件箱文件路径 */
  filePath?: string
  error?: string
}

export interface RecentState {
  recent: string[]
}
