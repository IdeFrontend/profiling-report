<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { t } from '../../../i18n';
import {
  clampFixedTipOrigin,
  FIXED_TIP_OFFSET_PX,
  FIXED_TIP_PAD_PX,
} from '../../placeFixedTip';
import {
  ROOFLINE_CHART_H as H,
  ROOFLINE_CHART_W as W,
  ROOFLINE_OPS_GAP_FROM_PLOT as OPS_GAP_FROM_PLOT,
  ROOFLINE_PAD as PAD,
  ROOFLINE_TOPS_GAP_ABOVE_PLOT as TOPS_GAP_ABOVE_PLOT,
  ROOFLINE_X_TICK_BELOW_PLOT as X_TICK_BELOW_PLOT,
  ROOFLINE_Y_TICK_LABEL_DY as Y_TICK_LABEL_DY,
} from './rooflineLayout';
import type {
  RooflinePoint,
  RooflineSeries,
  RooflineViewModel,
} from '../../../domain/types';
import { formatAsidePct } from '../asideValueFormat';

const props = defineProps<{
  model: RooflineViewModel;
  locale?: string;
}>();

const plotW = W - PAD.l - PAD.r;
const plotH = H - PAD.t - PAD.b;
const plotBottomY = PAD.t + plotH;

const xTickY = plotBottomY + X_TICK_BELOW_PLOT;
/** Left edge of TOps/s matches the aside title / AIV / AIC (not end-anchored at the plot). */
const topsX = 0;
/**
 * Mix + TOps/s share one alphabetic baseline just above the plot (PR-ROOF-002b).
 * Do **not** move mix inside the plot (`PAD.t + inset`) — that was reverted.
 * Avoid `hanging`: browsers disagree on it for CSS-styled / multi-tspan text.
 */
const topsY = PAD.t - TOPS_GAP_ABOVE_PLOT;
const mixY = topsY;
const opsX = PAD.l + plotW + OPS_GAP_FROM_PLOT;
const opsY = plotBottomY;

/**
 * Hover tip follows EventTooltip / StatsAside card tips: teleported `position: fixed`
 * beside the pointer so the aside cannot crop it and the chart no longer reserves a
 * bottom text band (PR-ROOF-004). Covers measured points and ridge knees. Dismiss on
 * leave, aside scroll, window resize, and `pointercancel` matches StatsAside's
 * `closeTip` contract so a fixed box cannot strand.
 */
const rootEl = ref<HTMLElement | null>(null);
const legendScrollEl = ref<HTMLElement | null>(null);
const tipEl = ref<HTMLElement | null>(null);
const tipId = useId();
type HoverTip = { kind: 'point'; id: string } | { kind: 'knee'; id: string };
const hoverTip = ref<HoverTip | null>(null);
const tipPos = ref<{
  left: string;
  right: string;
  top: string;
  bottom: string;
} | null>(null);
/**
 * Flip threshold only — not the placed origin. Width is the tip max-width.
 * Height covers a wrapped emulate label (up to ~4 name lines at max-width) plus
 * knee value lines (Ops/Byte + TOps/s + GB/s):
 * 12px × 1.45 × 7 + 4px name margin + 8×2 pad + 1×2 border ≈ 144.
 * Point tips (2 value lines) flip a little early — fine.
 * A left/above flip anchors with `right` / `bottom` (StatsAside card tips) so
 * the near edge stays `FIXED_TIP_OFFSET_PX` from the pointer. Subtracting this
 * estimate from `left` parked a narrower box a max-width away.
 * After layout, `clampTipToViewport` pulls any remaining overflow inside the pad
 * so wrapped labels are not cropped at the viewport edge.
 */
const TIP_EST_W = 280;
const TIP_EST_H = 144;
let asideScrollEl: Element | null = null;

/**
 * Shared series emphasis id (PR-ROOF-008): legend ↔ roof/knee. Lit item + thickened
 * roof; other series dim.
 */
const seriesHoverId = ref<string | null>(null);
/** Independent AIV / AIC group visibility (issue #293 / PR-ROOF-010). */
const groupVisible = ref({ aiv: true, aic: true });
/**
 * Sketch (report-stats-duration-source): filled rounded-square knees on the
 * roof ridges; measured points off the lines are filled circles.
 * Hit pads are larger than the paint so thin roofs / 8px knees stay easy to grab.
 */
const KNEE = 8;
/** Hovered knee that owns the tip. Same 8→10 step as CounterTrack active markers. */
const KNEE_HOVER = 10;
const KNEE_HIT = 16;
const KNEE_RX = 2;
const POINT_R = 4;
/** Hovered measured point that owns the tip (diameter 8→10). */
const POINT_R_HOVER = 5;
/** Invisible stroke width for roof hit-testing (visual stays 2 / lit 3.5). */
const ROOF_HIT_STROKE = 12;

const hasPoints = computed(() => (props.model.points?.length ?? 0) > 0);

/**
 * Normalize series for draw. Hosts may still pass the interim M2 shape
 * (`peakComputeTops` / `peakBandwidthGBs` on the root, no `series`).
 */
