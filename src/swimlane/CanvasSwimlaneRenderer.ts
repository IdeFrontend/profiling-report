import type {
  DependencyMode,
  SwimEvent,
  SwimlaneModel,
  SwimlaneRenderer,
  SwimlaneViewWindow,
} from '../domain/types';
import { DEFAULT_DEPENDENCY_DEPTH, normalizeDependencyDepth } from '../domain/types';
import { taskCountLabel } from '../i18n';
import {
  eventFill,
  eventStateOf,
  ICACHE_MISS_COLOR,
  isIcacheMissEvent,
  labelColorOn,
  type LaneColorTheme,
} from '../domain/laneColors';
import { CHROME_DARK, type ChromeTheme } from '../ui/chromeTheme';
import {
  cubicControlPull,
  dependencyGraph,
  dependencyStrokeWidth,
  depLinksForCollapsePaint,
  linkIntersectsTimeView,
  linkToScreen,
  type DependencyLink,
} from './dependencyLinks';
import {
  collapseAlpha,
  collapseClosedHeight,
  collapseShiftY,
  collapsePaintState,
  collectCollapseSummaries,
  collapseFoldsFromLayout,
  EMPTY_LAYOUT,
  eventPaintRect,
  snapEventRect,
  IDLE_COLLAPSE,
  sameCollapseAnim,
  LANE_GROUP_HEADER_HEIGHT,
  LANE_HEIGHT,
  bandMissesViewport,
  laneChromeHeight,
  contentHeightFromLayout,
  visibleIndexRange,
  collapseTweenOverlapsBands,
  eventBlockMetrics,
  eventEmphasis,
  isKeepBright,
  eventLabelAnchor,
  eventLabelsCanFit,
  eventScreenRect,
  laneEventRange,
  findEvent,
  findLaidOutEvent,
  hitTestLayout,
  rebuildLayout,
  selectionMutedFill,
  selectionMutedLabel,
  summaryLabelColor,
  assignTickDensityDims,
  binTicksByCssColumn,
  buildTickDensityCap,
  sampleTickDensityCap,
  type TickDensityCap,
  type CollapseAnimState,
  type CollapseTransform,
  type LaidOutEvent,
  type SwimlaneLayout,
} from './layout';
import { EVENT_LABEL_FONT_CSS_PX, centeredTextBaseline, fitEventLabel } from './textAtlas';
import { paintCounterLanes } from './counterLanePaint';
import { paintOccupancyBars, type OccupancyBarHover } from './occupancyBarPaint';

