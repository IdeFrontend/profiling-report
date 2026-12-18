/**
 * Pin 1230/RooflineDisplayOptimization on-state swatch colors.
 */
import { describe, expect, it } from 'vitest';
import { ROOFLINE_SERIES_META } from '../../src/adapters/roofline';

describe('ROOFLINE_SERIES_META colors (1230 frame)', () => {
  it('matches RooflineDisplayOptimization on-state swatches', () => {
    expect(ROOFLINE_SERIES_META['aiv-fp16'].color).toBe('#8E81F4');
    expect(ROOFLINE_SERIES_META['aiv-bp16'].color).toBe('#ED448A');
    expect(ROOFLINE_SERIES_META['aiv-fp32'].color).toBe('#36C18D');
    expect(ROOFLINE_SERIES_META['aic-int16-fp16'].color).toBe('#E7434A');
    expect(ROOFLINE_SERIES_META['aic-int32-fp32'].color).toBe('#3979F9');
    expect(ROOFLINE_SERIES_META['aic-fp32'].color).toBe('#87C859');
    expect(ROOFLINE_SERIES_META['aic-int8-fp8'].color).toBe('#F69E39');
    expect(ROOFLINE_SERIES_META['aic-tf32-hf32'].color).toBe('#9C27B0');
  });
});