const seriesList = computed((): RooflineSeries[] => {
  const listed = props.model.series;
  if (listed && listed.length > 0) return listed;
  const legacy = props.model as RooflineViewModel & {
    peakComputeTops?: number;
    peakBandwidthGBs?: number;
  };
  if (
    legacy.peakComputeTops != null &&
    legacy.peakComputeTops > 0 &&
    legacy.peakBandwidthGBs != null &&
    legacy.peakBandwidthGBs > 0
  ) {
    return [
      {
        id: 'legacy',
        group: 'aic',
        label: 'Peak',
        color: '#E53935',
        peakComputeTops: legacy.peakComputeTops,
        peakBandwidthGBs: legacy.peakBandwidthGBs,
        slopeStyle: 'solid',
      },
    ];
  }
  return [];
});

const aivSeries = computed(() => seriesList.value.filter((s) => s.group === 'aiv'));
const aicSeries = computed(() => seriesList.value.filter((s) => s.group === 'aic'));
/** Shared legend columns so nth AIV / AIC swatches share a vertical edge. */
const legendColCount = computed(() =>
  Math.max(aivSeries.value.length, aicSeries.value.length, 1),
);
const legendGridStyle = computed(() => ({
  gridTemplateColumns: `28px repeat(${legendColCount.value}, max-content)`,
}));

/** Series whose group is currently visible — drives roofs, knees, wash (not domain). */
const visibleSeries = computed(() =>
  seriesList.value.filter((s) => groupVisible.value[s.group]),
);

/** Point group via seriesId → series.group; unknown keeps the point drawn. */
function pointGroup(p: RooflinePoint): 'aiv' | 'aic' | null {
  if (!p.seriesId) return null;
  return seriesList.value.find((s) => s.id === p.seriesId)?.group ?? null;
}

/** Measured points for the visible groups (unknown-group points always show). */
const visiblePoints = computed(() =>
  props.model.points.filter((p) => {
    const g = pointGroup(p);
    return g == null || groupVisible.value[g];
  }),
);

function isGroupVisible(group: 'aiv' | 'aic'): boolean {
  return groupVisible.value[group];
}

function toggleGroup(group: 'aiv' | 'aic'): void {
  const next = !groupVisible.value[group];
  groupVisible.value = { ...groupVisible.value, [group]: next };
  if (!next) {
    if (seriesHoverId.value) {
      const hoveredSeries = seriesList.value.find((s) => s.id === seriesHoverId.value);
      if (hoveredSeries?.group === group) seriesHoverId.value = null;
    }
    if (hoverTip.value?.kind === 'knee') {
      const tipSeries = seriesList.value.find((s) => s.id === hoverTip.value!.id);
      if (tipSeries?.group === group) dismissTip();
    } else if (hoverTip.value?.kind === 'point') {
      const tipPoint = props.model.points.find((p) => p.id === hoverTip.value!.id);
      if (tipPoint && pointGroup(tipPoint) === group) dismissTip();
    }
  }
}

/** Paint highlighted roof last so it sits above siblings. */
const roofDrawOrder = computed(() => {
  const list = [...visibleSeries.value];
  const id = seriesHoverId.value;
  if (!id) return list;
  const i = list.findIndex((s) => s.id === id);
  if (i < 0) return list;
  const [hit] = list.splice(i, 1);
  list.push(hit!);
  return list;
});

function roofHighlightClass(id: string): Record<string, boolean> {
  const hover = seriesHoverId.value;
  return {
    'pr-roofline__roof-g--lit': hover === id,
    'pr-roofline__roof-g--dim': hover != null && hover !== id,
  };
}

/** True ridge Ops/Byte (not domain-clamped) for knee tips. */
function ridgeIntensity(s: RooflineSeries): number {
  return (s.peakComputeTops * 1000) / Math.max(s.peakBandwidthGBs, 1e-12);
}

/** Log domain from points + all roofs (group toggles do not rescale axes). */
const domains = computed(() => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of props.model.points) {
    if (p.intensity > 0) xs.push(p.intensity);
    if (p.performance > 0) ys.push(p.performance);
  }
  for (const s of seriesList.value) {
    if (s.peakComputeTops > 0) ys.push(s.peakComputeTops);
    if (s.peakBandwidthGBs > 0 && s.peakComputeTops > 0) {
      const ridge = (s.peakComputeTops * 1000) / s.peakBandwidthGBs;
      if (ridge > 0) xs.push(ridge);
    }
  }
  // Data-driven decade floors/ceils — no hard cap. Force ≥1 decade of span so a
  // lone power-of-ten value cannot collapse the log map to NaN. 1e-3 / 1e-4 are
  // empty-data fallbacks only; real samples keep their own decade.
  const xMin = xs.length ? niceFloor(Math.min(...xs)) : 1e-3;
  let xMax = niceCeil(xs.length ? Math.max(...xs) : 1);
  if (xMax <= xMin) xMax = xMin * 10;
  const yMin = ys.length ? niceFloor(Math.min(...ys)) : 1e-4;
  let yMax = niceCeil(ys.length ? Math.max(...ys) : 1);
  if (yMax <= yMin) yMax = yMin * 10;
  return { xMin, xMax, yMin, yMax };
});

