/**
 * Lazily load the Vite IIFE Vue viewer (and its CSS) from the host asset routes.
 */
import { ASSETS_ROUTE } from '../shared/routes.ts'
import type { ViewerApi } from './viewerApi.ts'

const CSS_ID = 'dsh-profiling-report-viewer-css'
const SCRIPT_ID = 'dsh-profiling-report-viewer-js'

let loading: Promise<ViewerApi> | null = null

function injectCss(href: string): Promise<void> {
  if (document.getElementById(CSS_ID)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.id = CSS_ID
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => resolve()
    link.onerror = () => reject(new Error(`failed to load viewer CSS: ${href}`))
    document.head.append(link)
  })
}

function injectScript(src: string): Promise<void> {
  if (window.__DshNpuRepViewer__) return Promise.resolve()
  const existing = document.getElementById(SCRIPT_ID)
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error(`failed to load viewer JS: ${src}`)))
    })
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`failed to load viewer JS: ${src}`))
    document.head.append(script)
  })
}

export function loadViewer(): Promise<ViewerApi> {
  if (window.__DshNpuRepViewer__) return Promise.resolve(window.__DshNpuRepViewer__)
  if (loading) return loading
  loading = (async () => {
    const base = `/${ASSETS_ROUTE}`
    await injectCss(`${base}/viewer.css`)
    await injectScript(`${base}/viewer.js`)
    const api = window.__DshNpuRepViewer__
    if (!api) throw new Error('viewer loaded but window.__DshNpuRepViewer__ missing')
    return api
  })().catch((error) => {
    loading = null
    throw error
  })
  return loading
}

export type { ViewerApi }
