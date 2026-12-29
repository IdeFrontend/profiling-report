/** Shared lane / pipe color mapping for gutter CSS vars and canvas fills. */

import { hexToOklch, oklchToHex } from './oklch';

export type LaneColorTheme = 'light' | 'dark';

export const LANE_COLOR_HEX = {
  cube: '#007084',
  vector: '#007464',
  mte1: '#885C00',
  mte2: '#985000',
  mte3: '#A44830',
  fixp: '#586C0C',
  scalar: '#1A743E',
  /** Instruction-cache read ticks (Chrome Trace `ICACHE_READ` lane). */
  'icache-read': '#3D64AD',
  /** Instruction-cache slot ticks (Chrome Trace `ICACHE_SLOT` lane). */
  'icache-slot': '#6B5B9A',
  default: '#606060',
} as const;

export type LaneColorKey = keyof typeof LANE_COLOR_HEX;

/**
 * Light category pastels — 1230 `LightTheme_Pipeline` PIPE 时钟周期 bars + 泳道 fills
 * (`docs/ui/COLOR_TOKENS.md`). Mirrors `--pr-color-*` under `[data-theme='light']`.
 * `fixp` / icache keys are OKLCH L≈0.82 lifts of the dark hues (no light PIPE sample).
 */
export const LANE_COLOR_HEX_LIGHT: { readonly [K in LaneColorKey]: string } = {
  cube: '#BBD6FF',
  vector: '#00F0D5',
  mte1: '#FFC9A7',
  mte2: '#FFC995',
  mte3: '#FFC9B6',
  fixp: '#B9CF86',
  scalar: '#5BEF8F',
  'icache-read': '#A4C5FF',
  'icache-slot': '#C7BAF6',
  default: '#C4C4C4',
};

/** Active palette for canvas / layout; CSS vars cover DOM. Default dark. */
let activeLaneTheme: LaneColorTheme = 'dark';

/** Flip the default palette used when a caller omits `theme` (tests / legacy). */
export function setLaneColorTheme(theme: LaneColorTheme | null | undefined): void {
  activeLaneTheme = theme === 'light' ? 'light' : 'dark';
}

export function laneColorTheme(): LaneColorTheme {
  return activeLaneTheme;
}

/** Instance theme wins; omitted theme falls back to the module default. */
export function resolveLaneColorTheme(theme?: LaneColorTheme | null): LaneColorTheme {
  return theme === 'light' || theme === 'dark' ? theme : activeLaneTheme;
}

function laneHex(key: LaneColorKey, theme?: LaneColorTheme | null): string {
  return resolveLaneColorTheme(theme) === 'light' ? LANE_COLOR_HEX_LIGHT[key] : LANE_COLOR_HEX[key];
}

/**
 * Flat machine-view name `Core0.Vec0/MTE3` → match on pipe suffix only.
 * Do not take the last segment of `AIV0/PIPE_V/status` (no Core*.* / single slash).
 */
const CORE_PIPE_LEAF = /^(.+\.[^/]+)\/([^/]+)$/;

export function laneColorKey(name: string): LaneColorKey {
  const m = CORE_PIPE_LEAF.exec(name);
  // Prefer the pipe token so `Core0.Vec0/MTE3` is mte3, not vector (Vec0).
  const n = (m ? m[2]! : name).toUpperCase();
  // Specific pipes before VEC/CUBE — compound Core names otherwise mis-key.
  if (n.includes('MTE1')) return 'mte1';
  if (n.includes('MTE2')) return 'mte2';
  if (n.includes('MTE3')) return 'mte3';
  if (n.includes('PIPE_S') || n.includes('SCALAR')) return 'scalar';
  if (n.includes('FIX')) return 'fixp';
  if (n.includes('PIPE_V') || n.includes('VEC')) return 'vector';
  if (n.includes('CUBE')) return 'cube';
  // ICACHE_* before any broader cache token; READ/SLOT are distinct lanes (#205).
  if (n.includes('ICACHE_READ')) return 'icache-read';
  if (n.includes('ICACHE_SLOT')) return 'icache-slot';
  return 'default';
}

/** Hex fill for canvas rendering — explicit `theme` wins; else the module default / CSS `--pr-color-*`. */
export function colorForThread(name: string, theme?: LaneColorTheme | null): string {
  return laneHex(laneColorKey(name), theme);
}

/**
 * ICache miss tick accent (#291): red over the `icache-read` lane blue so misses stay
 * distinguishable from hits, including inside dense hit runs.
 */
export const ICACHE_MISS_COLOR = '#E7434A';

