import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const hoisted = vi.hoisted(() => ({
  locateFile: undefined as ((file: string) => string) | undefined,
  mountCount: 0,
  unmountCount: 0,
}))

vi.mock('@profiling-report', () => ({
  configurePcSamplingSql: (options: { locateFile: (file: string) => string }) => {
    hoisted.locateFile = options.locateFile
  },
}))

vi.mock('../../viewer/HostApp.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'HostAppStub',
      props: {
        model: { type: Object, required: true },
      },
      setup(props) {
        vue.onMounted(() => { hoisted.mountCount += 1 })
        vue.onUnmounted(() => { hoisted.unmountCount += 1 })
        return () => vue.h('div', { class: 'host-stub' }, String((props.model as { reportMeta?: { name?: string } }).reportMeta?.name ?? ''))
      },
    }),
  }
})

type ViewerModule = typeof import('../../viewer/main.ts')
let viewer: ViewerModule

beforeAll(async () => {
  viewer = await import('../../viewer/main.ts')
})

beforeEach(() => {
  hoisted.mountCount = 0
  hoisted.unmountCount = 0
  delete window.__DshNpuRepAssetUrls__
})

function props(name: string) {
  return {
    source: new ArrayBuffer(4),
    reportMeta: { name, path: `/work/${name}` },
  }
}

describe('viewer locateFile', () => {
  it('maps published blob URLs and sql-wasm aliases', () => {
    const locateFile = hoisted.locateFile
    expect(locateFile).toBeTypeOf('function')
    window.__DshNpuRepAssetUrls__ = {
      'sql-wasm.wasm': 'blob:sql-wasm',
      'sudu-worker.js': 'blob:sudu',
    }
    expect(locateFile!('sudu-worker.js')).toBe('blob:sudu')
    expect(locateFile!('sql-wasm-browser.wasm')).toBe('blob:sql-wasm')
    expect(locateFile!('sql-wasm.wasm')).toBe('blob:sql-wasm')
  })

  it('falls back to standalone wasm or the API asset path', () => {
    const locateFile = hoisted.locateFile!
    expect(locateFile('sql-wasm.wasm')).toBe('/sqljs/sql-wasm.wasm')
    expect(locateFile('other.wasm')).toBe('/api/dsh-profiling-report/asset/other.wasm')
    window.__DshNpuRepAssetUrls__ = { 'sql-wasm.wasm': 'blob:sql-wasm' }
    expect(locateFile('missing.bin')).toBe('/api/dsh-profiling-report/asset/missing.bin')
  })
})

describe('viewer mount lifecycle', () => {
  it('exposes the API on window and mounts the host app', () => {
    const el = document.createElement('div')
    document.body.append(el)
    expect(viewer.mountProfilingReport).toBeTypeOf('function')
    viewer.mountProfilingReport(el, props('alpha.rep'))
    expect(window.__DshNpuRepViewer__).toBeDefined()
    expect(window.__DshNpuRepViewer__?.mountProfilingReport).toBe(viewer.mountProfilingReport)
    expect(hoisted.mountCount).toBe(1)
    expect(el.textContent).toBe('alpha.rep')
  })

  it('updates an existing mount and ignores a missing one', async () => {
    const el = document.createElement('div')
    viewer.updateProfilingReport(el, { locale: 'zh-CN' })
    viewer.mountProfilingReport(el, props('alpha.rep'))
    viewer.updateProfilingReport(el, { reportMeta: { name: 'beta.rep', path: '/work/beta.rep' } })
    await nextTick()
    expect(el.textContent).toBe('beta.rep')
  })

  it('unmounts an existing mount and ignores a missing one', () => {
    const el = document.createElement('div')
    viewer.unmountProfilingReport(el)
    viewer.mountProfilingReport(el, props('alpha.rep'))
    viewer.unmountProfilingReport(el)
    expect(hoisted.unmountCount).toBe(1)
    expect(el.childNodes.length).toBe(0)
    viewer.unmountProfilingReport(el)
    expect(hoisted.unmountCount).toBe(1)
  })

  it('replaces the app when mounting the same host twice', () => {
    const el = document.createElement('div')
    document.body.append(el)
    viewer.mountProfilingReport(el, props('alpha.rep'))
    viewer.mountProfilingReport(el, props('beta.rep'))
    expect(hoisted.mountCount).toBe(2)
    expect(hoisted.unmountCount).toBe(1)
    expect(el.textContent).toBe('beta.rep')
    viewer.unmountProfilingReport(el)
    expect(hoisted.unmountCount).toBe(2)
  })
})
