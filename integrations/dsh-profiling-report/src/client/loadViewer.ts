/**
 * Lazily load the Vite IIFE Vue viewer via POST /asset (Cordis GET subpaths 400).
 * Injects CSS/JS from blob URLs and publishes wasm/sudu blob URLs for the viewer.
 */
import { ASSET_ROUTE } from '../shared/routes.ts'
import type { ViewerApi } from './viewerApi.ts'

const CSS_ID = 'dsh-profiling-report-viewer-css'
const SCRIPT_ID = 'dsh-profiling-report-viewer-js'

export interface ViewerAssetUrls {
  css: string
  js: string
  wasm: string
  sudu: string
}

declare global {
  interface Window {
    /** Blob URLs for sql.js / Sudu consumed by the viewer IIFE. */
    __DshNpuRepAssetUrls__?: Partial<Record<string, string>>
  }
}

let loading: Promise<ViewerApi> | null = null
let scriptPromise: Promise<void> | null = null
let assetUrls: ViewerAssetUrls | null = null

async function fetchAsset(name: string): Promise<{ buffer: ArrayBuffer; type: string }> {
  const res = await fetch(`/${ASSET_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json() as { error?: { message?: string } }
      if (body?.error?.message) detail = body.error.message
    } catch { /* ignore */ }
    throw new Error(`failed to load asset ${name}: ${detail}`)
  }
  const type = res.headers.get('content-type') || 'application/octet-stream'
  const buffer = await res.arrayBuffer()
  return { buffer, type }
}

function injectCssText(cssText: string): void {
  if (document.getElementById(CSS_ID)) return
  const style = document.createElement('style')
  style.id = CSS_ID
  style.textContent = cssText
  document.head.append(style)
}

/** Drop the injected element and promise so a retry creates a fresh <script>. */
function resetScriptInjection(): void {
  document.getElementById(SCRIPT_ID)?.remove()
  scriptPromise = null
}

function injectScriptBlob(url: string): Promise<void> {
  // The API check dedupes double injection; scriptPromise dedupes concurrent
  // loads and keeps a resolved load reusable.
  if (window.__DshNpuRepViewer__) return Promise.resolve()
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.src = url
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      // Re-binding to the failed element would wait forever on events that
      // already fired, so drop it before a retry can reuse it.
      resetScriptInjection()
      reject(new Error('failed to load viewer JS blob'))
    }
    document.head.append(script)
  })
  return scriptPromise
}

export function getViewerAssetUrls(): ViewerAssetUrls | null {
  return assetUrls
}

export function loadViewer(): Promise<ViewerApi> {
  if (window.__DshNpuRepViewer__ && assetUrls) return Promise.resolve(window.__DshNpuRepViewer__)
  if (loading) return loading
  loading = (async () => {
    const [css, js, wasm, sudu] = await Promise.all([
      fetchAsset('viewer.css'),
      fetchAsset('viewer.js'),
      fetchAsset('sql-wasm.wasm'),
      fetchAsset('sudu-worker.js'),
    ])
    const cssText = new TextDecoder().decode(css.buffer)
    injectCssText(cssText)

    const jsUrl = URL.createObjectURL(new Blob([js.buffer], { type: js.type || 'text/javascript' }))
    const wasmUrl = URL.createObjectURL(new Blob([wasm.buffer], { type: 'application/wasm' }))
    const suduUrl = URL.createObjectURL(new Blob([sudu.buffer], { type: sudu.type || 'text/javascript' }))
    try {
      await injectScriptBlob(jsUrl)
      const api = window.__DshNpuRepViewer__
      if (!api) {
        // The script loaded without defining the API: drop it and clear the
        // resolved scriptPromise, otherwise every retry replays this failure.
        resetScriptInjection()
        throw new Error('viewer loaded but window.__DshNpuRepViewer__ missing')
      }
      // Publish the URLs only once the script actually loaded, so a failed
      // attempt leaves no stale blob URLs behind for the next retry.
      assetUrls = { css: 'inline', js: jsUrl, wasm: wasmUrl, sudu: suduUrl }
      window.__DshNpuRepAssetUrls__ = {
        // sql.js' browser export requests sql-wasm-browser.wasm; the vendored
        // asset is the byte-identical sql-wasm.wasm, so publish both names.
        'sql-wasm.wasm': wasmUrl,
        'sql-wasm-browser.wasm': wasmUrl,
        'sudu-worker.js': suduUrl,
      }
      return api
    } catch (error) {
      URL.revokeObjectURL(jsUrl)
      URL.revokeObjectURL(wasmUrl)
      URL.revokeObjectURL(suduUrl)
      throw error
    }
  })().catch((error) => {
    loading = null
    assetUrls = null
    delete window.__DshNpuRepAssetUrls__
    throw error
  })
  return loading
}

export type { ViewerApi }
