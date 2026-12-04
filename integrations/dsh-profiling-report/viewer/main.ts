/**
 * IIFE Vue viewer for DSH: mount ProfilingReport into a host element.
 * Loaded at runtime via /api/dsh-profiling-report/assets/viewer.js — never
 * imported into the Cordis React client bundle.
 */
import { createApp, h, reactive, type App } from 'vue'
import { configurePcSamplingSql } from '@profiling-report'
import HostApp from './HostApp.vue'
import type { ViewerApi, ViewerMountProps } from './types'
configurePcSamplingSql({
  // Prefer blob URLs published by the React host (POST /asset → blob);
  // fall back to a same-origin path only for standalone debugging.
  locateFile: (file: string) => {
    const mapped = window.__DshNpuRepAssetUrls__?.[file]
    if (mapped) return mapped
    return `/api/dsh-profiling-report/asset/${file}`
  },
})

interface MountRecord {
  app: App
  model: ViewerMountProps
}

const mounts = new WeakMap<HTMLElement, MountRecord>()

function mountProfilingReport(el: HTMLElement, props: ViewerMountProps): void {
  unmountProfilingReport(el)
  const model = reactive({ ...props }) as ViewerMountProps
  const app = createApp({
    render: () => h(HostApp, { model }),
  })
  app.mount(el)
  mounts.set(el, { app, model })
}

function updateProfilingReport(el: HTMLElement, patch: Partial<ViewerMountProps>): void {
  const record = mounts.get(el)
  if (!record) return
  Object.assign(record.model, patch)
}

function unmountProfilingReport(el: HTMLElement): void {
  const record = mounts.get(el)
  if (!record) return
  record.app.unmount()
  mounts.delete(el)
  el.replaceChildren()
}

const api: ViewerApi = {
  mountProfilingReport,
  updateProfilingReport,
  unmountProfilingReport,
}

window.__DshNpuRepViewer__ = api

export { mountProfilingReport, updateProfilingReport, unmountProfilingReport }
