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
  SpeedOfLightBar,
  SpeedOfLightBarId,
  SpeedOfLightModel,
} from '../../../domain/types';
import { formatAsidePct, formatAsideValue } from '../asideValueFormat';

const props = defineProps<{
  model: RooflineViewModel;
  /** DATA-65 Throughput-tab carrier; omitted/empty keeps the single-chart chrome. */
  speedOfLight?: SpeedOfLightModel | null;
  /** Compute bandwidth fields are GB/s; emulate fields are GiB/s. */
  profile?: 'compute' | 'emulate';
  locale?: string;
  /** StatsAside bumps this on report change; the panel resets to Roofline then. */
  viewEpoch?: number;
}>();

/**
 * Roofline | Throughput tabs are the panel's chrome (DATA-65), outside the raised
 * card. Default Roofline; no usable SOL row means no tab strip at all.
 */
type SolTab = 'roofline' | 'throughput';
const TABS: { id: SolTab; labelKey: 'rooflineTabRoofline' | 'rooflineTabThroughput' }[] = [
  { id: 'roofline', labelKey: 'rooflineTabRoofline' },
  { id: 'throughput', labelKey: 'rooflineTabThroughput' },
];
const activeTab = ref<SolTab>('roofline');
const tabsEl = ref<HTMLElement | null>(null);
const tabsId = useId();
const chartPanelId = `${tabsId}-chart`;
const solPanelId = `${tabsId}-sol`;

const SOL_ORDER: SpeedOfLightBarId[] = ['cube', 'vector', 'memory'];
const SOL_AXIS = [0, 20, 40, 60, 80, 100];
/** Dashed grid overlay lines at 20/40/60/80% of the track (1130/RooflineThroughput). */
const SOL_GRID = [20, 40, 60, 80];
const SOL_LABEL: Record<SpeedOfLightBarId, 'solCube' | 'solVector' | 'solMemory'> = {
  cube: 'solCube',
  vector: 'solVector',
  memory: 'solMemory',
};

/** Displayed percent is clamped to 0..100; the stored ratio stays raw (DATA-65). */
function displayPct(ratio: number): number {
  return Math.min(100, Math.max(0, ratio * 100));
}

type SolRow = { id: SpeedOfLightBarId; bar: SpeedOfLightBar; labelKey: 'solCube' | 'solVector' | 'solMemory'; pct: number };

/** Canonical Cube / Vector / Memory order; a row without a usable bar is omitted. */
const solRows = computed((): SolRow[] => {
  const bars = props.speedOfLight?.bars ?? [];
  return SOL_ORDER.flatMap((id) => {
    const bar = bars.find((candidate) => candidate.id === id);
    if (!bar || !Number.isFinite(bar.ratio)) return [];
    return [{ id, bar, labelKey: SOL_LABEL[id], pct: displayPct(bar.ratio) }];
  });
});
const hasSol = computed(() => solRows.value.length > 0);
const memoryUnit = computed(() => (props.profile === 'emulate' ? 'GiB/s' : 'GB/s'));

function solAria(row: SolRow): string {
  return `${t(row.labelKey, props.locale)} ${Math.round(row.pct)}%`;
}

/** Raw basis for the hover detail — not the clamped bar paint. */
function solTipLines(row: SolRow): string[] {
  const locale = props.locale;
  const rawPct = formatAsidePct(row.bar.ratio * 100);
  // The raw percent is always shown (unclamped — a 150% ratio keeps 150.00%).
  const lines = [`${t('solPercent', locale)}: ${rawPct}`];
  if (row.id === 'memory') {
    const { achieved, peak, level } = row.bar;
    // A per-path percent row has no achieved/peak — show percent + level only.
    if (achieved != null && peak != null) {
      lines.push(
        `${t('solAchievedPeak', locale)}: ${formatAsideValue(achieved)} / ${formatAsideValue(peak)} ${memoryUnit.value}`,
      );
    }
    if (level) lines.push(`${t('solLevel', locale)}: ${level}`);
  } else {
    // The percent line above already carries the raw pipe-active ratio.
    lines.push(t('solPipeBasis', locale));
  }
  return lines;
}

function selectTab(tab: SolTab) {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
  // A teleported chart tip must not outlive the chart it describes.
  closePointTip();
}

function onTabsKeydown(e: KeyboardEvent) {
  // Modified chords (Alt+Left = Back, …) belong to the browser, not the tabs.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const current = TABS.findIndex((tab) => tab.id === activeTab.value);
  let next = -1;
  if (e.key === 'ArrowRight') next = (current + 1) % TABS.length;
  else if (e.key === 'ArrowLeft') next = (current + TABS.length - 1) % TABS.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = TABS.length - 1;
  if (next < 0) return;
  e.preventDefault();
  const target = TABS[next]!;
  selectTab(target.id);
  void nextTick(() => {
    tabsEl.value?.querySelector<HTMLButtonElement>(`[data-tab="${target.id}"]`)?.focus();
  });
}

watch(hasSol, (ok) => {
  if (!ok) {
    // The strip and the SOL card unmount with the bars; a keyboard user inside
    // either must land on the remaining chart, not on <body>.
    const hadInsideFocus =
      (tabsEl.value?.contains(document.activeElement) ||
        solCardEl.value?.contains(document.activeElement)) ??
      false;
    selectTab('roofline');
    if (hadInsideFocus) {
      void nextTick(() => chartCardEl.value?.focus());
    }
  }
});

