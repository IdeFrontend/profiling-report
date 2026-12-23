/**
 * Thin AICore occupancy bars on a Core lane, collapsed or expanded.
 * Hover hit-tests a bar; layout does not emit selectable interval events.
 */

import type { SwimlaneViewWindow, SwimThread } from '../domain/types';
import { hexToOklch, oklchToHex } from '../domain/oklch';
import { occupancyBarColor, type LaneColorTheme } from '../domain/laneColors';
import {
  collapseAlpha,
  collapseShiftY,
  flatLaneHeight,
  occupancyFolderPaintsBars,
  visibleIndexRange,
  collapseTweenOverlapsBands,
  type CollapseTransform,
  type FlatLane,
} from './layout';

export const OCCUPANCY_BAR_H = 4;
export const OCCUPANCY_BAR_GAP = 2;
/** Extra CSS px so the 2px gap between thin bars still resolves to the nearer bar. */
const HIT_SLOP = 1;

export type OccupancyBarHover = { laneId: string; barName: string };

export function occupancyStackTop(laneTopCss: number, laneH: number, barCount: number): number {
  const stackH = barCount * OCCUPANCY_BAR_H + Math.max(0, barCount - 1) * OCCUPANCY_BAR_GAP;
  return laneTopCss + Math.max(1, (laneH - stackH) / 2);
}

/** Bar index under a CSS Y, or -1. `laneTopCss` is the lane's screen-space top. */
export function occupancyBarIndexAtY(
  localY: number,
  laneTopCss: number,
  laneH: number,
  barCount: number,
): number {
  if (barCount <= 0) return -1;
  const top = occupancyStackTop(laneTopCss, laneH, barCount);
  for (let b = 0; b < barCount; b++) {
    const y = top + b * (OCCUPANCY_BAR_H + OCCUPANCY_BAR_GAP);
    if (localY >= y - HIT_SLOP && localY <= y + OCCUPANCY_BAR_H + HIT_SLOP) return b;
  }
  return -1;
}

/**
 * Occupancy bar under the pointer, or null. Requires the cursor time to fall
 * inside that bar's span and the pointer Y to land on the painted bar.
 */
export function occupancyBarAtPoint(
  thread: SwimThread,
  time: number,
  localX: number,
  localY: number,
  laneTopCss: number,
  laneH: number,
  view: SwimlaneViewWindow,
  width: number,
): NonNullable<SwimThread['occupancyBars']>[number] | null {
  const bars = thread.occupancyBars ?? [];
  const idx = occupancyBarIndexAtY(localY, laneTopCss, laneH, bars.length);
  if (idx < 0) return null;
  const bar = bars[idx]!;
  if (time < bar.startTime || time > bar.startTime + bar.duration) return null;
  const span = Math.max(1, view.endTime - view.startTime);
  const x0 = ((bar.startTime - view.startTime) / span) * width;
  const x1 = ((bar.startTime + bar.duration - view.startTime) / span) * width;
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  if (localX < left - HIT_SLOP || localX > Math.max(right, left + 1) + HIT_SLOP) return null;
  return bar;
}

function occupancyHoverFill(hex: string): string {
  const base = hexToOklch(hex);
  if (!base) return hex;
  return oklchToHex({ L: Math.min(0.88, base.L + 0.14), C: base.C, h: base.h });
}

export function paintOccupancyBars(
  ctx: CanvasRenderingContext2D,
  lanes: readonly FlatLane[],
  view: SwimlaneViewWindow,
  width: number,
  height: number,
  dpr: number,
  collapse: CollapseTransform,
  collapsedIds: readonly string[] = [],
  theme?: LaneColorTheme | null,
  hover?: OccupancyBarHover | null,
): void {
  const viewH = height / Math.max(dpr, Number.EPSILON);
  const [lo, hi] = visibleIndexRange(
    lanes.length,
    (i) => collapseShiftY(lanes[i]!.y, collapse),
    (i) => flatLaneHeight(lanes[i]!),
    view.scrollY,
    viewH,
    !collapseTweenOverlapsBands(collapse),
  );
  const span = Math.max(1, view.endTime - view.startTime);
  const toX = (t: number) => ((t - view.startTime) / span) * width;

  for (let i = lo; i < hi; i++) {
    const lane = lanes[i]!;
    if (collapseAlpha(lane.y, collapse) <= 0) continue;
    if (!occupancyFolderPaintsBars(lane.thread, collapsedIds, collapse)) continue;
    const bars = lane.thread.occupancyBars!;
    const yCss = collapseShiftY(lane.y, collapse) - view.scrollY;
    const laneH = flatLaneHeight(lane);
    const y0 = yCss * dpr;
    if (y0 + laneH * dpr < 0 || y0 > height) continue;
    const top = occupancyStackTop(yCss, laneH, bars.length);

    for (let b = 0; b < bars.length; b++) {
      const bar = bars[b]!;
      const x0 = toX(bar.startTime);
      const x1 = toX(bar.startTime + bar.duration);
      const w = Math.max(1, x1 - x0);
      const y = (top + b * (OCCUPANCY_BAR_H + OCCUPANCY_BAR_GAP)) * dpr;
      const base = occupancyBarColor(bar.name, theme);
      const hovered = hover?.laneId === lane.thread.id && hover.barName === bar.name;
      ctx.fillStyle = hovered ? occupancyHoverFill(base) : base;
      ctx.fillRect(x0, y, w, OCCUPANCY_BAR_H * dpr);
    }
  }
}