function niceFloor(v: number): number {
  if (!(v > 0)) return 1e-3;
  return 10 ** Math.floor(Math.log10(v));
}

function niceCeil(v: number): number {
  if (!(v > 0)) return 1;
  return 10 ** Math.ceil(Math.log10(v));
}

function clampLog(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function xToPx(intensity: number): number {
  const { xMin, xMax } = domains.value;
  const v = clampLog(intensity, xMin, xMax);
  const t = (Math.log10(v) - Math.log10(xMin)) / (Math.log10(xMax) - Math.log10(xMin));
  return PAD.l + t * plotW;
}

function yToPx(perf: number): number {
  const { yMin, yMax } = domains.value;
  const v = clampLog(perf, yMin, yMax);
  const t = (Math.log10(v) - Math.log10(yMin)) / (Math.log10(yMax) - Math.log10(yMin));
  return PAD.t + (1 - t) * plotH;
}

/** Roof TOps/s at intensity: min(p_peak, b_peak_GBs * I / 1000). */
function roofPerf(s: RooflineSeries, intensity: number): number {
  const bwLimited = (s.peakBandwidthGBs * intensity) / 1000;
  return Math.min(s.peakComputeTops, bwLimited);
}

function roofSegments(s: RooflineSeries): { slope: string; plateau: string; ridgeX: number; ridgeY: number } {
  const { xMin, xMax } = domains.value;
  const ridge = clampLog(
    (s.peakComputeTops * 1000) / Math.max(s.peakBandwidthGBs, 1e-12),
    xMin,
    xMax,
  );
  const yRidge = yToPx(roofPerf(s, ridge));
  const xRidge = xToPx(ridge);
  const slope = `M ${xToPx(xMin)},${yToPx(roofPerf(s, xMin))} L ${xRidge},${yRidge}`;
  const plateau = `M ${xRidge},${yRidge} L ${xToPx(xMax)},${yToPx(roofPerf(s, xMax))}`;
  return { slope, plateau, ridgeX: xRidge, ridgeY: yRidge };
}

/** Closed area under the topmost visible roof for the wash (highest plateau). */
const roofAreaPath = computed(() => {
  const series = visibleSeries.value;
  if (!series.length) return '';
  const top = series.reduce((a, b) => (b.peakComputeTops > a.peakComputeTops ? b : a));
  const { xMin, xMax } = domains.value;
  const ridge = clampLog(
    (top.peakComputeTops * 1000) / Math.max(top.peakBandwidthGBs, 1e-12),
    xMin,
    xMax,
  );
  const pts = [
    { x: xToPx(xMin), y: yToPx(roofPerf(top, xMin)) },
    { x: xToPx(ridge), y: yToPx(roofPerf(top, ridge)) },
    { x: xToPx(xMax), y: yToPx(roofPerf(top, xMax)) },
  ];
  const bottom = PAD.t + plotH;
  const line = pts.map((p) => `${p.x},${p.y}`).join(' L ');
  return `M ${line} L ${pts[2]!.x},${bottom} L ${pts[0]!.x},${bottom} Z`;
});

const roofTopY = computed(() => {
  if (!visibleSeries.value.length) return PAD.t;
  return Math.min(...visibleSeries.value.map((s) => roofSegments(s).ridgeY));
});

const xTicks = computed(() => logTicks(domains.value.xMin, domains.value.xMax));
const yTicks = computed(() => logTicks(domains.value.yMin, domains.value.yMax));

function logTicks(min: number, max: number): number[] {
  const out: number[] = [];
  const start = Math.ceil(Math.log10(min) - 1e-9);
  const end = Math.floor(Math.log10(max) + 1e-9);
  for (let e = start; e <= end; e++) out.push(10 ** e);
  return out.length > 0 ? out : [min, max];
}

function fmtTick(v: number): string {
  if (v >= 1000) return `${v / 1000}K`.replace('.0K', 'K');
  if (v >= 1) return String(v);
  if (v >= 0.001) return v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  const digits = Math.max(0, -Math.floor(Math.log10(v)));
  return v.toFixed(digits);
}

function fmtVal(v: number): string {
  if (v >= 1) return v.toFixed(3);
  return v.toPrecision(3);
}

const mixParts = computed(() =>
  props.model.mixLabels.map((m, i) => ({
    id: m.id,
    label: m.label,
    percent: formatAsidePct(m.percent),
    prefix: i === 0 ? '' : ', ',
  })),
);

/**
 * Tip body for the open hover (point or knee). Resolve by id so a model replace
 * keeps the tip on the same target (PR-ROOF-004).
 */
const tipBody = computed((): { name: string; lines: string[]; pointId?: string } | null => {
  const tip = hoverTip.value;
  if (!tip) return null;
  if (tip.kind === 'point') {
    const p = props.model.points.find((pt) => pt.id === tip.id);
    if (!p) return null;
    return {
      name: p.label,
      lines: [`${fmtVal(p.intensity)} Ops/Byte`, `${fmtVal(p.performance)} TOps/s`],
      pointId: p.id,
    };
  }
  const s = seriesList.value.find((series) => series.id === tip.id);
  if (!s) return null;
  return {
    name: s.label,
    lines: [
      `${fmtVal(ridgeIntensity(s))} Ops/Byte`,
      `${fmtVal(s.peakComputeTops)} TOps/s`,
      `${fmtVal(s.peakBandwidthGBs)} GB/s`,
    ],
  };
});

/** Drop the floating tip only — keep legend/roof emphasis (PR-ROOF-008). */
function dismissTip() {
  hoverTip.value = null;
  tipPos.value = null;
}

/** Tip + series emphasis. Drill-in / empty panel / stale target use the full clear. */
function closePointTip() {
  dismissTip();
  seriesHoverId.value = null;
}

function placeTipAt(x: number, y: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const offset = FIXED_TIP_OFFSET_PX;
  const pad = FIXED_TIP_PAD_PX;
  // Flip on the max box. The flipped edge is `right` / `bottom`, so a tip
  // narrower or shorter than the estimate still sits `offset` px from the pointer.
  const toTheRight = x + offset + TIP_EST_W <= vw - pad;
  const below = y + offset + TIP_EST_H <= vh - pad;
  tipPos.value = {
    left: toTheRight ? `${x + offset}px` : 'auto',
    right: toTheRight ? 'auto' : `${vw - x + offset}px`,
    top: below ? `${y + offset}px` : 'auto',
    bottom: below ? 'auto' : `${vh - y + offset}px`,
  };
  void nextTick(clampTipToViewport);
}

/**
 * Keep the near-edge `right` / `bottom` flip from `placeTip`, then pull any
 * overflow inside the viewport pad after the real tip paints (estimate can
 * undershoot wrapped names / knee value lines). Overflowing axes switch to
 * `left` / `top` so the measured box stays fully visible.
 */
function clampTipToViewport() {
  const el = tipEl.value;
  if (!el || !tipPos.value) return;
  const pad = FIXED_TIP_PAD_PX;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = el.getBoundingClientRect();
  // jsdom / pre-layout: nothing to clamp.
  if (rect.width <= 0 || rect.height <= 0) return;

  const overflowX = rect.left < pad || rect.right > vw - pad;
  const overflowY = rect.top < pad || rect.bottom > vh - pad;
  if (!overflowX && !overflowY) return;

  let { left, right, top, bottom } = tipPos.value;
  if (overflowY) {
    top = `${clampFixedTipOrigin(rect.top, rect.height, vh, pad)}px`;
    bottom = 'auto';
  }
  if (overflowX) {
    left = `${clampFixedTipOrigin(rect.left, rect.width, vw, pad)}px`;
    right = 'auto';
  }

  if (
    left !== tipPos.value.left ||
    right !== tipPos.value.right ||
    top !== tipPos.value.top ||
    bottom !== tipPos.value.bottom
  ) {
    tipPos.value = { left, right, top, bottom };
  }
}

function pointRadius(id: string): number {
  return hoverTip.value?.kind === 'point' && hoverTip.value.id === id ? POINT_R_HOVER : POINT_R;
}

function kneePaint(s: RooflineSeries): { x: number; y: number; size: number } {
  const hot = hoverTip.value?.kind === 'knee' && hoverTip.value.id === s.id;
  const size = hot ? KNEE_HOVER : KNEE;
  const seg = roofSegments(s);
  return { x: seg.ridgeX - size / 2, y: seg.ridgeY - size / 2, size };
}

function onPointEnter(e: MouseEvent, p: RooflinePoint) {
  seriesHoverId.value = null;
  hoverTip.value = { kind: 'point', id: p.id };
  placeTipAt(e.clientX, e.clientY);
}

function onPointMove(e: MouseEvent) {
  if (hoverTip.value?.kind === 'point') placeTipAt(e.clientX, e.clientY);
}

function onPointLeave() {
  if (hoverTip.value?.kind === 'point') dismissTip();
}

/** Roof path: emphasize series only — tip is knee-exclusive (PR-ROOF-009). */
function onRoofEnter(s: RooflineSeries) {
  seriesHoverId.value = s.id;
}

function onRoofLeave() {
  seriesHoverId.value = null;
}

function onKneeEnter(e: MouseEvent, s: RooflineSeries) {
  seriesHoverId.value = s.id;
  hoverTip.value = { kind: 'knee', id: s.id };
  placeTipAt(e.clientX, e.clientY);
}

function onKneeMove(e: MouseEvent) {
  if (hoverTip.value?.kind === 'knee') placeTipAt(e.clientX, e.clientY);
}

function onKneeLeave() {
  if (hoverTip.value?.kind === 'knee') dismissTip();
  seriesHoverId.value = null;
}

function onLegendEnter(id: string) {
  const s = seriesList.value.find((series) => series.id === id);
  if (s && !groupVisible.value[s.group]) return;
  seriesHoverId.value = id;
}

function onLegendLeave() {
  seriesHoverId.value = null;
}

/** Map vertical wheel to horizontal scroll when the legend overflows (PR-ROOF-006). */
function onLegendWheel(e: WheelEvent) {
  const el = legendScrollEl.value;
  if (!el) return;
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 1) return;
  const dx = e.deltaX !== 0 ? e.deltaX : e.deltaY;
  if (dx === 0) return;
  const next = Math.min(max, Math.max(0, el.scrollLeft + dx));
  if (next === el.scrollLeft) return;
  e.preventDefault();
  el.scrollLeft = next;
}

