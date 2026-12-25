import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heatFill, heatLegendGradient, HEAT_PALETTE, type HeatTheme } from './heatColors';

function heatTokens(css: string, theme: HeatTheme) {
  const lightAt = css.indexOf(".pr-root[data-theme='light']");
  const block = theme === 'light' ? css.slice(lightAt) : css.slice(0, lightAt);
  const grab = (key: string) => {
    const match = block.match(new RegExp(`--pr-heat-${key}:\\s*([^;]+);`));
    if (!match) throw new Error(`missing --pr-heat-${key} (${theme})`);
    return match[1]!.trim().toLowerCase();
  };
  return { lo: grab('lo'), hi: grab('hi'), board: grab('board'), frame: grab('frame') };
}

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

  it('tokens.css --pr-heat-* matches the canvas palette', () => {
    const css = readFileSync(resolve(__dirname, '../../tokens.css'), 'utf8');
    for (const theme of ['dark', 'light'] as const) {
      const tokens = heatTokens(css, theme);
      const palette = HEAT_PALETTE[theme];
      expect(tokens.lo).toBe(palette.lo.toLowerCase());
      expect(tokens.hi).toBe(palette.hi.toLowerCase());
      expect(tokens.board).toBe(palette.board.toLowerCase());
      expect(tokens.frame).toBe(palette.frame.toLowerCase());
    }
  });
});
