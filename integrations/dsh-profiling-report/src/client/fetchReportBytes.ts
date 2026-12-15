/**
 * Fetch `.npu-rep` bytes from the host. Prefer opaque octet-stream; fall back
 * to base64 JSON when Cordis (or a proxy) cannot pass binary bodies.
 * The host owns the path allowlist (host env + session workspace); the client
 * only sends the path and the session id it belongs to.
 */
import { BASE64_TOO_LARGE_CODE, BYTES_ROUTE, MAX_JSON_ENVELOPE_BYTES } from '../shared/routes.ts'

export interface FetchReportBytesResult {
  buffer: ArrayBuffer
  path: string
  name: string
  transport: 'binary' | 'base64'
}

interface BytesEnvelope {
  ok?: boolean
  inputPath?: string
  name?: string
  size?: number
  data?: string
  encoding?: string
  error?: { code?: string; message?: string; size?: number; limit?: number }
}

/** The host refused the base64 JSON envelope because the report is too large. */
export class Base64TooLargeError extends Error {
  readonly size: number
  readonly limit: number
  constructor(size: number, limit: number = MAX_JSON_ENVELOPE_BYTES) {
    super(`report too large for the base64 transport: ${size} bytes (limit ${limit})`)
    this.name = 'Base64TooLargeError'
    this.size = size
    this.limit = limit
  }
}

/** atob chunk size; a multiple of 4 keeps base64 groups aligned. */
const BASE64_CHUNK_CHARS = 4 * 1024 * 1024

/**
 * Decode base64 in chunks so one large envelope never becomes a single
 * 4/3-size string on top of the result array. The JSON body is capped at
 * MAX_JSON_ENVELOPE_BYTES by the host.
 */
function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  const bytes = new Uint8Array(Math.floor((data.length * 3) / 4) - padding)
  let offset = 0
  for (let start = 0; start < data.length; start += BASE64_CHUNK_CHARS) {
    const binary = atob(data.slice(start, start + BASE64_CHUNK_CHARS))
    for (let i = 0; i < binary.length; i++) bytes[offset++] = binary.charCodeAt(i)
  }
  return bytes
}

function envelopeError(body: BytesEnvelope | null, status: number): Error {
  if (body?.error?.code === BASE64_TOO_LARGE_CODE) {
    const size = typeof body.error.size === 'number' ? body.error.size : 0
    const limit = typeof body.error.limit === 'number' ? body.error.limit : MAX_JSON_ENVELOPE_BYTES
    return new Base64TooLargeError(size, limit)
  }
  return new Error(body?.error?.message || `bytes failed (HTTP ${status})`)
}

function envelopeResult(body: BytesEnvelope, filePath: string): FetchReportBytesResult {
  if (!body.ok || typeof body.data !== 'string') throw envelopeError(body, 200)
  return {
    buffer: decodeBase64(body.data).buffer,
    path: body.inputPath || filePath,
    name: body.name || filePath.split(/[\\/]/).pop() || 'report.npu-rep',
    transport: 'base64',
  }
}

const FALLBACK_TO_BASE64 = Symbol('fallback-to-base64')

async function requestBinary(
  filePath: string,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<FetchReportBytesResult | typeof FALLBACK_TO_BASE64> {
  const res = await fetch(`/${BYTES_ROUTE}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/octet-stream',
    },
    body: JSON.stringify({
      input: filePath,
      sessionId,
    }),
    signal,
  })

  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    // Host or proxy forced JSON (error or base64).
    const body = await res.json() as BytesEnvelope
    if (!res.ok) throw envelopeError(body, res.status)
    return envelopeResult(body, filePath)
  }

  if (!res.ok) {
    // Opaque failure (proxy/gateway). Try the JSON error body once; when it is
    // not JSON at all, retry through the base64 envelope.
    let body: BytesEnvelope
    try {
      body = await res.json() as BytesEnvelope
    } catch {
      return FALLBACK_TO_BASE64
    }
    throw envelopeError(body, res.status)
  }

  try {
    const buffer = await res.arrayBuffer()
    if (buffer.byteLength === 0) {
      return FALLBACK_TO_BASE64
    }
    const pathHeader = res.headers.get('x-npu-rep-path')
    const nameHeader = res.headers.get('x-npu-rep-name')
    return {
      buffer,
      path: pathHeader ? decodeURIComponent(pathHeader) : filePath,
      name: nameHeader ? decodeURIComponent(nameHeader) : (filePath.split(/[\\/]/).pop() || 'report.npu-rep'),
      transport: 'binary',
    }
  } catch {
    return FALLBACK_TO_BASE64
  }
}

async function fetchBase64(
  filePath: string,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<FetchReportBytesResult> {
  const res = await fetch(`/${BYTES_ROUTE}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      input: filePath,
      sessionId,
      format: 'base64',
    }),
    signal,
  })
  let body: BytesEnvelope
  try {
    body = await res.json() as BytesEnvelope
  } catch {
    // A gateway/proxy may answer with an HTML error page. Surface the status
    // instead of leaking the JSON parser message into the preview banner.
    throw new Error(`bytes failed (HTTP ${res.status})`)
  }
  if (!res.ok || !body?.ok) throw envelopeError(body, res.status)
  return envelopeResult(body, filePath)
}

export async function fetchReportBytes(
  filePath: string,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<FetchReportBytesResult> {
  const direct = await requestBinary(filePath, sessionId, signal)
  if (direct !== FALLBACK_TO_BASE64) return direct

  try {
    return await fetchBase64(filePath, sessionId, signal)
  } catch (error) {
    if (!(error instanceof Base64TooLargeError)) throw error
    // The JSON envelope cannot carry this report. Retry octet-stream once in
    // case the first failure came from a proxy; if it falls back again,
    // surface the size instead of trying to decode it in the renderer.
    const retry = await requestBinary(filePath, sessionId, signal)
    if (retry !== FALLBACK_TO_BASE64) return retry
    throw error
  }
}
