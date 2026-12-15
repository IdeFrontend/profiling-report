/**
 * Read a `.npu-rep` (or classic cann-rep) archive under the path allowlist.
 */
import { access, readFile, stat } from 'node:fs/promises'
import { MAX_REPORT_BYTES } from './routes.ts'
import { PathNotAllowedError, resolveAllowedPath } from './pathAllowlist.ts'

export class ReportTooLargeError extends Error {
  readonly code = 'report-too-large'
  readonly size: number
  readonly limit: number
  constructor(size: number, limit: number = MAX_REPORT_BYTES) {
    super(`report too large: ${size} bytes (limit ${limit})`)
    this.name = 'ReportTooLargeError'
    this.size = size
    this.limit = limit
  }
}

export interface ReadReportBytesInput {
  input: string
  cwd?: string
  roots?: readonly string[]
  maxBytes?: number
}

export interface ReadReportBytesResult {
  path: string
  bytes: Buffer
  size: number
}

export async function readReportBytes(input: ReadReportBytesInput): Promise<ReadReportBytesResult> {
  // resolveAllowedPath returns the canonical (symlink-resolved) path; reading
  // that path instead of the lexical one narrows the symlink-swap window.
  const path = await resolveAllowedPath({
    input: input.input,
    cwd: input.cwd,
    roots: input.roots,
  })
  try {
    await access(path)
  } catch {
    throw new Error(`input .npu-rep not found: ${path}`)
  }
  const info = await stat(path)
  const limit = input.maxBytes ?? MAX_REPORT_BYTES
  if (!info.isFile()) throw new Error(`not a file: ${path}`)
  if (info.size > limit) throw new ReportTooLargeError(info.size, limit)
  const bytes = await readFile(path)
  return { path, bytes, size: bytes.byteLength }
}

export { PathNotAllowedError }
