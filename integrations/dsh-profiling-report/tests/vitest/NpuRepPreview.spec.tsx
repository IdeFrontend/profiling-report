import { act, createElement } from 'react'
import type { Root } from 'react-dom/client'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DICTS, formatMessage, type Translate } from '../../src/client/i18n.ts'
import { buildCannbotInjectText } from '../../src/client/cannbotBridge.ts'
import { NpuRepPreview, type PreviewProps } from '../../src/client/NpuRepPreview.tsx'
import { fetchReportBytes } from '../../src/client/fetchReportBytes.ts'
import { getViewerAssetUrls, loadViewer } from '../../src/client/loadViewer.ts'
import { waitForQueuedTurn } from '../../src/client/queuedTurn.ts'
import type { ViewerApi } from '../../src/client/viewerApi.ts'

vi.mock('../../src/client/fetchReportBytes.ts', () => ({
  fetchReportBytes: vi.fn(),
}))

vi.mock('../../src/client/loadViewer.ts', () => ({
  getViewerAssetUrls: vi.fn(),
  loadViewer: vi.fn(),
}))

vi.mock('../../src/client/queuedTurn.ts', () => ({
  waitForQueuedTurn: vi.fn(),
}))

const t: Translate = (key, params) => formatMessage(DICTS.en[key] ?? key, params)
const mountedRoots: Array<{ root: Root; container: HTMLElement }> = []

function makeProps(overrides: Partial<PreviewProps> = {}): PreviewProps {
  return {
    filePath: '/work/report.npu-rep',
    mintRequestId: () => 'minted-1',
    t,
    ...overrides,
  }
}

function renderPreview(props: PreviewProps): { container: HTMLElement; unmount: () => void } {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const entry = { root, container }
  mountedRoots.push(entry)
  act(() => {
    root.render(createElement(NpuRepPreview, props))
  })
  return {
    container,
    unmount: () => {
      const index = mountedRoots.indexOf(entry)
      if (index >= 0) mountedRoots.splice(index, 1)
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await Promise.resolve()
  })
}

function click(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response
}

function mockViewerApi(): ViewerApi & {
  mountProfilingReport: ReturnType<typeof vi.fn>
  updateProfilingReport: ReturnType<typeof vi.fn>
  unmountProfilingReport: ReturnType<typeof vi.fn>
} {
  return {
    mountProfilingReport: vi.fn(),
    updateProfilingReport: vi.fn(),
    unmountProfilingReport: vi.fn(),
  }
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.resetAllMocks()
  delete window.__DSH_NPU_REP_PREVIEW__
  mocked(fetchReportBytes).mockResolvedValue({
    buffer: new ArrayBuffer(2),
    path: '/work/report.npu-rep',
    name: 'report.npu-rep',
    transport: 'binary',
  })
  mocked(loadViewer).mockResolvedValue(mockViewerApi())
  mocked(getViewerAssetUrls).mockReturnValue(null)
  mocked(waitForQueuedTurn).mockResolvedValue(true)
})

afterEach(() => {
  while (mountedRoots.length > 0) {
    const entry = mountedRoots.pop()!
    act(() => { entry.root.unmount() })
    entry.container.remove()
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.__DSH_NPU_REP_PREVIEW__
})

function mocked<T>(fn: T) {
  return fn as unknown as T & {
    mockResolvedValue: (value: unknown) => void
    mockRejectedValue: (error: unknown) => void
    mockReturnValue: (value: unknown) => void
    mockImplementation: (fn: (...args: never[]) => unknown) => void
    mock: { calls: unknown[][] }
  }
}

async function renderReadyIframe(mintRequestId: () => string = () => 'token-1') {
  window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
    ok: true,
    html: '<html><head><title>report</title></head><body>ok</body></html>',
    htmlPath: '/work/out/report.html',
  }))
  vi.stubGlobal('fetch', fetchMock)
  const onLoaded = vi.fn()
  const onFailed = vi.fn()
  const view = renderPreview(makeProps({ mintRequestId, onLoaded, onFailed }))
  await flush()
  const iframe = view.container.querySelector('iframe')!
  return { ...view, iframe, fetchMock, onLoaded, onFailed }
}

function dispatchOutbound(iframe: HTMLIFrameElement, data: unknown, source = iframe.contentWindow) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source }))
  })
}

describe('NpuRepPreview missing path', () => {
  it('shows the missing path error and calls onFailed', async () => {
    const onFailed = vi.fn()
    const { container } = renderPreview(makeProps({ filePath: undefined, onFailed }))
    await flush()
    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('Could not open this report')
    expect(container.textContent).toContain(DICTS.en.missingPath)
    expect(container.textContent).toContain(DICTS.en.retry)
  })
})

