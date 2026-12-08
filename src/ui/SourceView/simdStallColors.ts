/**
 * Stable colors for SIMD Stall Sampling stackBar segments (UI-69).
 * Indexed by sorted reason name so the same reason keeps the same hue.
 */
export const SIMD_STALL_SEGMENT_COLORS = [
  '#B868F8', // purple (product sketch)
  '#3D9B6E', // green
  '#C75050', // red
  '#C4A035', // ochre / gold
  '#3F64AE', // slate blue
  '#A44830', // rust
  '#5EC8D8', // cyan
  '#8E81F4', // lavender
] as const;

export function colorForStallReason(metric: string, sortedReasons: readonly string[]): string {
  const i = sortedReasons.indexOf(metric);
  const idx = i >= 0 ? i : 0;
  return SIMD_STALL_SEGMENT_COLORS[idx % SIMD_STALL_SEGMENT_COLORS.length]!;
}
