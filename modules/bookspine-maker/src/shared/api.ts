import type {
  ImportResult,
  LibraryEntry,
  ReadImageResult,
  SaveImageRequest,
  SaveImageResult,
  UploadSpineRequest,
  UploadSpineResult
} from './ipc'

/** 主进程菜单 → 渲染层的动作指令 */
export type MenuAction =
  | { type: 'goto'; module: ModuleId }
  | { type: 'importFiles' }
  | { type: 'importFolder' }
  | { type: 'save' }
  | { type: 'reset' }

export type ModuleId = 'library' | 'rectify' | 'compose'

/**
 * 通过 contextBridge 暴露给渲染层的全部能力。
 * 主进程（preload）与渲染层共用这一份契约，任何一侧漏实现都会被 TS 抓到。
 */
export interface BsmApi {
  /** 弹出资源管理器多选对话框导入图片 */
  importFiles(): Promise<ImportResult>
  /** 导入整个文件夹（可选递归子目录） */
  importFolder(recursive: boolean): Promise<ImportResult>
  /** 导入已知绝对路径（拖拽场景） */
  importPaths(paths: string[], recursive?: boolean): Promise<ImportResult>
  /** 启动时恢复上次的图库 */
  restoreLibrary(): Promise<LibraryEntry[]>
  /** 持久化图库路径列表 */
  persistLibrary(paths: string[]): Promise<void>

  /** 读取原图为 dataURL（模块二的输入） */
  readImage(filePath: string): Promise<ReadImageResult>
  refreshEntry(filePath: string): Promise<LibraryEntry | null>
  exists(filePath: string): Promise<boolean>

  /** 弹出「保存图片」对话框并写盘 */
  saveImageDialog(req: SaveImageRequest): Promise<SaveImageResult>
  /** 写入指定路径 */
  writeImage(filePath: string, dataUrl: string): Promise<SaveImageResult>
  /** 生成不冲突的文件名 */
  uniquePath(dir: string, base: string, ext: string): Promise<string>
  /** 默认导出目录 */
  defaultOutputDir(sourcePath?: string): Promise<string>

  showItemInFolder(p: string): void
  openPath(p: string): Promise<string>
  /** 删除到回收站 */
  trash(paths: string[]): Promise<{ ok: boolean; error?: string }>
  appInfo(): Promise<{ version: string; userData: string }>

  /** 保存文本（书脊工程文件） */
  saveTextDialog(defaultName: string, text: string): Promise<SaveImageResult>
  /** 打开文本（书脊工程文件），取消时 text 为 undefined */
  openTextDialog(): Promise<{ canceled: boolean; text?: string; filePath?: string; error?: string }>

  /**
   * 把当前结果上传到「书架」app：写入双方约定的共享收件箱目录，
   * 书架那边监听到新文件就自动收下并设为该书书脊（不影响本 app 自己的保存功能）。
   */
  beginShelfUpload(): Promise<{ok: boolean; uploadId?: string | null; error?: string}>
  cancelShelfUpload(id: string): Promise<{ok: boolean}>
  uploadToShelf(req: UploadSpineRequest): Promise<UploadSpineResult>

  /** Electron 32+ 用 webUtils 取拖拽文件的绝对路径 */
  getPathForFile(file: File): string
  /** 订阅菜单动作，返回取消订阅函数 */
  onMenu(cb: (action: MenuAction) => void): () => void
}
