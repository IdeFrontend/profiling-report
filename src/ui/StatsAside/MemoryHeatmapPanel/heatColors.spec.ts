import { describe, expect, it } from 'vitest';
import { heatFill, heatLegendGradient, HEAT_PALETTE } from './heatColors';

describe('heatColors', () => {
  it('dark ramp endpoints match 1230 allocated empty / with-data', () => {
    expect(heatFill(0, 'dark')).toBe(HEAT_PALETTE.dark.lo);
    expect(heatFill(1, 'dark')).toBe(HEAT_PALETTE.dark.hi);
    expect(heatLegendGradient('dark')).toBe('linear-gradient(to right, #AFC6FF, #3F64AE)');
  });

  it('light ramp endpoints match 1230 painted composites', () => {
    expect(heatFill(0, 'light')).toBe('#DCE6F8');
    expect(heatFill(1, 'light')).toBe('#578AEF');
    expect(heatLegendGradient('light')).toBe('linear-gradient(to right, #DCE6F8, #578AEF)');
  });

  it('mid intensity lerps between the theme ends', () => {
    expect(heatFill(0.5, 'dark')).toBe('rgb(119, 149, 215)');
    expect(heatFill(0.5, 'light')).toBe('rgb(154, 184, 244)');
  });
});