function bindAsideScroll(el: HTMLElement | null) {
  if (asideScrollEl) {
    asideScrollEl.removeEventListener('scroll', dismissTip);
    asideScrollEl = null;
  }
  if (!el) return;
  const parent = el.closest('.pr-aside__body');
  if (!parent) return;
  asideScrollEl = parent;
  // Scroll/resize: tip only — do not clear seriesHoverId while the pointer still
  // rests on a legend item or roof (PR-ROOF-008).
  asideScrollEl.addEventListener('scroll', dismissTip, { passive: true });
}

watch(rootEl, (el) => bindAsideScroll(el), { flush: 'post' });
/** Target id gone (block switch / empty model) — do not resurrect the tip later. */
watch(tipBody, (body) => {
  if (!body && hoverTip.value) closePointTip();
  // Same id with a longer label (model replace) can grow past the viewport
  // without a mousemove — re-clamp after paint (PR-ROOF-004).
  else if (body) void nextTick(clampTipToViewport);
});
watch(hasPoints, (ok) => {
  if (!ok) closePointTip();
});

/** StatsAside calls this when the drill-in surface changes (tip is on `body`, above the overlay). */
defineExpose({ closePointTip });

onMounted(() => window.addEventListener('resize', dismissTip));
onBeforeUnmount(() => {
  window.removeEventListener('resize', dismissTip);
  bindAsideScroll(null);
});
</script>

