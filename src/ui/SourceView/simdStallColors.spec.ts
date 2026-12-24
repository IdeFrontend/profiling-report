import { describe, expect, it } from 'vitest';
import {
  colorForStallReason,
  hoverColorForStall,
  SIMD_STALL_FALLBACK_COLORS,
  SIMD_STALL_SEMANTIC_COLORS,
} from './simdStallColors';

describe('simdStallColors', () => {
  it('maps the yangqi triad to fixed 1230 hues', () => {
    const reasons = ['Execution', 'Memory', 'Sync'];
    expect(colorForStallReason('Execution', reasons)).toBe(SIMD_STALL_SEMANTIC_COLORS.Execution);
    expect(colorForStallReason('Memory', reasons)).toBe(SIMD_STALL_SEMANTIC_COLORS.Memory);
    expect(colorForStallReason('Sync', reasons)).toBe(SIMD_STALL_SEMANTIC_COLORS.Sync);
  });

  it('keeps triad hues even when other reasons shift sorted order', () => {
    const reasons = ['Execution', 'InstrFetch', 'Memory', 'Sync'];
    expect(colorForStallReason('Memory', reasons)).toBe('#A44B32');
    expect(colorForStallReason('InstrFetch', reasons)).toBe(SIMD_STALL_FALLBACK_COLORS[0]);
  });

  it('lifts triad hues on hover', () => {
    expect(hoverColorForStall('#7D6300')).toBe('#EEC060');
    expect(hoverColorForStall('#A44B32')).toBe('#FFB5A0');
    expect(hoverColorForStall('#6D58AB')).toBe('#CEBDFF');
    expect(hoverColorForStall('#006CA4')).toBe('#93CCFF');
    expect(hoverColorForStall('#C4A035')).toBe('#C4A035');
  });
});
