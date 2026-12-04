import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCannbotInjectText,
  buildInboundReportMeta,
  buildInboundSessions,
  flattenSessions,
  HOST_SOURCE,
  IFRAME_SOURCE,
  parseOutboundMessage,
  sessionKey,
} from '../src/client/cannbotBridge.ts'

test('parseOutboundMessage accepts npu-rep-html envelopes only', () => {
  assert.equal(parseOutboundMessage(null), null)
  assert.equal(parseOutboundMessage({ source: 'x', v: 1, type: 'open-cannwork' }), null)
  const msg = parseOutboundMessage({
    source: IFRAME_SOURCE,
    v: 1,
    type: 'cannbot-request',
    payload: { scope: 'compute' },
  })
  assert.equal(msg?.type, 'cannbot-request')
  assert.deepEqual(msg?.payload, { scope: 'compute' })
})

test('inbound helpers use dsh-profiling-report source', () => {
  assert.deepEqual(buildInboundReportMeta('/tmp/a.npu-rep'), {
    source: HOST_SOURCE,
    v: 1,
    type: 'set-report-meta',
    path: '/tmp/a.npu-rep',
  })
  assert.deepEqual(buildInboundSessions({ summary: { sessionId: 's', status: 'running' } }), {
    source: HOST_SOURCE,
    v: 1,
    type: 'cannbot-sessions',
    sessions: { summary: { sessionId: 's', status: 'running' } },
  })
})

test('flattenSessions keeps only the open report scopes', () => {
  const store = new Map([
    [sessionKey('/a.npu-rep', 'summary'), { sessionId: '1', status: 'completed' as const }],
    [sessionKey('/b.npu-rep', 'compute'), { sessionId: '2', status: 'running' as const }],
  ])
  assert.deepEqual(flattenSessions(store, '/a.npu-rep'), {
    summary: { sessionId: '1', status: 'completed' },
  })
})

test('buildCannbotInjectText keeps full payload and lead-in', () => {
  const text = buildCannbotInjectText({ version: '1.0', scope: 'summary', prompt: 'boundary' })
  assert.match(text, /explain evidence/i)
  assert.match(text, /```json/)
  assert.match(text, /"scope": "summary"/)
  assert.match(text, /Respect the `prompt` field/)
  // No 8KB truncate at the bridge — large payloads stay intact for the confirm modal / queue.
  const fat = { scope: 'compute', blob: 'x'.repeat(12_000) }
  const fatText = buildCannbotInjectText(fat)
  assert.ok(fatText.includes(fat.blob))
  assert.ok(fatText.length > 8 * 1024)
})
