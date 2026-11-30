/**
 * Browser half: register a `.npu-rep` document previewer that loads report
 * bytes and mounts the Vite Vue viewer (native). Legacy HTML iframe convert
 * remains behind `window.__DSH_NPU_REP_PREVIEW__ = 'iframe'`.
 *
 * Runtime value imports are limited to the platform seed table (see dsh-web
 * `PLATFORM_MODULES`: react / react-dom / cordis / slots / …). Do NOT import
 * `@deepseek-ai/dsh-util-crypto` — it is not seeded; materialize() would throw
 * and the Cordis fiber never reaches apply(). The Vue library is never imported
 * here — it loads as a separate IIFE from /api/dsh-profiling-report/assets/.
 */
import { createElement, useCallback } from 'react'
import { DICTS, NS, type Translate } from './i18n.ts'
import { NpuRepPreview, type PromptSession, type SessionPromptResult } from './NpuRepPreview.tsx'
import css from './styles.css'

function mintRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `dpr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

interface LocaleService {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void
  bind(ns: string): Translate
  /** Active UI locale when the host exposes it (e.g. zh-CN / en). */
  locale?: string | (() => string)
}

interface DocumentPreviewRegistration {
  id: string
  extensions: string[]
  binaryExtensions?: string[]
  priority?: string
  title: string | (() => string)
  loading: 'renderer'
  wrap?: boolean
}

interface DocumentPreviewsService {
  register(registration: DocumentPreviewRegistration): unknown
}

interface FileResourceMeta {
  absolutePath?: string
  path?: string
  version?: string
}

interface SlotComponentProps {
  /** `dsh-resource://file/…` address string from DocumentBodyOwner. */
  resourceAddress?: string
  content?: {
    kind?: string
    loaded?: (version?: string) => void
    failed?: () => void
    reload?: () => void
    revision?: number
  }
  useTabInfo?: () => { tab?: { sessionId?: string; contentId?: string } }
  /** Standard resource hook: pass the file address, read metadata. */
  useResource?: (address: string) => { value?: FileResourceMeta; status?: string }
}

interface SlotsService {
  inject(name: string, callback: () => unknown): unknown
  register(
    registration: { name: string; key?: string; locale?: string },
    component: (props: SlotComponentProps) => unknown,
  ): unknown
}

interface SessionPromptFace {
  prompt: (
    request: {
      requestId: string
      sessionId: string
      mode: 'queue'
      content: ReadonlyArray<{ type: 'text'; text: string }>
    },
  ) => Promise<SessionPromptResult>
}

interface ClientContext {
  locale: LocaleService
  slots: SlotsService
  documentPreviews?: DocumentPreviewsService
  get?(name: string, strict?: boolean): unknown
  on?(event: string, listener: (...args: unknown[]) => void): () => void
  effect(effect: () => unknown, label?: string): unknown
  /** Nested Cordis inject — waits for services without blocking the outer fiber. */
  inject?(deps: string[], callback: (scope: ClientContext) => void): unknown
}

const PREVIEW_ID = 'dsh-profiling-report-npu-rep'
const DOC_SLOT = 'sidebar.right.tab.document'
const STYLE_ID = 'dsh-profiling-report-style'

/**
 * Decode a `dsh-resource://file/{session|absolute}/…` address into a host path.
 * Kept local — `@deepseek-ai/dsh-util-workspace-path` is not a platform seed.
 */
