import type { CannbotPayload, CannbotScope, CannbotSessions } from '@profiling-report'

export interface ViewerReportMeta {
  name: string
  id?: string
  path: string
  collectedAt?: string
}

export interface ViewerMountProps {
  source: ArrayBuffer | Uint8Array
  reportMeta: ViewerReportMeta
  locale?: string
  cannbotSessions?: CannbotSessions
  /** Absolute URL for Sudu worker (Source tab). */
  suduWorkerUrl?: string
  onCannbotRequest?: (payload: CannbotPayload) => void
  onCannbotStop?: (scope: CannbotScope) => void
  onPerformOptimization?: (payload: { report_path: string; op_name: string }) => void
  onOpenCannwork?: () => void
  onOpenUserGuide?: (url: string) => void
  onViewFullCsv?: (payload: { fileName: string; text: string }) => void
  onReady?: () => void
  onError?: (message: string) => void
}

export interface ViewerApi {
  mountProfilingReport: (el: HTMLElement, props: ViewerMountProps) => void
  updateProfilingReport: (el: HTMLElement, patch: Partial<ViewerMountProps>) => void
  unmountProfilingReport: (el: HTMLElement) => void
}

declare global {
  interface Window {
    __DshNpuRepViewer__?: ViewerApi
    __DshNpuRepAssetUrls__?: Partial<Record<string, string>>
  }
}