describe('NpuRepPreview iframe convert', () => {
  it('converts HTML, injects the embed bootstrap, creates a blob URL and calls onLoaded', async () => {
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value: Blob | MediaSource) => {
      blobs.push(value as Blob)
      return 'blob:report-1'
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const minted = vi.fn(() => 'token-1')
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      ok: true,
      html: '<html><head><title>report</title></head><body>ok</body></html>',
      htmlPath: '/work/out/report.html',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const onLoaded = vi.fn()
    const view = renderPreview(makeProps({
      sessionId: 'sess-1',
      locale: 'zh-CN',
      mintRequestId: minted,
      onLoaded,
    }))
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/dsh-profiling-report/html')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      input: '/work/report.npu-rep',
      sessionId: 'sess-1',
      locale: 'zh-CN',
    })
    expect(blobs).toHaveLength(1)
    const html = await blobs[0]!.text()
    expect(html).toContain('window.__DSH_EMBED_ORIGIN__=')
    expect(html).toContain('window.__DSH_EMBED_TOKEN__="token-1"')
    expect(html.indexOf('window.__DSH_EMBED_ORIGIN__')).toBeLessThan(html.indexOf('</head>'))
    const iframe = view.container.querySelector('iframe')!
    expect(iframe.getAttribute('src')).toBe('blob:report-1')
    expect(iframe.getAttribute('title')).toBe(DICTS.en.previewTitle)
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(onLoaded).toHaveBeenCalledTimes(1)
    expect(minted).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:report-1')
  })

  it('shows an HTTP failure and retries into a successful convert', async () => {
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:retry-ok')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ok: false, error: { message: 'server exploded' } }, false, 500))
      .mockResolvedValueOnce(jsonResponse({
        ok: true,
        html: '<html><head></head><body>ok</body></html>',
        htmlPath: '/work/ok.html',
      }))
    vi.stubGlobal('fetch', fetchMock)
    const onFailed = vi.fn()
    const onLoaded = vi.fn()
    const { container } = renderPreview(makeProps({ onFailed, onLoaded }))
    await flush()

    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain(DICTS.en.convertFailed)
    expect(container.textContent).toContain('server exploded')
    expect(container.textContent).toContain(DICTS.en.hint)
    const button = [...container.querySelectorAll('button')].find((el) => el.textContent === DICTS.en.retry)!
    expect(button).toBeDefined()

    click(button)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe('blob:retry-ok')
    expect(onLoaded).toHaveBeenCalledTimes(1)
  })

  it('uses the default locale and HTTP status fallback when no error message exists', async () => {
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: false }, false, 502))
    vi.stubGlobal('fetch', fetchMock)
    const { container } = renderPreview(makeProps({ locale: undefined }))
    await flush()
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body)).locale).toBe('en')
    expect(container.textContent).toContain('convert failed (HTTP 502)')
  })
})