<template>
  <div
    v-if="hasPoints"
    ref="rootEl"
    class="pr-roofline"
    data-testid="roofline-panel"
  >
    <div class="pr-roofline__card">
      <div class="pr-roofline__card-head">
        <!--
          Scroll on a wrapper, not the grid: overflow-x:auto + overflow-y:hidden
          on a height:auto box lets the classic H-scrollbar eat the row height and
          clip AIV/AIC to an empty track (PR-ROOF-006).
        -->
        <div
          ref="legendScrollEl"
          class="pr-roofline__legend-scroll"
          data-testid="roofline-legend"
          @wheel="onLegendWheel"
        >
          <div
            class="pr-roofline__legend"
            :style="legendGridStyle"
          >
            <template v-if="aivSeries.length">
              <button
                type="button"
                class="pr-roofline__leg-head"
                :class="{ 'pr-roofline__leg-head--off': !isGroupVisible('aiv') }"
                data-testid="roofline-leg-head"
                data-group="aiv"
                :aria-pressed="isGroupVisible('aiv')"
                @click="toggleGroup('aiv')"
              >
                AIV:
              </button>
              <span
                v-for="s in aivSeries"
                :key="s.id"
                class="pr-roofline__leg-item"
                :class="{
                  'pr-roofline__leg-item--lit': seriesHoverId === s.id,
                  'pr-roofline__leg-item--off': !isGroupVisible('aiv'),
                }"
                data-testid="roofline-leg-item"
                :data-series-id="s.id"
                @mouseenter="onLegendEnter(s.id)"
                @mouseleave="onLegendLeave"
              >
                <span
                  class="pr-roofline__leg-swatch"
                  :style="{ background: s.color }"
                />
                {{ s.label }}
              </span>
              <span
                v-for="n in Math.max(0, legendColCount - aivSeries.length)"
                :key="`aiv-pad-${n}`"
                class="pr-roofline__leg-pad"
                aria-hidden="true"
              />
            </template>
            <template v-if="aicSeries.length">
              <button
                type="button"
                class="pr-roofline__leg-head"
                :class="{ 'pr-roofline__leg-head--off': !isGroupVisible('aic') }"
                data-testid="roofline-leg-head"
                data-group="aic"
                :aria-pressed="isGroupVisible('aic')"
                @click="toggleGroup('aic')"
              >
                AIC:
              </button>
              <span
                v-for="s in aicSeries"
                :key="s.id"
                class="pr-roofline__leg-item"
                :class="{
                  'pr-roofline__leg-item--lit': seriesHoverId === s.id,
                  'pr-roofline__leg-item--off': !isGroupVisible('aic'),
                }"
                data-testid="roofline-leg-item"
                :data-series-id="s.id"
                @mouseenter="onLegendEnter(s.id)"
                @mouseleave="onLegendLeave"
              >
                <span
                  class="pr-roofline__leg-swatch"
                  :style="{ background: s.color }"
                />
                {{ s.label }}
              </span>
              <span
                v-for="n in Math.max(0, legendColCount - aicSeries.length)"
                :key="`aic-pad-${n}`"
                class="pr-roofline__leg-pad"
                aria-hidden="true"
              />
            </template>
          </div>
        </div>
      </div>
      <svg
        class="pr-roofline__svg"
        data-testid="roofline-chart"
        :width="W"
        :height="H"
        :viewBox="`0 0 ${W} ${H}`"
        role="img"
        :aria-label="t('roofline', locale)"
      >
        <defs>
          <!--
            Wash under roof (sampled detail-strip-raised):
            ~16% at ridge → slow fade → 0 at floor. y1 = ridge.
          -->
          <linearGradient
            id="pr-roofline-area"
            data-testid="roofline-area-gradient"
            gradientUnits="userSpaceOnUse"
            :x1="PAD.l"
            :y1="roofTopY"
            :x2="PAD.l"
            :y2="plotBottomY"
          >
            <stop
              offset="0%"
              stop-color="#3078f0"
              stop-opacity="0.16"
            />
            <stop
              offset="40%"
              stop-color="#3078f0"
              stop-opacity="0.1"
            />
            <stop
              offset="75%"
              stop-color="#3078f0"
              stop-opacity="0.05"
            />
            <stop
              offset="100%"
              stop-color="#3078f0"
              stop-opacity="0"
            />
          </linearGradient>
          <clipPath id="pr-roofline-plot-clip">
            <rect
              :x="PAD.l"
              :y="PAD.t"
              :width="plotW"
              :height="plotH"
            />
          </clipPath>
        </defs>
        <rect
          :x="PAD.l"
          :y="PAD.t"
          :width="plotW"
          :height="plotH"
          class="pr-roofline__frame"
        />
        <g
          class="pr-roofline__plot"
          clip-path="url(#pr-roofline-plot-clip)"
        >
          <g class="pr-roofline__grid">
            <line
              v-for="tick in xTicks"
              :key="`xg-${tick}`"
              :x1="xToPx(tick)"
              :x2="xToPx(tick)"
              :y1="PAD.t"
              :y2="PAD.t + plotH"
            />
            <line
              v-for="tick in yTicks"
              :key="`yg-${tick}`"
              :x1="PAD.l"
              :x2="PAD.l + plotW"
              :y1="yToPx(tick)"
              :y2="yToPx(tick)"
            />
          </g>
          <path
            data-testid="roofline-area"
            class="pr-roofline__area"
            :d="roofAreaPath"
            fill="url(#pr-roofline-area)"
          />
          <g
            v-for="s in roofDrawOrder"
            :key="s.id"
            class="pr-roofline__roof-g"
            :class="roofHighlightClass(s.id)"
            data-testid="roofline-roof"
            :data-series-id="s.id"
            @mouseenter="onRoofEnter(s)"
            @mouseleave="onRoofLeave"
          >
            <!-- Paint first; hit strokes sit on top (transparent, wider, solid). -->
            <path
              class="pr-roofline__roof"
              :class="{ 'pr-roofline__roof--dashed': s.slopeStyle === 'dashed' }"
              :d="roofSegments(s).slope"
              fill="none"
              :stroke="s.color"
              pointer-events="none"
            />
            <path
              class="pr-roofline__roof"
              :class="{ 'pr-roofline__roof--dashed': s.slopeStyle === 'dashed' }"
              :d="roofSegments(s).plateau"
              fill="none"
              :stroke="s.color"
              pointer-events="none"
            />
            <path
              class="pr-roofline__roof-hit"
              data-testid="roofline-roof-hit"
              :d="roofSegments(s).slope"
              fill="none"
              stroke="transparent"
              :stroke-width="ROOF_HIT_STROKE"
            />
            <path
              class="pr-roofline__roof-hit"
              data-testid="roofline-roof-hit"
              :d="roofSegments(s).plateau"
              fill="none"
              stroke="transparent"
              :stroke-width="ROOF_HIT_STROKE"
            />
          </g>
        </g>
        <!-- Markers sit outside plot clip so edge marks are not cropped.
             Knees first, points on top so a 16×16 knee pad cannot steal PR-ROOF-004. -->
        <g class="pr-roofline__markers">
          <!-- Roof ridge knees: 8×8 paint + larger transparent hit pad. -->
          <g
            v-for="s in roofDrawOrder"
            :key="`knee-${s.id}`"
            class="pr-roofline__knee-g"
            :class="roofHighlightClass(s.id)"
            :data-series-id="s.id"
            @mouseenter="onKneeEnter($event, s)"
            @mousemove="onKneeMove"
            @mouseleave="onKneeLeave"
            @pointerleave="onKneeLeave"
            @pointercancel="onKneeLeave"
          >
            <rect
              class="pr-roofline__knee-hit"
              data-testid="roofline-knee-hit"
              :x="roofSegments(s).ridgeX - KNEE_HIT / 2"
              :y="roofSegments(s).ridgeY - KNEE_HIT / 2"
              :width="KNEE_HIT"
              :height="KNEE_HIT"
              fill="transparent"
            />
            <rect
              data-testid="roofline-knee"
              class="pr-roofline__knee"
              :x="kneePaint(s).x"
              :y="kneePaint(s).y"
              :width="kneePaint(s).size"
              :height="kneePaint(s).size"
              :rx="KNEE_RX"
              :ry="KNEE_RX"
              :fill="s.color"
              :stroke="s.color"
              pointer-events="none"
            />
          </g>
          <!-- Measured points (off the roofs): filled/hollow circles, series color. -->
          <circle
            v-for="p in visiblePoints"
            :key="p.id"
            data-testid="roofline-point"
            :data-point-id="p.id"
            class="pr-roofline__point"
            :class="{ 'pr-roofline__point--hollow': p.style === 'hollow' }"
            :cx="xToPx(p.intensity)"
            :cy="yToPx(p.performance)"
            :r="pointRadius(p.id)"
            :fill="p.style === 'hollow' ? '#262626' : p.color"
            :stroke="p.color"
            :aria-describedby="tipBody?.pointId === p.id ? tipId : undefined"
            @mouseenter="onPointEnter($event, p)"
            @mousemove="onPointMove"
            @mouseleave="onPointLeave"
            @pointerleave="onPointLeave"
            @pointercancel="onPointLeave"
          />
        </g>
        <text
          v-if="mixParts.length"
          class="pr-roofline__mix"
          data-testid="roofline-mix"
          :x="PAD.l + plotW / 2"
          :y="mixY"
          text-anchor="middle"
          dominant-baseline="alphabetic"
        >
          <template
            v-for="part in mixParts"
            :key="part.id"
          >
            <tspan class="pr-roofline__mix-name">{{ part.prefix }}{{ part.label }}</tspan>
            <tspan class="pr-roofline__mix-pct">&nbsp;({{ part.percent }})</tspan>
          </template>
        </text>
        <text
          v-for="tick in xTicks"
          :key="`xt-${tick}`"
          class="pr-roofline__tick"
          :x="xToPx(tick)"
          :y="xTickY"
          text-anchor="middle"
        >{{ fmtTick(tick) }}</text>
        <text
          v-for="tick in yTicks"
          :key="`yt-${tick}`"
          class="pr-roofline__tick"
          :x="PAD.l - 4"
          :y="yToPx(tick) + Y_TICK_LABEL_DY"
          text-anchor="end"
        >{{ fmtTick(tick) }}</text>
        <!-- Ops/Byte: bottom grid line, 3px right of plot. -->
        <text
          class="pr-roofline__axis pr-roofline__axis--x"
          :x="opsX"
          :y="opsY"
          text-anchor="start"
          dominant-baseline="middle"
        >Ops/Byte</text>
        <!-- TOps/s: left edge aligns with aside title / AIV / AIC; same baseline as mix. -->
        <text
          class="pr-roofline__axis pr-roofline__axis--y"
          :x="topsX"
          :y="topsY"
          text-anchor="start"
          dominant-baseline="alphabetic"
        >TOps/s</text>
      </svg>
    </div>

    <!--
      Teleported like EventTooltip / StatsAside card tips — aside overflow and the
      timeline stacking context must not crop a pointer-following box.
    -->
    <Teleport to="body">
      <div
        v-if="tipBody && tipPos"
        :id="tipId"
        ref="tipEl"
        class="pr-tooltip pr-roofline-tip"
        role="tooltip"
        data-testid="roofline-tooltip"
        :data-tip-kind="hoverTip?.kind"
        :style="tipPos"
      >
        <div class="pr-roofline-tip__name">
          {{ tipBody.name }}
        </div>
        <div
          v-for="(line, i) in tipBody.lines"
          :key="i"
        >
          {{ line }}
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* Title sits on the aside section head; raised chart card is one uniform grey. */
.pr-roofline {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

/* Whole card (header + plot + tick gutters) — sketch uniform #262626.
   Title / legend / SVG share the same horizontal inset (card pad only). */
.pr-roofline__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 8px 8px 6px;
  border-radius: 8px;
  background: #262626;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.pr-roofline__card:focus-visible {
  outline: 1px solid var(--pr-accent, #3078f0);
  outline-offset: 2px;
}

.pr-roofline__card-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 0;
  min-width: 0;
  width: 100%;
}