function drawEventLabel(
  ctx: CanvasRenderingContext2D,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  viewW: number,
  alpha = 1,
  color = '#ffffff',
  dpr = 1,
): void {
  const anchor = eventLabelAnchor(x, w, viewW);
  if (!anchor) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.font = `400 ${Math.max(8, Math.round(EVENT_LABEL_FONT_CSS_PX * dpr))}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  const fit = fitEventLabel(ctx, name, anchor.maxWidth);
  if (fit.kind === 'skip') {
    ctx.restore();
    return;
  }
  const { baselineY, baseline } = centeredTextBaseline(ctx.measureText(fit.text), y + h / 2);
  ctx.textBaseline = baseline;
  if (fit.kind === 'shrink') {
    // Horizontal-only shrink around the label center; vertical metrics are untouched.
    ctx.translate(anchor.cx, baselineY);
    ctx.scale(fit.scaleX, 1);
    ctx.fillText(fit.text, 0, 0);
  } else {
    ctx.fillText(fit.text, anchor.cx, baselineY);
  }
  ctx.restore();
}

/** Canvas 2D dependency curves in device pixels (Y scaled from layout CSS space). */
function paintDependencyLinksDevice(
  ctx: CanvasRenderingContext2D,
  links: readonly DependencyLink[],
  view: SwimlaneViewWindow,
  widthDevice: number,
  dpr: number,
): void {
  if (links.length === 0) return;
  ctx.lineWidth = dependencyStrokeWidth(dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const link of links) {
    if (!linkIntersectsTimeView(link, view)) continue;
    const { x0, y0, x1, y1 } = linkToScreen(link, view, widthDevice);
    const y0d = y0 * dpr;
    const y1d = y1 * dpr;
    const pull = cubicControlPull(x0, x1);
    const g = ctx.createLinearGradient(x0, y0d, x1, y1d);
    g.addColorStop(0, link.fromColor);
    g.addColorStop(1, link.toColor);
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.moveTo(x0, y0d);
    ctx.bezierCurveTo(x0 + pull, y0d, x1 - pull, y1d, x1, y1d);
    ctx.stroke();
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Paint folder summary bars (rest-collapsed α=1 and tween ghosts). */
function paintCollapseSummaries(
  ctx: CanvasRenderingContext2D,
  items: readonly LaidOutEvent[],
  collapse: CollapseTransform,
  view: SwimlaneViewWindow,
  width: number,
  height: number,
  dpr: number,
  selectedId: string | null,
  hoveredId: string | null,
  theme?: LaneColorTheme | null,
): void {
  if (items.length === 0) return;
  const span = Math.max(1, view.endTime - view.startTime);
  for (const item of items) {
    const ev = item.event;
    const alpha = (item.alpha ?? 1) * collapseAlpha(item.y, collapse);
    if (alpha <= 0) continue;
    if (ev.startTime + ev.duration < view.startTime || ev.startTime > view.endTime) continue;
    const x = ((ev.startTime - view.startTime) / span) * width;
    const w = Math.max(2, (ev.duration / span) * width);
    const metrics = eventBlockMetrics(collapseShiftY(item.y, collapse), view.scrollY);
    const y = metrics.y * dpr;
    const h = metrics.h * dpr;
    if (y + h < 0 || y > height) continue;
    const fr = eventPaintRect(x, y, w, h, dpr);
    const eventState = eventStateOf(item.id, selectedId, hoveredId);
    const fill = eventFill(item.color, eventState);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    roundRectPath(ctx, fr.x, fr.y, fr.w, fr.h, fr.r);
    ctx.fill();
    drawEventLabel(
      ctx,
      taskCountLabel(ev.taskCount ?? 0),
      fr.x,
      fr.y,
      fr.w,
      fr.h,
      width,
      alpha,
      summaryLabelColor(theme),
      dpr,
    );
    ctx.globalAlpha = 1;
  }
}

/**
 * Canvas2D overlay: labels and hover/selection state fills.
 * Used on top of WebGL interval fills (hybrid path).
 */
export class SwimlaneOverlayPainter {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private layout: SwimlaneLayout = EMPTY_LAYOUT;
  private view: SwimlaneViewWindow = { startTime: 0, endTime: 1, scrollY: 0 };
  private collapse: CollapseTransform = IDLE_COLLAPSE;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private hoveredLaneId: string | null = null;
  private occupancyHover: OccupancyBarHover | null = null;
  private neighborIds = new Set<string>();
  private multiIds = new Set<string>();
  /** Last `setMultiSelection` array; same identity skips the membership walk. */
  private multiIdsList: string[] | null = null;
  private searchQuery = '';
  /** When false, skip selection gray-muting (tests / overlays that opt out). */
  private selectionMuted = true;
  /** When false, the WebGL backend owns event labels (ClearType); overlay skips them. */
  private drawEventLabels = true;
  private width = 0;
  private height = 0;
  private dpr = 1;
  /** Full collapse state — ghost summaryEvents painted during the tween. */
  private collapseState: CollapseAnimState | null = null;
  private collapsedIds: readonly string[] = [];
  private summaryCache = new Map<string, SwimEvent[]>();
  private paintSummaries: readonly LaidOutEvent[] = [];
  private hasCounterLanes = false;
  private hasOccupancyBars = false;
  /** True after a ClearType overlay painted nothing — skip further empty `clearRect`. */
  private overlayBlank = false;
  private chrome: ChromeTheme = CHROME_DARK;
  private laneTheme: LaneColorTheme | null = null;

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  setLaneTheme(theme: LaneColorTheme | null | undefined): void {
    const next = theme === 'light' || theme === 'dark' ? theme : null;
    if (this.laneTheme === next) return;
    this.laneTheme = next;
    this.summaryCache.clear();
    this.refreshCollapse();
  }

  setChrome(chrome: ChromeTheme): void {
    this.chrome = chrome;
  }

  resize(devicePixelWidth: number, devicePixelHeight: number, dpr: number): void {
    this.width = Math.max(1, Math.floor(devicePixelWidth));
    this.height = Math.max(1, Math.floor(devicePixelHeight));
    this.dpr = dpr > 0 ? dpr : 1;
    if (this.canvas && this.ctx) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    this.overlayBlank = false;
  }

  setLayout(layout: SwimlaneLayout): void {
    if (layout === this.layout) return;
    this.layout = layout;
    this.hasCounterLanes = layout.lanes.some((l) => l.counter);
    this.hasOccupancyBars = layout.lanes.some((l) => (l.thread.occupancyBars?.length ?? 0) > 0);
    this.summaryCache.clear();
    this.overlayBlank = false;
    this.refreshCollapse();
  }

  setCollapsedIds(ids: readonly string[]): void {
    if (ids === this.collapsedIds || (ids.length === this.collapsedIds.length && ids.every((id, i) => id === this.collapsedIds[i]))) {
      return;
    }
    this.collapsedIds = ids;
    this.refreshCollapse();
  }

  /** Per-frame collapse/expand transform (see layout.collapseFoldsFromLayout). */
  setCollapseAnim(state: CollapseAnimState | null): void {
    if (sameCollapseAnim(this.collapseState, state)) return;
    this.collapseState = state;
    this.refreshCollapse();
  }

  private refreshCollapse(): void {
    this.collapse = collapseFoldsFromLayout(this.layout, this.collapsedIds, this.collapseState);
    this.paintSummaries = collectCollapseSummaries(
      this.layout,
      this.collapsedIds,
      this.collapseState,
      this.summaryCache,
      this.collapse,
      this.laneTheme,
    );
  }

  setView(view: SwimlaneViewWindow): void {
    this.view = { ...view };
  }

  setSelection(selectedId: string | null, hoveredId: string | null): void {
    this.hoveredId = hoveredId;
    this.selectedId = selectedId;
  }

  /** Same leaf-lane id the WebGL background pass uses for AC-07 row tint. */
  setHoveredLane(laneId: string | null): void {
    this.hoveredLaneId = laneId;
  }

  /** Hovered occupancy bar on a Core lane; null clears the lift. */
  setOccupancyBarHover(hover: OccupancyBarHover | null): void {
    this.occupancyHover = hover;
  }

  /** Renderer already walked the graph; overlay only mutes from these ids. */
  setNeighborIds(ids: Set<string>): void {
    this.neighborIds = ids;
  }

  setSelectionMuted(enabled: boolean): void {
    this.selectionMuted = enabled;
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query.trim().toLowerCase();
  }

  /** WebGL ClearType path draws its own event labels; overlay must not double-draw. */
  setDrawEventLabels(enabled: boolean): void {
    this.drawEventLabels = enabled;
  }

  setMultiSelection(ids: string[]): void {
    if (ids === this.multiIdsList) return;
    this.multiIdsList = ids;
    if (ids.length === this.multiIds.size && ids.every((id) => this.multiIds.has(id))) return;
    this.multiIds = new Set(ids);
  }

  /** Hover/selected/multi fill + contrast label for one leaf (ClearType overlay lift). */
  private paintOverlayLeaf(ctx: CanvasRenderingContext2D, item: LaidOutEvent): void {
    const ev = item.event;
    if (ev.startTime + ev.duration < this.view.startTime || ev.startTime > this.view.endTime) {
      return;
    }
    const span = Math.max(1, this.view.endTime - this.view.startTime);
    const dpr = this.dpr;
    const laneY = collapseShiftY(item.y, this.collapse);
    const laneAlpha = collapseAlpha(item.y, this.collapse);
    if (laneAlpha <= 0) return;
    const x = ((ev.startTime - this.view.startTime) / span) * this.width;
    const w = Math.max(2, (ev.duration / span) * this.width);
    const metrics = eventBlockMetrics(laneY, this.view.scrollY);
    const y = metrics.y * dpr;
    const h = metrics.h * dpr;
    if (y + h < 0 || y > this.height) return;
    const r = eventPaintRect(x, y, w, h, dpr);
    const q = this.searchQuery;
    const hasSearch = q.length > 0;
    const hasSelection = this.selectionMuted && this.selectedId != null;
    const hasMulti = this.multiIds.size > 0;
    const matches = !hasSearch || ev.name.toLowerCase().includes(q);
    const keepBright = isKeepBright(item.id, this.neighborIds, this.hoveredId, this.multiIds);
    const { alpha: emphAlpha, muted } = eventEmphasis(
      matches,
      keepBright,
      hasSearch,
      hasSelection || hasMulti,
    );
    const alpha = emphAlpha * laneAlpha;
    const state = eventStateOf(item.id, this.selectedId, this.hoveredId, this.multiIds);
    const fill = eventFill(item.color, state);
    if (state !== 'normal') {
      const laneId = this.layout.lanes[item.laneIndex]?.thread.id;
      ctx.globalAlpha = laneAlpha;
      ctx.fillStyle =
        laneId != null && laneId === this.hoveredLaneId
          ? this.chrome.laneHover
          : this.chrome.laneFill;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, r.r);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, r.r);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (matches && (this.drawEventLabels || state !== 'normal')) {
      drawEventLabel(
        ctx,
        ev.name,
        r.x,
        r.y,
        r.w,
        r.h,
        this.width,
        alpha,
        muted ? selectionMutedLabel(this.laneTheme) : labelColorOn(fill),
        dpr,
      );
    }
  }

  private paintOverlaySummary(ctx: CanvasRenderingContext2D, item: LaidOutEvent): void {
    const ev = item.event;
    if (ev.startTime + ev.duration < this.view.startTime || ev.startTime > this.view.endTime) {
      return;
    }
    const span = Math.max(1, this.view.endTime - this.view.startTime);
    const dpr = this.dpr;
    const laneY = collapseShiftY(item.y, this.collapse);
    const laneAlpha = collapseAlpha(item.y, this.collapse);
    if (laneAlpha <= 0) return;
    const x = ((ev.startTime - this.view.startTime) / span) * this.width;
    const w = Math.max(2, (ev.duration / span) * this.width);
    const metrics = eventBlockMetrics(laneY, this.view.scrollY);
    const y = metrics.y * dpr;
    const h = metrics.h * dpr;
    if (y + h < 0 || y > this.height) return;
    const r = eventPaintRect(x, y, w, h, dpr);
    const state = eventStateOf(item.id, this.selectedId, this.hoveredId);
    const fill = eventFill(item.color, state);
    if (state !== 'normal') {
      const laneId = this.layout.lanes[item.laneIndex]?.thread.id;
      ctx.globalAlpha = 1;
      ctx.fillStyle =
        laneId != null && laneId === this.hoveredLaneId
          ? this.chrome.laneHover
          : this.chrome.laneFill;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, r.r);
      ctx.fill();
      ctx.fillStyle = fill;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, r.r);
      ctx.fill();
    }
    drawEventLabel(
      ctx,
      taskCountLabel(ev.taskCount ?? 0),
      r.x,
      r.y,
      r.w,
      r.h,
      this.width,
      1,
      summaryLabelColor(this.laneTheme),
      dpr,
    );
  }

  /** ClearType path: hover + focused selection only (lookup). Multi lifts are WebGL. */
  private paintLiftedLeaves(ctx: CanvasRenderingContext2D): void {
    const seen = new Set<string>();
    const paint = (id: string | null) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      const item = this.layout.eventsById.get(id) ?? this.layout.summaryById?.get(id);
      if (!item || item.summary) return;
      this.paintOverlayLeaf(ctx, item);
    };
    paint(this.selectedId);
    paint(this.hoveredId);
  }

  private overlayNeedsPaint(): boolean {
    if (this.drawEventLabels) return true;
    if (this.selectedId != null || this.hoveredId != null) return true;
    if (this.paintSummaries.length > 0) return true;
    return this.hasCounterLanes || this.hasOccupancyBars;
  }

  render(): void {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    if (!this.overlayNeedsPaint()) {
      if (this.overlayBlank) return;
      ctx.clearRect(0, 0, this.width, this.height);
      this.overlayBlank = true;
      return;
    }
    this.overlayBlank = false;
    ctx.clearRect(0, 0, this.width, this.height);

    const dpr = this.dpr;
    // CounterTracks always paint on the overlay (WebGL path has no interval mesh for them).
    paintCounterLanes(
      ctx,
      this.layout.lanes,
      this.view,
      this.width,
      this.height,
      dpr,
      this.collapse,
      this.collapsedIds,
      this.laneTheme,
    );
    paintOccupancyBars(
      ctx,
      this.layout.lanes,
      this.view,
      this.width,
      this.height,
      dpr,
      this.collapse,
      this.collapsedIds,
      this.laneTheme,
      this.occupancyHover,
    );
    if (!this.drawEventLabels) {
      this.paintLiftedLeaves(ctx);
      paintCollapseSummaries(
        ctx,
        this.paintSummaries,
        this.collapse,
        this.view,
        this.width,
        this.height,
        dpr,
        this.selectedId,
        this.hoveredId,
        this.laneTheme,
      );
      return;
    }

    const span = Math.max(1, this.view.endTime - this.view.startTime);
    const canFit = eventLabelsCanFit(this.layout.maxLeafDuration, span, this.width);
    // Fit-zoom: skip leaf lanes (bisect degenerates to the whole list). Folder summaries
    // stay in this walk; lifted leaves are painted by id so hover/selection fill is not lost.
    if (!canFit) this.paintLiftedLeaves(ctx);

    const viewHCss = this.height / Math.max(dpr, Number.EPSILON);
    const overlayLanes = this.layout.lanes;
    const [laneLo, laneHi] = visibleIndexRange(
      overlayLanes.length,
      (i) => collapseShiftY(overlayLanes[i]!.y, this.collapse),
      (i) => overlayLanes[i]!.rowCount * LANE_HEIGHT,
      this.view.scrollY,
      viewHCss,
      !collapseTweenOverlapsBands(this.collapse),
    );
    for (let i = laneLo; i < laneHi; i++) {
      const lane = overlayLanes[i]!;
      if (!canFit && !lane.folder) continue;
      if (collapseAlpha(lane.y, this.collapse) <= 0) continue;
      const laneEvts = this.layout.eventsByLane[i] ?? [];
      const [lo, hi] = laneEventRange(
        lane,
        laneEvts,
        this.view.startTime,
        this.view.endTime,
        this.layout.maxLeafDuration,
      );
      for (let j = lo; j < hi; j++) {
        const item = laneEvts[j]!;
        if (item.summary) {
          this.paintOverlaySummary(ctx, item);
          continue;
        }
        this.paintOverlayLeaf(ctx, item);
      }
    }

    // Folder summary ghosts / rest-collapsed bars (PR-RENDER-028 / PR-RENDER-052).
    paintCollapseSummaries(
      ctx,
      this.paintSummaries,
      this.collapse,
      this.view,
      this.width,
      this.height,
      dpr,
      this.selectedId,
      this.hoveredId,
      this.laneTheme,
    );

    // Cursor is a DOM overlay under Card strips (SwimlaneView); not painted here.
  }

  dispose(): void {
    this.canvas = null;
    this.ctx = null;
    this.layout = EMPTY_LAYOUT;
    this.collapse = IDLE_COLLAPSE;
    this.collapseState = null;
    this.collapsedIds = [];
    this.summaryCache.clear();
    this.paintSummaries = [];
    this.neighborIds = new Set();
    this.multiIds = new Set();
    this.multiIdsList = null;
  }
}

/** Canvas 2D SwimlaneRenderer (COMPONENTS). Fallback when WebGL2 is unavailable. */
export class CanvasSwimlaneRenderer implements SwimlaneRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  /** Expanded layout the collapse tween interpolates from; paint uses this + `collapse`. */
  private baseLayout: SwimlaneLayout = EMPTY_LAYOUT;
  private layout: SwimlaneLayout = EMPTY_LAYOUT;
  /** Shifted layout for hit-test / magnetize / eventScreenRect (matches paint). */
  private hitLayout: SwimlaneLayout = EMPTY_LAYOUT;
  private view: SwimlaneViewWindow = { startTime: 0, endTime: 1, scrollY: 0 };
  private collapse: CollapseTransform = IDLE_COLLAPSE;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private hoveredLaneId: string | null = null;
  private occupancyHover: OccupancyBarHover | null = null;
  private neighborIds = new Set<string>();
  private multiIds = new Set<string>();
  /** Last `setMultiSelection` array; same identity skips the membership walk. */
  private multiIdsList: string[] | null = null;
  private depLinks: DependencyLink[] = [];
  private depMode: DependencyMode = 'all';
  private depDepth = DEFAULT_DEPENDENCY_DEPTH;
  private paintDependencies = true;
  private searchQuery = '';
  private width = 0;
  private height = 0;
  private dpr = 1;
  private collapseState: CollapseAnimState | null = null;
  private collapsedIds: readonly string[] = [];
  private summaryCache = new Map<string, SwimEvent[]>();
  private paintSummaries: readonly LaidOutEvent[] = [];
  /** Skip per-link Canvas strokes while lane-scroll is easing (fills and labels still paint). */
  private liveScroll = false;
  /** Per-lane density cap from setModel. Render only log-lerps it (PR-RENDER-064). */
  private laneDensityCaps: (TickDensityCap | null)[] = [];
  private chrome: ChromeTheme = CHROME_DARK;
  private laneTheme: LaneColorTheme | null = null;
  private lastModel: SwimlaneModel | null = null;

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  setLaneTheme(theme: LaneColorTheme | null | undefined): void {
    const next = theme === 'light' || theme === 'dark' ? theme : null;
    if (this.laneTheme === next) return;
    this.laneTheme = next;
    if (this.lastModel) this.setModel(this.lastModel);
  }

  setChrome(chrome: ChromeTheme): void {
    this.chrome = chrome;
  }

  resize(devicePixelWidth: number, devicePixelHeight: number, dpr: number): void {
    this.width = Math.max(1, Math.floor(devicePixelWidth));
    this.height = Math.max(1, Math.floor(devicePixelHeight));
    this.dpr = dpr > 0 ? dpr : 1;
    if (this.canvas) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      if (this.ctx) {
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
  }

  setModel(model: SwimlaneModel): void {
    this.lastModel = model;
    this.baseLayout = rebuildLayout(model, this.laneTheme);
    this.layout = this.baseLayout;
    this.collapsedIds = [];
    this.summaryCache.clear();
    this.collapseState = null;
    this.collapse = IDLE_COLLAPSE;
    this.hitLayout = this.baseLayout;
    this.paintSummaries = [];
    this.rebuildTickDensityCaps();
    this.refreshDepCache();
  }

  /** Occupied-column median and median gap. Fixed until the next setModel. */
  private rebuildTickDensityCaps(): void {
    this.laneDensityCaps = this.baseLayout.lanes.map((_, i) => {
      const laneEvts = this.baseLayout.eventsByLane[i] ?? [];
      const times: number[] = [];
      let tickMin = Infinity;
      let tickMax = -Infinity;
      for (const item of laneEvts) {
        if (item.summary || item.event.duration !== 0) continue;
        const t = item.event.startTime;
        times.push(t);
        if (t < tickMin) tickMin = t;
        if (t > tickMax) tickMax = t;
      }
      if (times.length === 0 || !Number.isFinite(tickMin) || !Number.isFinite(tickMax)) return null;
      return buildTickDensityCap(times, tickMin, tickMax);
    });
  }

  setCollapsedIds(ids: readonly string[]): void {
    if (ids === this.collapsedIds || (ids.length === this.collapsedIds.length && ids.every((id, i) => id === this.collapsedIds[i]))) {
      return;
    }
    this.collapsedIds = ids;
    this.refreshCollapse();
  }

  /** Per-frame collapse/expand transform applied inline in `render` (no layout rebuild). */
  setCollapseAnim(state: CollapseAnimState | null): void {
    if (sameCollapseAnim(this.collapseState, state)) return;
    this.collapseState = state;
    this.refreshCollapse();
  }

  private refreshCollapse(): void {
    const next = collapsePaintState(
      this.baseLayout,
      this.collapsedIds,
      this.collapseState,
      this.summaryCache,
      this.laneTheme,
    );
    this.collapse = next.collapse;
    this.hitLayout = next.hitLayout;
    this.paintSummaries = next.hitLayout.summaryExtras ?? [];
  }

  setView(view: SwimlaneViewWindow): void {
    this.view = { ...view };
  }

  /** In-flight lane scroll: skip per-link Canvas strokes (fills and labels still paint). */
  setLiveScroll(on: boolean): void {
    this.liveScroll = on;
  }

  setSelection(selectedId: string | null, hoveredId: string | null): void {
    this.hoveredId = hoveredId;
    if (selectedId === this.selectedId) return;
    this.selectedId = selectedId;
    this.refreshDepCache();
  }

  /** Leaf lane under the pointer — tints that row's background only (AC-07). */
  setHoveredLane(laneId: string | null): void {
    this.hoveredLaneId = laneId;
  }

  /** Hovered occupancy bar on a Core lane; null clears the lift. */
  setOccupancyBarHover(hover: OccupancyBarHover | null): void {
    this.occupancyHover = hover;
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query.trim().toLowerCase();
  }

  setDependencyMode(mode: DependencyMode): void {
    if (mode === this.depMode) return;
    this.depMode = mode;
    this.refreshDepCache();
  }

  setDependencyDepth(depth: number): void {
    const d = normalizeDependencyDepth(depth);
    if (d === this.depDepth) return;
    this.depDepth = d;
    this.refreshDepCache();
  }

  /** When false, skip dependency curves (pinned-strip pass). Selection muting still applies. */
  setPaintDependencies(enabled: boolean): void {
    if (enabled === this.paintDependencies) return;
    this.paintDependencies = enabled;
    this.refreshDepCache();
  }

  setMultiSelection(ids: string[]): void {
    if (ids === this.multiIdsList) return;
    this.multiIdsList = ids;
    if (ids.length === this.multiIds.size && ids.every((id) => this.multiIds.has(id))) return;
    this.multiIds = new Set(ids);
  }


  contentHeight(): number {
    return Math.max(0, contentHeightFromLayout(this.baseLayout) - collapseClosedHeight(this.collapse));
  }

  getLayout(): SwimlaneLayout {
    return this.hitLayout;
  }

  /** Expanded base layout for overlay paint (collapse applied via setCollapseAnim). */
  getBaseLayout(): SwimlaneLayout {
    return this.baseLayout;
  }

  getNeighborIds(): Set<string> {
    return this.neighborIds;
  }

  /** Cached curve geometry; empty when `setPaintDependencies(false)` (pinned-strip pass). */
  getDepLinks(): readonly DependencyLink[] {
    return this.depLinks;
  }

  eventScreenRect(eventId: string): { x: number; y: number; w: number; h: number } | null {
    const item = findLaidOutEvent(this.hitLayout, eventId);
    if (!item) return null;
    return eventScreenRect(item, this.view, this.width, this.dpr, this.collapse);
  }

  hitTest(x: number, y: number): string | null {
    return hitTestLayout(this.hitLayout, this.view, this.width, x, y, this.dpr);
  }

  findEvent(id: string): SwimEvent | null {
    return findEvent(this.hitLayout, id);
  }

  private refreshDepCache(): void {
    // Neighbor ids drive selection muting on every surface (including the pinned strip).
    // Curves stay body-only: drop link geometry when paintDependencies is false.
    const graph = dependencyGraph(this.layout, this.selectedId, this.depMode, this.depDepth);
    this.neighborIds = graph.ids;
    this.depLinks = this.paintDependencies ? graph.links : [];
  }

  render(): void {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = this.chrome.laneFill;
    ctx.fillRect(0, 0, this.width, this.height);

    const dpr = this.dpr;
    const viewHCss = this.height / Math.max(dpr, Number.EPSILON);
    const scrollY = this.view.scrollY;
    const headers = this.layout.headers;
    const lanes = this.layout.lanes;
    const [headerLo, headerHi] = visibleIndexRange(
      headers.length,
      (i) => collapseShiftY(headers[i]!.y, this.collapse),
      () => LANE_GROUP_HEADER_HEIGHT,
      scrollY,
      viewHCss,
    );
    const tweenOverlap = collapseTweenOverlapsBands(this.collapse);
    const [laneLo, laneHi] = visibleIndexRange(
      lanes.length,
      (i) => collapseShiftY(lanes[i]!.y, this.collapse),
      (i) => laneChromeHeight(lanes[i]!, this.collapsedIds, this.collapse),
      scrollY,
      viewHCss,
      !tweenOverlap,
    );

    for (let i = headerLo; i < headerHi; i++) {
      const header = headers[i]!;
      const headerTop = (collapseShiftY(header.y, this.collapse) - scrollY) * dpr;
      const headerH = LANE_GROUP_HEADER_HEIGHT * dpr;
      if (headerTop + headerH > 0 && headerTop < this.height) {
        ctx.fillStyle = this.chrome.cardHeaderFill;
        ctx.fillRect(0, headerTop, this.width, headerH);
        ctx.strokeStyle = this.chrome.divider;
        ctx.beginPath();
        ctx.moveTo(0, headerTop + 0.5);
        ctx.lineTo(this.width, headerTop + 0.5);
        ctx.moveTo(0, headerTop + headerH - 0.5);
        ctx.lineTo(this.width, headerTop + headerH - 0.5);
        ctx.stroke();
      }
    }

    for (let i = laneLo; i < laneHi; i++) {
      const lane = lanes[i]!;
      const laneAlpha = collapseAlpha(lane.y, this.collapse);
      if (laneAlpha <= 0) continue;
      const y = (collapseShiftY(lane.y, this.collapse) - scrollY) * dpr;
      const laneH = laneChromeHeight(lane, this.collapsedIds, this.collapse) * dpr;
      if (y + laneH < 0 || y > this.height) continue;
      ctx.globalAlpha = laneAlpha;
      ctx.fillStyle =
        lane.thread.id === this.hoveredLaneId ? this.chrome.laneHover : this.chrome.laneFill;
      ctx.fillRect(0, y, this.width, laneH);
      ctx.strokeStyle = this.chrome.divider;
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(this.width, y + 0.5);
      ctx.moveTo(0, y + laneH - 0.5);
      ctx.lineTo(this.width, y + laneH - 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    paintCounterLanes(
      ctx,
      this.layout.lanes,
      this.view,
      this.width,
      this.height,
      dpr,
      this.collapse,
      this.collapsedIds,
      this.laneTheme,
    );
    paintOccupancyBars(
      ctx,
      this.layout.lanes,
      this.view,
      this.width,
      this.height,
      dpr,
      this.collapse,
      this.collapsedIds,
      this.laneTheme,
      this.occupancyHover,
    );

    const span = Math.max(1, this.view.endTime - this.view.startTime);
    const labelsFit = eventLabelsCanFit(this.layout.maxLeafDuration, span, this.width);
    const q = this.searchQuery;
    const hasSearch = q.length > 0;
    const hasSelection = this.selectedId != null;
    // Marquee selection dims the rest with the same factor as a single click.
    const hasMulti = this.multiIds.size > 0;
    const bright = this.neighborIds;
    const visible: {
      item: LaidOutEvent;
      x: number;
      y: number;
      w: number;
      h: number;
      matches: boolean;
      alpha: number;
      muted: boolean;
      /** Carried from the fill pass so the label can pick its contrast off what was painted. */
      fill: string;
    }[] = [];

    const widthCss = this.width / Math.max(dpr, Number.EPSILON);

    for (let i = laneLo; i < laneHi; i++) {
      const lane = lanes[i]!;
      if (lane.counter) continue;
      if (collapseAlpha(lane.y, this.collapse) <= 0) continue;
      // Skip the time-window scan for lanes that cannot paint in this viewport.
      if (
        bandMissesViewport(
          collapseShiftY(lane.y, this.collapse),
          laneChromeHeight(lane, this.collapsedIds, this.collapse),
          this.view.scrollY,
          this.height / Math.max(dpr, Number.EPSILON),
        )
      ) {
        continue;
      }
      const laneEvts = this.layout.eventsByLane[i] ?? [];
      const [lo, hi] = laneEventRange(
        lane,
        laneEvts,
        this.view.startTime,
        this.view.endTime,
        this.layout.maxLeafDuration,
      );

      // Per sub-row: full-height CSS-column density marks for duration-0 ticks (PR-RENDER-066).
      // Search and selection keep ticks discrete so dim / mute stay per event.
      const densityRowIds = new Set<number>();
      if (!hasSearch && !hasSelection && !hasMulti) {
        // Zoom-adaptive saturation from the setModel cap (not a per-paint gap sort).
        const cap = this.laneDensityCaps[i];
        const densCap = cap != null ? sampleTickDensityCap(cap, span / widthCss) : 1;
        const ticksByRow = new Map<number, { hits: number[]; misses: number[] }>();
        for (let j = lo; j < hi; j++) {
          const item = laneEvts[j]!;
          if (item.summary || item.event.duration !== 0) continue;
          let entry = ticksByRow.get(item.rowIndex);
          if (!entry) {
            entry = { hits: [], misses: [] };
            ticksByRow.set(item.rowIndex, entry);
          }
          (isIcacheMissEvent(item.event.name) ? entry.misses : entry.hits).push(
            item.event.startTime,
          );
        }
        for (const [rowIndex, { hits, misses }] of ticksByRow) {
          const sample = laneEvts.find((e) => !e.summary && e.rowIndex === rowIndex)!;
          const metrics = eventBlockMetrics(
            collapseShiftY(sample.y, this.collapse),
            this.view.scrollY,
          );
          const bandY = metrics.y * dpr;
          const bandH = metrics.h * dpr;
          if (bandY + bandH < 0 || bandY > this.height) continue;
          densityRowIds.add(rowIndex);
          const laneA = collapseAlpha(sample.y, this.collapse);
          const paintClass = (times: number[], color: string): void => {
            if (times.length === 0) return;
            const marks = assignTickDensityDims(
              binTicksByCssColumn(times, this.view.startTime, this.view.endTime, widthCss),
              densCap,
            );
            ctx.fillStyle = eventFill(color, 'normal');
            // Full CSS column, no event-gap inset: a 1px column would shift or dash.
            for (const m of marks) {
              const x = ((m.t0 - this.view.startTime) / span) * this.width;
              const w = Math.max(1, ((m.t1 - m.t0) / span) * this.width);
              const fr = { ...snapEventRect(x, bandY, w, bandH), r: 0 };
              ctx.globalAlpha = m.dim * laneA;
              roundRectPath(ctx, fr.x, fr.y, fr.w, fr.h, fr.r);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
          };
          // Hits first, red misses after so misses stay visible over dense hit runs (#291).
          paintClass(hits, lane.color);
          paintClass(misses, ICACHE_MISS_COLOR);
        }
      }

      for (let j = lo; j < hi; j++) {
        const item = laneEvts[j]!;
        const ev = item.event;
        if (ev.startTime + ev.duration < this.view.startTime || ev.startTime > this.view.endTime) {
          continue;
        }
        // Density marks already painted this row's duration-0 ticks.
        if (!item.summary && ev.duration === 0 && densityRowIds.has(item.rowIndex)) continue;

        const x = ((ev.startTime - this.view.startTime) / span) * this.width;
        const w = Math.max(2, (ev.duration / span) * this.width);
        const metrics = eventBlockMetrics(collapseShiftY(item.y, this.collapse), this.view.scrollY);
        const y = metrics.y * dpr;
        const h = metrics.h * dpr;
        if (y + h < 0 || y > this.height) continue;
        const fr = eventPaintRect(x, y, w, h, dpr);

        // Summary bars: gray fill with a hover lift and a dimmed task-count label;
        // never dimmed by search/selection or selected/ringed. Click-to-expand is the host's job.
        if (item.summary) {
          const state = eventStateOf(item.id, this.selectedId, this.hoveredId);
          const fill = eventFill(item.color, state);
          ctx.globalAlpha = 1;
          ctx.fillStyle = fill;
          roundRectPath(ctx, fr.x, fr.y, fr.w, fr.h, fr.r);
          ctx.fill();
          ctx.globalAlpha = 1;
          drawEventLabel(
            ctx,
            taskCountLabel(ev.taskCount ?? 0),
            fr.x,
            fr.y,
            fr.w,
            fr.h,
            this.width,
            1,
            summaryLabelColor(this.laneTheme),
            dpr,
          );
          continue;
        }

        const matches = !hasSearch || ev.name.toLowerCase().includes(q);
        const keepBright = isKeepBright(item.id, bright, this.hoveredId, this.multiIds);
        const { alpha: emphAlpha, muted } = eventEmphasis(
          matches,
          keepBright,
          hasSearch,
          hasSelection || hasMulti,
        );
        const alpha = emphAlpha * collapseAlpha(item.y, this.collapse);
        const state = eventStateOf(item.id, this.selectedId, this.hoveredId, this.multiIds);
        const fill = muted ? selectionMutedFill(this.laneTheme) : eventFill(item.color, state);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fill;
        roundRectPath(ctx, fr.x, fr.y, fr.w, fr.h, fr.r);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (labelsFit) {
          visible.push({
            item,
            x: fr.x,
            y: fr.y,
            w: fr.w,
            h: fr.h,
            matches,
            alpha,
            muted,
            fill,
          });
        }
      }
    }

    paintCollapseSummaries(
      ctx,
      this.paintSummaries,
      this.collapse,
      this.view,
      this.width,
      this.height,
      dpr,
      this.selectedId,
      this.hoveredId,
      this.laneTheme,
    );

    for (const { item, x, y, w, h, matches, alpha, muted, fill } of visible) {
      if (matches) {
        drawEventLabel(
          ctx,
          item.event.name,
          x,
          y,
          w,
          h,
          this.width,
          alpha,
          muted ? selectionMutedLabel(this.laneTheme) : labelColorOn(fill),
          dpr,
        );
      }
    }

    // Dependency curves draw above event labels.
    if (this.paintDependencies && !this.liveScroll) {
      paintDependencyLinksDevice(
        ctx,
        depLinksForCollapsePaint(this.depLinks, this.collapse),
        this.view,
        this.width,
        this.dpr,
      );
    }

    // Cursor is a DOM overlay under Card strips (SwimlaneView); not painted here.
  }

  dispose(): void {
    this.canvas = null;
    this.ctx = null;
    this.baseLayout = EMPTY_LAYOUT;
    this.layout = EMPTY_LAYOUT;
    this.hitLayout = EMPTY_LAYOUT;
    this.collapse = IDLE_COLLAPSE;
    this.collapseState = null;
    this.collapsedIds = [];
    this.summaryCache.clear();
    this.paintSummaries = [];
    this.laneDensityCaps = [];
    this.neighborIds = new Set();
    this.multiIds = new Set();
    this.multiIdsList = null;
    this.depLinks = [];
  }
}

export {
  LANE_FILL,
  LANE_GROUP_HEADER_FILL,
  LANE_GROUP_HEADER_HEIGHT,
  LANE_HOVER_FILL,
  LANE_HEIGHT,
  LANE_PAD_Y,
  EVENT_MARGIN,
  eventRadius,
  eventBlockMetrics,
  eventLabelAnchor,
} from './layout';
