/**
 * Resolve a user-supplied path and ensure it stays under allowed roots.
 * Used by /bytes and /html so leaving the iframe sandbox does not open
 * arbitrary disk reads.
 */
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'

export class PathNotAllowedError extends Error {
  readonly code = 'path-not-allowed'
  constructor(message: string) {
    super(message)
    this.name = 'PathNotAllowedError'
  }
}

/** True when `absPath` is `root` or a descendant (after normalize). */
export function isInsideRoot(absPath: string, root: string): boolean {
  const child = normalize(resolve(absPath))
  const parent = normalize(resolve(root))
  if (child === parent) return true
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith(`..${sep}`) && !rel.startsWith('..') && !isAbsolute(rel)
}

function hasTraversalSegment(input: string): boolean {
  // Reject explicit traversal before resolve; also catch URL-ish tricks.
  return /(^|[\\/])\.\.([\\/]|$)/.test(input) || input.includes('\0')
}

export interface ResolveAllowedPathInput {
  /** Path from the client (absolute or cwd-relative). */
  input: string
  /** Session / workspace cwd; always an allowed root when set. */
  cwd?: string
  /** Extra directory roots the caller may read under. */
  roots?: readonly string[]
}

/**
 * Resolve `input` to an absolute path that lies under `cwd` and/or `roots`.
 * Relative inputs require `cwd`. Absolute inputs must still fall under a root.
 */
export function resolveAllowedPath(opts: ResolveAllowedPathInput): string {
  const input = opts.input?.trim()
  if (!input) throw new PathNotAllowedError('missing input path')
  if (hasTraversalSegment(input)) {
    throw new PathNotAllowedError(`path traversal rejected: ${input}`)
  }

  const cwd = opts.cwd?.trim() ? resolve(opts.cwd.trim()) : undefined
  const extra = (opts.roots ?? [])
    .filter((r): r is string => typeof r === 'string' && r.trim() !== '')
    .map((r) => resolve(r.trim()))

  const roots = [...(cwd ? [cwd] : []), ...extra]
  if (roots.length === 0) {
    throw new PathNotAllowedError('no allowed roots (cwd or roots required)')
  }

  const abs = isAbsolute(input) ? resolve(input) : resolve(cwd ?? roots[0]!, input)
  if (!roots.some((root) => isInsideRoot(abs, root))) {
    throw new PathNotAllowedError(`path outside allowed roots: ${abs}`)
  }
  return abs
}