/*
 * Scrollport for a dense dtype×bandwidth legend (DATA-57a). Keep overflow off
 * the grid itself — a classic horizontal scrollbar on a height:auto grid eats
 * the row box and clips the labels to an empty track.
 */
.pr-roofline__legend-scroll {
  max-width: 100%;
  min-width: 0;
  width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
}

/*
 * Chromium applies either scrollbar-* or ::-webkit-scrollbar, not both
 * (tokens.css). The webkit bar below is 8px, matching the grid padding.
 * Firefox has no webkit bar, so it gets scrollbar-width: thin only there.
 */
@supports not selector(::-webkit-scrollbar) {
  .pr-roofline__legend-scroll {
    scrollbar-width: thin;
  }
}

.pr-roofline__legend-scroll::-webkit-scrollbar {
  /* Keep equal to `.pr-roofline__legend` padding-bottom. */
  height: 8px;
}

.pr-roofline__legend-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.25);
  border-radius: 3px;
}

.pr-roofline__legend-scroll::-webkit-scrollbar-track {
  background: transparent;
}

/*
 * Top of the raised card (no in-card chart title). One grid for both rows so
 * the nth AIV / AIC swatches share a vertical edge. Width is intrinsic; the
 * scrollport above clamps to the card. Padding matches the 8px webkit bar
 * so an inset bar cannot clip the AIC row.
 */
