/**
 * Document preview body for `.npu-rep`: POST convert on the host, then show
 * the returned HTML in a sandboxed iframe (scripts allowed, no same-origin).
 */
import { createElement, Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { HTML_ROUTE } from '../shared/routes.ts'
import type { Translate } from './i18n.ts'

export interface PreviewProps {
  /** Absolute or session path of the open `.npu-rep`. */
  filePath?: string
  /** Session cwd used to resolve relative paths on the host. */
  cwd?: string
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

export function NpuRepPreview(props: PreviewProps): ReactNode {
  const { filePath, cwd, t, onLoaded, onFailed, revision = 0 } = props
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const blobUrl = useRef<string | null>(null)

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

  if (phase.kind === 'ready') {
    return createElement('iframe', {
      className: 'dpr-frame',
      title: t('previewTitle'),
      src: phase.url,
      sandbox: 'allow-scripts',
    })
  }

  const retry = (): void => {
    setPhase({ kind: 'loading' })
    // bump via parent reload when available; local remount by toggling state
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
