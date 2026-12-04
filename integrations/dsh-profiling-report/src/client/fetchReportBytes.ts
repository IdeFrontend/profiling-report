/**
 * Fetch `.npu-rep` bytes from the host. Prefer opaque octet-stream; fall back
 * to base64 JSON when Cordis (or a proxy) cannot pass binary bodies.
 */
import { dirname, isAbsolutePath } from './pathBrowser.ts'
import { BYTES_ROUTE } from '../shared/routes.ts'

export interface FetchReportBytesResult {
  buffer: ArrayBuffer
  path: string
  name: string
  transport: 'binary' | 'base64'
}

export function rootsFor(filePath: string, cwd?: string): string[] {
  const roots: string[] = []
  if (cwd) roots.push(cwd)
  if (isAbsolutePath(filePath)) roots.push(dirname(filePath))
  return [...new Set(roots)]
}

async function fetchBase64(filePath: string, cwd?: string, signal?: AbortSignal): Promise<FetchReportBytesResult> {
  const res = await fetch(`/${BYTES_ROUTE}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      input: filePath,
      cwd,
      roots: rootsFor(filePath, cwd),
      format: 'base64',
    }),
    signal,
  })
  const body = await res.json() as {
    ok?: boolean
    inputPath?: string
    name?: string
    data?: string
    error?: { message?: string }
  }
  if (!res.ok || !body?.ok || typeof body.data !== 'string') {
    throw new Error(body?.error?.message || `bytes failed (HTTP ${res.status})`)
  }
  const binary = atob(body.data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return {
    buffer: bytes.buffer,
    path: body.inputPath || filePath,
    name: body.name || filePath.split(/[\\/]/).pop() || 'report.npu-rep',
    transport: 'base64',
  }
}

export async function fetchReportBytes(
  filePath: string,
  cwd?: string,
  signal?: AbortSignal,
): Promise<FetchReportBytesResult> {
  const res = await fetch(`/${BYTES_ROUTE}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/octet-stream',
    },
    body: JSON.stringify({
      input: filePath,
      cwd,
      roots: rootsFor(filePath, cwd),
    }),
    signal,
  })

  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    // Host or proxy forced JSON (error or base64).
    if (!res.ok) {
      const body = await res.json() as { error?: { message?: string } }
      throw new Error(body?.error?.message || `bytes failed (HTTP ${res.status})`)
    }
    // Unexpected success JSON without asking — parse as base64 envelope.
    const body = await res.json() as {
      ok?: boolean
      inputPath?: string
      name?: string
      data?: string
      encoding?: string
      error?: { message?: string }
    }
    if (body?.ok && typeof body.data === 'string') {
      const binary = atob(body.data)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return {
        buffer: bytes.buffer,
        path: body.inputPath || filePath,
        name: body.name || filePath.split(/[\\/]/).pop() || 'report.npu-rep',
        transport: 'base64',
      }
    }
    throw new Error(body?.error?.message || `bytes failed (HTTP ${res.status})`)
  }

  if (!res.ok) {
    // Try JSON error body, else fall back to base64 path once for opaque failures.
    try {
      const body = await res.json() as { error?: { message?: string } }
      throw new Error(body?.error?.message || `bytes failed (HTTP ${res.status})`)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('bytes failed')) throw error
      if (error instanceof Error && !/JSON|Unexpected/.test(error.message)) throw error
      return fetchBase64(filePath, cwd, signal)
    }
  }

  try {
    const buffer = await res.arrayBuffer()
    if (buffer.byteLength === 0) {
      return fetchBase64(filePath, cwd, signal)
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
    return fetchBase64(filePath, cwd, signal)
  }
}
