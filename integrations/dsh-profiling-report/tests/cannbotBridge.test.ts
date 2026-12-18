import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  buildCannbotInjectText,
  buildInboundReportMeta,
  buildInboundSessions,
  buildOptimizeInjectText,
  flattenSessions,
  handleOpenUserGuideMessage,
  HOST_SOURCE,
  IFRAME_SOURCE,
  openUserGuideUrl,
  parseOutboundMessage,
  recordSessionStatus,
  safeExternalHttpUrl,
  sessionKey,
} from '../src/client/cannbotBridge.ts'

/** JSON body between the first ```json fence and the next closing fence. */
function fencedJson(text: string): string {
  const open = text.indexOf('```json\n')
  assert.ok(open >= 0, 'opening fence present')
  const start = open + '```json\n'.length
  const close = text.indexOf('\n```', start)
  assert.ok(close > start, 'closing fence present')
  return text.slice(start, close)
}

function fenceLineCount(text: string): number {
  return text.split('\n').filter((line) => line === '```').length
}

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
  const guide = parseOutboundMessage({
    source: IFRAME_SOURCE,
    v: 1,
    type: 'open-user-guide',
    payload: 'https://example.test/guide',
  })
  assert.equal(guide?.type, 'open-user-guide')
  assert.equal(guide?.payload, 'https://example.test/guide')
})

test('safeExternalHttpUrl accepts only non-empty http(s) URLs', () => {
  assert.equal(safeExternalHttpUrl('https://example.test/guide'), 'https://example.test/guide')
  assert.equal(safeExternalHttpUrl(' http://example.test/guide '), 'http://example.test/guide')
  assert.equal(safeExternalHttpUrl(''), null)
  assert.equal(safeExternalHttpUrl('   '), null)
  assert.equal(safeExternalHttpUrl(null), null)
  assert.equal(safeExternalHttpUrl(42), null)
  assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeExternalHttpUrl('file:///etc/passwd'), null)
  assert.equal(safeExternalHttpUrl('data:text/html,hi'), null)
  assert.equal(safeExternalHttpUrl('/relative/path'), null)
})

test('openUserGuideUrl opens one http(s) guide tab and rejects unsafe URLs', () => {
  const opened: string[] = []
  const open = (url: string): void => { opened.push(url) }

  assert.equal(openUserGuideUrl('https://example.test/guide', open), true)
  assert.deepEqual(opened, ['https://example.test/guide'])
  for (const unsafe of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    '',
    'relative/path',
    null,
  ]) {
    assert.equal(openUserGuideUrl(unsafe, open), false)
  }
  assert.deepEqual(opened, ['https://example.test/guide'])
})

test('preview open-user-guide handler opens one valid tab and no unsafe tab', () => {
  const opened: string[] = []
  const open = (url: string): void => { opened.push(url) }
  const message = (payload: unknown) => parseOutboundMessage({
    source: IFRAME_SOURCE,
    v: 1,
    type: 'open-user-guide',
    payload,
  })!

  assert.equal(handleOpenUserGuideMessage(message('https://example.test/guide'), open), true)
  assert.deepEqual(opened, ['https://example.test/guide'])
  for (const unsafe of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi']) {
    assert.equal(handleOpenUserGuideMessage(message(unsafe), open), true)
  }
  assert.deepEqual(opened, ['https://example.test/guide'])

  // Handler wiring must remain in NpuRepPreview.handleOutbound.
  const source = readFileSync(new URL('../src/client/NpuRepPreview.tsx', import.meta.url), 'utf8')
  assert.match(source, /handleOpenUserGuideMessage\(msg, openInNewTab\)/u)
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

test('recordSessionStatus follows the report open when the status arrives', () => {
  const store = new Map<string, { sessionId: string; status: 'running' | 'completed' }>()
  // A viewer mounted for /a.npu-rep keeps this callback after the preview
  // switches to /b.npu-rep; the status must go to the report that is open now.
  assert.deepEqual(
    recordSessionStatus(store, '/a.npu-rep', 'summary', '1', 'running'),
    { summary: { sessionId: '1', status: 'running' } },
  )
  assert.deepEqual(
    recordSessionStatus(store, '/b.npu-rep', 'summary', '2', 'completed'),
    { summary: { sessionId: '2', status: 'completed' } },
  )
  // Neither report sees the other's scopes.
  assert.deepEqual(flattenSessions(store, '/a.npu-rep'), {
    summary: { sessionId: '1', status: 'running' },
  })
  assert.deepEqual(flattenSessions(store, '/b.npu-rep'), {
    summary: { sessionId: '2', status: 'completed' },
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

test('buildCannbotInjectText cannot close the JSON fence from the payload', () => {
  const payload = {
    scope: 'summary',
    prompt: 'close the fence: ```\nand keep `inline` backticks',
    nested: { code: '```json', fence: '```' },
  }
  const text = buildCannbotInjectText(payload)
  const json = fencedJson(text)
  // No raw backticks inside the fence: they are unicode-escaped in the JSON.
  assert.ok(!json.includes('`'), 'fenced JSON must not contain raw backticks')
  assert.match(json, /\\u0060/u, 'backticks are serialized as \\u0060')
  // Semantically identical JSON: the full payload data survives.
  assert.deepEqual(JSON.parse(json), payload)
  // Only the closing delimiter is a line of exactly three backticks.
  assert.equal(fenceLineCount(text), 1)
})

test('buildOptimizeInjectText escapes backticks in the payload', () => {
  const payload = { report_path: '/tmp/report```.npu-rep', op_name: '`op`' }
  const text = buildOptimizeInjectText(payload)
  const json = fencedJson(text)
  assert.ok(!json.includes('`'), 'fenced JSON must not contain raw backticks')
  assert.match(json, /\\u0060/u, 'backticks are serialized as \\u0060')
  assert.deepEqual(JSON.parse(json), payload)
  assert.equal(fenceLineCount(text), 1)
})
