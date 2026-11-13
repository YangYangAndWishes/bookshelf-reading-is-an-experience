import type { BsmApi } from '@shared/api'

declare global {
  interface Window {
    bsm: BsmApi
  }
}

export {}
