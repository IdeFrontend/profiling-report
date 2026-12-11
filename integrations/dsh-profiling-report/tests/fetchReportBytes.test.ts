import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Base64TooLargeError, fetchReportBytes } from '../src/client/fetchReportBytes.ts'
import { BASE64_TOO_LARGE_CODE, MAX_JSON_ENVELOPE_BYTES } from '../src/shared/routes.ts'

interface FetchCall {
  accept: string
  body: Record<string, unknown>
}

function stubFetch(
  handler: (call: FetchCall, index: number) => Response | Promise<Response>,
): { calls: FetchCall[]; restore(): void } {
  const calls: FetchCall[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const call: FetchCall = {
      accept: new Headers(init?.headers).get('accept') ?? '',
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  }) as typeof fetch
  return {
    calls,
    restore: () => { globalThis.fetch = original },
  }
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('fetchReportBytes retries octet-stream when the base64 envelope is refused for size', async () => {
  const stub = stubFetch((_call, index) => {
    if (index === 0) {
      // Opaque proxy failure: no JSON body, so the client tries base64 next.
      return new Response('upstream failed', { status: 502, headers: { 'content-type': 'text/plain' } })
    }
    if (index === 1) {
      return jsonResponse({
        ok: false,
        error: {
          code: BASE64_TOO_LARGE_CODE,
          message: 'report too large for the base64 transport',
          size: 40_000_000,
          limit: MAX_JSON_ENVELOPE_BYTES,
        },
      }, 413)
    }
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'x-npu-rep-path': encodeURIComponent('/reports/run.npu-rep'),
        'x-npu-rep-name': 'run.npu-rep',
      },
    })
  })
  try {
    const result = await fetchReportBytes('/reports/run.npu-rep', 'session-1')
    assert.equal(result.transport, 'binary')
    assert.deepEqual(new Uint8Array(result.buffer), new Uint8Array([1, 2, 3]))
    assert.equal(result.path, '/reports/run.npu-rep')
    assert.equal(result.name, 'run.npu-rep')
    assert.equal(stub.calls.length, 3)
    assert.equal(stub.calls[0]?.accept, 'application/octet-stream')
    assert.equal(stub.calls[1]?.body.format, 'base64')
    assert.equal(stub.calls[2]?.accept, 'application/octet-stream')
  } finally {
    stub.restore()
  }
})

test('fetchReportBytes surfaces the size when both transports fail for an oversized report', async () => {
  const stub = stubFetch((_call, index) => {
    if (index === 1) {
      return jsonResponse({
        ok: false,
        error: {
          code: BASE64_TOO_LARGE_CODE,
          message: 'report too large for the base64 transport',
          size: 34_000_000,
          limit: MAX_JSON_ENVELOPE_BYTES,
        },
      }, 413)
    }
    return new Response('upstream failed', { status: 502, headers: { 'content-type': 'text/plain' } })
  })
  try {
    await assert.rejects(
      () => fetchReportBytes('/reports/huge.npu-rep', 'session-1'),
      (error: unknown) =>
        error instanceof Base64TooLargeError
        && error.size === 34_000_000
        && error.limit === MAX_JSON_ENVELOPE_BYTES,
    )
    // One binary attempt, one base64 attempt, one binary retry: no loop.
    assert.equal(stub.calls.length, 3)
  } finally {
    stub.restore()
  }
})

test('fetchReportBytes decodes a base64 envelope across decode chunks', async () => {
  const payload = Buffer.alloc(5 * 1024 * 1024 + 7)
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251
  const stub = stubFetch(() => jsonResponse({
    ok: true,
    inputPath: '/reports/chunked.npu-rep',
    name: 'chunked.npu-rep',
    size: payload.length,
    encoding: 'base64',
    data: payload.toString('base64'),
  }))
  try {
    const result = await fetchReportBytes('/reports/chunked.npu-rep')
    assert.equal(result.transport, 'base64')
    assert.equal(result.path, '/reports/chunked.npu-rep')
    assert.deepEqual(Buffer.from(result.buffer), payload)
  } finally {
    stub.restore()
  }
})

test('a non-JSON proxy error on the base64 fallback surfaces the HTTP status', async () => {
  const stub = stubFetch((_call, index) => {
    if (index === 0) {
      return new Response('upstream failed', { status: 502, headers: { 'content-type': 'text/plain' } })
    }
    return new Response('<html><body>Bad Gateway</body></html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    })
  })
  try {
    await assert.rejects(
      () => fetchReportBytes('/reports/proxy.npu-rep', 'session-1'),
      (error: unknown) =>
        error instanceof Error
        && !(error instanceof SyntaxError)
        && error.message === 'bytes failed (HTTP 502)',
    )
    assert.equal(stub.calls.length, 2)
    assert.equal(stub.calls[1]?.accept, 'application/json')
    assert.equal(stub.calls[1]?.body.format, 'base64')
  } finally {
    stub.restore()
  }
})

test('a JSON error on the base64 fallback keeps the host message', async () => {
  const stub = stubFetch((_call, index) => {
    if (index === 0) {
      return new Response('upstream failed', { status: 502, headers: { 'content-type': 'text/plain' } })
    }
    return jsonResponse({
      ok: false,
      error: { code: 'dsh-profiling-report/outside-roots', message: 'path is outside the allowed roots' },
    }, 403)
  })
  try {
    await assert.rejects(
      () => fetchReportBytes('/etc/passwd', 'session-1'),
      (error: unknown) =>
        error instanceof Error && error.message === 'path is outside the allowed roots',
    )
    assert.equal(stub.calls.length, 2)
  } finally {
    stub.restore()
  }
})

test('fetchReportBytes falls back to base64 when the binary body is empty', async () => {
  const stub = stubFetch((_call, index) => {
    if (index === 0) {
      return new Response(new Uint8Array(), {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      })
    }
    return jsonResponse({
      ok: true,
      inputPath: '/reports/fallback.npu-rep',
      name: 'fallback.npu-rep',
      size: 3,
      encoding: 'base64',
      data: Buffer.from([4, 5, 6]).toString('base64'),
    })
  })
  try {
    const result = await fetchReportBytes('/reports/fallback.npu-rep')
    assert.equal(result.transport, 'base64')
    assert.deepEqual(Array.from(new Uint8Array(result.buffer)), [4, 5, 6])
    assert.equal(stub.calls.length, 2)
    assert.equal(stub.calls[1]?.body.format, 'base64')
  } finally {
    stub.restore()
  }
})
