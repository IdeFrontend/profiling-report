/**
 * Browser-side contract for the Vite IIFE viewer. The host half and the viewer
 * share one definition so the runtime hand-off never drifts from its types;
 * the import is type-only, so it adds nothing to the viewer bundle.
 */
import type {
  ViewerApi,
  ViewerMountProps,
  ViewerReportMeta,
} from '../src/client/viewerApi'

export type { ViewerApi, ViewerMountProps, ViewerReportMeta }

/** Baseline supplied by the host before the first render (chat comparison). */
export type ViewerInitialBaseline = NonNullable<ViewerMountProps['initialBaseline']>

declare global {
  interface Window {
    __DshNpuRepAssetUrls__?: Partial<Record<string, string>>
  }
}
