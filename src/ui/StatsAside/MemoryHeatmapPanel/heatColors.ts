/**
 * Memory heatmap Free→Used inks from 1230 `DesignSpec_GridState`.
 * Dark: allocated-empty `#AFC6FF` → allocated-with-data `#3F64AE`.
 * Light: painted composites `#DCE6F8` → `#578AEF` (spec layers over the allocated board).
 * `--pr-heat-*` in `tokens.css` must match this palette (see `heatColors.spec.ts`).
 */

export type HeatTheme = 'light' | 'dark';

export type HeatPalette = {
  lo: string;
  hi: string;
  loRgb: readonly [number, number, number];
  hiRgb: readonly [number, number, number];
  board: string;
  frame: string;
};

export const HEAT_PALETTE: Record<HeatTheme, HeatPalette> = {
  dark: {
    lo: '#AFC6FF',
    hi: '#3F64AE',
    loRgb: [0xaf, 0xc6, 0xff],
    hiRgb: [0x3f, 0x64, 0xae],
    board: '#384764',
    frame: 'rgba(255, 255, 255, 0.3)',
  },
  light: {
    lo: '#DCE6F8',
    hi: '#578AEF',
    loRgb: [0xdc, 0xe6, 0xf8],
    hiRgb: [0x57, 0x8a, 0xef],
    board: '#8AA9E9',
    frame: 'rgba(0, 0, 0, 0.2)',
  },
};

export function heatPalette(theme: HeatTheme | undefined | null): HeatPalette {
  return theme === 'light' ? HEAT_PALETTE.light : HEAT_PALETTE.dark;
}

/** Continuous Free→Used fill. `intensity` is `(Read+Write)/viewMax` in `[0, 1]`. */
export function heatFill(intensity: number, theme: HeatTheme | undefined | null = 'dark'): string {
  const { lo, hi, loRgb, hiRgb } = heatPalette(theme);
  const t = Math.min(1, Math.max(0, intensity));
  if (t < 1e-6) return lo;
  if (t > 1 - 1e-6) return hi;
  const r = Math.round(loRgb[0] + (hiRgb[0] - loRgb[0]) * t);
  const g = Math.round(loRgb[1] + (hiRgb[1] - loRgb[1]) * t);
  const b = Math.round(loRgb[2] + (hiRgb[2] - loRgb[2]) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function heatLegendGradient(theme: HeatTheme | undefined | null = 'dark'): string {
  const { lo, hi } = heatPalette(theme);
  return `linear-gradient(to right, ${lo}, ${hi})`;
}