/**
 * Report change (not a block-scope model swap) resets the tab. StatsAside bumps
 * `viewEpoch` from its report watcher; watching `model` here would also reset on
 * a block change, which must keep the tab while bars remain.
 */
watch(
  () => props.viewEpoch,
  () => {
    // Keep the roving tab stop and the focus together: a keyboard user on the
    // Throughput button or inside its card must not be stranded on the tab this
    // reset de-selects (or on a bar the reset hides).
    const hadTabFocus = tabsEl.value?.contains(document.activeElement) ?? false;
    const hadSolFocus = solCardEl.value?.contains(document.activeElement) ?? false;
    activeTab.value = 'roofline';
    closePointTip();
    if (hadTabFocus) {
      void nextTick(() => {
        tabsEl.value?.querySelector<HTMLButtonElement>('[data-tab="roofline"]')?.focus();
      });
    } else if (hadSolFocus) {
      void nextTick(() => chartCardEl.value?.focus());
    }
  },
);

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
 * bottom text band (PR-ROOF-004). Covers measured points and ridge knees. An unpinned
 * tip dismisses on leave, aside scroll, window resize, and `pointercancel` (StatsAside
 * `closeTip`, so a fixed box cannot strand). A clicked point pins its tip (PR-ROOF-016):
 * leave and pointercancel keep it, and scroll/resize re-place it on the circle.
 */
const rootEl = ref<HTMLElement | null>(null);
const chartCardEl = ref<HTMLElement | null>(null);
const solCardEl = ref<HTMLElement | null>(null);
const legendScrollEl = ref<HTMLElement | null>(null);
const tipEl = ref<HTMLElement | null>(null);
const pinEl = ref<HTMLElement | null>(null);
const tipId = useId();
const pinId = useId();
type HoverTip =
  | { kind: 'point'; id: string }
  | { kind: 'knee'; id: string }
  | { kind: 'sol'; id: SpeedOfLightBarId };
const hoverTip = ref<HoverTip | null>(null);
const tipPos = ref<{
  left: string;
  right: string;
  top: string;
  bottom: string;
} | null>(null);
/** Clicked circle or ridge square whose tip stays open (PR-ROOF-016). */
type SelectedMarker = { kind: 'point' | 'knee'; id: string };
const selectedMarker = ref<SelectedMarker | null>(null);

function isSelected(kind: 'point' | 'knee', id: string): boolean {
  const sel = selectedMarker.value;
  return sel?.kind === kind && sel.id === id;
}

/** Frozen placement restored after a hover preview of another target. */
const pinnedPos = ref<{
  left: string;
  right: string;
  top: string;
  bottom: string;
} | null>(null);
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;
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
/** Gap kept between a pinned tip and a hover tip so one does not cover the other. */
const TIP_STACK_GAP = 8;
/**
 * Hover box used before the tip has a layout box. Width is the CSS min-width.
 * Height is padding plus a name and two value lines — not the pinned card, which
 * is taller (copy button, and a knee's extra GB/s line) and would shove the
 * hover tip a full card away from the point.
 */
const TIP_FLOAT_W = 180;
const TIP_FLOAT_H = 16 + 12 * 1.45 * 3;
/** Pointer the floating tip was last placed from, so a post-paint nudge stays beside it. */
let floatAnchor: { x: number; y: number } | null = null;
/** This click promoted the hover tip, so the pin keeps that place instead of re-anchoring. */
let keepPinPlace = false;
let asideScrollEl: Element | null = null;

/**
 * Shared series emphasis id (PR-ROOF-008): legend ↔ roof/knee. Lit item + thickened
 * roof; other series dim.
 */
const seriesHoverId = ref<string | null>(null);

/**
 * Series the roofs dim around. A live hover wins; a selected ridge square
 * keeps that same emphasis after the pointer leaves.
 */
const emphasisSeriesId = computed(() => {
  if (seriesHoverId.value) return seriesHoverId.value;
  const sel = selectedMarker.value;
  return sel?.kind === 'knee' ? sel.id : null;
});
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
  const id = emphasisSeriesId.value;
  if (!id) return list;
  const i = list.findIndex((s) => s.id === id);
  if (i < 0) return list;
  const [hit] = list.splice(i, 1);
  list.push(hit!);
  return list;
});