function pathFromResourceAddress(address: string | undefined): string | undefined {
  if (typeof address !== 'string' || !address.startsWith('dsh-resource://file/')) return undefined
  const body = address.slice('dsh-resource://file/'.length).split(/[?#]/u)[0] ?? ''
  const parts = body.split('/')
  const scope = parts[0]
  try {
    if (scope === 'session' && parts.length >= 3) {
      const path = parts.slice(2).map((segment) => decodeURIComponent(segment)).join('/')
      return path.trim() || undefined
    }
    if (scope === 'absolute' && parts.length >= 2) {
      const rest = parts.slice(1).map((segment) => decodeURIComponent(segment)).join('/')
      // Absolute addresses drop the leading `/` (UNC keeps an empty first segment).
      if (rest.startsWith('/')) return rest
      if (/^[A-Za-z]:\//u.test(rest)) return rest
      return `/${rest}`
    }
  } catch {
    return undefined
  }
  return undefined
}

function filePathOf(props: SlotComponentProps, meta: FileResourceMeta | undefined): string | undefined {
  const absolute = meta?.absolutePath || meta?.path || pathFromResourceAddress(props.resourceAddress)
  return typeof absolute === 'string' && absolute.trim() ? absolute.trim() : undefined
}

function sessionRemoteOf(ctx: ClientContext): SessionPromptFace | undefined {
  const remote = ctx.get?.('remote') as { session?: SessionPromptFace } | undefined
  if (!remote?.session || typeof remote.session.prompt !== 'function') return undefined
  return remote.session
}

function hostLocaleOf(locale: LocaleService): string | undefined {
  const value = typeof locale.locale === 'function' ? locale.locale() : locale.locale
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function PreviewBody(props: SlotComponentProps & {
  t: Translate
  promptSession?: PromptSession
  uiLocale?: string
}) {
  const address = typeof props.resourceAddress === 'string' ? props.resourceAddress : undefined
  const meta = address && props.useResource ? props.useResource(address).value : undefined
  const path = filePathOf(props, meta)
  const content = props.content
  const sessionId = props.useTabInfo?.()?.tab?.sessionId
  const onLoaded = useCallback((version?: unknown) => {
    content?.loaded?.(typeof version === 'string' ? version : meta?.version ?? 'npu-rep')
  }, [content, meta?.version])
  const onFailed = useCallback(() => {
    content?.failed?.()
  }, [content])

  return createElement('div', { className: 'dpr-root' }, createElement(NpuRepPreview, {
    filePath: path,
    sessionId,
    locale: props.uiLocale,
    mintRequestId,
    promptSession: props.promptSession,
    t: props.t,
    revision: content?.revision,
    onLoaded,
    onFailed,
  }))
}

function registerSlot(ctx: ClientContext, t: Translate): void {
  const remote = sessionRemoteOf(ctx)
  const promptSession: PromptSession | undefined = remote
    ? (request) => remote.prompt(request)
    : undefined
  const uiLocale = hostLocaleOf(ctx.locale)

  // Slot key must equal DocumentPreviewDefinition.id (stock previewers use `key`, not `id`).
  ctx.slots.inject(DOC_SLOT, () => ctx.slots.register(
    { name: DOC_SLOT, key: PREVIEW_ID, locale: NS },
    (props) => createElement(PreviewBody, { ...props, t, promptSession, uiLocale }),
  ))
}

function registerMeta(ctx: ClientContext, documentPreviews: DocumentPreviewsService, t: Translate): void {
  ctx.effect(() => documentPreviews.register({
    id: PREVIEW_ID,
    extensions: ['npu-rep'],
    binaryExtensions: ['npu-rep'],
    priority: 'extension',
    title: () => t('previewTitle'),
    loading: 'renderer',
    wrap: false,
  }), `${NS}: document preview meta`)
}

/**
 * `documentPreviews` is provided by the stock documentpreview fiber. Declaring
 * it in top-level `inject` parks this plugin forever on pages where the Cordis
 * isolate map does not yet expose that name to siblings. Resolve it via
 * `ctx.get` (no inject required) and fall back to nested `ctx.inject` / the
 * `internal/service` event so registration still happens once the provider is live.
 */
function whenDocumentPreviews(ctx: ClientContext, run: (service: DocumentPreviewsService) => void): void {
  const read = (): DocumentPreviewsService | undefined => {
    if (typeof ctx.get !== 'function') return undefined
    // strict=false: accept a provider still finishing LOADING.
    const service = ctx.get('documentPreviews', false) as DocumentPreviewsService | undefined
    return service && typeof service.register === 'function' ? service : undefined
  }

  const ready = read()
  if (ready) {
    run(ready)
    return
  }

  let done = false
  const finish = (service: DocumentPreviewsService): void => {
    if (done) return
    done = true
    run(service)
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['documentPreviews'], (scope) => {
      const service = scope.documentPreviews
        ?? (typeof scope.get === 'function'
          ? scope.get('documentPreviews', false) as DocumentPreviewsService | undefined
          : undefined)
      if (service && typeof service.register === 'function') finish(service)
    })
  }

  // Event + short poll cover hosts where nested inject never wakes.
  const onService = typeof ctx.on === 'function'
    ? ctx.on('internal/service', (name: unknown) => {
      if (name !== 'documentPreviews') return
      const service = read()
      if (service) finish(service)
    })
    : undefined

  let attempts = 0
  const timer = window.setInterval(() => {
    attempts += 1
    const service = read()
    if (service) {
      window.clearInterval(timer)
      onService?.()
      finish(service)
      return
    }
    if (attempts >= 100) {
      window.clearInterval(timer)
      onService?.()
      console.error(`[${NS}] documentPreviews never became available`)
    }
  }, 50)

  ctx.effect(() => () => {
    window.clearInterval(timer)
    onService?.()
  }, `${NS}: documentPreviews wait`)
}

function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    document.getElementById(STYLE_ID)?.remove()
    const tag = document.createElement('style')
    tag.id = STYLE_ID
    tag.dataset.plugin = NS
    tag.textContent = css
    document.head.append(tag)
    return () => { tag.remove() }
  }, `${NS}: stylesheet`)

  ctx.effect(() => ctx.locale.register(NS, DICTS), `${NS}: dictionaries`)
  const t = ctx.locale.bind(NS)
  registerSlot(ctx, t)
  whenDocumentPreviews(ctx, (documentPreviews) => registerMeta(ctx, documentPreviews, t))
}

module.exports = {
  name: NS,
  // Cordis service names. Do NOT list documentPreviews here — it parks the fiber.
  // Package load order (documentpreview before us) is dsh.client.inject.
  inject: ['slots', 'locale'],
  apply,
}
