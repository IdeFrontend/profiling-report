/**
 * Pure helpers for the HTML ↔ DSH CannWork bridge (no React).
 */
export const IFRAME_SOURCE = 'npu-rep-html' as const
export const HOST_SOURCE = 'dsh-profiling-report' as const
export const PROTOCOL_V = 1 as const

export type CannbotScope = 'summary' | 'compute' | 'memory' | 'roofline' | string
export type CannbotSessionStatus = 'running' | 'completed' | 'stopped' | 'error' | 'unknown'
export type CannbotSessions = Partial<Record<string, { sessionId: string; status: CannbotSessionStatus }>>

export type OutboundType =
  | 'cannbot-request'
  | 'open-cannbot-stop'
  | 'perform-optimization'
  | 'open-cannwork'
  | 'open-user-guide'

export interface OutboundMessage {
  source: typeof IFRAME_SOURCE
  v: typeof PROTOCOL_V
  type: OutboundType
  payload?: unknown
}

export function parseOutboundMessage(data: unknown): OutboundMessage | null {
  if (!data || typeof data !== 'object') return null
  const msg = data as Record<string, unknown>
  if (msg.source !== IFRAME_SOURCE || msg.v !== PROTOCOL_V) return null
  const type = msg.type
  if (
    type !== 'cannbot-request'
    && type !== 'open-cannbot-stop'
    && type !== 'perform-optimization'
    && type !== 'open-cannwork'
    && type !== 'open-user-guide'
  ) {
    return null
  }
  return msg as unknown as OutboundMessage
}

/** Accept only non-empty http(s) URLs for host-opened links. */
export function safeExternalHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (raw === '') return null
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? raw : null
  } catch {
    return null
  }
}

/** Open a validated http(s) guide URL through the host; returns whether a URL opened. */
export function openUserGuideUrl(value: unknown, open: (url: string) => void): boolean {
  const url = safeExternalHttpUrl(value)
  if (!url) return false
  open(url)
  return true
}

/** Handle an outbound open-user-guide message; returns true for that message type. */
export function handleOpenUserGuideMessage(
  msg: OutboundMessage,
  open: (url: string) => void,
): boolean {
  if (msg.type !== 'open-user-guide') return false
  openUserGuideUrl(msg.payload, open)
  return true
}

export function buildInboundSessions(sessions: CannbotSessions, token?: string): unknown {
  return { source: HOST_SOURCE, v: PROTOCOL_V, type: 'cannbot-sessions', sessions, ...(token ? { token } : {}) }
}

export function buildInboundReportMeta(path: string, token?: string): unknown {
  return { source: HOST_SOURCE, v: PROTOCOL_V, type: 'set-report-meta', path, ...(token ? { token } : {}) }
}

const ANALYSIS_LEADIN = [
  'Please analyze the profiling report snapshot below.',
  'Explain evidence in the payload only; do not invent Bound / bottleneck conclusions.',
].join(' ')

const OPTIMIZE_LEADIN = [
  'Please propose optimization next steps for this operator report.',
  'Respect the payload boundary; do not invent Bound conclusions without tool evidence.',
].join(' ')

const OPEN_LEADIN = 'Continue analysis of the open profiling report in this chat.'

/**
 * Serialize a payload for a ```json fence. JSON.stringify does not escape
 * backticks, so a payload could otherwise close the fence early; the unicode
 * escape keeps the JSON semantics identical while leaving no raw backticks.
 */
function fenceSafeJson(payload: unknown): string {
  return JSON.stringify(payload, null, 2).replaceAll('`', '\\u0060')
}

export function buildCannbotInjectText(payload: unknown): string {
  const json = fenceSafeJson(payload)
  return `${ANALYSIS_LEADIN}\n\n\`\`\`json\n${json}\n\`\`\`\n\nRespect the \`prompt\` field inside the payload JSON.`
}

export function buildOptimizeInjectText(payload: { report_path?: string; op_name?: string }): string {
  const json = fenceSafeJson(payload)
  return `${OPTIMIZE_LEADIN}\n\n\`\`\`json\n${json}\n\`\`\``
}

export function buildOpenCannworkText(): string {
  return OPEN_LEADIN
}

export function sessionKey(reportPath: string, scope: string): string {
  return `${reportPath}::${scope}`
}

export interface SessionRecord {
  sessionId: string
  status: CannbotSessionStatus
}

/**
 * Record a scope status under the report path current at call time and return
 * the open report's snapshot. A mounted viewer's callbacks outlive the render
 * that created them, so the caller must pass the path it reads when the status
 * arrives, not a value captured at mount time; otherwise a file switch writes
 * statuses under the previous report and the new report's sessions stay empty.
 */
export function recordSessionStatus(
  store: Map<string, SessionRecord>,
  reportPath: string,
  scope: string,
  sessionId: string,
  status: CannbotSessionStatus,
): CannbotSessions {
  store.set(sessionKey(reportPath, scope), { sessionId, status })
  return flattenSessions(store, reportPath)
}

export function flattenSessions(
  store: Map<string, { sessionId: string; status: CannbotSessionStatus }>,
  reportPath: string,
): CannbotSessions {
  const out: CannbotSessions = {}
  const prefix = `${reportPath}::`
  for (const [key, value] of store) {
    if (!key.startsWith(prefix)) continue
    const scope = key.slice(prefix.length)
    out[scope] = value
  }
  return out
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}
