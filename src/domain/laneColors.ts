/** Shared lane / pipe color mapping for gutter CSS vars and canvas fills. */

import { hexToOklch, oklchToHex } from './oklch';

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

/** Hex fill for canvas rendering - single source of truth for all lane colors. */
export function colorForThread(name: string): string {
  return LANE_COLOR_HEX[laneColorKey(name)];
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
 * Memory-util CounterTrack stroke/fill — same ink as heatmap "used"
 * ([COLOR_TOKENS](../../docs/ui/COLOR_TOKENS.md) `HEAT_BLOCK_WITH_DATA`).
 */
export const MEMORY_UTIL_COUNTER_COLOR = '#3D64AD';

/**
 * Emulate AICore utilization coverage plateaus ([UI-66](../context/decisions/UI.md)).
 * Distinct from memory-util heat blue (`MEMORY_UTIL_COUNTER_COLOR`).
 */
export const AICORE_UTIL_COUNTER_COLOR = '#3B82F6';

const MEMORY_UTIL_PROCESS_RE = /_(?:UB|L0A|L0B|L0C|L1)_UTILIZATION\b/i;
const PUSHQ_PROCESS_RE = /_PUSHQ_/i;
const UNIT_UTIL_PROCESS_RE = /_UNIT_UTILIZATION\b/i;

/** True for emulate memory-util pipe process names (`*_UB/L0*_UTILIZATION`). */
export function isMemoryUtilProcess(processName: string): boolean {
  return MEMORY_UTIL_PROCESS_RE.test(processName);
}

/**
 * Color for a Trace `ph:C` CounterTrack from its CTEF `process_name`.
 * Pipe-tied queues reuse durable-lane hues; memory → heat blue; PUSHQ → vector;
 * unit util → scalar.
 */
export function colorForCounterProcess(processName: string): string {
  if (isMemoryUtilProcess(processName)) return MEMORY_UTIL_COUNTER_COLOR;
  if (PUSHQ_PROCESS_RE.test(processName)) return LANE_COLOR_HEX.vector;
  if (UNIT_UTIL_PROCESS_RE.test(processName)) return LANE_COLOR_HEX.scalar;
  return colorForThread(processName);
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
 * The whole palette rests at L ≈ 0.50, so labels are light until the pointer or a click
 * lifts a block past this — hover/selected to ≈ 0.83 — and then dark.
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
    out = oklchToHex({ L: base.L + dL, C: base.C * kC, h: base.h });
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

/** Bright overview stroke from a pipe/base hex. */
export function overviewStrokeHex(baseHex: string): string {
  const key = `${baseHex}|overview`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;

  const base = hexToOklch(baseHex);
  let out = baseHex;
  if (base && base.L < 0.62) {
    out = oklchToHex({
      L: Math.min(1, base.L + OVERVIEW_STROKE_LIFT_L),
      C: base.C,
      h: base.h,
    });
  }
  memo.set(key, out);
  return out;
}

/**
 * Distinct stroke for the i-th series under one CounterTrack process
 * (collapsed multi-series overlay). Index 0 = base; later indices lift L.
 */
export function counterSeriesColor(baseHex: string, seriesIndex: number): string {
  if (seriesIndex <= 0) return baseHex;
  const key = `${baseHex}|counter-series|${seriesIndex}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const base = hexToOklch(baseHex);
  let out = baseHex;
  if (base) {
    out = oklchToHex({
      L: Math.min(1, base.L + OVERVIEW_STROKE_LIFT_L * seriesIndex),
      C: base.C,
      h: base.h,
    });
  }
  memo.set(key, out);
  return out;
}

/**
 * Stroke hex for an overview series id/label (`CUBE`, `VECTOR`, `通信`, …).
 * Fill uses the same colour at ~0.45 opacity.
 * Cube and 通信 need dedicated accents; every other pipe name goes through `laneColorKey`.
 */
export function overviewSeriesStroke(name: string): string {
  const key = name.toLowerCase();
  if (key === 'cube') return OVERVIEW_CUBE_STROKE;
  if (key.includes('通信') || key === 'comm' || key === 'communication') {
    return overviewStrokeHex(MOV_HEX);
  }
  return overviewStrokeHex(LANE_COLOR_HEX[laneColorKey(name)]);
}
