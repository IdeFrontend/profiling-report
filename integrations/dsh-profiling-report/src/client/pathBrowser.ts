/** Minimal path helpers for the browser half (no node:path). */

export function isAbsolutePath(path: string): boolean {
  const p = path.trim()
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(p)
}

export function dirname(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  if (idx <= 0) return normalized.startsWith('/') ? '/' : '.'
  return normalized.slice(0, idx) || '/'
}

export function basename(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

/** Join path parts with the separator the base already uses. */
export function join(base: string, ...parts: string[]): string {
  const separator = base.includes('\\') && !base.includes('/') ? '\\' : '/'
  const trimmed = base.replace(/[\\/]+$/u, '')
  return [trimmed, ...parts.filter((part) => part !== '')].join(separator)
}