/** True for Chrome Trace ICACHE miss ticks (case-insensitive; e.g. `ICACHE_MISS`). */
export function isIcacheMissEvent(name: string): boolean {
  return /icache[\s_-]*miss/i.test(name);
}

/**
 * Speed-of-Light solid fills ([SpeedOfLightPanel](../ui/StatsAside/SpeedOfLightPanel/SpeedOfLightPanel.vue)).
 * Theme-invariant — the SOL panel uses the same hex in light and dark.
 */
export const SOL_FILL_HEX = {
  cube: '#3f64ae',
  vector: '#007566',
  memory: '#7456a7',
} as const;

/**
 * 1230 `ColorLegend` (颜色说明) CounterTrack hues. The screen is dark-only and prints
 * these hexes; chart SVG fills are quantized neighbors of the same legend swatches.
 * Theme-invariant until a light legend lands. Speed of Light memory stays `#7456a7`.
 */
export const COUNTER_LEGEND_HEX = {
  unitUtilization: '#7B54A4',
  issueQueue: '#935800',
  execQueue: '#586E0F',
  utilizationPct: '#0A6AA7',
  usingBytes: '#00755F',
} as const;

/**
 * Memory-util Utilization (%) CounterTrack — 1230 ColorLegend, not the SOL Memory bar.
 * Heatmap "used" stays the 1230 Used end (`#3F64AE` dark / `#578AEF` light).
 */
export const MEMORY_UTIL_COUNTER_COLOR = COUNTER_LEGEND_HEX.utilizationPct;
export const MEMORY_UTIL_BYTES_COLOR = COUNTER_LEGEND_HEX.usingBytes;

/**
 * AICore occupancy / Sub-Core chart hues from 1230 `ColorLegend_AIV0_AIV1_AIC`
 * (v215). Dark is 深色模式; light is 浅色模式. Distinct from SOL Cube / Vector.
 */
export const AICORE_LANE_HEX = {
  aiv0: '#1A743E',
  aiv1: '#586E0F',
  aic: '#007185',
} as const;

export const AICORE_LANE_HEX_LIGHT = {
  aiv0: '#83D998',
  aiv1: '#B7D16A',
  aic: '#80D2E9',
} as const;

/** AIC / AIV0 / AIV1 unit labels (and other `AIV{n}` fallbacks). */
export function isAicoreUnitLabel(name: string): boolean {
  return /^(AIC|AIV\d+)$/i.test(name.trim());
}

/**
 * AICore occupancy / Sub-Core chart hues ([UI-66](../context/decisions/UI.md)).
 * AIC, AIV0, and AIV1 each have their own legend color. Other `AIV{n}` labels
 * use the AIV1 hue. Unknown labels fall back to the default lane gray.
 */
export function occupancyBarColor(label: string, theme?: LaneColorTheme | null): string {
  const key = label.trim().toUpperCase();
  const pal = resolveLaneColorTheme(theme) === 'light' ? AICORE_LANE_HEX_LIGHT : AICORE_LANE_HEX;
  if (key === 'AIC') return pal.aic;
  if (key === 'AIV0') return pal.aiv0;
  if (key === 'AIV1' || /^AIV\d+$/.test(key)) return pal.aiv1;
  return laneHex('default', theme);
}

const MEMORY_UTIL_PROCESS_RE = /_(?:UB|L0A|L0B|L0C|L1)_UTILIZATION\b/i;
const PUSHQ_PROCESS_RE = /_PUSHQ_/i;
const UNIT_UTIL_PROCESS_RE = /_UNIT_UTILIZATION\b/i;

/** True for emulate memory-util pipe process names (`*_UB/L0*_UTILIZATION`). */
export function isMemoryUtilProcess(processName: string): boolean {
  return MEMORY_UTIL_PROCESS_RE.test(processName);
}

const PUSHQ_EXEC_RE = /EXEC[_ ]?QUEUE/i;

/**
 * Color for a Trace `ph:C` CounterTrack from its CTEF `process_name`.
 * Memory / PUSHQ / unit util follow the 1230 ColorLegend. Pipe-tied queues
 * reuse durable-lane hues. `theme` still selects pipe hues.
 */
export function colorForCounterProcess(
  processName: string,
  theme?: LaneColorTheme | null,
): string {
  if (isMemoryUtilProcess(processName)) return MEMORY_UTIL_COUNTER_COLOR;
  if (PUSHQ_PROCESS_RE.test(processName)) {
    return PUSHQ_EXEC_RE.test(processName)
      ? COUNTER_LEGEND_HEX.execQueue
      : COUNTER_LEGEND_HEX.issueQueue;
  }
  if (UNIT_UTIL_PROCESS_RE.test(processName)) return COUNTER_LEGEND_HEX.unitUtilization;
  return colorForThread(processName, theme);
}