function roofHighlightClass(id: string): Record<string, boolean> {
  const hover = emphasisSeriesId.value;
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

type TipBody = { name: string; lines: string[]; pointId?: string };

/** Resolve a tip by id so a model replace keeps it on the same target (PR-ROOF-004). */
function tipContent(tip: HoverTip): TipBody | null {
  if (tip.kind === 'sol') {
    const row = solRows.value.find((candidate) => candidate.id === tip.id);
    if (!row) return null;
    return { name: t(row.labelKey, props.locale), lines: solTipLines(row) };
  }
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
}

/** Hover tip. A selected marker's own hover is not a second popup. */
const tipBody = computed((): TipBody | null => {
  const tip = hoverTip.value;
  if (!tip) return null;
  if (tip.kind !== 'sol' && isSelected(tip.kind, tip.id)) return null;
  return tipContent(tip);
});

/** Pinned tip for the selected circle or square. Stays up while another marker is hovered. */
const pinnedBody = computed((): TipBody | null => {
  const sel = selectedMarker.value;
  if (!sel) return null;
  return tipContent(sel);
});

/** Drop the floating tip only — keep legend/roof emphasis (PR-ROOF-008). */
function dismissTip() {
  hoverTip.value = null;
  tipPos.value = null;
}

function clearCopiedTimer() {
  if (copiedTimer == null) return;
  clearTimeout(copiedTimer);
  copiedTimer = null;
}

/**
 * Drop a pinned marker. A hover popup of a different marker stays when
 * `keepFloat` is set (Escape while that popup is open).
 */
function clearSelection(opts?: { keepFloat?: boolean }) {
  selectedMarker.value = null;
  pinnedPos.value = null;
  copied.value = false;
  clearCopiedTimer();
  if (!opts?.keepFloat) dismissTip();
}

/** Tip + series emphasis + pin. Drill-in / empty panel / stale target use the full clear. */
function closePointTip() {
  selectedMarker.value = null;
  pinnedPos.value = null;
  copied.value = false;
  clearCopiedTimer();
  dismissTip();
  seriesHoverId.value = null;
}

const copyLabel = computed(() =>
  t(copied.value ? 'rooflineCopiedTip' : 'rooflineCopyTip', props.locale),
);

function pointElement(id: string): SVGCircleElement | null {
  const root = rootEl.value;
  if (!root) return null;
  for (const node of root.querySelectorAll<SVGCircleElement>('.pr-roofline__point')) {
    if (node.getAttribute('data-point-id') === id) return node;
  }
  return null;
}

function markerElement(sel: SelectedMarker): Element | null {
  if (sel.kind === 'point') return pointElement(sel.id);
  const root = rootEl.value;
  if (!root) return null;
  for (const node of root.querySelectorAll<SVGGElement>('.pr-roofline__knee-g')) {
    if (node.getAttribute('data-series-id') === sel.id) return node;
  }
  return null;
}

function pinMarker(kind: 'point' | 'knee', id: string, x: number, y: number) {
  if (isSelected(kind, id)) {
    clearSelection();
    return;
  }
  const sameHover = hoverTip.value?.kind === kind && hoverTip.value.id === id;
  const hoverHere = sameHover && tipPos.value != null;
  if (hoverHere) keepPinPlace = true;
  selectedMarker.value = { kind, id };
  copied.value = false;
  clearCopiedTimer();
  if (kind === 'point') seriesHoverId.value = null;
  if (hoverHere && tipPos.value) pinnedPos.value = { ...tipPos.value };
  if (sameHover) dismissTip();
  if (hoverHere) void nextTick(() => clampTipToViewport('pin'));
  else placeTipAt(x, y, 'pin');
}

/**
 * Re-place a pinned tip on its marker. A hidden chart or a missing marker clears the pin.
 * Returns false when the marker has no box yet (jsdom / pre-layout) so the caller can clamp.
 */
function anchorSelectedTip(): boolean {
  const sel = selectedMarker.value;
  if (!sel) return false;
  const card = chartCardEl.value;
  if (!card || getComputedStyle(card).display === 'none') {
    clearSelection({ keepFloat: true });
    return true;
  }
  const node = markerElement(sel);
  if (!node) {
    clearSelection({ keepFloat: true });
    return true;
  }
  const rect = node.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  placeTipAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 'pin');
  return true;
}

function onViewportChange() {
  const pinned = selectedMarker.value != null;
  dismissTip();
  if (pinned) anchorSelectedTip();
}

function onDocumentClick(e: MouseEvent) {
  const sel = selectedMarker.value;
  if (!sel) return;
  const target = e.target;
  if (!(target instanceof Node)) return;
  if (pinEl.value?.contains(target) || tipEl.value?.contains(target)) return;
  const marker = markerElement(sel);
  if (marker === target || marker?.contains(target)) return;
  clearSelection();
}

function onDocumentKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !selectedMarker.value) return;
  clearSelection({ keepFloat: hoverTip.value != null });
}

async function onCopyTip() {
  const body = pinnedBody.value;
  const sel = selectedMarker.value;
  if (!body || !sel) return;
  const text = [body.name, ...body.lines].join('\n');
  const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
  if (!write) return;
  try {
    await write(text);
  } catch {
    return;
  }
  if (selectedMarker.value !== sel) return;
  copied.value = true;
  clearCopiedTimer();
  copiedTimer = setTimeout(() => {
    copied.value = false;
    copiedTimer = null;
  }, 1500);
}

type TipPos = { left: string; right: string; top: string; bottom: string };

/** Top-left of a fixed tip. `right` / `bottom` anchors need the box size. */
function tipOrigin(pos: TipPos, w: number, h: number): { left: number; top: number } {
  const left = pos.left !== 'auto' ? parseFloat(pos.left) : window.innerWidth - parseFloat(pos.right) - w;
  const top = pos.top !== 'auto' ? parseFloat(pos.top) : window.innerHeight - parseFloat(pos.bottom) - h;
  return { left, top };
}

function boxOverlapsPin(
  left: number,
  top: number,
  w: number,
  h: number,
  pr: DOMRect,
  gap: number,
): boolean {
  return (
    left < pr.right + gap &&
    left + w > pr.left - gap &&
    top < pr.bottom + gap &&
    top + h > pr.top - gap
  );
}

/**
 * Keep a hover tip beside its point. The preferred side is the one `placeTipAt`
 * already chose; if that box would cover the pinned tip, try the other three
 * sides of the same pointer. Only when every side still hits the pin does the
 * tip slide just clear of the pin, by the smaller axis.
 */
