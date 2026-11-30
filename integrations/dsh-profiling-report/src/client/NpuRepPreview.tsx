/**
 * Document preview body for `.npu-rep`: POST convert on the host, iframe the
 * HTML, and bridge CannWork button emits into the DSH session via
 * `remote.session.prompt` (queue) after a confirm modal.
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
import { HTML_ROUTE } from '../shared/routes.ts'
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
import type { Translate } from './i18n.ts'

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
  /** Absolute or session path of the open `.npu-rep`. */
  filePath?: string
  /** Session cwd used to resolve relative paths on the host. */
  cwd?: string
  /** Active Harness session id for queue-mode prompt injection. */
  sessionId?: string
  /** Mint request ids (ops-tune uses dsh-util-crypto randomUUID). */
  mintRequestId: () => string
  /** Queue a user turn into the current session; omit when remote.session unavailable. */
  promptSession?: PromptSession
  t: Translate
  /** Notify the shared preview shell that content loaded / failed. */
  onLoaded?: (version?: unknown) => void
  onFailed?: () => void
  revision?: number
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; url: string; htmlPath: string }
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

async function convert(filePath: string, cwd?: string): Promise<ConvertOk> {
  const res = await fetch(`/${HTML_ROUTE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: filePath, cwd, locale: 'en' }),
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

export function NpuRepPreview(props: PreviewProps): ReactNode {
  const {
    filePath,
    cwd,
    sessionId,
    mintRequestId,
    promptSession,
    t,
    onLoaded,
    onFailed,
    revision = 0,
  } = props
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [pending, setPending] = useState<PendingInject | null>(null)
  const [sending, setSending] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const blobUrl = useRef<string | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const sessionsRef = useRef(new Map<string, { sessionId: string; status: CannbotSessionStatus }>())

  const pushSessions = useCallback(() => {
    const frame = iframeRef.current?.contentWindow
    if (!frame || !filePath) return
    const sessions = flattenSessions(sessionsRef.current, filePath)
    frame.postMessage(buildInboundSessions(sessions), '*')
  }, [filePath])

  const setScopeStatus = useCallback((scope: string, status: CannbotSessionStatus, id: string) => {
    if (!filePath) return
    sessionsRef.current.set(sessionKey(filePath, scope), { sessionId: id, status })
    pushSessions()
  }, [filePath, pushSessions])

  const postReportMeta = useCallback(() => {
    const frame = iframeRef.current?.contentWindow
    if (!frame || !filePath) return
    frame.postMessage(buildInboundReportMeta(filePath), '*')
  }, [filePath])

  useEffect(() => () => {
    if (blobUrl.current) {
      URL.revokeObjectURL(blobUrl.current)
      blobUrl.current = null
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!filePath) {
      setPhase({ kind: 'error', message: t('missingPath') })
      onFailed?.()
      return
    }

    setPhase({ kind: 'loading' })
    void (async () => {
      try {
        const result = await convert(filePath, cwd)
        if (cancelled) return
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
        const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }))
        blobUrl.current = url
        setPhase({ kind: 'ready', url, htmlPath: result.htmlPath })
        onLoaded?.()
      } catch (error) {
        if (cancelled) return
        setPhase({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
        onFailed?.()
      }
    })()

    return () => { cancelled = true }
  }, [filePath, cwd, revision, t, onLoaded, onFailed])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      // Reject unless the message is from our preview iframe (null ref ⇒ not ready).
      if (event.source !== iframeRef.current?.contentWindow) return
      const msg = parseOutboundMessage(event.data)
      if (!msg) return
      handleOutbound(msg)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [filePath, sessionId, promptSession])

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
    // optimize / open-cannwork are not part of the per-scope session chrome machine.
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
      // v1: queue accept ⇒ completed (injected semantics).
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
    postReportMeta()
    pushSessions()
  }

  if (phase.kind === 'ready') {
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
  }

  const retry = (): void => {
    setPhase({ kind: 'loading' })
    void (async () => {
      if (!filePath) return
      try {
        const result = await convert(filePath, cwd)
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
        const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }))
        blobUrl.current = url
        setPhase({ kind: 'ready', url, htmlPath: result.htmlPath })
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
    createElement(
      'div',
      { className: 'dpr-status' },
      phase.kind === 'loading'
        ? createElement('p', null, t('converting'))
        : createElement(
          Fragment,
          null,
          createElement('p', { className: 'dpr-error' }, t('convertFailed')),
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
