/** Duration line for the comparison tool card. */

export interface CompareDurationSummary {
  current?: { taskDurationUs?: number }
  baseline?: { taskDurationUs?: number }
  taskDuration?: { magnitude?: number; tone?: string }
}

/**
 * Render the compared duration as `baseline → current`, the direction the
 * tone arrow reports: a decrease reads `50.94 µs → 4.79 µs ↓ 46.15 µs`.
 */
export function durationSummaryText(summary: CompareDurationSummary | null): string | undefined {
  const current = summary?.current?.taskDurationUs
  const baseline = summary?.baseline?.taskDurationUs
  if (typeof current !== 'number' || typeof baseline !== 'number') return undefined
  const delta = summary?.taskDuration
  const arrow = delta?.tone === 'decrease' ? '↓ ' : delta?.tone === 'increase' ? '↑ ' : ''
  const magnitude = typeof delta?.magnitude === 'number'
    ? ` ${arrow}${delta.magnitude.toFixed(2)} µs`
    : ''
  return `${baseline.toFixed(2)} µs → ${current.toFixed(2)} µs${magnitude}`
}
