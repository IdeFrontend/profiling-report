/**
 * Comparison descriptor shared by the host tool and the native preview.
 *
 * The descriptor is the public hand-off between the chat tool and the
 * document previewer: the tool writes it, the tool view opens it, and the
 * compare preview mounts the current report with the baseline already seeded.
 */
import { basename, dirname, isAbsolutePath, join } from '../client/pathBrowser.ts'

export const COMPARE_DESCRIPTOR_EXTENSION = 'npu-rep-compare.json'
export const COMPARE_DESCRIPTOR_VERSION = 1

export interface CompareDescriptor {
  current: string
  baseline: string
  operator?: string
}

/**
 * Parse a descriptor document; relative report paths resolve against the
 * descriptor's own directory so a descriptor can move with its reports.
 */
export function parseCompareDescriptor(
  text: string,
  descriptorPath?: string,
): CompareDescriptor | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const current = typeof record.current === 'string' ? record.current.trim() : ''
  const baseline = typeof record.baseline === 'string' ? record.baseline.trim() : ''
  if (!current || !baseline) return null
  const operator = typeof record.operator === 'string' && record.operator.trim()
    ? record.operator.trim()
    : undefined
  const base = descriptorPath ? dirname(descriptorPath) : ''
  return {
    current: resolveRelative(current, base),
    baseline: resolveRelative(baseline, base),
    operator,
  }
}

/** Serialize the descriptor with the versioned contract the parser accepts. */
export function serializeCompareDescriptor(descriptor: CompareDescriptor): string {
  return JSON.stringify({
    v: COMPARE_DESCRIPTOR_VERSION,
    current: descriptor.current,
    baseline: descriptor.baseline,
    ...(descriptor.operator ? { operator: descriptor.operator } : {}),
  }, null, 2) + '\n'
}

/** File name for a descriptor: a stable hidden name derived from the pair. */
export function compareDescriptorName(current: string, baseline: string, operator?: string): string {
  const seed = `${current}\0${baseline}\0${operator ?? ''}`
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${basename(current) || 'report'}-${(hash >>> 0).toString(36)}.${COMPARE_DESCRIPTOR_EXTENSION}`
}

/** Place a descriptor beside the current report, in a hidden compare directory. */
export function compareDescriptorPath(current: string, baseline: string, operator?: string): string {
  return join(dirname(current), '.dsh', 'compare', compareDescriptorName(current, baseline, operator))
}

function resolveRelative(path: string, base: string): string {
  return isAbsolutePath(path) || !base ? path : join(base, path)
}
