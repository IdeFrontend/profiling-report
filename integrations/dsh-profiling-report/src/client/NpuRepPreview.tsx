/**
 * Document preview body for `.npu-rep`.
 * Default: native Vue viewer (bytes → mountProfilingReport).
 * Fallback: HTML convert + iframe (`window.__DSH_NPU_REP_PREVIEW__ = 'iframe'`).
 */
import {
  createElement,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { resolvePreviewMode } from '../shared/previewMode.ts'
import { ASSETS_ROUTE, HTML_ROUTE } from '../shared/routes.ts'
import {
  buildCannbotInjectText,
  buildInboundReportMeta,
  buildInboundSessions,
  buildOpenCannworkText,
  buildOptimizeInjectText,
  flattenSessions,
  parseOutboundMessage,
  sessionKey,
  utf8Bytes,
  type CannbotSessionStatus,
  type CannbotSessions,
  type OutboundMessage,
} from './cannbotBridge.ts'
import { fetchReportBytes, rootsFor } from './fetchReportBytes.ts'
import type { Translate } from './i18n.ts'
import { loadViewer } from './loadViewer.ts'
import { basename } from './pathBrowser.ts'
import type { ViewerApi, ViewerMountProps } from './viewerApi.ts'

export interface SessionPromptRequest {
  requestId: string
  sessionId: string
  mode: 'queue'
  content: ReadonlyArray<{ type: 'text'; text: string }>
}

export type SessionPromptResult =
  | { ok: true; value: { accepted: true } }
  | { ok: false; error: { code: string; message: string } }

export type PromptSession = (
  request: SessionPromptRequest,
) => Promise<SessionPromptResult>

export interface PreviewProps {
  filePath?: string
  cwd?: string
  sessionId?: string
  locale?: string
  mintRequestId: () => string
  promptSession?: PromptSession
  t: Translate
  onLoaded?: (version?: unknown) => void
  onFailed?: () => void
  revision?: number
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready-iframe'; url: string; htmlPath: string }
  | { kind: 'ready-native' }
  | { kind: 'error'; message: string }

type PendingInject =
  | { kind: 'cannbot'; scope: string; text: string }
  | { kind: 'optimize'; text: string }
  | { kind: 'open'; text: string }

interface ConvertOk {
  ok: true
  html: string
  htmlPath: string
}

interface ConvertErr {
  ok: false
  error?: { message?: string }
}

async function convert(filePath: string, cwd?: string, locale?: string): Promise<ConvertOk> {
  const roots = rootsFor(filePath, cwd)
  const res = await fetch(`/${HTML_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      input: filePath,
      cwd,
      locale: locale ?? 'en',
      roots: roots.length > 0 ? roots : undefined,
    }),
  })
  const body = (await res.json()) as ConvertOk | ConvertErr
  if (!res.ok || !body || body.ok !== true || typeof body.html !== 'string') {
    const message = body && 'error' in body ? body.error?.message : undefined
    throw new Error(message || `convert failed (HTTP ${res.status})`)
  }
  return body
}

function scopeOfPayload(payload: unknown): string {
  if (payload && typeof payload === 'object' && 'scope' in payload) {
    const scope = (payload as { scope?: unknown }).scope
    if (typeof scope === 'string' && scope.trim()) return scope.trim()
  }
  return 'summary'
}

function localeToFlag(locale?: string): string {
  if (!locale) return 'en'
  const n = locale.trim().toLowerCase()
  if (n.startsWith('zh')) return 'zh-CN'
  return 'en'
}

export function NpuRepPreview(props: PreviewProps): ReactNode {
  const {
    filePath,
    cwd,
    sessionId,
    locale,
    mintRequestId,
    promptSession,
    t,
    onLoaded,
    onFailed,
    revision = 0,
  } = props
  const mode = resolvePreviewMode()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [pending, setPending] = useState<PendingInject | null>(null)
  const [sending, setSending] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const blobUrl = useRef<string | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewerApi = useRef<ViewerApi | null>(null)
  const sessionsRef = useRef(new Map<string, { sessionId: string; status: CannbotSessionStatus }>())

  const pushSessionsNative = useCallback(() => {
    if (!filePath || !hostRef.current || !viewerApi.current) return
    const sessions = flattenSessions(sessionsRef.current, filePath)
    viewerApi.current.updateProfilingReport(hostRef.current, {
      cannbotSessions: sessions as ViewerMountProps['cannbotSessions'],
    })
  }, [filePath])

  const pushSessionsIframe = useCallback(() => {
    const frame = iframeRef.current?.contentWindow
    if (!frame || !filePath) return
    const sessions = flattenSessions(sessionsRef.current, filePath)
    frame.postMessage(buildInboundSessions(sessions), '*')
  }, [filePath])

  const setScopeStatus = useCallback((scope: string, status: CannbotSessionStatus, id: string) => {
    if (!filePath) return
    sessionsRef.current.set(sessionKey(filePath, scope), { sessionId: id, status })
    if (mode === 'native') pushSessionsNative()
    else pushSessionsIframe()
  }, [filePath, mode, pushSessionsNative, pushSessionsIframe])

  const postReportMetaIframe = useCallback(() => {
    const frame = iframeRef.current?.contentWindow
    if (!frame || !filePath) return
    frame.postMessage(buildInboundReportMeta(filePath), '*')
  }, [filePath])

  useEffect(() => () => {
    if (blobUrl.current) {
      URL.revokeObjectURL(blobUrl.current)
      blobUrl.current = null
    }
    if (hostRef.current && viewerApi.current) {
      viewerApi.current.unmountProfilingReport(hostRef.current)
    }
  }, [])

  function handleOutbound(msg: OutboundMessage): void {
    setBanner(null)
    if (msg.type === 'open-cannbot-stop') {
      const scope = typeof msg.payload === 'string' ? msg.payload : 'summary'
      const existing = filePath
        ? sessionsRef.current.get(sessionKey(filePath, scope))
        : undefined
      setScopeStatus(scope, 'stopped', existing?.sessionId ?? mintRequestId())
      return
    }
    if (msg.type === 'open-cannwork') {
      setPending({ kind: 'open', text: buildOpenCannworkText() })
      return
    }
    if (msg.type === 'perform-optimization') {
      const payload = (msg.payload && typeof msg.payload === 'object'
        ? msg.payload
        : {}) as { report_path?: string; op_name?: string }
      setPending({ kind: 'optimize', text: buildOptimizeInjectText(payload) })
      return
    }
    if (msg.type === 'cannbot-request') {
      const scope = scopeOfPayload(msg.payload)
      setPending({
        kind: 'cannbot',
        scope,
        text: buildCannbotInjectText(msg.payload),
      })
    }
  }

  const mountNative = useCallback(async (
    path: string,
    signal: AbortSignal,
  ): Promise<void> => {
    const bytes = await fetchReportBytes(path, cwd, signal)
    if (signal.aborted) return
    const api = await loadViewer()
    if (signal.aborted) return
    viewerApi.current = api
    const el = hostRef.current
    if (!el) throw new Error('viewer host element missing')

    const sessions = flattenSessions(sessionsRef.current, path)
    const mountProps: ViewerMountProps = {
      source: bytes.buffer,
      reportMeta: {
        name: bytes.name || basename(path),
        id: bytes.name || basename(path),
        path: bytes.path || path,
        collectedAt: new Date().toISOString(),
      },
      locale: localeToFlag(locale),
      cannbotSessions: sessions as ViewerMountProps['cannbotSessions'],
      suduWorkerUrl: `/${ASSETS_ROUTE}/sudu-worker.js`,
      onCannbotRequest: (payload) => {
        handleOutbound({ source: 'npu-rep-html', v: 1, type: 'cannbot-request', payload })
      },
      onCannbotStop: (scope) => {
        handleOutbound({ source: 'npu-rep-html', v: 1, type: 'open-cannbot-stop', payload: scope })
      },
      onPerformOptimization: (payload) => {
        handleOutbound({ source: 'npu-rep-html', v: 1, type: 'perform-optimization', payload })
      },
      onOpenCannwork: () => {
        handleOutbound({ source: 'npu-rep-html', v: 1, type: 'open-cannwork' })
      },
      onOpenUserGuide: (url) => {
        try { window.open(url, '_blank', 'noopener,noreferrer') } catch { /* ignore */ }
      },
      onViewFullCsv: (payload) => {
        try {
          const blob = new Blob([payload.text], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          window.open(url, '_blank', 'noopener,noreferrer')
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
        } catch { /* ignore */ }
      },
      onError: (message) => {
        setBanner(`${t('viewerError')}: ${message}`)
      },
    }
    api.mountProfilingReport(el, mountProps)
    setPhase({ kind: 'ready-native' })
    onLoaded?.()
  }, [cwd, locale, onLoaded, t])

  useEffect(() => {
    let cancelled = false
    const abort = new AbortController()
    if (!filePath) {
      setPhase({ kind: 'error', message: t('missingPath') })
      onFailed?.()
      return
    }

    setPhase({ kind: 'loading' })
    if (hostRef.current && viewerApi.current) {
      viewerApi.current.unmountProfilingReport(hostRef.current)
    }

    void (async () => {
      try {
        if (mode === 'native') {
          await mountNative(filePath, abort.signal)
          return
        }
        const result = await convert(filePath, cwd, locale)
        if (cancelled) return
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
        const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }))
        blobUrl.current = url
        setPhase({ kind: 'ready-iframe', url, htmlPath: result.htmlPath })
        onLoaded?.()
      } catch (error) {
        if (cancelled || abort.signal.aborted) return
        setPhase({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
        onFailed?.()
      }
    })()

    return () => {
      cancelled = true
      abort.abort()
    }
  }, [filePath, cwd, revision, t, onLoaded, onFailed, mode, locale, mountNative])

  useEffect(() => {
    if (mode !== 'iframe') return
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== iframeRef.current?.contentWindow) return
      const msg = parseOutboundMessage(event.data)
      if (!msg) return
      handleOutbound(msg)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [filePath, sessionId, promptSession, mode])

  const confirmPending = (): void => {
    if (!pending) return
    if (!sessionId) {
      setBanner(t('cannbotNoSession'))
      setPending(null)
      return
    }
    if (!promptSession) {
      setBanner(t('cannbotNoRemote'))
      setPending(null)
      return
    }
    const requestId = mintRequestId()
    const chromeScope = pending.kind === 'cannbot' ? pending.scope : null
    setSending(true)
    void promptSession({
      requestId,
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: pending.text }],
    }).then((result) => {
      setSending(false)
      setPending(null)
      if (!result.ok) {
        if (chromeScope) setScopeStatus(chromeScope, 'error', requestId)
        setBanner(`${t('cannbotFailed')}: ${result.error.code} — ${result.error.message}`)
        return
      }
      if (chromeScope) setScopeStatus(chromeScope, 'completed', requestId)
      setBanner(t('cannbotSent'))
    }, (error: unknown) => {
      setSending(false)
      setPending(null)
      if (chromeScope) setScopeStatus(chromeScope, 'error', requestId)
      setBanner(`${t('cannbotFailed')}: ${String(error)}`)
    })
    if (chromeScope) setScopeStatus(chromeScope, 'running', requestId)
  }

  const onIframeLoad = (): void => {
    postReportMetaIframe()
    pushSessionsIframe()
  }

  const chrome = createElement(
    Fragment,
    null,
    banner
      ? createElement('div', { className: 'dpr-banner', 'data-testid': 'cannbot-banner' }, banner)
      : null,
    pending
      ? createElement(ConfirmModal, {
        t,
        text: pending.text,
        scope: pending.kind === 'cannbot' ? pending.scope : pending.kind,
        sending,
        onCancel: () => setPending(null),
        onConfirm: confirmPending,
      })
      : null,
  )

  // Always keep the native host node mounted so ref is available before load.
  const nativeHost = createElement('div', {
    ref: hostRef,
    className: 'dpr-viewer-host',
    'data-testid': 'npu-rep-viewer-host',
    style: phase.kind === 'ready-native' ? undefined : { display: 'none' },
  })

  if (phase.kind === 'ready-iframe') {
    return createElement(
      Fragment,
      null,
      createElement('iframe', {
        ref: iframeRef,
        className: 'dpr-frame',
        title: t('previewTitle'),
        src: phase.url,
        sandbox: 'allow-scripts',
        onLoad: onIframeLoad,
      }),
      chrome,
    )
  }

  if (phase.kind === 'ready-native') {
    return createElement(
      'div',
      { className: 'dpr-root' },
      nativeHost,
      chrome,
    )
  }

  const retry = (): void => {
    setPhase({ kind: 'loading' })
    // bump via parent revision is preferred; local retry re-runs effect by toggling state then path
    void (async () => {
      if (!filePath) return
      const abort = new AbortController()
      try {
        if (mode === 'native') {
          await mountNative(filePath, abort.signal)
          return
        }
        const result = await convert(filePath, cwd, locale)
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
        const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }))
        blobUrl.current = url
        setPhase({ kind: 'ready-iframe', url, htmlPath: result.htmlPath })
        onLoaded?.()
      } catch (error) {
        setPhase({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
        onFailed?.()
      }
    })()
  }

  return createElement(
    'div',
    { className: 'dpr-root' },
    nativeHost,
    createElement(
      'div',
      { className: 'dpr-status' },
      phase.kind === 'loading'
        ? createElement('p', null, mode === 'native' ? t('loadingNative') : t('converting'))
        : createElement(
          Fragment,
          null,
          createElement('p', { className: 'dpr-error' }, mode === 'native' ? t('loadFailed') : t('convertFailed')),
          createElement('p', null, phase.kind === 'error' ? phase.message : ''),
          createElement('p', null, t('hint')),
          createElement('button', { type: 'button', onClick: retry }, t('retry')),
        ),
    ),
  )
}

function ConfirmModal(props: {
  t: Translate
  text: string
  scope: string
  sending: boolean
  onCancel: () => void
  onConfirm: () => void
}): ReactNode {
  const { t, text, scope, sending, onCancel, onConfirm } = props
  const bytes = utf8Bytes(text)
  const preview = text.length > 2000 ? `${text.slice(0, 2000)}\n…` : text
  return createElement(
    'div',
    {
      className: 'dpr-cbmodal-backdrop',
      role: 'presentation',
      onClick: (event: { target: EventTarget | null; currentTarget: EventTarget }) => {
        if (event.target === event.currentTarget) onCancel()
      },
    },
    createElement(
      'div',
      {
        className: 'dpr-cbmodal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('cannbotConfirmTitle'),
        'data-testid': 'cannbot-confirm',
      },
      createElement('div', { className: 'dpr-cbmodal-head' },
        createElement('span', { className: 'dpr-cbmodal-title' }, t('cannbotConfirmTitle')),
        createElement('button', {
          type: 'button',
          className: 'dpr-cbmodal-close',
          'aria-label': t('cannbotCancel'),
          onClick: onCancel,
        }, '×'),
      ),
      createElement('dl', { className: 'dpr-cbmodal-rows' },
        createElement('div', { className: 'dpr-cbmodal-row' },
          createElement('dt', null, t('cannbotScope')),
          createElement('dd', null, createElement('span', { className: 'dpr-chip' }, scope)),
        ),
        createElement('div', { className: 'dpr-cbmodal-row' },
          createElement('dt', null, t('cannbotPayload')),
          createElement('dd', null, t('cannbotBytes').replace('{n}', String(bytes))),
        ),
      ),
      createElement('pre', {
        className: 'dpr-cbmodal-preview',
        'data-testid': 'cannbot-payload-preview',
      }, preview),
      createElement('p', { className: 'dpr-cbmodal-note' }, t('cannbotQueueNote')),
      createElement('div', { className: 'dpr-cbmodal-actions' },
        createElement('button', { type: 'button', className: 'dpr-btn', onClick: onCancel }, t('cannbotCancel')),
        createElement('button', {
          type: 'button',
          className: 'dpr-btn dpr-btn--primary',
          disabled: sending,
          onClick: onConfirm,
          'data-testid': 'cannbot-confirm-send',
        }, sending ? '…' : t('cannbotConfirm')),
      ),
    ),
  )
}

export type { CannbotSessions }
