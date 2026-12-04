/**
 * postMessage bridge between the offline HTML report-shell and an embedding
 * host (DeepSeek Harness document preview). Pure helpers — no DOM side effects
 * except the optional `postToParent` when a window is supplied.
 */
import type { CannbotPayload, CannbotSessions } from '../src/domain/cannbot';

export const EMBED_OUT_SOURCE = 'npu-rep-html' as const;
export const EMBED_IN_SOURCE = 'dsh-profiling-report' as const;
export const EMBED_PROTOCOL_V = 1 as const;

export type EmbedOutType =
  | 'cannbot-request'
  | 'open-cannbot-stop'
  | 'perform-optimization'
  | 'open-cannwork';

export type EmbedInType = 'cannbot-sessions' | 'set-report-meta';

export interface EmbedOutMessage {
  source: typeof EMBED_OUT_SOURCE;
  v: typeof EMBED_PROTOCOL_V;
  type: EmbedOutType;
  payload?: unknown;
}

export interface EmbedInMessage {
  source: typeof EMBED_IN_SOURCE;
  v: typeof EMBED_PROTOCOL_V;
  type: EmbedInType;
  sessions?: CannbotSessions;
  path?: string;
}

export function isEmbedded(win: Window = window): boolean {
  return win.parent !== win;
}

export function buildOutMessage(type: EmbedOutType, payload?: unknown): EmbedOutMessage {
  return payload === undefined
    ? { source: EMBED_OUT_SOURCE, v: EMBED_PROTOCOL_V, type }
    : { source: EMBED_OUT_SOURCE, v: EMBED_PROTOCOL_V, type, payload };
}

export function postToParent(type: EmbedOutType, payload?: unknown, win: Window = window): boolean {
  if (!isEmbedded(win)) return false;
  win.parent.postMessage(buildOutMessage(type, payload), '*');
  return true;
}

export function parseInboundMessage(data: unknown): EmbedInMessage | null {
  if (!data || typeof data !== 'object') return null;
  const msg = data as Record<string, unknown>;
  if (msg.source !== EMBED_IN_SOURCE || msg.v !== EMBED_PROTOCOL_V) return null;
  if (msg.type !== 'cannbot-sessions' && msg.type !== 'set-report-meta') return null;
  return msg as unknown as EmbedInMessage;
}

export function postCannbotRequest(payload: CannbotPayload, win?: Window): boolean {
  return postToParent('cannbot-request', payload, win);
}

export function postCannbotStop(scope: string, win?: Window): boolean {
  return postToParent('open-cannbot-stop', scope, win);
}

export function postPerformOptimization(
  payload: { report_path: string; op_name: string },
  win?: Window,
): boolean {
  return postToParent('perform-optimization', payload, win);
}

export function postOpenCannwork(win?: Window): boolean {
  return postToParent('open-cannwork', undefined, win);
}
