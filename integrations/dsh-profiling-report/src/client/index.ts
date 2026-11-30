/**
 * Browser half: register a `.npu-rep` document previewer that converts via the
 * host route and iframes the self-contained HTML.
 *
 * Runtime value imports are limited to `react` (platform module table).
 */
import { createElement, useCallback } from 'react'
import { DICTS, NS, type Translate } from './i18n.ts'
import { NpuRepPreview } from './NpuRepPreview.tsx'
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

function PreviewBody(props: SlotComponentProps & { t: Translate }) {
  const path = filePathOf(props)
  const content = props.content
  const onLoaded = useCallback((version?: unknown) => {
    content?.loaded?.(version)
  }, [content])
  const onFailed = useCallback(() => {
    content?.failed?.()
  }, [content])

  return createElement('div', { className: 'dpr-root' }, createElement(NpuRepPreview, {
    filePath: path,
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
      (props) => createElement(PreviewBody, { ...props, t }),
    ))
  }
}

module.exports = {
  name: NS,
  inject: ['slots', 'locale'],
  apply,
}