function clearOfPin(pos: TipPos): TipPos {
  const pin = pinEl.value;
  const pointer = floatAnchor;
  if (!pin || !pointer) return pos;
  const pr = pin.getBoundingClientRect();
  if (pr.width <= 0 || pr.height <= 0) return pos;
  const measured = tipEl.value?.getBoundingClientRect();
  const w = measured && measured.width > 0 ? measured.width : TIP_FLOAT_W;
  const h = measured && measured.height > 0 ? measured.height : TIP_FLOAT_H;
  const gap = TIP_STACK_GAP;
  const preferred = tipOrigin(pos, w, h);
  if (!boxOverlapsPin(preferred.left, preferred.top, w, h, pr, gap)) return pos;

  const pad = FIXED_TIP_PAD_PX;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const offset = FIXED_TIP_OFFSET_PX;
  const fits = (left: number, top: number) =>
    left >= pad && top >= pad && left + w <= vw - pad && top + h <= vh - pad;
  const toTheRight = pos.left !== 'auto';
  const below = pos.top !== 'auto';
  const sides: Array<[boolean, boolean]> = [
    [toTheRight, below],
    [toTheRight, !below],
    [!toTheRight, below],
    [!toTheRight, !below],
  ];
  for (const [right, under] of sides) {
    const left = right ? pointer.x + offset : pointer.x - offset - w;
    const top = under ? pointer.y + offset : pointer.y - offset - h;
    if (fits(left, top) && !boxOverlapsPin(left, top, w, h, pr, gap)) {
      return { left: `${left}px`, right: 'auto', top: `${top}px`, bottom: 'auto' };
    }
  }

  const slides = [
    { left: preferred.left, top: pr.bottom + gap },
    { left: preferred.left, top: pr.top - gap - h },
    { left: pr.right + gap, top: preferred.top },
    { left: pr.left - gap - w, top: preferred.top },
  ];
  let chosen: { left: number; top: number } | null = null;
  let best = Infinity;
  for (const slide of slides) {
    if (!fits(slide.left, slide.top) || boxOverlapsPin(slide.left, slide.top, w, h, pr, gap)) continue;
    const dist = Math.abs(slide.left - preferred.left) + Math.abs(slide.top - preferred.top);
    if (dist < best) {
      best = dist;
      chosen = slide;
    }
  }
  if (!chosen) return pos;
  return { left: `${chosen.left}px`, right: 'auto', top: `${chosen.top}px`, bottom: 'auto' };
}

function nudgeFloatOffPin() {
  const current = tipPos.value;
  if (!current || !pinEl.value || !tipEl.value) return;
  const next = clearOfPin(current);
  if (
    next.left !== current.left ||
    next.right !== current.right ||
    next.top !== current.top ||
    next.bottom !== current.bottom
  ) {
    tipPos.value = next;
  }
}

function placeTipAt(x: number, y: number, slot: 'pin' | 'float' = 'float') {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const offset = FIXED_TIP_OFFSET_PX;
  const pad = FIXED_TIP_PAD_PX;
  // Flip on the max box. The flipped edge is `right` / `bottom`, so a tip
  // narrower or shorter than the estimate still sits `offset` px from the pointer.
  const toTheRight = x + offset + TIP_EST_W <= vw - pad;
  const below = y + offset + TIP_EST_H <= vh - pad;
  const pos = {
    left: toTheRight ? `${x + offset}px` : 'auto',
    right: toTheRight ? 'auto' : `${vw - x + offset}px`,
    top: below ? `${y + offset}px` : 'auto',
    bottom: below ? 'auto' : `${vh - y + offset}px`,
  };
  if (slot === 'pin') pinnedPos.value = pos;
  else {
    floatAnchor = { x, y };
    tipPos.value = clearOfPin(pos);
  }
  void nextTick(() => clampTipToViewport(slot));
}

/**
 * Keep the near-edge `right` / `bottom` flip from `placeTip`, then pull any
 * overflow inside the viewport pad after the real tip paints (estimate can
 * undershoot wrapped names / knee value lines). Overflowing axes switch to
 * `left` / `top` so the measured box stays fully visible.
 */
function clampTipToViewport(slot: 'pin' | 'float' = 'float') {
  const el = slot === 'pin' ? pinEl.value : tipEl.value;
  const current = slot === 'pin' ? pinnedPos.value : tipPos.value;
  if (!el || !current) return;
  const pad = FIXED_TIP_PAD_PX;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = el.getBoundingClientRect();
  // jsdom / pre-layout: nothing to clamp. A painted box still moves off the pin below.
  if (rect.width > 0 && rect.height > 0) {
    const overflowX = rect.left < pad || rect.right > vw - pad;
    const overflowY = rect.top < pad || rect.bottom > vh - pad;
    if (overflowX || overflowY) {
      let { left, right, top, bottom } = current;
      if (overflowY) {
        top = `${clampFixedTipOrigin(rect.top, rect.height, vh, pad)}px`;
        bottom = 'auto';
      }
      if (overflowX) {
        left = `${clampFixedTipOrigin(rect.left, rect.width, vw, pad)}px`;
        right = 'auto';
      }

      if (left !== current.left || right !== current.right || top !== current.top || bottom !== current.bottom) {
        const next = { left, right, top, bottom };
        if (slot === 'pin') pinnedPos.value = next;
        else tipPos.value = next;
      }
    }
  }
  if (pinEl.value && tipEl.value) void nextTick(() => nudgeFloatOffPin());
}

