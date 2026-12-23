/**
 * postMessage bridge between the offline HTML report-shell and an embedding
 * host (DeepSeek Harness document preview). Pure helpers — no DOM side effects
 * except the optional `postToParent` when a window is supplied.
 *
 * The shell HTML is mounted from a blob URL, so it cannot infer the host
 * origin. When the host embeds it, the host script injects
 * `window.__DSH_EMBED_ORIGIN__` (target origin for outbound posts) and
 * `window.__DSH_EMBED_TOKEN__` (shared secret echoed on the wire). A standalone
 * artifact has neither global and keeps the legacy `'*'` behavior.
 */
import type { CannbotPayload, CannbotSessions } from '../src/domain/cannbot';
import { safeExternalHttpUrl } from '../src/ui/userGuide';

export const EMBED_OUT_SOURCE = 'npu-rep-html' as const;
export const EMBED_IN_SOURCE = 'dsh-profiling-report' as const;
export const EMBED_PROTOCOL_V = 1 as const;

declare global {
  interface Window {
    /** Host origin injected before the shell bundle runs; absent when standalone. */
    __DSH_EMBED_ORIGIN__?: string;
    /** Shared embed token injected before the shell bundle runs; absent when standalone. */
    __DSH_EMBED_TOKEN__?: string;
  }
}

export type EmbedOutType =
  | 'cannbot-request'
  | 'open-cannbot-stop'
  | 'perform-optimization'
  | 'open-cannwork'
  | 'open-user-guide';

export type EmbedInType = 'cannbot-sessions' | 'set-report-meta';

export interface EmbedOutMessage {
  source: typeof EMBED_OUT_SOURCE;
  v: typeof EMBED_PROTOCOL_V;
  type: EmbedOutType;
  payload?: unknown;
  /** Shared embed token; present only when the host injected one. */
  token?: string;
}

export interface EmbedInMessage {
  source: typeof EMBED_IN_SOURCE;
  v: typeof EMBED_PROTOCOL_V;
  type: EmbedInType;
  sessions?: CannbotSessions;
  path?: string;
  /** Shared embed token; required when the host injected one. */
  token?: string;
}

/** Target origin the host injected, or null for a standalone artifact. */
export function embedTargetOrigin(win: Window = window): string | null {
  const value = win.__DSH_EMBED_ORIGIN__;
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Shared embed token the host injected, or null for a standalone artifact. */
export function embedToken(win: Window = window): string | null {
  const value = win.__DSH_EMBED_TOKEN__;
  return typeof value === 'string' && value !== '' ? value : null;
}

export function isEmbedded(win: Window = window): boolean {
  return win.parent !== win;
}

/** Report identity the shell hands to the library. */
export interface ShellReportMeta {
  name: string;
  id: string;
  path: string;
}

/**
 * Shell report meta. `collectedAt` is deliberately absent: the shell has no
 * archive collection time, and a view-time value would flow into
 * `CannbotPayload.collected_at`; the native DSH preview omits it for the same
 * reason and `cannbot.ts` falls back to `''`.
 */
export function buildShellReportMeta(name: string, hostPath?: string | null): ShellReportMeta {
  return { name, id: name, path: hostPath ?? name };
}

export function buildOutMessage(
  type: EmbedOutType,
  payload?: unknown,
  token: string | null = null,
): EmbedOutMessage {
  const msg: EmbedOutMessage = payload === undefined
    ? { source: EMBED_OUT_SOURCE, v: EMBED_PROTOCOL_V, type }
    : { source: EMBED_OUT_SOURCE, v: EMBED_PROTOCOL_V, type, payload };
  if (token) msg.token = token;
  return msg;
}

export function postToParent(type: EmbedOutType, payload?: unknown, win: Window = window): boolean {
  if (!isEmbedded(win)) return false;
  win.parent.postMessage(
    buildOutMessage(type, payload, embedToken(win)),
    embedTargetOrigin(win) ?? '*',
  );
  return true;
}

/**
 * Parses an inbound host envelope. When `expectedToken` is set (the host
 * injected a shared token), envelopes without the matching token are rejected;
 * standalone artifacts pass no token and keep the legacy wire format.
 */
export function parseInboundMessage(
  data: unknown,
  expectedToken?: string | null,
): EmbedInMessage | null {
  if (!data || typeof data !== 'object') return null;
  const msg = data as Record<string, unknown>;
  if (msg.source !== EMBED_IN_SOURCE || msg.v !== EMBED_PROTOCOL_V) return null;
  if (msg.type !== 'cannbot-sessions' && msg.type !== 'set-report-meta') return null;
  if (expectedToken && msg.token !== expectedToken) return null;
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

export function postOpenUserGuide(url: string, win?: Window): boolean {
  const safe = safeExternalHttpUrl(url);
  if (!safe) return false;
  return postToParent('open-user-guide', safe, win);
}

/**
 * Open the guide once: post to the host when embedded, otherwise open the
 * validated URL locally. Returns whether a valid http(s) URL was handled.
 */
export function openUserGuide(
  url: string,
  win: Window = window,
  open: (url: string) => void = (safe) => {
    try { win.open(safe, '_blank', 'noopener,noreferrer'); } catch { /* ignore */ }
  },
): boolean {
  const safe = safeExternalHttpUrl(url);
  if (!safe) return false;
  if (!postOpenUserGuide(safe, win)) open(safe);
  return true;
}
