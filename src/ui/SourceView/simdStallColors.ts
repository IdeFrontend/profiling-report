/**
 * Stable colors for SIMD Stall Sampling stackBar segments (UI-69 / #379).
 * Yangqi 1230 `VFCall_SIMDStallSampling`: Execution gold, Memory rust, Sync purple.
 * Remaining reasons index into FALLBACK by sorted name among non-semantic reasons.
 */

/** Fixed hues for the yangqi triad (design screenshot swatches + bar segments). */
export const SIMD_STALL_SEMANTIC_COLORS: Readonly<Record<string, string>> = {
  Execution: '#7D6300',
  Memory: '#A44B32',
  Sync: '#6D58AB',
};

/** Hover / emphasis lifts used on the hovered stackBar row in the 1230 sketch. */
export const SIMD_STALL_HOVER_COLORS: Readonly<Record<string, string>> = {
  '#7D6300': '#EEC060',
  '#A44B32': '#FFB5A0',
  '#6D58AB': '#CEBDFF',
  // VFCall fourth segment (1230 VFCall_SourceCode).
  '#006CA4': '#93CCFF',
};

/** Extra reasons beyond the triad — indexed by sorted name among non-semantic reasons. */
export const SIMD_STALL_FALLBACK_COLORS = [
  '#C4A035', // ochre / gold
  '#3D9B6E', // green
  '#B868F8', // purple (legacy sketch)
  '#3F64AE', // slate blue
  '#5EC8D8', // cyan
  '#8E81F4', // lavender
  '#C75050', // red (kept distinct from Memory `#A44B32`)
] as const;

/** Flat palette for docs (triad first, then fallbacks). */
export const SIMD_STALL_SEGMENT_COLORS = [
  '#7D6300',
  '#A44B32',
  '#6D58AB',
  ...SIMD_STALL_FALLBACK_COLORS,
] as const;

export function hoverColorForStall(base: string): string {
  return SIMD_STALL_HOVER_COLORS[base] ?? base;
}

export function colorForStallReason(metric: string, sortedReasons: readonly string[]): string {
  const semantic = SIMD_STALL_SEMANTIC_COLORS[metric];
  if (semantic) return semantic;

  const others = sortedReasons.filter((r) => !(r in SIMD_STALL_SEMANTIC_COLORS));
  const i = others.indexOf(metric);
  const idx = i >= 0 ? i : 0;
  return SIMD_STALL_FALLBACK_COLORS[idx % SIMD_STALL_FALLBACK_COLORS.length]!;
}

/** 1230 VFCall_SourceCode stack, descending-value order, then the stall palette. */
export const VF_CALL_SEGMENT_COLORS = ['#7D6300', '#A44B32', '#6D58AB', '#006CA4'] as const;

export function colorForVfCallSegment(
  index: number,
  metric: string,
  sortedReasons: readonly string[],
): string {
  return VF_CALL_SEGMENT_COLORS[index] ?? colorForStallReason(metric, sortedReasons);
}