function pointRadius(id: string): number {
  if (isSelected('point', id)) return POINT_R_HOVER;
  return hoverTip.value?.kind === 'point' && hoverTip.value.id === id ? POINT_R_HOVER : POINT_R;
}

function kneePaint(s: RooflineSeries): { x: number; y: number; size: number } {
  const hot =
    isSelected('knee', s.id) ||
    (hoverTip.value?.kind === 'knee' && hoverTip.value.id === s.id);
  const size = hot ? KNEE_HOVER : KNEE;
  const seg = roofSegments(s);
  return { x: seg.ridgeX - size / 2, y: seg.ridgeY - size / 2, size };
}

function markerAnchor(el: SVGGraphicsElement): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return {
    x: rect.width > 0 ? rect.left + rect.width / 2 : 0,
    y: rect.height > 0 ? rect.top + rect.height / 2 : 0,
  };
}

function onPointEnter(e: MouseEvent, p: RooflinePoint) {
  if (isSelected('point', p.id)) return;
  seriesHoverId.value = null;
  hoverTip.value = { kind: 'point', id: p.id };
  placeTipAt(e.clientX, e.clientY);
}

function onPointMove(e: MouseEvent) {
  if (hoverTip.value?.kind === 'point') placeTipAt(e.clientX, e.clientY);
}

function onPointLeave(p: RooflinePoint) {
  if (hoverTip.value?.kind === 'point' && hoverTip.value.id === p.id) dismissTip();
}

/** Click focuses these buttons and matches :focus-visible, so the accent ring would stick after deselect. */
function onMarkerPointerDown(e: PointerEvent) {
  if (e.pointerType !== 'mouse' && e.pointerType !== 'pen' && e.pointerType !== 'touch') return;
  (e.currentTarget as Element).setAttribute('data-pointer-focus', 'true');
}

/** Focus can leave without a keydown on this marker (click elsewhere). A later Tab must show the ring. */
function onMarkerBlur(e: FocusEvent) {
  (e.currentTarget as Element).removeAttribute('data-pointer-focus');
}

function onPointClick(e: MouseEvent, p: RooflinePoint) {
  pinMarker('point', p.id, e.clientX, e.clientY);
}

function onPointKeydown(e: KeyboardEvent, p: RooflinePoint) {
  (e.currentTarget as Element).removeAttribute('data-pointer-focus');
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.repeat) return;
  e.preventDefault();
  const at = markerAnchor(e.currentTarget as SVGGraphicsElement);
  pinMarker('point', p.id, at.x, at.y);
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
  if (isSelected('knee', s.id)) return;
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

function onKneeClick(e: MouseEvent, s: RooflineSeries) {
  pinMarker('knee', s.id, e.clientX, e.clientY);
}

function onKneeKeydown(e: KeyboardEvent, s: RooflineSeries) {
  (e.currentTarget as Element).removeAttribute('data-pointer-focus');
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.repeat) return;
  e.preventDefault();
  const at = markerAnchor(e.currentTarget as SVGGraphicsElement);
  pinMarker('knee', s.id, at.x, at.y);
}

function onSolEnter(e: MouseEvent, id: SpeedOfLightBarId) {
  seriesHoverId.value = null;
  hoverTip.value = { kind: 'sol', id };
  placeTipAt(e.clientX, e.clientY);
}

function onSolMove(e: MouseEvent) {
  if (hoverTip.value?.kind === 'sol') placeTipAt(e.clientX, e.clientY);
}

function onSolLeave() {
  if (hoverTip.value?.kind === 'sol') dismissTip();
}

/** Keyboard parity (PR-ROOF-014): focus opens the tip from the row's own rect. */
function onSolFocus(e: FocusEvent, row: SolRow) {
  seriesHoverId.value = null;
  hoverTip.value = { kind: 'sol', id: row.id };
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  placeTipAt(rect.left, rect.bottom || rect.top);
}

function onSolBlur() {
  if (hoverTip.value?.kind === 'sol') dismissTip();
}

function onSolKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && hoverTip.value?.kind === 'sol') {
    e.stopPropagation();
    dismissTip();
  }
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
    asideScrollEl.removeEventListener('scroll', onViewportChange);
    asideScrollEl = null;
  }
  if (!el) return;
  const parent = el.closest('.pr-aside__body');
  if (!parent) return;
  asideScrollEl = parent;
  // Scroll/resize: tip only — do not clear seriesHoverId while the pointer still
  // rests on a legend item or roof (PR-ROOF-008).
  asideScrollEl.addEventListener('scroll', onViewportChange, { passive: true });
}

watch(rootEl, (el) => bindAsideScroll(el), { flush: 'post' });
/** Target id gone (block switch / empty model) — do not resurrect the tip later. */
watch(tipBody, (body) => {
  if (!body && hoverTip.value) {
    if (selectedMarker.value) {
      dismissTip();
      seriesHoverId.value = null;
    } else closePointTip();
  }
  // Same id with a longer label (model replace) can grow past the viewport
  // without a mousemove — re-clamp after paint (PR-ROOF-004).
  else if (body) void nextTick(() => clampTipToViewport('float'));
});
watch(pinnedBody, (body) => {
  if (!body && selectedMarker.value) clearSelection({ keepFloat: true });
  // A model replace can keep the id while the marker moves. Re-place from its
  // box after paint; a zero box (pre-layout) still clamps the current pin.
  else if (body) {
    void nextTick(() => {
      if (keepPinPlace) {
        keepPinPlace = false;
        clampTipToViewport('pin');
        return;
      }
      if (!anchorSelectedTip()) clampTipToViewport('pin');
    });
  }
});
watch(hasPoints, (ok) => {
  if (!ok) closePointTip();
});
watch(visiblePoints, (points) => {
  const sel = selectedMarker.value;
  if (sel?.kind === 'point' && !points.some((p) => p.id === sel.id)) clearSelection();
});
watch(visibleSeries, (series) => {
  const sel = selectedMarker.value;
  if (sel?.kind === 'knee' && !series.some((s) => s.id === sel.id)) clearSelection();
});