.pr-roofline__legend {
  display: grid;
  column-gap: 10px;
  row-gap: 4px;
  align-items: center;
  width: max-content;
  padding-bottom: 8px;
  font-size: 12px;
  line-height: 1.2;
}

.pr-roofline__leg-head {
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #c4c4c4;
  font: inherit;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}

.pr-roofline__leg-head--off {
  color: #6a6a6a;
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.pr-roofline__leg-head:focus-visible {
  outline: 1px solid #3078f0;
  outline-offset: 2px;
  border-radius: 2px;
}

.pr-roofline__leg-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #8a8a8a;
  white-space: nowrap;
  cursor: pointer;
  max-width: 100%;
}

.pr-roofline__leg-item--lit {
  color: #d0d0d0;
}

.pr-roofline__leg-item--off {
  opacity: 0.4;
  cursor: default;
}

.pr-roofline__leg-pad {
  /* Empty cell so a shorter row still advances the grid to the next row cleanly. */
  min-width: 0;
}

.pr-roofline__leg-swatch {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex: 0 0 auto;
}

.pr-roofline__svg {
  /* Intrinsic W×H via attributes + viewBox; CSS width tracks the card so a
     vertical scrollbar (or DPR rounding) cannot force a horizontal overflow. */
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  overflow: hidden;
}

