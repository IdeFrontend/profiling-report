/** Host HTTP routes used by the browser half. */
export const HTML_ROUTE = 'api/dsh-profiling-report/html'
export const BYTES_ROUTE = 'api/dsh-profiling-report/bytes'
/**
 * POST body `{ name }` → vendored viewer/wasm/sudu bytes.
 * Cordis `connection.fetch` GET subpaths return 400 in practice; POST matches /bytes.
 */
export const ASSET_ROUTE = 'api/dsh-profiling-report/asset'
/** @deprecated Alias kept for older client strings; prefer ASSET_ROUTE. */
export const ASSETS_ROUTE = ASSET_ROUTE

/** Reject oversized archives (full buffer required by ProfilingReport). */
export const MAX_REPORT_BYTES = 512 * 1024 * 1024