/** StatsAside calls this when the drill-in surface changes (tip is on `body`, above the overlay). */
defineExpose({ closePointTip });

onMounted(() => {
  window.addEventListener('resize', onViewportChange);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportChange);
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onDocumentKeydown);
  clearCopiedTimer();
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
    <!--
      DATA-65 chrome: tabs sit on the section shell, outside the raised cards.
      No usable SOL row keeps the old single-chart chrome (no strip).
    -->
    <div
      v-if="hasSol"
      ref="tabsEl"
      class="pr-roofline__tabs"
      role="tablist"
      data-testid="roofline-tabs"
      :aria-label="t('rooflineTabsLabel', locale)"
      @keydown="onTabsKeydown"
    >
      <button
        v-for="tab in TABS"
        :id="`${tabsId}-tab-${tab.id}`"
        :key="tab.id"
        type="button"
        role="tab"
        class="pr-roofline__tab"
        :class="{ 'pr-roofline__tab--active': activeTab === tab.id }"
        :data-testid="`roofline-tab-${tab.id}`"
        :data-tab="tab.id"
        :aria-selected="activeTab === tab.id"
        :aria-controls="tab.id === 'roofline' ? chartPanelId : solPanelId"
        :tabindex="activeTab === tab.id ? 0 : -1"
        @click="selectTab(tab.id)"
      >
        {{ t(tab.labelKey, locale) }}
      </button>
    </div>

    <div
      v-show="activeTab === 'roofline'"
      :id="chartPanelId"
      ref="chartCardEl"
      class="pr-roofline__card"
      :role="hasSol ? 'tabpanel' : undefined"
      :tabindex="hasSol ? 0 : -1"
      :aria-labelledby="hasSol ? `${tabsId}-tab-roofline` : undefined"
    >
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
                  'pr-roofline__leg-item--lit': emphasisSeriesId === s.id,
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
                  'pr-roofline__leg-item--lit': emphasisSeriesId === s.id,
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
        :role="activeTab === 'roofline' ? 'group' : undefined"
        :aria-label="activeTab === 'roofline' ? t('roofline', locale) : undefined"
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
            :data-selected="isSelected('knee', s.id) ? 'true' : undefined"
            role="button"
            tabindex="0"
            :aria-label="s.label"
            :aria-pressed="isSelected('knee', s.id)"
            :aria-describedby="
              isSelected('knee', s.id) ? pinId : hoverTip?.kind === 'knee' && hoverTip.id === s.id ? tipId : undefined
            "
            @mouseenter="onKneeEnter($event, s)"
            @mousemove="onKneeMove"
            @mouseleave="onKneeLeave"
            @pointerleave="onKneeLeave"
            @pointercancel="onKneeLeave"
            @pointerdown="onMarkerPointerDown"
            @blur="onMarkerBlur"
            @click.stop="onKneeClick($event, s)"
            @keydown="onKneeKeydown($event, s)"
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
              :stroke="isSelected('knee', s.id) ? '#ffffff' : s.color"
              pointer-events="none"
            />
          </g>
          <!-- Measured points (off the roofs): filled/hollow circles, series color. -->
          <circle
            v-for="p in visiblePoints"
            :key="p.id"
            data-testid="roofline-point"
            :data-point-id="p.id"
            :data-selected="isSelected('point', p.id) ? 'true' : undefined"
            class="pr-roofline__point"
            :class="{ 'pr-roofline__point--hollow': p.style === 'hollow' }"
            role="button"
            tabindex="0"
            :aria-label="p.label"
            :aria-pressed="isSelected('point', p.id)"
            :cx="xToPx(p.intensity)"
            :cy="yToPx(p.performance)"
            :r="pointRadius(p.id)"
            :fill="p.style === 'hollow' ? '#262626' : p.color"
            :stroke="isSelected('point', p.id) ? '#ffffff' : p.color"
            :aria-describedby="
              isSelected('point', p.id) ? pinId : tipBody?.pointId === p.id ? tipId : undefined
            "
            @mouseenter="onPointEnter($event, p)"
            @mousemove="onPointMove"
            @mouseleave="onPointLeave(p)"
            @pointerleave="onPointLeave(p)"
            @pointercancel="onPointLeave(p)"
            @pointerdown="onMarkerPointerDown"
            @blur="onMarkerBlur"
            @click.stop="onPointClick($event, p)"
            @keydown="onPointKeydown($event, p)"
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
      DATA-65 Throughput tab: Speed Of Light card (1130/RooflineThroughput).
      The chart stays mounted behind v-show so switching tabs has no chart
      re-render side effects; only the visible card swaps.
    -->
    <section
      v-if="hasSol"
      v-show="activeTab === 'throughput'"
      :id="solPanelId"
      ref="solCardEl"
      class="pr-sol"
      :class="{ 'pr-sol--full': solRows.length === 3 }"
      role="tabpanel"
      :tabindex="hasSol ? 0 : undefined"
      :aria-labelledby="`${tabsId}-tab-throughput`"
      data-testid="sol-card"
    >
      <div class="pr-sol__title">
        {{ t('solTitle', locale) }}
      </div>
      <div class="pr-sol__body">
        <div
          class="pr-sol__axis"
          aria-hidden="true"
        >
          <span
            v-for="tick in SOL_AXIS"
            :key="tick"
            :style="{ left: `${tick}%` }"
          >{{ tick }}%</span>
        </div>
        <div class="pr-sol__rows">
          <div
            v-for="row in solRows"
            :key="row.id"
            class="pr-sol__row"
            :class="`pr-sol__row--${row.id}`"
            data-testid="sol-row"
            :data-bar-id="row.id"
          >
            <!-- The track's role=img name already carries the label + percent. -->
            <span
              class="pr-sol__label"
              aria-hidden="true"
            >{{ t(row.labelKey, locale) }}</span>
            <div
              class="pr-sol__track"
              role="img"
              tabindex="0"
              :aria-label="solAria(row)"
              :aria-describedby="
                hoverTip?.kind === 'sol' && hoverTip.id === row.id ? tipId : undefined
              "
              data-testid="sol-track"
              :data-bar-id="row.id"
              @mouseenter="onSolEnter($event, row.id)"
              @mousemove="onSolMove"
              @mouseleave="onSolLeave"
              @pointerleave="onSolLeave"
              @pointercancel="onSolLeave"
              @focus="onSolFocus($event, row)"
              @blur="onSolBlur"
              @keydown="onSolKeydown"
            >
              <span
                class="pr-sol__fill"
                data-testid="sol-fill"
                :data-bar-id="row.id"
                :style="{ width: `${row.pct}%` }"
              />
              <span
                class="pr-sol__pct"
                data-testid="sol-pct"
              >{{ Math.round(row.pct) }}%</span>
            </div>
          </div>
          <!-- One overlay across rows + gaps; above fills/hatch, below nothing interactive. -->
          <div
            class="pr-sol__grid"
            data-testid="sol-grid"
            aria-hidden="true"
          >
            <span
              v-for="pct in SOL_GRID"
              :key="pct"
              :style="{ left: `${pct}%` }"
            />
          </div>
        </div>
      </div>
    </section>

    <!--
      Teleported like EventTooltip / StatsAside card tips — aside overflow and the
      timeline stacking context must not crop a pointer-following box.
    -->
    <Teleport to="body">
      <div
        v-if="pinnedBody && pinnedPos"
        ref="pinEl"
        class="pr-tooltip pr-roofline-tip pr-roofline-tip--pinned"
        role="dialog"
        aria-modal="false"
        :aria-label="pinnedBody.name"
        data-testid="roofline-tooltip"
        :data-tip-kind="selectedMarker?.kind"
        data-pinned="true"
        :style="pinnedPos"
        @click.stop
      >
        <button
          type="button"
          class="pr-roofline-tip__copy"
          data-testid="roofline-tip-copy"
          :aria-label="copyLabel"
          @click="onCopyTip"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            aria-hidden="true"
          >
            <rect
              x="4.5"
              y="4.5"
              width="8"
              height="8"
              rx="1"
              fill="none"
              stroke="currentColor"
              stroke-width="1.2"
            />
            <path
              d="M3.5 9.5H2.2A1.2 1.2 0 0 1 1 8.3V2.2A1.2 1.2 0 0 1 2.2 1h6.1A1.2 1.2 0 0 1 9.5 2.2V3.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.2"
            />
          </svg>
        </button>
        <div :id="pinId">
          <div class="pr-roofline-tip__name">
            {{ pinnedBody.name }}
          </div>
          <div
            v-for="(line, i) in pinnedBody.lines"
            :key="i"
          >
            {{ line }}
          </div>
        </div>
      </div>
      <div
        v-if="tipBody && tipPos"
        :id="tipId"
        ref="tipEl"
        class="pr-tooltip pr-roofline-tip"
        role="tooltip"
        data-testid="roofline-tooltip"
        :data-tip-kind="hoverTip?.kind"
        data-pinned="false"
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

