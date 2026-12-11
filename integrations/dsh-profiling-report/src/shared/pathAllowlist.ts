/**
 * Resolve a user-supplied path and ensure it stays under allowed roots,
 * both lexically and after resolving symlinks. Used by /bytes and /html so
 * leaving the iframe sandbox does not open arbitrary disk reads.
 */
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'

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
  // `..` is the parent itself; `..${sep}...` escapes upwards. Names like
  // `..hidden.rep` are ordinary children and must stay inside.
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Canonical path with symlinks resolved. A missing leaf (e.g. an /html output
 * that does not exist yet) is canonicalized through its directory; when the
 * directory is missing too, fall back to the lexical path.
 */
async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    try {
      return join(await realpath(dirname(path)), basename(path))
    } catch {
      return resolve(path)
    }
  }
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
 * Resolve `input` to a canonical absolute path that lies under `cwd` and/or
 * `roots`. Relative inputs require `cwd`. Absolute inputs must still fall
 * under a root, both lexically and after resolving symlinks.
 */
export async function resolveAllowedPath(opts: ResolveAllowedPathInput): Promise<string> {
  const input = opts.input?.trim()
  if (!input) throw new PathNotAllowedError('missing input path')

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

  // Symlinks can point outside a lexically allowed root; compare real paths.
  const canonical = await canonicalPath(abs)
  const canonicalRoots = await Promise.all(roots.map((root) => canonicalPath(root)))
  if (!canonicalRoots.some((root) => isInsideRoot(canonical, root))) {
    throw new PathNotAllowedError(`path escapes allowed roots through a symlink: ${abs}`)
  }
  return canonical
}

/** Host-side roots a session learned from its own tool executions. */
export interface SessionRoots {
  /** Session working directory; hosts relative paths. */
  cwd: string
  /** Directories of inputs the tools accepted for this session. */
  extraRoots?: ReadonlySet<string>
}

/**
 * Roots for an HTTP route request: host-provided env roots plus the roots the
 * host learned for the session. Request bodies never contribute roots.
 */
export function routeRootsFor(
  sessionId: string | undefined,
  envRoots: readonly string[],
  sessionRoots: ReadonlyMap<string, SessionRoots>,
): string[] {
  const roots = [...envRoots]
  const id = sessionId?.trim()
  const session = id ? sessionRoots.get(id) : undefined
  if (session?.cwd) roots.push(session.cwd)
  if (session?.extraRoots) roots.push(...session.extraRoots)
  return [...new Set(
    roots
      .filter((root): root is string => typeof root === 'string')
      .map((root) => root.trim())
      .filter((root) => root !== ''),
  )]
}
