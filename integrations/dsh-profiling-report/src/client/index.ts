/**
 * Browser half: register a `.npu-rep` document previewer that converts via the
 * host route, iframes the HTML, and bridges CannWork emits into
 * `remote.session.prompt` (queue).
 *
 * Runtime value imports are limited to the platform module table (`react`,
 * `@deepseek-ai/dsh-util-crypto`).
 */
import { createElement, useCallback } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { DICTS, NS, type Translate } from './i18n.ts'
import { NpuRepPreview, type PromptSession, type SessionPromptResult } from './NpuRepPreview.tsx'
import css from './styles.css'

interface LocaleService {
  register(ns: string, dicts: Record<string, Record<string, string>>): () => void
  bind(ns: string): Translate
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

interface SlotComponentProps {
  resourceAddress?: { path?: string; absolutePath?: string }
  content?: {
    kind?: string
    loaded?: (version?: unknown) => void
    failed?: () => void
    reload?: () => void
    revision?: number
  }
  useTabInfo?: () => { tab?: { sessionId?: string } }
  useResource?: () => { value?: { absolutePath?: string; path?: string } }
}

interface SlotsService {
  inject(name: string, callback: () => unknown): unknown
  register(registration: { name: string; id?: string }, component: (props: SlotComponentProps) => unknown): unknown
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
  get?(name: string): unknown
  effect(effect: () => unknown, label?: string): unknown
}

const PREVIEW_ID = 'dsh-profiling-report-npu-rep'
const DOC_SLOT = 'sidebar.right.tab.document'
const STYLE_ID = 'dsh-profiling-report-style'

function filePathOf(props: SlotComponentProps): string | undefined {
  const fromResource = props.useResource?.()?.value
  const absolute = fromResource?.absolutePath
    || props.resourceAddress?.absolutePath
    || fromResource?.path
    || props.resourceAddress?.path
  return typeof absolute === 'string' && absolute.trim() ? absolute.trim() : undefined
}

function sessionRemoteOf(ctx: ClientContext): SessionPromptFace | undefined {
  const remote = ctx.get?.('remote') as { session?: SessionPromptFace } | undefined
  if (!remote?.session || typeof remote.session.prompt !== 'function') return undefined
  return remote.session
}

function PreviewBody(props: SlotComponentProps & {
  t: Translate
  promptSession?: PromptSession
}) {
  const path = filePathOf(props)
  const content = props.content
  const sessionId = props.useTabInfo?.()?.tab?.sessionId
  const onLoaded = useCallback((version?: unknown) => {
    content?.loaded?.(version)
  }, [content])
  const onFailed = useCallback(() => {
    content?.failed?.()
  }, [content])

  return createElement('div', { className: 'dpr-root' }, createElement(NpuRepPreview, {
    filePath: path,
    sessionId,
    mintRequestId: () => randomUUID(),
    promptSession: props.promptSession,
    t: props.t,
    revision: content?.revision,
    onLoaded,
    onFailed,
  }))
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

  const documentPreviews = ctx.documentPreviews
    ?? (typeof ctx.get === 'function' ? ctx.get('documentPreviews') as DocumentPreviewsService | undefined : undefined)

  const remote = sessionRemoteOf(ctx)
  const promptSession: PromptSession | undefined = remote
    ? (request) => remote.prompt(request)
    : undefined

  if (documentPreviews && typeof documentPreviews.register === 'function') {
    ctx.effect(() => documentPreviews.register({
      id: PREVIEW_ID,
      extensions: ['npu-rep'],
      binaryExtensions: ['npu-rep'],
      priority: 'extension',
      title: () => t('previewTitle'),
      loading: 'renderer',
      wrap: false,
    }), `${NS}: document preview meta`)

    ctx.slots.inject(DOC_SLOT, () => ctx.slots.register(
      { name: DOC_SLOT, id: PREVIEW_ID },
      (props) => createElement(PreviewBody, { ...props, t, promptSession }),
    ))
  }
}

module.exports = {
  name: NS,
  inject: ['slots', 'locale', 'remote', 'remote.session'],
  apply,
}