export type EventState = 'normal' | 'hover' | 'selected';

/**
 * Interaction states as offsets from the lane's own base fill, in OKLCH.
 *
 * One palette entry per lane, three states derived from it, rather than the hand-picked
 * two-tone table this replaces — where hover and selection had drifted to nearly the
 * same colour and adding a lane meant inventing its states by eye.
 *
 * Experiment: hover and selection share the same lightness lift (`L + 0.33` → ≈ 0.83).
 * Selection alone is then told apart by chroma (`C × 1.05`) and the gray muting of every
 * non-selected, non-neighbor event. Both land above the label-flip threshold, so a label
 * inverts as the pointer crosses it. A hovered block is also exempt from the selection mute —
 * without that, a light fill with a dark label rendered gray is what made the oranges unreadable.
 */
const STATE_LIFT_L = 0.33;

const STATE: Record<EventState, { dL: number; kC: number }> = {
  normal: { dL: 0, kC: 1 },
  hover: { dL: STATE_LIFT_L, kC: 1 },
  selected: { dL: STATE_LIFT_L, kC: 1.05 },
};

/**
 * Lightness above which a fill needs dark text rather than light.
 *
 * Dark pipe bases rest near L ≈ 0.50 (white labels until hover/selected lift past this).
 * 1230 light pastels already sit above the flip, so labels start dark.
 */
const TEXT_FLIP_L = 0.6;

/**
 * Which state wins when a block is both selected and hovered.
 *
 * Selection, because hovering your own selection must not drop it back to the hover
 * fill, or it reads as having lost the selection. The surrounding gray muting marks the
 * selection, so a hovered selection is still distinguished.
 *
 * A multi-selected block counts as selected too: it must keep the same lifted fill as the
 * single selection, not fall back to its resting colour and only brighten on hover.
 */
export function eventStateOf(
  id: string,
  selectedId: string | null,
  hoveredId: string | null,
  multiIds?: ReadonlySet<string>,
): EventState {
  if (id === selectedId || multiIds?.has(id)) return 'selected';
  if (id === hoveredId) return 'hover';
  return 'normal';
}

/** Base fills are 8 palette entries, so every state and label colour is computed once. */
const memo = new Map<string, string>();

/**
 * Lightness at/above which hover/selected **darken** instead of lifting.
 *
 * Dark pipe bases sit near L ≈ 0.5 so `+0.33` reads clearly. 1230 light pastels
 * already sit at L ≈ 0.85 — lifting them washes to white — so the same step moves
 * toward the page instead.
 */
const PASTEL_DARKEN_L = 0.7;

/**
 * Fill for an event block in a given interaction state.
 *
 * Passes non-hex input (a `var(--pr-color-*)` reference) through untouched, since the
 * gutter hands those to CSS where they resolve later.
 */
