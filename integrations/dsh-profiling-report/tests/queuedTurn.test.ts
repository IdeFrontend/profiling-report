import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitForQueuedTurn } from '../src/client/queuedTurn.ts'
import type { SessionWaitResult, WaitForSession } from '../src/client/remoteSession.ts'

const idle = (
  queue: ReadonlyArray<{ rpcId?: string }> | null = [],
  pendingInput: readonly string[] | null = [],
): SessionWaitResult => ({
  ok: true,
  value: { reason: 'idle', state: { running: false, active: true, queue, pendingInput } },
})

const timeout = (): SessionWaitResult => ({
  ok: true,
  value: { reason: 'timeout', state: { running: true, active: true, queue: [] } },
})

function scriptedWait(script: SessionWaitResult[]): { wait: WaitForSession; calls: number[] } {
  const calls: number[] = []
  const wait: WaitForSession = async (request) => {
    calls.push(request.timeoutMs ?? 0)
    const next = script.shift()
    if (!next) throw new Error('unexpected wait call')
    return next
  }
  return { wait, calls }
}

test('settles once the request left the queue and the session stopped', async () => {
  const { wait, calls } = scriptedWait([idle([])])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's' }), true)
  assert.deepEqual(calls, [30_000])
})

test('keeps waiting while the request is still queued between turns', async () => {
  const { wait, calls } = scriptedWait([
    idle([{ rpcId: 'r1' }]),
    idle([{ rpcId: 'r1' }, { rpcId: 'r2' }]),
    idle([]),
  ])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', pollMs: 1 }), true)
  assert.equal(calls.length, 3)
})

test('keeps waiting across timeouts and a live turn', async () => {
  const { wait, calls } = scriptedWait([
    timeout(),
    { ok: true, value: { reason: 'input-required', state: { running: true, active: true, queue: [{ rpcId: 'r1' }] } } },
    idle([]),
  ])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', pollMs: 1 }), true)
  assert.equal(calls.length, 3)
})

test('input-required is a poll, never a settle state', async () => {
  const { wait, calls } = scriptedWait([
    // The host returns input-required immediately while approval is pending;
    // the request can already be out of the queue at that point.
    { ok: true, value: { reason: 'input-required', state: { running: false, active: true, queue: [], pendingInput: ['approval'] } } },
    idle([], ['approval']),
    idle([], []),
  ])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', pollMs: 1 }), true)
  assert.equal(calls.length, 3)
})

test('pending input blocks settling even on an idle stop', async () => {
  const { wait, calls } = scriptedWait([
    idle([], ['question']),
    idle([], []),
  ])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', pollMs: 1 }), true)
  assert.equal(calls.length, 2)
})

test('a missing live-agent queue counts as settled', async () => {
  const { wait } = scriptedWait([idle(null)])
  assert.equal(await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's' }), true)
})

test('stops without a conclusion when wait fails or throws', async () => {
  const failed: SessionWaitResult = { ok: false, error: { code: 'gateway/error', message: 'nope' } }
  const first = scriptedWait([failed])
  assert.equal(await waitForQueuedTurn({ wait: first.wait, requestId: 'r1', sessionId: 's' }), false)

  const throwing: WaitForSession = async () => { throw new Error('transport') }
  assert.equal(await waitForQueuedTurn({ wait: throwing, requestId: 'r1', sessionId: 's' }), false)
})

test('gives up after the timeout budget', async () => {
  const { wait, calls } = scriptedWait([timeout(), timeout()])
  assert.equal(
    await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', maxTimeouts: 2 }),
    false,
  )
  assert.equal(calls.length, 2)
})

test('the timeout budget counts consecutive timeouts, not totals', async () => {
  // Two timeouts would exhaust a budget of 2, but each non-timeout stop
  // restarts the run, so neither run is consecutive enough to give up.
  const { wait, calls } = scriptedWait([
    timeout(),
    idle([{ rpcId: 'r1' }]),
    timeout(),
    idle([{ rpcId: 'r1' }]),
    idle([]),
  ])
  assert.equal(
    await waitForQueuedTurn({
      wait,
      requestId: 'r1',
      sessionId: 's',
      pollMs: 1,
      maxTimeouts: 2,
    }),
    true,
  )
  assert.equal(calls.length, 5)
})

test('does not call wait once aborted', async () => {
  let called = false
  const wait: WaitForSession = async () => {
    called = true
    return idle([])
  }
  const controller = new AbortController()
  controller.abort()
  assert.equal(
    await waitForQueuedTurn({ wait, requestId: 'r1', sessionId: 's', signal: controller.signal }),
    false,
  )
  assert.equal(called, false)
})

test('an abort during the poll delay ends tracking', async () => {
  const controller = new AbortController()
  const wait: WaitForSession = async () => idle([{ rpcId: 'r1' }])
  const tracking = waitForQueuedTurn({
    wait,
    requestId: 'r1',
    sessionId: 's',
    pollMs: 5_000,
    signal: controller.signal,
  })
  controller.abort()
  assert.equal(await tracking, false)
})