describe('NpuRepPreview outbound messages and confirmation', () => {
  it('opens the pending payload modal, truncates over 2000 chars and cancels on backdrop', async () => {
    const { container, iframe, } = await renderReadyIframe()
    const payload = { scope: 'compute', prompt: 'x'.repeat(2100) }
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload,
    })
    await flush()

    const modal = container.querySelector('[data-testid="cannbot-confirm"]')!
    expect(modal).not.toBeNull()
    expect(modal.textContent).toContain('compute')
    const preview = container.querySelector('[data-testid="cannbot-payload-preview"]')!
    expect(preview.textContent!.endsWith('\n…')).toBe(true)
    expect(preview.textContent!.length).toBe(2002)
    const toggle = container.querySelector('[data-testid="cannbot-payload-toggle"]')!
    expect(toggle.textContent).toBe(DICTS.en.cannbotShowFull)
    click(toggle)
    expect(container.querySelector('[data-testid="cannbot-payload-preview"]')!.textContent)
      .toBe(buildCannbotInjectText(payload))
    expect(container.querySelector('[data-testid="cannbot-payload-toggle"]')!.textContent)
      .toBe(DICTS.en.cannbotShowLess)
    click(container.querySelector('[data-testid="cannbot-payload-toggle"]')!)
    expect(container.querySelector('[data-testid="cannbot-payload-preview"]')!.textContent!.length)
      .toBe(2002)

    const backdrop = container.querySelector('.dpr-cbmodal-backdrop')!
    click(modal)
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).not.toBeNull()
    click(backdrop)
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).toBeNull()
  })

  it('ignores messages from other sources and handles open/optimize/stop messages', async () => {
    const { container, iframe } = await renderReadyIframe()
    const post = vi.spyOn(iframe.contentWindow!, 'postMessage')
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'memory' },
    }, null)
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).toBeNull()
    dispatchOutbound(iframe, { source: 'other', v: 1, type: 'open-cannwork' })
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).toBeNull()

    dispatchOutbound(iframe, { source: 'npu-rep-html', v: 1, type: 'open-cannwork' })
    await flush()
    expect(container.querySelector('[data-testid="cannbot-confirm"]')!.textContent).toContain('open')
    click(container.querySelector('.dpr-cbmodal-close')!)
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).toBeNull()

    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'perform-optimization',
      payload: { report_path: '/work/r.rep', op_name: 'Add' },
    })
    await flush()
    expect(container.querySelector('[data-testid="cannbot-confirm"]')!.textContent).toContain('optimize')
    click(container.querySelector('.dpr-cbmodal-close')!)

    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'open-cannbot-stop',
      payload: 'memory',
    })
    await flush()
    expect(post).toHaveBeenCalled()
    const lastCall = post.mock.calls.at(-1)!
    expect(lastCall[0]).toMatchObject({
      type: 'cannbot-sessions',
      sessions: { memory: { status: 'stopped' } },
    })
  })

  it('reports missing session without sending', async () => {
    const { container, iframe } = await renderReadyIframe()
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'summary' },
    })
    await flush()
    click(container.querySelector('[data-testid="cannbot-confirm-send"]')!)
    await flush()
    expect(container.textContent).toContain(DICTS.en.cannbotNoSession)
    expect(container.querySelector('[data-testid="cannbot-confirm"]')).toBeNull()
  })

  it('shows the no-remote banner when promptSession is unavailable', async () => {
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:no-remote')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      ok: true,
      html: '<html><head></head><body></body></html>',
      htmlPath: '/out.html',
    })))
    const view = renderPreview(makeProps({ sessionId: 'sess-1' }))
    await flush()
    const iframe = view.container.querySelector('iframe')!
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'summary' },
    })
    await flush()
    click(view.container.querySelector('[data-testid="cannbot-confirm-send"]')!)
    await flush()
    expect(view.container.textContent).toContain(DICTS.en.cannbotNoRemote)
  })

  it('sends a queued prompt and tracks the turn to completion', async () => {
    let nextId = 0
    const mintRequestId = () => `id-${++nextId}`
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:send')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      ok: true,
      html: '<html><head></head><body></body></html>',
      htmlPath: '/out.html',
    })))
    const promptSession = vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } })
    const waitForSession = vi.fn()
    const view = renderPreview(makeProps({
      sessionId: 'sess-1',
      mintRequestId,
      promptSession,
      waitForSession,
    }))
    await flush()
    const iframe = view.container.querySelector('iframe')!
    const post = vi.spyOn(iframe.contentWindow!, 'postMessage')
    const payload = { scope: 'compute', prompt: 'analyze' }
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload,
    })
    await flush()
    click(view.container.querySelector('[data-testid="cannbot-confirm-send"]')!)
    await flush()

    expect(promptSession).toHaveBeenCalledTimes(1)
    expect(promptSession).toHaveBeenCalledWith({
      requestId: 'id-2',
      sessionId: 'sess-1',
      mode: 'queue',
      content: [{ type: 'text', text: buildCannbotInjectText(payload) }],
    })
    expect(mocked(waitForQueuedTurn).mock.calls[0]![0]).toMatchObject({
      wait: waitForSession,
      requestId: 'id-2',
      sessionId: 'sess-1',
    })
    expect(view.container.textContent).toContain(DICTS.en.cannbotSent)
    const posted = post.mock.calls.map((call) => call[0] as { sessions?: Record<string, { status?: string; sessionId?: string }> })
    expect(posted.some((msg) => msg.sessions?.compute?.status === 'running')).toBe(true)
    expect(posted.some((msg) => msg.sessions?.compute?.status === 'completed')).toBe(true)
    expect(posted.at(-1)?.sessions?.compute).toEqual({ sessionId: 'id-2', status: 'completed' })
  })

  it('reports a prompt failure result and a rejected prompt', async () => {
    window.__DSH_NPU_REP_PREVIEW__ = 'iframe'
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fail')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      ok: true,
      html: '<html><head></head><body></body></html>',
      htmlPath: '/out.html',
    })))
    const promptSession = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'E_BUSY', message: 'busy' } })
      .mockRejectedValueOnce(new Error('offline'))
    const view = renderPreview(makeProps({ sessionId: 'sess-1', promptSession }))
    await flush()
    const iframe = view.container.querySelector('iframe')!
    const post = vi.spyOn(iframe.contentWindow!, 'postMessage')
    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'compute' },
    })
    await flush()
    click(view.container.querySelector('[data-testid="cannbot-confirm-send"]')!)
    await flush()
    expect(view.container.textContent).toContain(`${DICTS.en.cannbotFailed}: E_BUSY — busy`)
    expect(post.mock.calls.some((call) => (
      (call[0] as { sessions?: Record<string, { status?: string }> }).sessions?.compute?.status === 'error'
    ))).toBe(true)

    dispatchOutbound(iframe, {
      source: 'npu-rep-html',
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'compute' },
    })
    await flush()
    click(view.container.querySelector('[data-testid="cannbot-confirm-send"]')!)
    await flush()
    expect(view.container.textContent).toContain(`${DICTS.en.cannbotFailed}: Error: offline`)
    expect(promptSession).toHaveBeenCalledTimes(2)
  })
})

