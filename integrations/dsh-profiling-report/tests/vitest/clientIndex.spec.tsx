import { act, createElement, type ReactElement } from 'react'
import type { Root } from 'react-dom/client'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMPARE_DESCRIPTOR_EXTENSION } from '../../src/shared/compareDescriptor.ts'
import { DICTS } from '../../src/client/i18n.ts'
import { fetchReportBytes } from '../../src/client/fetchReportBytes.ts'
import * as clientModule from '../../src/client/index.ts'

const hoisted = vi.hoisted(() => ({
  previewProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('../../src/client/fetchReportBytes.ts', () => ({
  fetchReportBytes: vi.fn(),
}))

vi.mock('../../src/client/NpuRepPreview.tsx', async () => {
  const React = await import('react')
  return {
    NpuRepPreview: (props: Record<string, unknown>) => {
      hoisted.previewProps.push(props)
      return React.createElement(
        'div',
        { 'data-testid': 'npu-preview' },
        String(props.baselinePath ?? props.filePath ?? 'none'),
      )
    },
  }
})

interface ClientContext {
  locale: {
    register: ReturnType<typeof vi.fn>
    bind: ReturnType<typeof vi.fn>
    locale?: string | (() => string)
  }
  slots: {
    inject: ReturnType<typeof vi.fn>
    register: ReturnType<typeof vi.fn>
  }
  documentPreviews?: { register: ReturnType<typeof vi.fn> }
  get?: (name: string, strict?: boolean) => unknown
  on?: (event: string, listener: (...args: unknown[]) => void) => () => void
  effect: ReturnType<typeof vi.fn>
  inject?: ReturnType<typeof vi.fn>
}

interface Registration {
  name: string
  key?: string
  locale?: string
  component: (props: Record<string, unknown>) => ReactElement
}

const { apply } = clientModule as unknown as {
  apply: (ctx: ClientContext) => void
}

const mounted: Array<{ root: Root; container: HTMLElement }> = []

function render(element: ReactElement): { container: HTMLElement; rerender: (next: ReactElement) => void } {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const entry = { root, container }
  mounted.push(entry)
  act(() => { root.render(element) })
  return {
    container,
    rerender: (next: ReactElement) => {
      act(() => { root.render(next) })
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

function translate(key: string): string {
  return DICTS.en[key] ?? key
}

function makeContext(overrides: Partial<ClientContext> = {}) {
  const registrations = new Map<string, Registration>()
  const registerCalls: Registration[] = []
  const slotInjectCalls: Array<{ name: string; callback: () => unknown }> = []
  const cleanups: Array<() => void> = []
  const localeRegister = overrides.locale?.register ?? vi.fn(() => () => undefined)
  const localeBind = overrides.locale?.bind ?? vi.fn(() => translate)
  const locale = {
    locale: 'en',
    ...(overrides.locale ?? {}),
    register: localeRegister,
    bind: localeBind,
  }
  const { locale: localeOverride, ...restOverrides } = overrides
  void localeOverride
  const slots = {
    inject: vi.fn((name: string, callback: () => unknown) => {
      slotInjectCalls.push({ name, callback })
      return callback()
    }),
    register: vi.fn((registration: Omit<Registration, 'component'>, component: Registration['component']) => {
      const full = { ...registration, component }
      registerCalls.push(full)
      if (full.key) registrations.set(full.key, full)
      return () => undefined
    }),
  }
  const effects: Array<{ label?: string; cleanup: unknown }> = []
  const ctx: ClientContext = {
    locale,
    slots,
    effect: vi.fn((fn: () => unknown, label?: string) => {
      const cleanup = fn()
      effects.push({ label, cleanup })
      if (typeof cleanup === 'function') cleanups.push(cleanup as () => void)
      return cleanup
    }),
    ...restOverrides,
  }
  return {
    ctx,
    locale,
    slots,
    registrations,
    registerCalls,
    slotInjectCalls,
    cleanups,
    effects,
    localeRegister,
    dispose: () => {
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}

function jsonBytes(value: unknown): ArrayBuffer {
  const encoded = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
  return encoded.buffer
}

function mockFetchBody(value: unknown): void {
  ;(fetchReportBytes as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    buffer: jsonBytes(value),
    path: '/work/descriptor.npu-rep-compare.json',
    name: 'descriptor.npu-rep-compare.json',
    transport: 'binary',
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  hoisted.previewProps.length = 0
  vi.resetAllMocks()
  window.sessionStorage.clear()
  document.getElementById('dsh-profiling-report-style')?.remove()
})

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    act(() => { entry.root.unmount() })
    entry.container.remove()
  }
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.getElementById('dsh-profiling-report-style')?.remove()
})

describe('apply registration and whenDocumentPreviews', () => {
  it('registers styles, dictionaries, slots, tool views and document preview meta when ready', () => {
    const documentPreviews = { register: vi.fn((definition: unknown) => { void definition; return () => undefined }) }
    const context = makeContext({
      locale: { locale: () => 'zh-CN', register: vi.fn(() => () => undefined), bind: vi.fn(() => translate) },
      get: vi.fn((name: string) => name === 'documentPreviews' ? documentPreviews : undefined),
    })
    apply(context.ctx)

    const style = document.getElementById('dsh-profiling-report-style')
    expect(style).not.toBeNull()
    expect(style?.dataset.plugin).toBe('dsh-profiling-report')
    expect(style?.textContent).toContain('.dpr-root')

    expect(context.localeRegister).toHaveBeenCalledWith('dsh-profiling-report', DICTS)
    expect(context.locale.bind).toHaveBeenCalledWith('dsh-profiling-report')
    expect(context.slotInjectCalls.map((call) => call.name)).toEqual([
      'sidebar.right.tab.document',
      'sidebar.right.tab.document',
      'tool.call.toolview',
      'tool.call.toolview',
    ])
    expect(context.slots.register.mock.calls.map((call) => call[0].key)).toEqual([
      'dsh-profiling-report-npu-rep',
      'dsh-profiling-report-npu-rep-compare',
      'npu_rep_compare',
      'npu_rep_open',
    ])
    expect(context.slots.register.mock.calls[0]![0]).toMatchObject({
      name: 'sidebar.right.tab.document',
      key: 'dsh-profiling-report-npu-rep',
      locale: 'dsh-profiling-report',
    })

    expect(documentPreviews.register).toHaveBeenCalledTimes(2)
    const definitions = documentPreviews.register.mock.calls.map((call) => call[0] as Record<string, unknown>)
    expect(definitions[0]).toMatchObject({
      id: 'dsh-profiling-report-npu-rep',
      extensions: ['npu-rep', 'rep', 'ncrep'],
      binaryExtensions: ['npu-rep', 'rep', 'ncrep'],
      priority: 'extension',
      loading: 'renderer',
      wrap: false,
    })
    expect((definitions[0]!.title as () => string)()).toBe(DICTS.en.previewTitle)
    expect(definitions[1]).toMatchObject({
      id: 'dsh-profiling-report-npu-rep-compare',
      extensions: [COMPARE_DESCRIPTOR_EXTENSION, 'npu-rep-compare'],
      priority: 'extension',
      loading: 'renderer',
      wrap: false,
    })
    expect((definitions[1]!.title as () => string)()).toBe(DICTS.en.compareTitle)

    context.dispose()
    expect(document.getElementById('dsh-profiling-report-style')).toBeNull()
  })

  it('waits for nested inject to resolve documentPreviews', () => {
    let service: { register: ReturnType<typeof vi.fn> } | undefined
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const nestedCallbacks: Array<{ deps: string[]; callback: (scope: Record<string, unknown>) => void }> = []
    const inject = vi.fn((deps: string[], callback: (scope: Record<string, unknown>) => void) => {
      nestedCallbacks.push({ deps, callback })
    })
    const context = makeContext({
      get: vi.fn(() => service),
      inject,
      on: vi.fn(() => () => undefined),
    })
    apply(context.ctx)

    expect(documentPreviews.register).not.toHaveBeenCalled()
    expect(nestedCallbacks.some((call) => call.deps[0] === 'remote')).toBe(true)
    const docCallback = nestedCallbacks.find((call) => call.deps[0] === 'documentPreviews')!
    docCallback.callback({
      get: (name: string) => name === 'documentPreviews' ? documentPreviews : undefined,
    })
    expect(documentPreviews.register).toHaveBeenCalledTimes(2)
    // A second resolution must not register twice.
    docCallback.callback({ documentPreviews })
    expect(documentPreviews.register).toHaveBeenCalledTimes(2)
    context.dispose()
  })

  it('resolves documentPreviews from nested inject scope.documentPreviews', () => {
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    let docCallback: ((scope: Record<string, unknown>) => void) | undefined
    const inject = vi.fn((deps: string[], cb: (scope: Record<string, unknown>) => void) => {
      if (deps[0] === 'documentPreviews') docCallback = cb
      return undefined
    })
    const context = makeContext({
      get: vi.fn(() => undefined),
      inject,
      on: vi.fn(() => () => undefined),
    })
    apply(context.ctx)
    docCallback!({ documentPreviews })
    expect(documentPreviews.register).toHaveBeenCalledTimes(2)
    context.dispose()
  })

  it('resolves documentPreviews from the internal service event', () => {
    const services: { current?: { register: ReturnType<typeof vi.fn> } } = {}
    const listeners = new Set<(...args: unknown[]) => void>()
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const context = makeContext({
      get: vi.fn((name: string) => name === 'documentPreviews' ? services.current : undefined),
      on: vi.fn((event: string, callback: (...args: unknown[]) => void) => {
        if (event === 'internal/service') listeners.add(callback)
        return () => { listeners.delete(callback) }
      }),
    })
    apply(context.ctx)
    expect(listeners.size).toBeGreaterThan(0)
    for (const listener of listeners) listener('other')
    expect(documentPreviews.register).not.toHaveBeenCalled()
    services.current = documentPreviews
    for (const listener of listeners) listener('documentPreviews')
    expect(documentPreviews.register).toHaveBeenCalledTimes(2)
    context.dispose()
    expect(listeners.size).toBe(0)
  })

  it('errors after the documentPreviews poll timeout', () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const context = makeContext({
      get: undefined,
      on: undefined,
      inject: undefined,
    })
    apply(context.ctx)
    vi.advanceTimersByTime(99 * 50)
    expect(error).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(error).toHaveBeenCalledWith('[dsh-profiling-report] documentPreviews never became available')
    vi.advanceTimersByTime(500)
    expect(error).toHaveBeenCalledTimes(1)
    context.dispose()
  })
})

describe('PreviewBody', () => {
  function previewComponent(): Registration['component'] {
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const context = makeContext({
      get: vi.fn((name: string) => name === 'documentPreviews' ? documentPreviews : undefined),
    })
    apply(context.ctx)
    return context.registrations.get('dsh-profiling-report-npu-rep')!.component
  }

  it('decodes session, absolute, Windows and invalid resource addresses', () => {
    const PreviewBody = previewComponent()
    const cases: Array<[string | undefined, string | undefined]> = [
      ['dsh-resource://file/session/session-1/dir/report%20a.npu-rep?ignored=1#hash', 'dir/report a.npu-rep'],
      ['dsh-resource://file/absolute/home/u/a.rep', '/home/u/a.rep'],
      ['dsh-resource://file/absolute//home/u/a.rep', '/home/u/a.rep'],
      ['dsh-resource://file/absolute/C%3A/work/a.rep', 'C:/work/a.rep'],
      ['dsh-resource://file/unknown/a.rep', undefined],
      ['dsh-resource://file/session/only-one', undefined],
      ['dsh-resource://file/session/s/%E0%A4%A', undefined],
      ['other://file/absolute/home/u/a.rep', undefined],
      [undefined, undefined],
    ]
    const { rerender } = render(createElement(PreviewBody, { t: translate }))
    for (const [resourceAddress, expected] of cases) {
      hoisted.previewProps.length = 0
      rerender(createElement(PreviewBody, { t: translate, resourceAddress }))
      expect(hoisted.previewProps.at(-1)?.filePath).toBe(expected)
    }
  })

  it('prefers resource metadata and falls back to the tab session id', () => {
    const PreviewBody = previewComponent()
    const content = {
      revision: 4,
      loaded: vi.fn(),
      failed: vi.fn(),
    }
    const useResource = vi.fn(() => ({ value: { absolutePath: '  /meta/report.npu-rep  ', version: 'v7' } }))
    const useTabInfo = vi.fn(() => ({ tab: { sessionId: 'tab-session' } }))
    const { container } = render(createElement(PreviewBody, {
      t: translate,
      resourceAddress: 'dsh-resource://file/absolute/ignored.rep',
      useResource,
      useTabInfo,
      content,
    }))
    expect(useResource).toHaveBeenCalledWith('dsh-resource://file/absolute/ignored.rep')
    expect(useTabInfo).toHaveBeenCalled()
    expect(container.textContent).toContain('/meta/report.npu-rep')
    const props = hoisted.previewProps.at(-1)!
    expect(props.filePath).toBe('/meta/report.npu-rep')
    expect(props.sessionId).toBe('tab-session')
    expect(props.revision).toBe(4)

    const onLoaded = props.onLoaded as (version?: unknown) => void
    const onFailed = props.onFailed as () => void
    act(() => { onLoaded('v2') })
    expect(content.loaded).toHaveBeenLastCalledWith('v2')
    act(() => { onLoaded() })
    expect(content.loaded).toHaveBeenLastCalledWith('v7')
    act(() => { onFailed() })
    expect(content.failed).toHaveBeenCalledTimes(1)
  })

  it('prefers an explicit sessionId and falls back to the npu-rep version', () => {
    const PreviewBody = previewComponent()
    const content = { loaded: vi.fn(), failed: vi.fn() }
    const useResource = vi.fn(() => ({ value: { path: ' /meta/other.rep ' } }))
    render(createElement(PreviewBody, {
      t: translate,
      sessionId: 'explicit-session',
      resourceAddress: 'dsh-resource://file/absolute/ignored.rep',
      useResource,
      useTabInfo: () => ({ tab: { sessionId: 'tab-session' } }),
      content,
    }))
    const props = hoisted.previewProps.at(-1)!
    expect(props.filePath).toBe('/meta/other.rep')
    expect(props.sessionId).toBe('explicit-session')
    act(() => { (props.onLoaded as () => void)() })
    expect(content.loaded).toHaveBeenLastCalledWith('npu-rep')
  })
})

describe('ComparePreviewBody', () => {
  function compareComponent(): Registration['component'] {
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const context = makeContext({
      get: vi.fn((name: string) => name === 'documentPreviews' ? documentPreviews : undefined),
    })
    apply(context.ctx)
    return context.registrations.get('dsh-profiling-report-npu-rep-compare')!.component
  }

  it('reports a missing descriptor path', async () => {
    const ComparePreviewBody = compareComponent()
    const content = { failed: vi.fn(), loaded: vi.fn() }
    const { container } = render(createElement(ComparePreviewBody, { t: translate, content }))
    await flush()
    expect(container.textContent).toBe(DICTS.en.missingPath)
    expect(content.failed).toHaveBeenCalledTimes(1)
    expect(fetchReportBytes).not.toHaveBeenCalled()
  })

  it('reports an invalid descriptor', async () => {
    const ComparePreviewBody = compareComponent()
    mockFetchBody('not json')
    const content = { failed: vi.fn(), revision: 1 }
    const { container } = render(createElement(ComparePreviewBody, {
      t: translate,
      resourceAddress: 'dsh-resource://file/absolute/work/compare/run.npu-rep-compare.json',
      content,
    }))
    await flush()
    expect(container.textContent).toBe(DICTS.en.compareInvalid)
    expect(content.failed).toHaveBeenCalledTimes(1)
    expect(fetchReportBytes).toHaveBeenCalledWith(
      '/work/compare/run.npu-rep-compare.json',
      undefined,
      expect.any(AbortSignal),
    )
  })

  it('shows loading and then mounts the preview with a ready descriptor', async () => {
    const ComparePreviewBody = compareComponent()
    let resolveFetch: (value: unknown) => void = () => undefined
    const pending = new Promise((resolve) => { resolveFetch = resolve })
    ;(fetchReportBytes as unknown as ReturnType<typeof vi.fn>).mockReturnValue(pending)
    const content = { failed: vi.fn() }
    const { container } = render(createElement(ComparePreviewBody, {
      t: translate,
      resourceAddress: 'dsh-resource://file/absolute/work/compare/run.npu-rep-compare.json',
      useTabInfo: () => ({ tab: { sessionId: 'tab-session' } }),
      content,
    }))
    expect(container.textContent).toBe(DICTS.en.comparePreparing)
    resolveFetch({
      buffer: jsonBytes({ current: 'a.rep', baseline: 'baselines/b.rep', operator: 'Add' }),
      path: '/work/compare/run.npu-rep-compare.json',
      name: 'run.npu-rep-compare.json',
      transport: 'binary',
    })
    await flush()
    expect(content.failed).not.toHaveBeenCalled()
    const props = hoisted.previewProps.at(-1)!
    expect(props.filePath).toBe('/work/compare/a.rep')
    expect(props.baselinePath).toBe('/work/compare/baselines/b.rep')
    expect(props.baselineOperatorId).toBe('Add')
    expect(props.sessionId).toBe('tab-session')
    expect(container.textContent).toContain('/work/compare/baselines/b.rep')
  })

  it('reports a fetch failure', async () => {
    const ComparePreviewBody = compareComponent()
    ;(fetchReportBytes as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network down'))
    const content = { failed: vi.fn() }
    const { container } = render(createElement(ComparePreviewBody, {
      t: translate,
      resourceAddress: 'dsh-resource://file/absolute/work/compare/run.npu-rep-compare.json',
      content,
    }))
    await flush()
    expect(container.textContent).toBe('network down')
    expect(content.failed).toHaveBeenCalledTimes(1)
  })
})

describe('CompareToolRow', () => {
  function toolComponent(key: string): Registration['component'] {
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const context = makeContext({
      get: vi.fn((name: string) => name === 'documentPreviews' ? documentPreviews : undefined),
    })
    apply(context.ctx)
    return context.registrations.get(key)!.component
  }

  it('parses args and marker JSON, renders rows and auto-opens once', async () => {
    const CompareToolRow = toolComponent('npu_rep_compare')
    const descriptorPath = '/work/.dsh/compare/a.json'
    const marker = '[npu-rep-compare]'
    const resultText = [
      'ignored header',
      `${marker} ${JSON.stringify({
        descriptorPath,
        summary: {
          current: { taskDurationUs: 4.79 },
          baseline: { taskDurationUs: 50.94 },
          taskDuration: { magnitude: 46.15, tone: 'decrease' },
        },
      })}`,
      'ignored footer',
    ].join('\n')
    const openFile = vi.fn().mockResolvedValue(undefined)
    const props = {
      phase: 'result',
      callId: 'call-1',
      openFile,
      block: {
        call: {
          argsRaw: JSON.stringify({
            current: '/work/current.npu-rep',
            baseline: '/work/baseline.rep',
            operator: 'Add',
          }),
        },
        content: [{ type: 'text', text: resultText }],
      },
    }
    const { container } = render(createElement(CompareToolRow, props))
    await flush()
    expect(openFile).toHaveBeenCalledTimes(1)
    expect(openFile).toHaveBeenCalledWith(descriptorPath)
    expect(window.sessionStorage.getItem('dsh-profiling-report:compare:call-1')).toBe('1')
    const card = container.querySelector('[data-tool="npu_rep_compare"]')!
    expect(card.getAttribute('data-state')).toBe('ok')
    expect(card.textContent).toContain(DICTS.en.compareOpened)
    expect(card.textContent).toContain('Report comparison')
    expect(card.textContent).toContain('current.npu-rep')
    expect(card.textContent).toContain('baseline.rep')
    expect(card.textContent).toContain('50.94 µs → 4.79 µs ↓ 46.15 µs')
    expect(card.textContent).toContain('Add')
    click(card.querySelector('button')!)
    expect(openFile).toHaveBeenCalledTimes(2)

    const secondOpen = vi.fn()
    render(createElement(CompareToolRow, { ...props, callId: 'call-1', openFile: secondOpen }))
    await flush()
    expect(secondOpen).not.toHaveBeenCalled()
  })

  it('dedupes by descriptor path when callId is absent and retries after a rejected open', async () => {
    const CompareToolRow = toolComponent('npu_rep_compare')
    const descriptorPath = '/work/.dsh/compare/b.json'
    const marker = '[npu-rep-compare]'
    const openFile = vi.fn().mockResolvedValue(undefined)
    const props = {
      phase: 'result',
      callId: undefined,
      openFile,
      block: {
        argsRaw: JSON.stringify({ current: '/work/c.npu-rep' }),
        content: [{ text: `${marker} {"descriptorPath":"${descriptorPath}"}` }],
      },
    }
    const { container } = render(createElement(CompareToolRow, props))
    await flush()
    expect(openFile).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(`dsh-profiling-report:compare:${descriptorPath}`)).toBe('1')
    click(container.querySelector('button')!)
    expect(openFile).toHaveBeenCalledTimes(2)

    const secondOpen = vi.fn()
    render(createElement(CompareToolRow, { ...props, openFile: secondOpen }))
    await flush()
    expect(secondOpen).not.toHaveBeenCalled()

    const retryPath = '/work/.dsh/compare/c.json'
    const rejectedOpen = vi.fn()
      .mockRejectedValueOnce(new Error('open failed'))
      .mockResolvedValue(undefined)
    const retry = render(createElement(CompareToolRow, {
      phase: 'result',
      callId: 'retry-call',
      openFile: rejectedOpen,
      block: {
        content: [{ text: `${marker} {"descriptorPath":"${retryPath}"}` }],
      },
    }))
    await flush()
    expect(rejectedOpen).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem('dsh-profiling-report:compare:retry-call')).toBeNull()
    click(retry.container.querySelector('button')!)
    expect(rejectedOpen).toHaveBeenCalledTimes(2)
  })

  it('renders running and error states and ignores malformed inputs', async () => {
    const CompareToolRow = toolComponent('npu_rep_compare')
    const openFile = vi.fn()
    const running = render(createElement(CompareToolRow, {
      phase: 'start',
      block: { argsRaw: '{bad json', content: [{ text: 'no marker' }] },
      openFile,
    }))
    await flush()
    expect(running.container.querySelector('[data-tool="npu_rep_compare"]')!.getAttribute('data-state'))
      .toBe('running')
    expect(running.container.textContent).toContain(DICTS.en.comparePreparing)
    expect(running.container.querySelector('button')!.hasAttribute('disabled')).toBe(true)
    expect(openFile).not.toHaveBeenCalled()

    const errorOpen = vi.fn().mockResolvedValue(undefined)
    const descriptorPath = '/work/error.json'
    const errorProps = {
      phase: 'result',
      callId: 'err-1',
      openFile: errorOpen,
      block: {
        isError: true,
        argsRaw: JSON.stringify(['not', 'an', 'object']),
        content: [{ text: `[npu-rep-compare] {"descriptorPath":"${descriptorPath}"}` }],
      },
    }
    const errored = render(createElement(CompareToolRow, errorProps))
    await flush()
    expect(errored.container.querySelector('[data-tool="npu_rep_compare"]')!.getAttribute('data-state'))
      .toBe('error')
    expect(errored.container.textContent).toContain(DICTS.en.compareFailed)
    expect(errorOpen).not.toHaveBeenCalled()
    click(errored.container.querySelector('button')!)
    expect(errorOpen).toHaveBeenCalledWith(descriptorPath)

    const malformed = render(createElement(CompareToolRow, {
      phase: 'result',
      block: {
        call: { argsRaw: '{"current":1,"baseline":2,"operator":3}' },
        content: [
          { text: '[npu-rep-compare] {bad' },
          { text: '[npu-rep-compare] ["array"]' },
          { type: 'not-text' },
        ],
      },
    }))
    await flush()
    expect(malformed.container.textContent).toContain(DICTS.en.compareOpened)
  })
})

describe('OpenToolRow', () => {
  function openToolComponent(): Registration['component'] {
    const documentPreviews = { register: vi.fn(() => () => undefined) }
    const context = makeContext({
      get: vi.fn((name: string) => name === 'documentPreviews' ? documentPreviews : undefined),
    })
    apply(context.ctx)
    return context.registrations.get('npu_rep_open')!.component
  }

  it('parses the marker path, auto-opens and dedupes', async () => {
    const OpenToolRow = openToolComponent()
    const openFile = vi.fn().mockResolvedValue(undefined)
    const props = {
      phase: 'result',
      callId: 'open-1',
      openFile,
      block: {
        argsRaw: JSON.stringify({ path: '/work/args-ignored.rep' }),
        content: [{ text: `result\n[npu-rep-open] {"path":" /work/report.npu-rep "}` }],
      },
    }
    const { container } = render(createElement(OpenToolRow, props))
    await flush()
    expect(openFile).toHaveBeenCalledTimes(1)
    expect(openFile).toHaveBeenCalledWith('/work/report.npu-rep')
    expect(window.sessionStorage.getItem('dsh-profiling-report:open:open-1')).toBe('1')
    const card = container.querySelector('[data-tool="npu_rep_open"]')!
    expect(card.getAttribute('data-state')).toBe('ok')
    expect(card.textContent).toContain(DICTS.en.openOpened)
    expect(card.textContent).toContain('report.npu-rep')
    expect(card.textContent).toContain(DICTS.en.openPathLabel)
    click(card.querySelector('button')!)
    expect(openFile).toHaveBeenCalledTimes(2)

    const secondOpen = vi.fn()
    render(createElement(OpenToolRow, { ...props, openFile: secondOpen }))
    await flush()
    expect(secondOpen).not.toHaveBeenCalled()
  })

  it('falls back to tool args, renders running/error states and retries rejected opens', async () => {
    const OpenToolRow = openToolComponent()
    const openFile = vi.fn()
      .mockRejectedValueOnce(new Error('open failed'))
      .mockResolvedValue(undefined)
    const runningProps = {
      phase: 'start',
      openFile,
      block: { argsRaw: JSON.stringify({ path: '/work/from-args.rep' }), content: [] },
    }
    const { container } = render(createElement(OpenToolRow, runningProps))
    await flush()
    expect(openFile).toHaveBeenCalledWith('/work/from-args.rep')
    expect(window.sessionStorage.getItem('dsh-profiling-report:open:/work/from-args.rep')).toBeNull()
    expect(container.querySelector('[data-tool="npu_rep_open"]')!.getAttribute('data-state')).toBe('running')
    expect(container.textContent).toContain(DICTS.en.loadingNative)
    click(container.querySelector('button')!)
    await flush()
    expect(openFile).toHaveBeenCalledTimes(2)
    expect(window.sessionStorage.getItem('dsh-profiling-report:open:/work/from-args.rep')).toBeNull()

    const errorOpen = vi.fn().mockResolvedValue(undefined)
    const errored = render(createElement(OpenToolRow, {
      phase: 'result',
      callId: 'open-err',
      openFile: errorOpen,
      block: {
        isError: true,
        argsRaw: '{bad',
        content: [{ text: '[npu-rep-open] {bad json' }],
      },
    }))
    await flush()
    expect(errored.container.querySelector('[data-tool="npu_rep_open"]')!.getAttribute('data-state'))
      .toBe('error')
    expect(errored.container.textContent).toContain(DICTS.en.openFailed)
    expect(errored.container.querySelector('button')!.hasAttribute('disabled')).toBe(true)
    expect(errorOpen).not.toHaveBeenCalled()

    const fallbackError = vi.fn().mockResolvedValue(undefined)
    const withArgsError = render(createElement(OpenToolRow, {
      phase: 'result',
      isError: true,
      callId: 'open-args-error',
      openFile: fallbackError,
      block: { isError: true, argsRaw: JSON.stringify({ path: '/work/click-me.rep' }) },
    }))
    await flush()
    click(withArgsError.container.querySelector('button')!)
    expect(fallbackError).toHaveBeenCalledWith('/work/click-me.rep')
  })
})
