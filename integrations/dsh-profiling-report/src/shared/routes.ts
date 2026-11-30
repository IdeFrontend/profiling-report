/** Host HTTP routes used by the browser half. */
export const HTML_ROUTE = 'api/dsh-profiling-report/html'
export const BYTES_ROUTE = 'api/dsh-profiling-report/bytes'
/** Static prefix for viewer.js/css, sql-wasm.wasm, sudu-worker.js. */
export const ASSETS_ROUTE = 'api/dsh-profiling-report/assets'

/** Reject oversized archives (full buffer required by ProfilingReport). */
export const MAX_REPORT_BYTES = 512 * 1024 * 1024