describe('NpuRepPreview native mount', () => {
  it('mounts with a baseline and unmounts the viewer on cleanup', async () => {
    const api = mockViewerApi()
    mocked(loadViewer).mockResolvedValue(api)
    mocked(getViewerAssetUrls).mockReturnValue({
      css: 'inline',
      js: 'blob:js',
      wasm: 'blob:wasm',
      sudu: 'blob:sudu',
    })
    const currentBuffer = new ArrayBuffer(1)
    const baselineBuffer = new ArrayBuffer(2)
    mocked(fetchReportBytes).mockImplementation(async (path: string) => ({
      buffer: path === '/work/base.rep' ? baselineBuffer : currentBuffer,
      path,
      name: path.split('/').pop(),
      transport: 'binary' as const,
    }))
    const onLoaded = vi.fn()
    const view = renderPreview(makeProps({
      filePath: '/work/current.rep',
      baselinePath: '/work/base.rep',
      baselineOperatorId: 'op-1',
      locale: 'zh-CN',
      sessionId: 'sess-1',
      onLoaded,
    }))
    await flush()

    expect(fetchReportBytes).toHaveBeenCalledTimes(2)
    expect(mocked(fetchReportBytes).mock.calls[0]![0]).toBe('/work/current.rep')
    expect(mocked(fetchReportBytes).mock.calls[1]![0]).toBe('/work/base.rep')
    expect(api.mountProfilingReport).toHaveBeenCalledTimes(1)
    const [el, mountProps] = api.mountProfilingReport.mock.calls[0] as [HTMLElement, Record<string, unknown> & { onError: (message: string) => void }]
    expect(el).toBeInstanceOf(HTMLElement)
    expect(view.container.contains(el)).toBe(true)
    expect(mountProps.source).toBe(currentBuffer)
    expect(mountProps.reportMeta).toEqual({
      name: 'current.rep',
      id: 'current.rep',
      path: '/work/current.rep',
    })
    expect(mountProps.locale).toBe('zh-CN')
    expect(mountProps.initialBaseline).toEqual({
      name: 'base.rep',
      path: '/work/base.rep',
      bytes: baselineBuffer,
      operatorId: 'op-1',
    })
    expect(mountProps.suduWorkerUrl).toBe('blob:sudu')
    expect(mountProps.cannbotSessions).toEqual({})
    expect(onLoaded).toHaveBeenCalledTimes(1)
    expect(view.container.querySelector('[data-testid="npu-rep-viewer-host"]')!.getAttribute('style')).toBeNull()

    act(() => { mountProps.onError('boom') })
    expect(view.container.textContent).toContain(`${DICTS.en.viewerError}: boom`)

    view.unmount()
    expect(api.unmountProfilingReport).toHaveBeenCalledTimes(1)
    expect(api.unmountProfilingReport).toHaveBeenCalledWith(el)
  })

  it('shows a native load failure without the iframe hint', async () => {
    mocked(fetchReportBytes).mockRejectedValue(new Error('bytes failed'))
    const onFailed = vi.fn()
    const { container } = renderPreview(makeProps({ onFailed }))
    await flush()
    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain(DICTS.en.loadFailed)
    expect(container.textContent).toContain('bytes failed')
    expect(container.textContent).not.toContain(DICTS.en.hint)
  })
})
