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
  ) {
    return null
  }
  return msg as unknown as OutboundMessage
}

export function buildInboundSessions(sessions: CannbotSessions): unknown {
  return { source: HOST_SOURCE, v: PROTOCOL_V, type: 'cannbot-sessions', sessions }
}

export function buildInboundReportMeta(path: string): unknown {
  return { source: HOST_SOURCE, v: PROTOCOL_V, type: 'set-report-meta', path }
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

export function buildCannbotInjectText(payload: unknown): string {
  const json = JSON.stringify(payload, null, 2)
  return `${ANALYSIS_LEADIN}\n\n\`\`\`json\n${json}\n\`\`\`\n\nRespect the \`prompt\` field inside the payload JSON.`
}

export function buildOptimizeInjectText(payload: { report_path?: string; op_name?: string }): string {
  const json = JSON.stringify(payload, null, 2)
  return `${OPTIMIZE_LEADIN}\n\n\`\`\`json\n${json}\n\`\`\``
}

export function buildOpenCannworkText(): string {
  return OPEN_LEADIN
}

export function sessionKey(reportPath: string, scope: string): string {
  return `${reportPath}::${scope}`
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
