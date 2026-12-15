/**
 * Preview transport: native Vue mount (default) or legacy HTML iframe convert.
 * Override at runtime with `window.__DSH_NPU_REP_PREVIEW__ = 'iframe' | 'native'`.
 */
export type PreviewMode = 'native' | 'iframe'

declare global {
  interface Window {
    __DSH_NPU_REP_PREVIEW__?: PreviewMode
  }
}

/** Default after native path ships; set to iframe only for emergency rollback. */
export const DEFAULT_PREVIEW_MODE: PreviewMode = 'native'

export function resolvePreviewMode(
  override?: PreviewMode | string | null,
): PreviewMode {
  if (override === 'iframe' || override === 'native') return override
  if (typeof window !== 'undefined') {
    const w = window.__DSH_NPU_REP_PREVIEW__
    if (w === 'iframe' || w === 'native') return w
  }
  return DEFAULT_PREVIEW_MODE
}
