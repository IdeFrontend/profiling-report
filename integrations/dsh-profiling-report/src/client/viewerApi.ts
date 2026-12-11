/**
 * Browser-side contract for the Vite IIFE viewer.
 * Kept local so Cordis client-purity never resolves `@huawei/profiling-report`.
 */

export interface ViewerReportMeta {
  name: string
  id?: string
  path: string
  collectedAt?: string
}

export type CannbotSessionStatus = 'running' | 'completed' | 'stopped' | 'error' | 'unknown'

export type CannbotSessions = Partial<Record<string, {
  sessionId?: string
  status?: CannbotSessionStatus
}>>

export interface ViewerMountProps {
  source: ArrayBuffer | Uint8Array
  reportMeta: ViewerReportMeta
  locale?: string
  cannbotSessions?: CannbotSessions
  /** Baseline supplied by the host before the first render (chat comparison). */
  initialBaseline?: {
    name: string
    path?: string
    bytes: ArrayBuffer | Uint8Array
    operatorId?: string
    pickedAt?: number
  }
  suduWorkerUrl?: string
  onCannbotRequest?: (payload: unknown) => void
  onCannbotStop?: (scope: string) => void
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
  }
}
