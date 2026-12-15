/**
 * Track a queued `remote.session.prompt` until its turn settles.
 *
 * `session/wait` resolves on the next stopping condition (`idle`,
 * `input-required`, or `timeout`). A stopping condition can arrive before the
 * queued turn starts — the session may stop between turns — so completion is
 * only reported once the session is idle, has no pending approval/question,
 * and the request id is no longer in the inbox queue.
 *
 * `input-required` is a poll, not a settle state: the host returns it
 * immediately while an approval or question is pending, so the tracker waits a
 * floor interval before asking again instead of issuing back-to-back RPCs.
 * Timeouts keep waiting; the caller's AbortSignal cancels the tracker.
 */
import type { SessionWaitResult, WaitForSession } from './remoteSession.ts'

/** Floor delay between non-timeout polls (host returns input-required at once). */
export const QUEUED_TURN_POLL_MS = 1_000

export interface QueuedTurnInput {
  wait: WaitForSession
  /** Client-minted id persisted on the accepted prompt (queue item `rpcId`). */
  requestId: string
  sessionId: string
  signal?: AbortSignal
  /** Bound for each `session/wait` call; the tracker itself keeps waiting. */
  timeoutMs?: number
  /** Floor delay before re-polling after a non-timeout, non-settling stop. */
  pollMs?: number
  /** Give up after this many consecutive timeouts (default 240 ≈ 2 h at 30 s). */
  maxTimeouts?: number
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      resolvePromise()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Resolve `true` when the request left the queue and the session is idle with
 * no pending input, `false` when tracking ended without a conclusion (abort,
 * RPC error, or the timeout budget).
 */
export async function waitForQueuedTurn(input: QueuedTurnInput): Promise<boolean> {
  const timeoutMs = input.timeoutMs ?? 30_000
  const pollMs = input.pollMs ?? QUEUED_TURN_POLL_MS
  const maxTimeouts = input.maxTimeouts ?? 240
  let timeouts = 0

  const poll = async (): Promise<boolean> => {
    await sleep(pollMs, input.signal)
    return !input.signal?.aborted
  }

  for (;;) {
    if (input.signal?.aborted) return false
    let result: SessionWaitResult
    try {
      result = await input.wait({ sessionId: input.sessionId, timeoutMs }, input.signal)
    } catch {
      return false
    }
    if (!result.ok || input.signal?.aborted) return false
    const { reason, state } = result.value
    if (reason === 'timeout') {
      timeouts += 1
      if (timeouts >= maxTimeouts) return false
      continue
    }
    // Any non-timeout stop breaks the run: `maxTimeouts` bounds consecutive
    // timeouts, so a poll or a stop between turns restarts the budget.
    timeouts = 0
    // A live turn, a pending approval/question, or an `input-required` stop is
    // not the end of the queued turn. Poll at a floor interval: the host
    // returns input-required immediately while input is pending.
    if (reason === 'input-required' || state.running || (state.pendingInput?.length ?? 0) > 0) {
      if (!(await poll())) return false
      continue
    }
    // The session may idle between turns while this request is still queued.
    if (state.queue?.some((item) => item.rpcId === input.requestId) === true) {
      if (!(await poll())) return false
      continue
    }
    return true
  }
}
