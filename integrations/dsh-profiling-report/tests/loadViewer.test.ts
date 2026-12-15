import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ViewerApi } from '../src/client/viewerApi.ts'

interface FakeElement {
  tag: string
  id: string
  src: string
  async: boolean
  textContent: string
  onload?: () => void
  onerror?: () => void
  removed: boolean
  remove: () => void
}

test('loadViewer injects a fresh script after a load that never defines the API', async () => {
  const globalScope = globalThis as Record<string, unknown>
  const api: ViewerApi = {
    mountProfilingReport() {},
    updateProfilingReport() {},
    unmountProfilingReport() {},
  }
  const attempts: FakeElement[] = []
  const head = {
    children: [] as FakeElement[],
    append(el: FakeElement) {
      head.children.push(el)
      if (el.tag !== 'script') return
      attempts.push(el)
      if (attempts.length === 1) {
        // The first script loads, but never defines window.__DshNpuRepViewer__.
        el.onload?.()
      } else {
        ;(globalScope.window as Record<string, unknown>).__DshNpuRepViewer__ = api
        el.onload?.()
      }
    },
  }
  const documentStub = {
    head,
    getElementById(id: string): FakeElement | null {
      return head.children.find((el) => el.id === id && !el.removed) ?? null
    },
    createElement(tag: string): FakeElement {
      const el: FakeElement = {
        tag,
        id: '',
        src: '',
        async: false,
        textContent: '',
        removed: false,
        remove() {
          el.removed = true
        },
      }
      return el
    },
  }
  globalScope.window = globalScope
  globalScope.document = documentStub

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const name = (JSON.parse(String(init?.body)) as { name: string }).name
    const type = name.endsWith('.wasm')
      ? 'application/wasm'
      : name.endsWith('.css')
        ? 'text/css'
        : 'text/javascript'
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': type } })
  }) as typeof fetch
  try {
    const { loadViewer } = await import('../src/client/loadViewer.ts')

    await assert.rejects(() => loadViewer(), /window\.__DshNpuRepViewer__ missing/)
    assert.equal(attempts.length, 1)
    // The API-less script and its resolved promise must not survive, or the
    // retry would reuse them and replay the same failure forever.
    assert.equal(attempts[0]?.removed, true)
    assert.equal(documentStub.getElementById('dsh-profiling-report-viewer-js'), null)
    assert.equal(globalScope.__DshNpuRepAssetUrls__, undefined)

    const resolved = await loadViewer()
    assert.equal(resolved, api)
    assert.equal(attempts.length, 2)
    assert.equal(attempts[0]?.removed, true)
    assert.equal(attempts[1]?.removed, false)
  } finally {
    globalThis.fetch = originalFetch
    delete globalScope.window
    delete globalScope.document
  }
})