.pr-roofline__frame {
  fill: #262626;
  stroke: none;
}

.pr-roofline__grid line {
  stroke: #4a5568;
  stroke-width: 0.5;
}

.pr-roofline__area {
  stroke: none;
  pointer-events: none;
}

.pr-roofline__roof {
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
  transition: stroke-width 80ms ease, opacity 80ms ease;
}

.pr-roofline__roof--dashed {
  stroke-dasharray: 4 3;
  /* ponytail: round caps shrink the 3px gap by the stroke width, so the lit
     3.5px roof closes up and draws solid. butt keeps 4 on / 3 off.
     Upgrade: scale the dasharray with stroke-width if caps must stay round. */
  stroke-linecap: butt;
}

/* Experimental: legend hover dims other roofs and thickens the match. */
.pr-roofline__roof-g--dim {
  opacity: 0.28;
}

.pr-roofline__roof-g--lit .pr-roofline__roof {
  stroke-width: 3.5;
}

.pr-roofline__roof-g {
  cursor: pointer;
}

.pr-roofline__roof-hit {
  pointer-events: stroke;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pr-roofline__knee-g {
  cursor: pointer;
}

.pr-roofline__knee {
  stroke-width: 1.5;
  transition: opacity 80ms ease, stroke-width 80ms ease;
}

/*
 * Knees stay more opaque than dimmed roofs so ridge markers remain findable
 * while another series is emphasized (avoid compounding a second 0.28 on the paint).
 */
.pr-roofline__knee-g.pr-roofline__roof-g--dim {
  opacity: 0.7;
}

.pr-roofline__knee-g.pr-roofline__roof-g--lit .pr-roofline__knee {
  stroke-width: 2.5;
}

.pr-roofline__point {
  cursor: pointer;
  stroke-width: 1.5;
}

.pr-roofline__point--hollow {
  fill: #262626;
  stroke-width: 1.75;
}

.pr-roofline__tick {
  fill: #999999;
  font-size: 12px;
}

.pr-roofline__axis {
  fill: #999999;
  font-size: 12px;
}

.pr-roofline__mix {
  font-size: 12px;
}

/* Sketch mix is two-tone: names #999, percents #fff. */
.pr-roofline__mix-name {
  fill: #999999;
}

.pr-roofline__mix-pct {
  fill: #ffffff;
}
</style>

<!--
  Unscoped: Teleport → body (same as CounterHoverTip / overview value tip). Scoped
  selectors can fail to paint on the teleported node, so the tip would mount invisible.
-->
<style>
.pr-roofline-tip.pr-tooltip {
  position: fixed;
  z-index: 20;
  pointer-events: none;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: #e8e8e8;
  font-size: 12px;
  line-height: 1.45;
  min-width: 180px;
  max-width: 280px;
  animation: pr-roofline-tip-in 120ms ease;
}

@keyframes pr-roofline-tip-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pr-roofline-tip.pr-tooltip {
    animation: none;
  }
}

.pr-roofline-tip__name {
  font-weight: 600;
  margin-bottom: 4px;
  color: #ffffff;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