export function eventFill(hex: string, state: EventState): string {
  if (state === 'normal') return hex;
  const key = `${hex}|${state}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;

  const base = hexToOklch(hex);
  let out = hex;
  if (base) {
    const { dL, kC } = STATE[state];
    const nextL = base.L >= PASTEL_DARKEN_L ? base.L - dL * 0.45 : base.L + dL;
    out = oklchToHex({ L: Math.max(0, Math.min(1, nextL)), C: base.C * kC, h: base.h });
  }
  memo.set(key, out);
  return out;
}

/**
 * Label colour for text sitting on `hex`, chosen by the fill's lightness.
 *
 * The CSS form of the same rule, for DOM rather than canvas, is
 * `color: oklch(from var(--c) clamp(0, (0.6 - l) * 1000, 1) 0 0)`.
 */
export function labelColorOn(hex: string): string {
  const key = `${hex}|text`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const base = hexToOklch(hex);
  const out = base && base.L > TEXT_FLIP_L ? '#000000' : '#ffffff';
  memo.set(key, out);
  return out;
}

/** CSS custom property reference for gutter util bars, delegating to the same hex palette.
 *  Returns `var(--pr-color-*)` for known lanes; falls back to the default hex directly. */
export function colorVarForLaneName(name: string): string {
  const key = laneColorKey(name);
  if (key === 'default') return colorForThread(name);
  return `var(--pr-color-${key})`;
}

/**
 * Overview sparkline stroke lift from a pipe/base fill, in OKLCH.
 *
 * Same perceptual recipe as `eventFill`, smaller step: bright stroke over a darker
 * fill (`fill-opacity ≈ 0.45` of the stroke). Cube uses a dedicated blue accent
 * (`OVERVIEW_CUBE_STROKE`) — lifting pipe `cube` would stay cyan, not the sketch blue.
 * Bases already at L ≥ 0.62 (e.g. mov purple) stay unchanged.
 */
export const OVERVIEW_STROKE_LIFT_L = 0.2;

/** Dedicated Cube overview stroke (sketch / `--pr-color-overview-cube`). */
export const OVERVIEW_CUBE_STROKE = '#3078F0';

const MOV_HEX = '#B868F8';

/**
 * Bright overview stroke from a pipe/base hex.
 * Dark: lift dim fills for sparkline contrast. Light: deepen pastel fills so
 * strokes stay visible on the white `--pr-axis-track` (#395).
 */
export function overviewStrokeHex(baseHex: string, theme?: LaneColorTheme | null): string {
  const resolved = resolveLaneColorTheme(theme);
  const key = `${resolved}|${baseHex}|overview`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;

  const base = hexToOklch(baseHex);
  let out = baseHex;
  if (base) {
    if (resolved === 'light') {
      if (base.L > 0.55) {
        out = oklchToHex({
          L: Math.max(0.38, base.L - 0.32),
          C: Math.min(0.18, base.C * 1.15),
          h: base.h,
        });
      }
    } else if (base.L < 0.62) {
      out = oklchToHex({
        L: Math.min(1, base.L + OVERVIEW_STROKE_LIFT_L),
        C: base.C,
        h: base.h,
      });
    }
  }
  memo.set(key, out);
  return out;
}

/**
 * Distinct stroke for the i-th series under one CounterTrack process
 * (collapsed multi-series overlay). Index 0 = base; later indices lift L (dark)
 * or deepen pastels (light) so strokes stay visible on `--pr-axis-track`.
 */
export function counterSeriesColor(
  baseHex: string,
  seriesIndex: number,
  theme?: LaneColorTheme | null,
): string {
  if (seriesIndex <= 0) return baseHex;
  const resolved = resolveLaneColorTheme(theme);
  const key = `${resolved}|${baseHex}|counter-series|${seriesIndex}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const base = hexToOklch(baseHex);
  let out = baseHex;
  if (base) {
    if (resolved === 'light' && base.L > 0.55) {
      const extra = 0.1 * (seriesIndex - 1);
      out = oklchToHex({
        L: Math.max(0.38, base.L - 0.32 - extra),
        C: Math.min(0.18, base.C * 1.15),
        h: base.h,
      });
    } else {
      out = oklchToHex({
        L: Math.min(1, base.L + OVERVIEW_STROKE_LIFT_L * seriesIndex),
        C: base.C,
        h: base.h,
      });
    }
  }
  memo.set(key, out);
  return out;
}

/**
 * Theme-aware CounterTrack series stroke from CTEF `process_name`.
 * Memory charts use the legend's two series colors: Utilization (%) then Using Bytes.
 * `seriesName` wins when the leaf itself is one of those args.
 */
export function counterTrackSeriesColor(
  processName: string,
  seriesIndex: number,
  theme?: LaneColorTheme | null,
  seriesName?: string,
): string {
  if (isMemoryUtilProcess(processName)) {
    const named = seriesName ?? '';
    if (/using\s*bytes/i.test(named)) return MEMORY_UTIL_BYTES_COLOR;
    if (/utilization/i.test(named)) return MEMORY_UTIL_COUNTER_COLOR;
    if (seriesIndex === 1) return MEMORY_UTIL_BYTES_COLOR;
    if (seriesIndex <= 0) return MEMORY_UTIL_COUNTER_COLOR;
    return counterSeriesColor(MEMORY_UTIL_BYTES_COLOR, seriesIndex - 1, theme);
  }
  const base = colorForCounterProcess(processName, theme);
  return counterSeriesColor(base, seriesIndex, theme);
}

/**
 * Stroke hex for an overview series id/label (`CUBE`, `VECTOR`, `通信`, …).
 * Fill uses the same colour at ~0.45 opacity.
 * Cube and 通信 need dedicated accents; every other pipe name goes through `laneColorKey`.
 */
export function overviewSeriesStroke(name: string, theme?: LaneColorTheme | null): string {
  const key = name.toLowerCase();
  if (key === 'cube') return OVERVIEW_CUBE_STROKE;
  // Dedicated accent — keep as-is in both themes (do not deepen under light).
  if (key.includes('通信') || key === 'comm' || key === 'communication') {
    return MOV_HEX;
  }
  return overviewStrokeHex(laneHex(laneColorKey(name), theme), theme);
}