/*
 * DATA-65 tab strip (1130/RooflineThroughput): segmented slider on the section
 * shell, outside the raised cards. Design tokens #26000000 (black 14.9%) track
 * and #26FFFFFF (white 14.9%) active thumb, written as rgba for CSS (#AARRGGBB
 * in the DSL is not CSS 8-digit hex).
 */
.pr-roofline__tabs {
  display: flex;
  align-self: flex-start;
  padding: 2px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.149);
  min-width: 0;
  max-width: 100%;
}

.pr-roofline__tab {
  appearance: none;
  border: 0;
  margin: 0;
  padding: 4px 16px;
  height: 28px;
  border-radius: 4px;
  background: transparent;
  color: #b3b3b3;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}

.pr-roofline__tab:hover {
  color: #ffffff;
}

.pr-roofline__tab--active {
  background: rgba(255, 255, 255, 0.149);
  color: #ffffff;
}

.pr-roofline__tab:focus-visible {
  outline: 1px solid var(--pr-accent, #3078f0);
  outline-offset: 2px;
}

/* Speed Of Light card: 448×168 in the design with all three rows; --pr-bg-panel
   is the same composite as the export's #0DFFFFFF over the aside ground. The
   card shrinks when a row is omitted, so the floor is scoped to the full state. */
.pr-sol {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  padding: 16px;
  border-radius: 8px;
  background: var(--pr-bg-panel, #262626);
  min-width: 0;
}

.pr-sol--full {
  min-height: 168px;
}

.pr-sol:focus-visible {
  outline: 1px solid var(--pr-accent, #3078f0);
  outline-offset: 2px;
}

.pr-sol__title {
  font-size: 12px;
  font-weight: 400;
  line-height: 16px;
  color: #b3b3b3;
  text-align: center;
}

.pr-sol__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-self: stretch;
  min-width: 0;
}

/* Axis spans the track area, not the 64px label column. Ticks share the
   gridlines' exact 0/20/40/60/80/100% anchor, so a label never drifts left
   of its own line (space-between made the gutters equal, not the centers). */
.pr-sol__axis {
  position: relative;
  margin-left: 64px;
  height: 16px;
  font-size: 12px;
  line-height: 16px;
  color: #999999;
}

.pr-sol__axis span {
  position: absolute;
  transform: translateX(-50%);
  white-space: nowrap;
}

/* Pin the ends so neither label paints outside the measured track. */
.pr-sol__axis span:first-child {
  transform: none;
}

.pr-sol__axis span:last-child {
  transform: translateX(-100%);
}

.pr-sol__rows {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 64px label column + a fluid track, so 448/352 are never hardcoded. */
.pr-sol__row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  min-height: 16px;
  min-width: 0;
}

/* Design draws the Cube row 20px tall with its 16px bar 2px below the row top. */
.pr-sol__row--cube {
  min-height: 20px;
}

.pr-sol__label {
  width: 64px;
  font-size: 13px;
  line-height: 16px;
  color: #999999;
  white-space: nowrap;
}

/*
 * Solid fill + hatched remainder. Hatch colours and the 2px/2px stripe pairs
 * are sampled from the export's bar images (#4066B314 / #8CA5CE1F and siblings).
 */
.pr-sol__row--cube {
  --sol-fill: #3f64ae;
  --sol-hatch-dark: #4066b314;
  --sol-hatch-light: #8ca5ce1f;
}

.pr-sol__row--vector {
  --sol-fill: #007566;
  --sol-hatch-dark: #00736614;
  --sol-hatch-light: #63ada51f;
}

.pr-sol__row--memory {
  --sol-fill: #7456a7;
  --sol-hatch-dark: #7359a614;
  --sol-hatch-light: #ad9cc51f;
}

.pr-sol__track {
  position: relative;
  height: 16px;
  min-width: 0;
  border-radius: 2px;
  overflow: hidden;
  /* Design remainder: 45° stripes, 4px period, 2px dark / 2px light. */
  background-image: repeating-linear-gradient(
    -45deg,
    var(--sol-hatch-dark) 0 2px,
    var(--sol-hatch-light) 2px 4px
  );
  /* Export paints a 1px fill-colour ring around the whole track. */
  box-shadow: inset 0 0 0 1px var(--sol-fill);
}

.pr-sol__track:focus-visible {
  outline: 1px solid var(--pr-accent, #3078f0);
  outline-offset: 2px;
}

.pr-sol__fill {
  position: absolute;
  inset: 0 auto 0 0;
  height: 100%;
  border-radius: 2px;
  background: var(--sol-fill);
}

.pr-sol__pct {
  position: absolute;
  top: 0;
  left: 3px;
  z-index: 1;
  font-size: 12px;
  line-height: 16px;
  color: #ffffff;
}

/*
 * One dashed grid overlay across the whole rows column (rows + the 16px gaps),
 * above fills/hatch — unlike PIPE's per-row grid.
 */
.pr-sol__grid {
  position: absolute;
  inset: 0 0 0 64px;
  z-index: 1;
  pointer-events: none;
}

.pr-sol__grid span {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 1px dashed rgba(255, 255, 255, 0.122);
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

/* Mouse click focuses the marker. The UA ring (light under color-scheme: dark)
   would stay after a second click clears the selection, so it is not the
   selected border. Keyboard focus keeps the accent ring. */
.pr-roofline__knee-g:focus {
  outline: none;
}

.pr-roofline__knee-g:focus-visible {
  outline: 1px solid #3078f0;
  outline-offset: 2px;
}

.pr-roofline__knee-g[data-pointer-focus='true']:focus,
.pr-roofline__knee-g[data-pointer-focus='true']:focus-visible {
  outline: none;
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

.pr-roofline__point:focus {
  outline: none;
}

.pr-roofline__point:focus-visible {
  outline: 1px solid #3078f0;
  outline-offset: 2px;
}

.pr-roofline__point[data-pointer-focus='true']:focus,
.pr-roofline__point[data-pointer-focus='true']:focus-visible {
  outline: none;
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

.pr-roofline-tip--pinned.pr-tooltip {
  pointer-events: auto;
  padding-right: 34px;
  /* Chart stays visible through a pinned tip. Text stays opaque. */
  background: rgba(54, 54, 54, 0.72);
}

.pr-roofline-tip__copy {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #e8e8e8;
  cursor: pointer;
}

.pr-roofline-tip__copy:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.pr-roofline-tip__copy:focus-visible {
  outline: 1px solid #3078f0;
  outline-offset: 2px;
}

.pr-roofline-tip__name {
  font-weight: 600;
  margin-bottom: 4px;
  color: #ffffff;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
