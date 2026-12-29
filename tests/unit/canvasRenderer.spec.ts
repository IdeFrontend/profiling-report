import { describe, expect, it, vi } from 'vitest';
import {
  assignEventRows,
  contentHeightFromLayout,
  contentHeightFromModel,
  encodeIntervalPair,
  EVENT_MARGIN,
  eventEmphasis,
  isKeepBright,
  bandMissesViewport,
  drawChunkQuadRange,
  drawChunkIndicesRange,
  eventLabelAnchor,
  eventLabelsCanFit,
  eventPaintRect,
  overlappingEncodedRange,
  overlappingLaneRange,
  laneAtContentY,
  laneEventRange,
  visibleIndexRange,
  eventRadius,
  eventsIntersectingRect,
  findExactEdgeMatches,
  hitTestLayout,
  nearestEventEdgeAtPoint,
  layoutHeaders,
  leafRowCount,
  rebuildLayout,
  collapseTransform,
  SELECTION_MUTED_FILL,
  SELECTION_MUTED_LABEL,
  snapEventRect,
  SUMMARY_EVENT_FILL,
  SUMMARY_LABEL_COLOR,
  summaryFolderId,
  COUNTER_LANE_HEIGHT,
  LANE_GROUP_HEADER_HEIGHT,
  LANE_HEIGHT,
  TICK_ALTERNATE_FACTOR,
  TICK_ALTERNATE_MAX_GAP,
  TICK_DENSITY_MIN_DIM,
  assignTickDensityDims,
  binTicksByCssColumn,
  buildTickDensityCap,
  sampleTickDensityCap,
  tickCountSimilarity,
  tickDensityDim,
} from '../../src/swimlane/layout';
import { colorForThread, eventFill, ICACHE_MISS_COLOR, isIcacheMissEvent } from '../../src/domain/laneColors';
import { CanvasSwimlaneRenderer, SwimlaneOverlayPainter } from '../../src/swimlane/CanvasSwimlaneRenderer';
import { dependencyGraph, dependencyStrokeWidth, depLinksForCollapsePaint } from '../../src/swimlane/dependencyLinks';
import {
  compositeLabelBackdrop,
  lanePlaneWantsSrcOver,
  WebGlSwimlaneRenderer,
} from '../../src/swimlane/WebGlSwimlaneRenderer';
import {
  maxRR,
  minRR,
  rrSwitchThreshold,
  rrToDevicePx,
  thinEventAlternateFactor,
} from '../../src/swimlane/shaders';
import type { SwimEvent, SwimlaneModel, SwimlaneRenderer } from '../../src/domain/types';
import { CHROME_DARK, CHROME_LIGHT, type ChromeTheme } from '../../src/ui/chromeTheme';

/** Brace-match a class method so a reorder cannot yield an empty slice that vacuously passes. */
function classMethodBody(src: string, name: string): string {
  const atPublic = src.indexOf(`\n  ${name}(`);
  const atPrivate = src.indexOf(`\n  private ${name}(`);
  const at =
    atPublic >= 0 && (atPrivate < 0 || atPublic < atPrivate)
      ? atPublic
      : atPrivate;
  if (at < 0) throw new Error(`method ${name} not found`);
  const brace = src.indexOf('{', at);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(brace, i + 1);
    }
  }
  throw new Error(`method ${name} unclosed`);
}

function tinyModel(): SwimlaneModel {
  return {
    minTime: 0,
    maxTime: 1000,
    processes: [
      {
        id: 'p-1',
        name: 'Process 1',
        threads: [
          {
            id: 't-1',
            name: 'AIV0/PIPE_V/status',
            events: [
              { id: 'e-long', name: 'PIPE_V_busy', startTime: 0, duration: 800 },
              { id: 'e-short', name: 'marker_1', startTime: 0, duration: 1 },
            ],
          },
        ],
      },
    ],
  };
}

function depModel(): SwimlaneModel {
  return {
    minTime: 0,
    maxTime: 100,
    processes: [
      {
        id: 'p-1',
        name: 'P',
        threads: [
          {
            id: 't-a',
            name: 'A',
            events: [
              {
                id: 'e-parent',
                name: 'parent',
                startTime: 0,
                duration: 40,
                dependencies: { predecessors: [], successors: [{ tid: 't-b', index: 0 }] },
              },
            ],
          },
          {
            id: 't-b',
            name: 'B',
            events: [
              {
                id: 'e-child',
                name: 'child',
                startTime: 50,
                duration: 10,
                dependencies: { predecessors: [{ tid: 't-a', index: 0 }], successors: [] },
              },
            ],
          },
        ],
      },
    ],
  };
}

function mock2dContext(): CanvasRenderingContext2D {
  const ctx: Record<string, unknown> = {
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
  for (const m of [
    'clearRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fill', 'save',
    'restore', 'arcTo', 'closePath', 'setTransform', 'bezierCurveTo', 'fillText',
  ]) {
    ctx[m] = () => {};
  }
  ctx.measureText = () => ({ width: 0 });
  ctx.createLinearGradient = () => ({ addColorStop: () => {} });
  return ctx as unknown as CanvasRenderingContext2D;
}

/**
 * jsdom has no 2D context, so stand one in that records the colour of every fill and of
 * every string drawn, and shrugs off the rest. Enough to prove which rows and blocks got
 * which colour, which is the whole question for lane hover and the event states.
 */
function recordingCanvas(): {
  canvas: HTMLCanvasElement;
  fills: string[];
  texts: Map<string, string>;
} {
  const fills: string[] = [];
  const texts = new Map<string, string>();
  let style = '';
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_t, p) {
      if (p === 'fillStyle') return style;
      // Rows and headers go through fillRect, event bodies through roundRect + fill.
      if (p === 'fillRect' || p === 'fill') return () => void fills.push(style);
      if (p === 'fillText') return (s: string) => void texts.set(s, style);
      if (p === 'measureText') return () => ({ width: 8 });
      return () => undefined;
    },
    set(_t, p, v) {
      if (p === 'fillStyle') style = String(v);
      return true;
    },
  });
  const canvas = document.createElement('canvas');
  canvas.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
  return { canvas, fills, texts };
}

/**
 * Horizontal coverage of one device-pixel column `col` by a span `[l, r]` (device px),
 * clipped to that column. Test-side mirror of the swimlane FS so the AA identity can be
 * checked without WebGL (jsdom cannot run GL). Keep in sync with `SWIMLANE_FS`; the shader
 * lines it mirrors are pinned in PR-RENDER-064 below.
 */
function columnCoverage(l: number, r: number, col: number): number {
  return Math.max(0, Math.min(r, col + 1) - Math.max(l, col));
}

describe('PR-RENDER: layout + CanvasSwimlaneRenderer', () => {
  it('PR-RENDER-051: ClearType label backdrop uses the same solid selection fill as the event', () => {
    const backdrop = compositeLabelBackdrop(
      [31 / 255, 31 / 255, 31 / 255],
      [44 / 255, 44 / 255, 44 / 255],
      1,
    );
    expect(backdrop[0]).toBeCloseTo(0.2941176471, 8);
    expect(backdrop[1]).toBeCloseTo(0.2941176471, 8);
    expect(backdrop[2]).toBeCloseTo(0.2941176471, 8);
  });

  it('PR-RENDER-064b: light lane plane forces source-over (additive would wash pastels)', () => {
    expect(lanePlaneWantsSrcOver('#ffffff')).toBe(true);
    expect(lanePlaneWantsSrcOver('#FFFFFF')).toBe(true);
    expect(lanePlaneWantsSrcOver('#f3f3f3')).toBe(true);
    expect(lanePlaneWantsSrcOver('#1f1f1f')).toBe(false);
    expect(lanePlaneWantsSrcOver('#363636')).toBe(false);
  });

  function mixedTickDurableSwimSrcOver(chrome: ChromeTheme): number[] {
    const renderer = new WebGlSwimlaneRenderer();
    let currentProgram: unknown = null;
    let srcOver = 0;
    const swimSrcOver: number[] = [];
    const swimProgram = 'swim-program';
    const solidProgram = 'solid-program';
    const loc = (name: string) => name;
    const noop = () => {};
    const fakeGl = {
      DEPTH_TEST: 2929,
      COLOR_BUFFER_BIT: 16384,
      BLEND: 3042,
      ONE: 1,
      ONE_MINUS_SRC_ALPHA: 771,
      TRIANGLES: 4,
      UNSIGNED_SHORT: 5123,
      ARRAY_BUFFER: 34962,
      ELEMENT_ARRAY_BUFFER: 34963,
      STATIC_DRAW: 35044,
      FLOAT: 5126,
      createVertexArray: () => ({}),
      createBuffer: () => ({}),
      bindVertexArray: noop,
      bindBuffer: noop,
      bufferData: noop,
      enableVertexAttribArray: noop,
      vertexAttribPointer: noop,
      deleteVertexArray: noop,
      deleteBuffer: noop,
      viewport: noop,
      disable: noop,
      enable: noop,
      clearColor: noop,
      clear: noop,
      blendFuncSeparate: noop,
      useProgram: (program: unknown) => {
        currentProgram = program;
      },
      uniform1f: (location: unknown, value: number) => {
        if (location === 'uSrcOver') srcOver = value;
      },
      uniform2f: noop,
      uniform3f: noop,
      uniform4f: noop,
      uniform1i: noop,
      drawElements: () => {
        if (currentProgram === swimProgram) swimSrcOver.push(srcOver);
      },
    } as unknown as WebGL2RenderingContext;
    const swimProg = {
      program: swimProgram,
      uSizePos: loc('uSizePos'),
      uResolution: loc('uResolution'),
      uColor: loc('uColor'),
      uYBounds: loc('uYBounds'),
      uRR: loc('uRR'),
      uExtendParameters: loc('uExtendParameters'),
      uSrcOver: loc('uSrcOver'),
      uTickBand: loc('uTickBand'),
      uTickAlphaMax: loc('uTickAlphaMax'),
      uTickWidthPx: loc('uTickWidthPx'),
    };
    const solidProg = {
      program: solidProgram,
      uSizePos: loc('uSizePos'),
      uColor: loc('uColor'),
    };
    const unit = { vao: {}, vbo: {}, ibo: {}, indexCount: 6, pairOffset: 0, pairCount: 1 };
    Object.assign(renderer, {
      gl: fakeGl,
      swimProg,
      solidProg,
      unitQuad: unit,
    });
    renderer.resize(400, 120, 1);
    renderer.setChrome(chrome);
    renderer.setModel({
      minTime: 0,
      maxTime: 300,
      processes: [
        {
          id: 'p-1',
          name: 'SCALAR',
          threads: [
            {
              id: 't-1',
              name: 'SCALAR_SLOT00',
              events: [
                { id: 'tick', name: 'TICK_START_EVENT', startTime: 0, duration: 0 },
                { id: 'durable', name: 'SCALAR_OP', startTime: 100, duration: 100 },
              ],
            },
          ],
        },
      ],
    });
    renderer.setView({ startTime: 0, endTime: 300, scrollY: 0 });
    renderer.render();
    return swimSrcOver;
  }

  it('PR-RENDER-072: light-plane mixed tick+durable row draws durables source-over (#496)', async () => {
    const swimSrcOver = mixedTickDurableSwimSrcOver(CHROME_LIGHT);

    // Both events share a sub-row: old code forced the durable mesh to alpha 0 (additive).
    expect(swimSrcOver.length).toBeGreaterThan(0);
    expect(swimSrcOver.every((v) => v === 1)).toBe(true);

    const shaderSrc = (await import('../../src/swimlane/shaders.ts?raw')).default as string;
    expect(shaderSrc).toMatch(
      /float durableSrcOver = \(uSrcOver > 0\.5 && vTick < 0\.5\) \? 1\.0 : 0\.0;/,
    );
    expect(shaderSrc).toMatch(
      /float rgbK = durableSrcOver > 0\.5 \? cov : cov \* mix\(1\.0, tickK, vTick\);/,
    );
    expect(shaderSrc).toMatch(
      /float alpha = durableSrcOver > 0\.5 \? uColor\.a \* cov : uColor\.a \* tickK \* cov;/,
    );
  });

  it('PR-RENDER-072: dark-plane mixed tick+durable row keeps durables additive (#496)', () => {
    const swimSrcOver = mixedTickDurableSwimSrcOver(CHROME_DARK);
    expect(swimSrcOver.length).toBeGreaterThan(0);
    expect(swimSrcOver.every((v) => v === 0)).toBe(true);
  });
  it('PR-RENDER-001: hitTest returns event under point', () => {
    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });

    const short = renderer.eventScreenRect('e-short');
    expect(short).toBeTruthy();
    const id = renderer.hitTest(short!.x + 1, short!.y + short!.h / 2);
    expect(id).toBe('e-short');
  });

  it('PR-RENDER-002: overlapping events split into sub-rows; hitTest per sub-row', () => {
    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });

    // e-long (0..800) and e-short (0..1) overlap → separate sub-rows, separate Y.
    const long = renderer.eventScreenRect('e-long')!;
    const short = renderer.eventScreenRect('e-short')!;
    expect(short.y).not.toBe(long.y);
    expect(renderer.hitTest(long.x + 1, long.y + long.h / 2)).toBe('e-long');
    expect(renderer.hitTest(short.x + 1, short.y + short.h / 2)).toBe('e-short');
  });

  it('PR-RENDER-003: render accepts cursor and rounded event path without throw', () => {
    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    expect(() => renderer.render()).not.toThrow();
  });

  it('PR-RENDER-004: first lane is offset below group header', () => {
    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });

    const rect = renderer.eventScreenRect('e-long');
    expect(rect).toBeTruthy();
    expect(rect!.y).toBeGreaterThanOrEqual(LANE_GROUP_HEADER_HEIGHT);
    expect(rect!.y).toBeLessThan(LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT);
  });

  it('PR-RENDER-005: shared hitTestLayout matches canvas', () => {
    const layout = rebuildLayout(tinyModel());
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    // e-long in sub-row 0, e-short in sub-row 1 (both start at 0, long first).
    const id0 = hitTestLayout(layout, view, 400, 1, LANE_GROUP_HEADER_HEIGHT + 11);
    expect(id0).toBe('e-long');
    const id1 = hitTestLayout(layout, view, 400, 1, LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT + 11);
    expect(id1).toBe('e-short');
  });

  it('PR-RENDER-017: eventRadius is CSS-px policy × dpr (device-px radius)', () => {
    // CSS-px raw width decides the corner radius, then it scales by dpr (rounded).
    expect(eventRadius(2, 1)).toBe(1); // narrow
    expect(eventRadius(3.9, 1)).toBe(1);
    expect(eventRadius(4, 1)).toBe(2); // wide
    expect(eventRadius(40, 1)).toBe(2);
    expect(eventRadius(2, 2)).toBe(2); // 1 CSS px × 2 dpr
    expect(eventRadius(40, 2)).toBe(4); // 2 CSS px × 2 dpr
    expect(EVENT_MARGIN).toBe(0.5);
  });

  it('PR-RENDER-017b: uRR threshold is exact × dpr; only radii round (fractional dpr)', () => {
    // Mirrors the WebGL render() upload: uRR = (rrToDevicePx(minRR,dpr), rrToDevicePx(maxRR,dpr),
    // rrSwitchThreshold * dpr). Painted radii round to integer device px; the `rawW < uRR.z`
    // threshold stays exact so the < 4 CSS px cutoff tracks the true CSS boundary at any dpr.
    // At dpr 1.6 the rounded threshold (6) would drift off the exact 6.4, so `z` must be exact.
    expect(rrSwitchThreshold * 1.6).toBeCloseTo(6.4, 10);
    expect(rrToDevicePx(rrSwitchThreshold, 1.6)).toBe(6); // demonstrates rounding would differ
    for (const dpr of [1.25, 1.5, 1.6]) {
      expect(rrToDevicePx(minRR, dpr)).toBe((minRR * dpr + 0.5) | 0);
      expect(rrToDevicePx(maxRR, dpr)).toBe((maxRR * dpr + 0.5) | 0);
    }
    // Concrete values document the parity at 1.25: radii 1/3 device px, exact threshold 5.
    expect(rrToDevicePx(minRR, 1.25)).toBe(1);
    expect(rrToDevicePx(maxRR, 1.25)).toBe(3);
    expect(rrSwitchThreshold * 1.25).toBe(5);
    expect(rrSwitchThreshold * 1.5).toBe(6);
  });

  it('PR-RENDER-047: snapEventRect aligns edges to integer device pixels', () => {
    const r = snapEventRect(10.4, 2.5, 20.3, 16);
    expect(r.x).toBe(10);
    expect(r.y).toBe(3);
    expect(r.x + r.w).toBe(Math.round(10.4 + 20.3));
    expect(r.y + r.h).toBe(Math.round(2.5 + 16));
    expect(r.w).toBeGreaterThanOrEqual(1);
    expect(r.h).toBeGreaterThanOrEqual(1);
  });

  it('eventPaintRect applies 1 device-px gap then snaps', () => {
    const paint = eventPaintRect(10, 2, 20, 16);
    const expected = snapEventRect(10 + EVENT_MARGIN, 2, 20 - EVENT_MARGIN * 2, 16);
    expect(paint.x).toBe(expected.x);
    expect(paint.y).toBe(expected.y);
    expect(paint.w).toBe(expected.w);
    expect(paint.h).toBe(expected.h);
    expect(paint.r).toBe(2);
  });

  it('PR-RENDER-048: resize sets buffer without style sizing', () => {
    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(800, 240, 2);
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(240);
    expect(canvas.style.width).toBe('');
    expect(canvas.style.height).toBe('');
  });

  it('PR-RENDER-007: eventLabelAnchor centers in full and clipped visible rects', () => {
    const full = eventLabelAnchor(100, 200, 400);
    expect(full).toEqual({ cx: 200, maxWidth: 192 });
    const clippedLeft = eventLabelAnchor(-50, 100, 400);
    expect(clippedLeft).toEqual({ cx: 25, maxWidth: 42 });
    const tooNarrow = eventLabelAnchor(-30, 50, 400);
    expect(tooNarrow).toBeNull();
  });

  it('PR-RENDER-057: overlappingLaneRange bisects leaves; folders walk in full', async () => {
    const layout = rebuildLayout({
      minTime: 0,
      maxTime: 2000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [
                { id: 'a', name: 'a', startTime: 0, duration: 10 },
                { id: 'b', name: 'b', startTime: 100, duration: 50 },
                { id: 'c', name: 'c', startTime: 200, duration: 10 },
                { id: 'd', name: 'd', startTime: 1000, duration: 10 },
              ],
            },
          ],
        },
      ],
    });
    expect(layout.maxLeafDuration).toBe(50);
    const laneEvts = layout.eventsByLane[0]!;
    const ids = (lo: number, hi: number) => laneEvts.slice(lo, hi).map((e) => e.id);
    expect(ids(...overlappingLaneRange(laneEvts, 90, 160, layout.maxLeafDuration))).toEqual(['b']);
    expect(ids(...overlappingLaneRange(laneEvts, 0, 5, layout.maxLeafDuration))).toEqual(['a']);
    expect(eventLabelsCanFit(50, 2000, 400)).toBe(false);
    expect(eventLabelsCanFit(50, 100, 400)).toBe(true);
    // PR-RENDER-067: a lane fully above or below the viewport is not scanned.
    expect(bandMissesViewport(0, 22, 100, 800)).toBe(true);
    expect(bandMissesViewport(900, 22, 0, 800)).toBe(true);
    expect(bandMissesViewport(100, 22, 90, 800)).toBe(false);

    const spanLayout = rebuildLayout({
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [
                { id: 'long', name: 'long', startTime: 0, duration: 800 },
                { id: 'late', name: 'late', startTime: 900, duration: 50 },
              ],
            },
          ],
        },
      ],
    });
    const spanEvts = spanLayout.eventsByLane[0]!;
    expect(spanEvts.slice(...overlappingLaneRange(spanEvts, 400, 500, spanLayout.maxLeafDuration)).map((e) => e.id)).toEqual([
      'long',
    ]);

    const folderLayout = rebuildLayout({
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'folder',
              name: 'PIPE',
              events: [],
              children: [],
              summaryEvents: [
                { id: 's1', name: '', startTime: 50, duration: 10, taskCount: 1 },
                { id: 's0', name: '', startTime: 0, duration: 10, taskCount: 1 },
              ],
            },
          ],
        },
      ],
    });
    const folder = folderLayout.lanes[0]!;
    expect(folder.folder).toBe(true);
    const folderEvts = folderLayout.eventsByLane[0]!;
    expect(laneEventRange(folder, folderEvts, 40, 60, 10)).toEqual([0, folderEvts.length]);
    expect(overlappingLaneRange(folderEvts, 40, 60, 10)[0]).toBeGreaterThan(0);

    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toMatch(/eventLabelsCanFit\(this\.layout\.maxLeafDuration/);
    expect(webglSrc).toMatch(/visibleIndexRange\(/);
    expect(webglSrc).toMatch(/overlappingLaneRange\(/);
    expect(webglSrc).toMatch(/lane\.folder/);

    const overlaySrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(overlaySrc).toMatch(/bandMissesViewport\(\s*collapseShiftY\(lane\.y/);
    expect(overlaySrc).toMatch(/if \(!canFit && !lane\.folder\) continue/);
    expect(overlaySrc).toMatch(/if \(!canFit\) this\.paintLiftedLeaves\(ctx\)/);

    const tinyLeaf = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [{ id: 'e-tiny', name: 'tiny_leaf', startTime: 0, duration: 1 }],
            },
          ],
        },
      ],
    };
    const skipLabels = recordingCanvas();
    const skipOverlay = new SwimlaneOverlayPainter();
    skipOverlay.attach(skipLabels.canvas);
    skipOverlay.resize(400, 120, 1);
    skipOverlay.setLayout(rebuildLayout(tinyLeaf));
    skipOverlay.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    skipOverlay.render();
    expect(skipLabels.texts.has('tiny_leaf')).toBe(false);

    const lift = recordingCanvas();
    const liftOverlay = new SwimlaneOverlayPainter();
    liftOverlay.attach(lift.canvas);
    liftOverlay.resize(400, 120, 1);
    const tinyLayout = rebuildLayout(tinyLeaf);
    liftOverlay.setLayout(tinyLayout);
    liftOverlay.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    liftOverlay.setSelection('e-tiny', null);
    liftOverlay.render();
    expect(lift.fills).toContain(eventFill(tinyLayout.events[0]!.color, 'selected'));

    const summaryBars = recordingCanvas();
    const summaryOverlay = new SwimlaneOverlayPainter();
    summaryOverlay.attach(summaryBars.canvas);
    summaryOverlay.resize(400, 120, 1);
    summaryOverlay.setLayout(rebuildLayout({
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'folder',
              name: 'PIPE',
              events: [],
              children: [],
              summaryEvents: [
                { id: 's0', name: '', startTime: 0, duration: 40, taskCount: 4 },
              ],
            },
          ],
        },
      ],
    }));
    summaryOverlay.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    summaryOverlay.render();
    expect(summaryBars.texts.has('4 tasks')).toBe(true);
  });

  it('PR-RENDER-042: assignEventRows greedy first-fit splits only overlaps', () => {
    const events: SwimEvent[] = [
      { id: 'a', name: 'a', startTime: 0, duration: 100 }, // 0..100
      { id: 'b', name: 'b', startTime: 50, duration: 100 }, // 50..150 (overlaps a)
      { id: 'c', name: 'c', startTime: 100, duration: 100 }, // 100..200 (touches a)
    ];
    const rows = assignEventRows(events);
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(1);
    expect(rows.get('c')).toBe(0); // 100 >= 100, sibling not overlap
    expect(leafRowCount({ id: 't', name: 'T', events })).toBe(2);

    // Non-overlapping (touching) events stay on one sub-row.
    const seq = leafRowCount({
      id: 't2',
      name: 'T2',
      events: [
        { id: 'x', name: 'x', startTime: 0, duration: 10 },
        { id: 'y', name: 'y', startTime: 10, duration: 10 },
      ],
    });
    expect(seq).toBe(1);
    expect(leafRowCount({ id: 't3', name: 'T3', events: [] })).toBe(1);
  });

  it('PR-RENDER-043: rowCount sizes leaf lanes and content height', () => {
    const m: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [
                { id: 'a', name: 'a', startTime: 0, duration: 100 },
                { id: 'b', name: 'b', startTime: 50, duration: 100 },
              ],
            },
          ],
        },
      ],
    };
    const layout = rebuildLayout(m);
    const leaf = layout.lanes.find((l) => !l.folder)!;
    expect(leaf.rowCount).toBe(2);
    // header (40) + one 2-row leaf (2 × 22); layout height is what the renderer scrolls.
    expect(contentHeightFromLayout(layout)).toBe(LANE_GROUP_HEADER_HEIGHT + 2 * LANE_HEIGHT);
    // Model height (no Card chrome, no 120px floor) scales by rowCount too.
    expect(contentHeightFromModel({ ...m, skipCardHeaders: true })).toBe(2 * LANE_HEIGHT);
    expect(layoutHeaders(m)[0]!.y).toBe(0);
    // Card header Y after the 2-row leaf: 40 + 44.
    const m2: SwimlaneModel = {
      ...m,
      processes: [m.processes[0]!, { id: 'p2', name: 'P2', threads: [] }],
    };
    expect(layoutHeaders(m2)[1]!.y).toBe(LANE_GROUP_HEADER_HEIGHT + 2 * LANE_HEIGHT);

    // Folders stay one band even if they somehow carry overlapping events (DOM/layout stay aligned).
    const withFolderEvents: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'folder',
              name: 'F',
              events: [
                { id: 'fa', name: 'fa', startTime: 0, duration: 100 },
                { id: 'fb', name: 'fb', startTime: 50, duration: 100 },
              ],
              children: [{ id: 'leaf', name: 'L', events: [] }],
            },
          ],
        },
        { id: 'p2', name: 'P2', threads: [] },
      ],
    };
    const folderLayout = rebuildLayout(withFolderEvents);
    expect(folderLayout.lanes.find((l) => l.folder)!.rowCount).toBe(1);
    expect(contentHeightFromLayout(folderLayout)).toBe(contentHeightFromModel(withFolderEvents));
    expect(layoutHeaders(withFolderEvents)[1]!.y).toBe(
      LANE_GROUP_HEADER_HEIGHT + 2 * LANE_HEIGHT, // folder + leaf
    );
  });

  it('PR-RENDER-044: event block Y lands in its own sub-row band', () => {
    const layout = rebuildLayout(tinyModel());
    const long = layout.eventsById.get('e-long')!;
    const short = layout.eventsById.get('e-short')!;
    expect(long.rowIndex).toBe(0);
    expect(short.rowIndex).toBe(1);
    expect(short.y - long.y).toBe(LANE_HEIGHT);
    const leaf = layout.lanes.find((l) => !l.folder)!;
    expect(leaf.rowCount * LANE_HEIGHT).toBe(2 * LANE_HEIGHT);
    // Lane fill uses laneChromeHeight (collapsed multi-series folder → 26px; else flatLaneHeight).
    return Promise.all([
      import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'),
      import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'),
    ]).then(([canvasSrc, webglSrc]) => {
      expect((canvasSrc as { default: string }).default).toMatch(
        /laneChromeHeight\([^)]*\) \* dpr/,
      );
      expect((webglSrc as { default: string }).default).toMatch(
        /laneChromeHeight\([^)]*\) \* dpr/,
      );
    });
  });

  it('PR-RENDER-045: hitTestLayout never hits across sub-rows', () => {
    const layout = rebuildLayout(tinyModel());
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    // e-short (sub-row 1) is at time 0..1; pointer in sub-row 0 at time 0 must hit e-long.
    const top = hitTestLayout(layout, view, 400, 1, LANE_GROUP_HEADER_HEIGHT + 11);
    expect(top).toBe('e-long');
    // Pointer in sub-row 1 over the same time hits e-short.
    const bottom = hitTestLayout(layout, view, 400, 1, LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT + 11);
    expect(bottom).toBe('e-short');
    // Pointer in sub-row 1 at a time only e-long spans (past e-short's 1ns) hits nothing.
    const pastShort = hitTestLayout(layout, view, 400, 200, LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT + 11);
    expect(pastShort).toBeNull();
  });

  it('PR-RENDER-046: WebGL builds one mesh per (lane, sub-row)', async () => {
    const m: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [
                { id: 'a', name: 'a', startTime: 0, duration: 100 },
                { id: 'b', name: 'b', startTime: 50, duration: 100 },
                { id: 'c', name: 'c', startTime: 100, duration: 100 },
              ],
            },
          ],
        },
      ],
    };
    const layout = rebuildLayout(m);
    const leafIdx = layout.lanes.findIndex((l) => !l.folder);
    const leaf = layout.lanes[leafIdx]!;
    const byRow = new Map<number, typeof layout.events>();
    for (const ev of layout.events) {
      if (ev.laneIndex !== leafIdx) continue;
      const list = byRow.get(ev.rowIndex) ?? [];
      list.push(ev);
      byRow.set(ev.rowIndex, list);
    }
    expect(byRow.size).toBe(leaf.rowCount);
    for (const group of byRow.values()) {
      expect(group.length).toBeGreaterThan(0);
      for (let i = 1; i < group.length; i++) {
        const prev = group[i - 1]!;
        const next = group[i]!;
        expect(prev.event.startTime + prev.event.duration).toBeLessThanOrEqual(next.event.startTime);
      }
    }
    // Chronological eventsByLane (no duration-desc reorder).
    expect(layout.eventsByLane[leafIdx]!.map((e) => e.id)).toEqual(['a', 'b', 'c']);

    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // Interval meshes are grouped by laneIndex + rowIndex and drawn per sub-row Y.
    expect(webglSrc).toMatch(/\$\{ev\.laneIndex\}:\$\{ev\.rowIndex\}/);
    expect(webglSrc).toMatch(/lane\.y \+ r \* LANE_HEIGHT/);
    expect(webglSrc).toMatch(/for \(const row of meshes\.rows\)/);
  });

  it('duplicate event ids within a lane throw', () => {
    const events: SwimEvent[] = [
      { id: 'dup', name: 'a', startTime: 0, duration: 100 },
      { id: 'dup', name: 'b', startTime: 50, duration: 100 },
    ];
    expect(() => assignEventRows(events)).toThrow(/duplicate event id/);
  });

  it('rebuildLayout throws when leaf events are out of startTime order', () => {
    const m: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'T',
              events: [
                { id: 'late', name: 'late', startTime: 100, duration: 10 },
                { id: 'early', name: 'early', startTime: 0, duration: 10 },
              ],
            },
          ],
        },
      ],
    };
    expect(() => rebuildLayout(m)).toThrow(/sorted startTime asc/);
  });
});

const hasWebGl2 = WebGlSwimlaneRenderer.isSupported();

describe('PR-RENDER: WebGlSwimlaneRenderer', () => {
  // jsdom: getContext('webgl2') is null. Chromium coverage is PR-E2E-007.
  it.skipIf(!hasWebGl2)('PR-RENDER-006: attach/render/hitTest when WebGL2 available', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGlSwimlaneRenderer();
    expect(renderer.attach(canvas)).toBe(true);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    expect(() => renderer.render()).not.toThrow();
    const short = renderer.eventScreenRect('e-short');
    expect(short).toBeTruthy();
    expect(renderer.hitTest(short!.x + 1, short!.y + short!.h / 2)).toBe('e-short');
    renderer.dispose();
  });

  it.skipIf(!hasWebGl2)('PR-RENDER-008: WebGL setSearchQuery then render does not throw', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGlSwimlaneRenderer();
    expect(renderer.attach(canvas)).toBe(true);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setSearchQuery('PIPE');
    expect(() => renderer.render()).not.toThrow();
    renderer.setSearchQuery('');
    expect(() => renderer.render()).not.toThrow();
    renderer.dispose();
  });

  it('PR-RENDER-010: eventEmphasis returns search alpha + selection muting', async () => {
    expect(eventEmphasis(false, false, true, false)).toEqual({ alpha: 0.25, muted: false });
    expect(eventEmphasis(true, false, false, true)).toEqual({ alpha: 1, muted: true });
    expect(eventEmphasis(false, false, true, true)).toEqual({ alpha: 0.25, muted: true });
    expect(eventEmphasis(true, true, true, true)).toEqual({ alpha: 1, muted: false });
    // Hovered (keepBright) under a selection: unmuted, same as the selection itself.
    expect(eventEmphasis(true, true, false, true)).toEqual({ alpha: 1, muted: false });

    const bright = new Set(['sel']);
    const multi = new Set(['m1']);
    expect(isKeepBright('sel', bright, null, multi)).toBe(true);
    expect(isKeepBright('m1', bright, null, multi)).toBe(true);
    expect(isKeepBright('hov', bright, 'hov', multi)).toBe(true);
    expect(isKeepBright('other', bright, 'hov', multi)).toBe(false);

    // Both Canvas paths (main + overlay) wire keepBright via the shared helper.
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc.match(/\bisKeepBright\(/g)).toHaveLength(2);
  });

  it.skipIf(!hasWebGl2)('PR-RENDER-010: WebGL setSelection rebuilds emphasis', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGlSwimlaneRenderer();
    expect(renderer.attach(canvas)).toBe(true);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setSelection('e-long', null);
    expect(() => renderer.render()).not.toThrow();
    renderer.setSearchQuery('PIPE');
    expect(() => renderer.render()).not.toThrow();
    renderer.setSelection(null, null);
    expect(() => renderer.render()).not.toThrow();
    renderer.dispose();
  });

  it.skipIf(!hasWebGl2)('PR-CANVAS-098: WebGL hover-only setSelection does not rebuild emphasis', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGlSwimlaneRenderer();
    expect(renderer.attach(canvas)).toBe(true);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setSelection('e-long', null);
    const rebuild = vi.spyOn(
      renderer as unknown as { rebuildEmphasisSplit: () => void },
      'rebuildEmphasisSplit',
    );

    renderer.setSelection('e-long', 'e-short');
    renderer.setSelection('e-long', null);

    expect(rebuild).not.toHaveBeenCalled();
    renderer.dispose();
  });

  it('PR-RENDER-013: dep neighbors keep their color; non-neighbors render gray', () => {
    const parent: SwimEvent = {
      id: 'e-parent',
      name: 'parent',
      startTime: 0,
      duration: 40,
      dependencies: { predecessors: [], successors: [{ tid: 't-b', index: 0 }] },
    };
    const child: SwimEvent = {
      id: 'e-child',
      name: 'child',
      startTime: 50,
      duration: 10,
      dependencies: { predecessors: [{ tid: 't-a', index: 0 }], successors: [] },
    };
    const layout = rebuildLayout({
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            { id: 't-a', name: 'A', events: [parent] },
            { id: 't-b', name: 'B', events: [child] },
            { id: 't-c', name: 'C', events: [{ id: 'e-plain', name: 'plain', startTime: 0, duration: 10 }] },
          ],
        },
      ],
    });
    const ids = dependencyGraph(layout, 'e-parent').ids;
    expect(ids.has('e-parent')).toBe(true);
    expect(ids.has('e-child')).toBe(true);
    expect(ids.has('e-plain')).toBe(false);
    expect(eventEmphasis(true, ids.has('e-child'), false, true)).toEqual({ alpha: 1, muted: false });
    expect(eventEmphasis(true, ids.has('e-plain'), false, true)).toEqual({ alpha: 1, muted: true });
  });

  it('PR-RENDER-009: encodeIntervalPair stays monotonic after float32 round', () => {
    const base = 1_000_000_000;
    const [a, b] = encodeIntervalPair(base + 100, 1, base);
    expect(b).toBeGreaterThan(a);
    // Absolute ns in float32 often collapses nearby timestamps; relative encoding must not.
    const abs = new Float32Array([base + 100, base + 101]);
    expect(abs[0]).toBe(abs[1]);
    expect(b - a).toBeGreaterThanOrEqual(1);
  });

  it('PR-RENDER-022: dependency stroke width is 2 CSS px rounded to device px', () => {
    expect(dependencyStrokeWidth(1)).toBe(2);
    expect(dependencyStrokeWidth(2)).toBe(4);
    expect(dependencyStrokeWidth(1.25)).toBe(3); // round(2.5)
    expect(dependencyStrokeWidth(2.5)).toBe(5);
    expect(dependencyStrokeWidth(0.4)).toBe(1); // min 1
  });

  it('Canvas applies dpr-scaled dependency stroke width when drawing curves', () => {
    const canvas = document.createElement('canvas');
    const ctx = mock2dContext();
    let curveLineWidth = 0;
    ctx.bezierCurveTo = () => {
      curveLineWidth = ctx.lineWidth;
    };
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);

    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 2);
    renderer.setModel(depModel());
    renderer.setSelection('e-parent', null);
    renderer.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    renderer.render();

    expect(curveLineWidth).toBe(dependencyStrokeWidth(2));
  });

  it('PR-RENDER-029: hides only dep curves with an endpoint in the collapsing subtree', () => {
    // folder(core) → mte1(e1) | sibling hbm(eH) linked to e1. Collapsing core hides e1↔eH;
    // a second link entirely below the fold (if any) would still draw — here we assert hide.
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'card',
          name: 'Card',
          threads: [
            {
              id: 'core',
              name: 'Core',
              events: [],
              children: [
                {
                  id: 'mte1',
                  name: 'MTE1',
                  events: [
                    {
                      id: 'e1',
                      name: 'a',
                      startTime: 0,
                      duration: 10,
                      dependencies: {
                        predecessors: [],
                        successors: [{ tid: 'hbm', index: 0 }],
                      },
                    },
                  ],
                },
              ],
            },
            {
              id: 'hbm',
              name: 'HBM',
              events: [
                {
                  id: 'eH',
                  name: 'h',
                  startTime: 20,
                  duration: 10,
                  dependencies: {
                    predecessors: [{ tid: 'mte1', index: 0 }],
                    successors: [],
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    const canvas = document.createElement('canvas');
    const ctx = mock2dContext();
    let bezierCalls = 0;
    ctx.bezierCurveTo = () => {
      bezierCalls += 1;
    };
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);

    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 200, 1);
    renderer.setModel(model);
    renderer.setSelection('e1', null);
    renderer.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    renderer.render();
    expect(bezierCalls).toBeGreaterThan(0);

    bezierCalls = 0;
    renderer.setCollapseAnim({ groupId: 'core', visible: 0.5, hiddenHeight: 22 });
    renderer.render();
    // e1 is in the collapsing subtree → curve suppressed.
    expect(bezierCalls).toBe(0);

    bezierCalls = 0;
    renderer.setCollapseAnim(null);
    renderer.render();
    expect(bezierCalls).toBeGreaterThan(0);
  });

  it('PR-RENDER-029: keeps dep curves when neither endpoint is in the collapsing subtree', () => {
    // Two top-level leaves linked; collapsing an unrelated empty folder must keep the curve.
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'card',
          name: 'Card',
          threads: [
            {
              id: 'a',
              name: 'A',
              events: [
                {
                  id: 'eA',
                  name: 'a',
                  startTime: 0,
                  duration: 10,
                  dependencies: { predecessors: [], successors: [{ tid: 'b', index: 0 }] },
                },
              ],
            },
            {
              id: 'b',
              name: 'B',
              events: [
                {
                  id: 'eB',
                  name: 'b',
                  startTime: 20,
                  duration: 10,
                  dependencies: { predecessors: [{ tid: 'a', index: 0 }], successors: [] },
                },
              ],
            },
            {
              id: 'empty',
              name: 'Empty',
              events: [],
              children: [{ id: 'empty/x', name: 'X', events: [] }],
            },
          ],
        },
      ],
    };
    const layout = rebuildLayout(model);
    const { links } = dependencyGraph(layout, 'eA');
    expect(links.length).toBe(1);
    const t = collapseTransform(layout, { groupId: 'empty', visible: 0.5, hiddenHeight: 22 });
    expect(t.active).toBe(true);
    const painted = depLinksForCollapsePaint(links, t);
    expect(painted).toHaveLength(1);
  });

  it('PR-RENDER-030: WebGL lane chrome uses premultiplied alpha blending for collapse fade', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw')).default as string;
    expect(webglSrc).toMatch(/blendFuncSeparate\(gl\.ONE,\s*gl\.ONE_MINUS_SRC_ALPHA/);
    expect(webglSrc).toMatch(/rgb\[0\] \* alpha/);
    expect(webglSrc).toMatch(/collapseAlpha\(lane\.y/);
  });
});

describe('PR-RENDER: lane chrome color', () => {
  it('PR-RENDER-011: Canvas + WebGL lane fills use chrome.laneFill (#395)', async () => {
    const { LANE_FILL } = await import('../../src/swimlane/layout');
    const { CHROME_DARK } = await import('../../src/ui/chromeTheme');
    expect(LANE_FILL).toBe('#1f1f1f');
    expect(CHROME_DARK.laneFill).toBe(LANE_FILL);
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/this\.chrome\.laneFill/);
    expect(webglSrc).toMatch(/hexToRgb\(this\.chrome\.laneFill\)/);
  });

  it('PR-RENDER-012: Canvas + WebGL Card header bands use chrome.cardHeaderFill (#395)', async () => {
    const { LANE_GROUP_HEADER_FILL, LANE_GROUP_HEADER_HOVER } = await import(
      '../../src/swimlane/layout'
    );
    const { CHROME_DARK } = await import('../../src/ui/chromeTheme');
    expect(LANE_GROUP_HEADER_FILL).toBe('#2a2a2a');
    expect(LANE_GROUP_HEADER_HOVER).toBe('#323232');
    expect(CHROME_DARK.cardHeaderFill).toBe(LANE_GROUP_HEADER_FILL);
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/this\.chrome\.cardHeaderFill/);
    expect(webglSrc).toMatch(/hexToRgb\(this\.chrome\.cardHeaderFill\)/);
  });

  it('PR-RENDER-071: light lane dividers keep rgba alpha on Canvas and WebGL', async () => {
    const { cssColorToRgba } = await import('../../src/swimlane/layout');
    const { CHROME_LIGHT } = await import('../../src/ui/chromeTheme');
    expect(CHROME_LIGHT.divider).toBe('rgba(0, 0, 0, 0.04)');
    expect(cssColorToRgba(CHROME_LIGHT.divider)).toEqual([0, 0, 0, 0.04]);
    expect(cssColorToRgba('#0000000a')).toEqual([0, 0, 0, 10 / 255]);
    expect(cssColorToRgba('#3a3a3a')[3]).toBe(1);
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/ctx\.strokeStyle = this\.chrome\.divider/);
    expect(canvasSrc).toMatch(/moveTo\(0, y \+ 0\.5\)/);
    expect(canvasSrc).toMatch(/moveTo\(0, y \+ laneH - 0\.5\)/);
    expect(webglSrc).toMatch(/cssColorToRgba\(this\.chrome\.divider\)/);
    expect(webglSrc).toMatch(/drawSolidRect\(solid, unit, 0, y, devW, 1, \[dr, dg, db\], alpha \* da\)/);
    expect(webglSrc).toMatch(/alpha \* da/);
  });

  it('PR-RENDER-020b: overlay underpaint uses LANE_HOVER_FILL when the row is hovered', async () => {
    const { LANE_HOVER_FILL, LANE_FILL } = await import('../../src/swimlane/layout');
    const { SwimlaneOverlayPainter } = await import('../../src/swimlane/CanvasSwimlaneRenderer');
    const { rebuildLayout } = await import('../../src/swimlane/layout');

    const paint = (hoveredLane: string | null, search: string) => {
      const { canvas, fills } = recordingCanvas();
      const overlay = new SwimlaneOverlayPainter();
      overlay.attach(canvas);
      overlay.resize(400, 120, 1);
      overlay.setLayout(rebuildLayout(tinyModel()));
      overlay.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
      // Hovered event that misses the search → dim < 1, so the erase pass is not a no-op.
      overlay.setSelection(null, 'e-long');
      overlay.setSearchQuery(search);
      overlay.setHoveredLane(hoveredLane);
      overlay.render();
      return fills;
    };

    const resting = paint(null, 'nope');
    expect(resting).toContain(LANE_FILL);
    expect(resting).not.toContain(LANE_HOVER_FILL);

    const hovered = paint('t-1', 'nope');
    expect(hovered).toContain(LANE_HOVER_FILL);
  });

  it('PR-RENDER-020: setHoveredLane tints only that row, and no event fill', async () => {
    const { LANE_HOVER_FILL, LANE_FILL } = await import('../../src/swimlane/layout');
    expect(LANE_HOVER_FILL).toBe('#363636');

    const paint = (hoveredLane: string | null): string[] => {
      const { canvas, fills } = recordingCanvas();
      const renderer = new CanvasSwimlaneRenderer();
      renderer.attach(canvas);
      renderer.resize(400, 120, 1);
      renderer.setModel(tinyModel());
      renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
      renderer.setHoveredLane(hoveredLane);
      renderer.render();
      return fills;
    };

    const resting = paint(null);
    const hovered = paint('t-1');
    expect(resting).toContain(LANE_FILL);
    expect(resting).not.toContain(LANE_HOVER_FILL);

    // Exactly one filled rect changes colour, and it is a lane background going to the
    // hover fill. Event bodies are in these lists too, so this is also the assertion
    // that hovering a lane leaves every event's colour alone.
    expect(hovered).toHaveLength(resting.length);
    const changed = resting
      .map((fill, i) => ({ i, from: fill, to: hovered[i]! }))
      .filter((c) => c.from !== c.to);
    expect(changed).toEqual([{ i: changed[0]?.i ?? -1, from: LANE_FILL, to: LANE_HOVER_FILL }]);

    // A folder id never matches a leaf row, so hovering one tints nothing.
    expect(paint('p-1')).not.toContain(LANE_HOVER_FILL);
  });

  it('PR-RENDER-021: each block paints its state fill, each label the matching contrast', async () => {
    const { eventFill, labelColorOn, colorForThread } = await import('../../src/domain/laneColors');
    const base = colorForThread('AIV0/PIPE_V/status');

    const paint = (selected: string | null, hovered: string | null) => {
      const { canvas, fills, texts } = recordingCanvas();
      const renderer = new CanvasSwimlaneRenderer();
      renderer.attach(canvas);
      renderer.resize(400, 120, 1);
      renderer.setModel(tinyModel());
      renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
      renderer.setSelection(selected, hovered);
      renderer.render();
      return { fills, texts };
    };

    for (const [state, sel, hov] of [
      ['normal', null, null],
      ['hover', null, 'e-long'],
      ['selected', 'e-long', null],
      // Hovering your own selection keeps the selected fill.
      ['selected', 'e-long', 'e-long'],
    ] as const) {
      const want = eventFill(base, state);
      const { fills, texts } = paint(sel, hov);
      expect(fills, `${state} fill`).toContain(want);
      expect(texts.get('PIPE_V_busy'), `${state} label`).toBe(labelColorOn(want));
    }
  });

  it('PR-RENDER-023: selection mutes non-neighbors to gray and drops the white ring', async () => {
    const { eventFill, labelColorOn, colorForThread } = await import('../../src/domain/laneColors');
    const base = colorForThread('AIV0/PIPE_V/status');

    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            {
              id: 't-a',
              name: 'AIV0/PIPE_V/status',
              events: [{ id: 'sel', name: 'selected_evt', startTime: 0, duration: 200 }],
            },
            {
              id: 't-b',
              name: 'AIV0/PIPE_V/status',
              events: [{ id: 'other', name: 'other_evt', startTime: 0, duration: 200 }],
            },
          ],
        },
      ],
    };

    const { canvas, fills, texts } = recordingCanvas();
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(model);
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setSelection('sel', null);
    renderer.render();

    // Non-neighbor 'other' is muted: gray fill, muted label.
    expect(fills).toContain(SELECTION_MUTED_FILL);
    expect(texts.get('other_evt')).toBe(SELECTION_MUTED_LABEL);
    // The selection keeps its lifted state fill and its contrast label.
    expect(fills).toContain(eventFill(base, 'selected'));
    expect(texts.get('selected_evt')).toBe(labelColorOn(eventFill(base, 'selected')));

    // The 2px white ring is gone: no white stroke remains in the Canvas renderer.
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).not.toMatch(/strokeRoundedEvent/);
    expect(canvasSrc).not.toMatch(/strokeStyle\s*=\s*'#ffffff'/);
  });

  it('PR-RENDER-023b: pinned-strip pass (paintDependencies false) still mutes non-neighbors', async () => {
    const { eventFill, labelColorOn, colorForThread } = await import('../../src/domain/laneColors');
    const base = colorForThread('AIV0/PIPE_V/status');

    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            {
              id: 't-a',
              name: 'AIV0/PIPE_V/status',
              events: [{ id: 'sel', name: 'selected_evt', startTime: 0, duration: 200 }],
            },
            {
              id: 't-b',
              name: 'AIV0/PIPE_V/status',
              events: [{ id: 'other', name: 'other_evt', startTime: 0, duration: 200 }],
            },
          ],
        },
      ],
    };

    const { canvas, fills, texts } = recordingCanvas();
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(model);
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setPaintDependencies(false);
    renderer.setSelection('sel', null);
    renderer.render();

    expect(renderer.getNeighborIds().has('sel')).toBe(true);
    expect(fills).toContain(SELECTION_MUTED_FILL);
    expect(texts.get('other_evt')).toBe(SELECTION_MUTED_LABEL);
    expect(fills).toContain(eventFill(base, 'selected'));
    expect(texts.get('selected_evt')).toBe(labelColorOn(eventFill(base, 'selected')));

    // ClearType label pass must mute on pin strip too (not gate on paintDependencies).
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).not.toMatch(/hasSelection = this\.paintDependencies &&/);
  });

  it('PR-RENDER-035: ClearType mode still labels hovered/selected blocks via the overlay', async () => {
    const { eventFill, labelColorOn, colorForThread } = await import('../../src/domain/laneColors');
    const { SwimlaneOverlayPainter } = await import('../../src/swimlane/CanvasSwimlaneRenderer');
    const { rebuildLayout } = await import('../../src/swimlane/layout');
    const base = colorForThread('AIV0/PIPE_V/status');

    const paint = (hovered: string | null) => {
      const { canvas, texts } = recordingCanvas();
      const overlay = new SwimlaneOverlayPainter();
      overlay.attach(canvas);
      overlay.resize(400, 120, 1);
      overlay.setLayout(rebuildLayout(tinyModel()));
      overlay.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
      overlay.setDrawEventLabels(false); // WebGL ClearType owns the resting labels
      overlay.setSelection(null, hovered);
      overlay.render();
      return texts;
    };

    // Resting: the overlay draws no labels (the WebGL ClearType pass owns them).
    expect(paint(null).get('PIPE_V_busy')).toBeUndefined();

    // Hovered: the overlay still draws the label over the lifted state fill, in that fill's contrast.
    expect(paint('e-long').get('PIPE_V_busy')).toBe(labelColorOn(eventFill(base, 'hover')));
  });

  it('PR-RENDER-056: live-scroll frames still draw resting event labels', async () => {
    const { canvas, texts } = recordingCanvas();
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setLiveScroll(true);
    renderer.render();
    expect(texts.has('PIPE_V_busy')).toBe(true);

    const overlayPaint = recordingCanvas();
    const overlay = new SwimlaneOverlayPainter();
    overlay.attach(overlayPaint.canvas);
    overlay.resize(400, 120, 1);
    overlay.setLayout(rebuildLayout(tinyModel()));
    overlay.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    overlay.render();
    expect(overlayPaint.texts.has('PIPE_V_busy')).toBe(true);

    const clearTypeOverlay = recordingCanvas();
    const ct = new SwimlaneOverlayPainter();
    ct.attach(clearTypeOverlay.canvas);
    ct.resize(400, 120, 1);
    ct.setLayout(rebuildLayout(tinyModel()));
    ct.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    ct.setDrawEventLabels(false);
    ct.render();
    expect(clearTypeOverlay.texts.has('PIPE_V_busy')).toBe(false);

    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toMatch(/this\.drawEventLabels\(/);
    expect(webglSrc).not.toMatch(/\bliveScroll\b/);
    expect(webglSrc).not.toMatch(/setLiveScroll/);
    const renderBody = classMethodBody(webglSrc, 'render');
    expect(renderBody).toMatch(/this\.drawDependencyCurves/);
    expect(renderBody).not.toMatch(/liveScroll/);
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/if \(this\.paintDependencies && !this\.liveScroll\)/);
  });

  it('PR-RENDER-054: WebGL meshes ignore hover; ClearType overlay lifts by id', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc.match(/isKeepBright\(item\.id, bright, null, /g)?.length).toBe(2);
    const overlaySrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(overlaySrc).toMatch(/private paintLiftedLeaves\(/);
    expect(overlaySrc).toMatch(/this\.layout\.eventsById\.get\(id\)/);
  });

  it('PR-RENDER-058: overlay 2D-lifts hover/selected only; WebGL paints multi selected-state fill', async () => {
    const overlaySrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(overlaySrc).not.toMatch(/OVERLAY_MULTI_LIFT_CAP/);
    const lift = classMethodBody(overlaySrc, 'paintLiftedLeaves');
    expect(lift).toMatch(/paint\(this\.selectedId\)/);
    expect(lift).toMatch(/paint\(this\.hoveredId\)/);
    expect(lift).not.toMatch(/this\.multiIds/);
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(classMethodBody(webglSrc, 'rebuildBrightOverlay')).toMatch(/liftChunks/);
    expect(webglSrc).toMatch(/eventFill\([^,]+, 'selected'\)/);
  });

  it('PR-RENDER-059: WebGL setMultiSelection defers rebuildEmphasisSplit to render', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(classMethodBody(webglSrc, 'setMultiSelection')).toMatch(/this\.emphasisSplitDirty = true/);
    expect(classMethodBody(webglSrc, 'setMultiSelection')).not.toMatch(/this\.rebuildEmphasisSplit\(\)/);
    expect(classMethodBody(webglSrc, 'render')).toMatch(
      /if \(this\.emphasisSplitDirty\) this\.rebuildEmphasisSplit\(\)/,
    );
  });

  it('PR-RENDER-062: setMultiSelection returns on the same array identity', async () => {
    const ids = ['e-long', 'e-short'];
    for (const renderer of [
      new CanvasSwimlaneRenderer(),
      new SwimlaneOverlayPainter(),
      new WebGlSwimlaneRenderer(),
    ]) {
      renderer.setMultiSelection(ids);
      const every = vi.spyOn(ids, 'every');
      renderer.setMultiSelection(ids);
      expect(every).not.toHaveBeenCalled();
      every.mockRestore();
    }
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(classMethodBody(webglSrc, 'setMultiSelection')).toMatch(/ids === this\.multiIdsList/);
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc.match(/ids === this\.multiIdsList/g)?.length).toBe(2);
  });

  it('PR-RENDER-061: WebGL multi without search mutes base meshes and overlays keep-bright ids', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    const split = classMethodBody(webglSrc, 'rebuildEmphasisSplit');
    expect(split).toMatch(/if \(!q\)/);
    expect(split).toMatch(/this\.rebuildBrightOverlay\(\)/);
    const overlay = classMethodBody(webglSrc, 'rebuildBrightOverlay');
    expect(overlay).toMatch(/eventsById/);
    expect(overlay).not.toMatch(/of this\.layout\.events(?!ByLane)/);
    const renderBody = classMethodBody(webglSrc, 'render');
    expect(renderBody).toMatch(/brightChunks/);
    expect(renderBody).toMatch(/liftChunks/);
    expect(renderBody).toMatch(/selectionMutedFill\(this\.laneTheme\)/);
  });

  it('PR-RENDER-063: keep-bright overlay chunks read gaps from the full sub-row pairs', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    const overlay = classMethodBody(webglSrc, 'rebuildBrightOverlay');
    expect(overlay).toMatch(/createChunksFromIndices/);
    expect(overlay).not.toMatch(/createChunksFromPairs/);
    // Search emphasis layers read full-row gaps too (#291); per-key pairs would skew tick alpha.
    const split = classMethodBody(webglSrc, 'rebuildEmphasisSplit');
    expect(split).toMatch(/createChunksFromIndices/);
    expect(split).not.toMatch(/createChunksFromPairs/);
    expect(webglSrc).toMatch(
      /createChunk\(gl, pairs, off, count, \(i\) => indices\[off \+ i\]!\)/,
    );
  });

  it('PR-RENDER-064: duration-0 ticks ride the interval mesh with density-compensated alpha (#205)', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // Base events (hits + durables) share one mesh; ICACHE_MISS ticks get a separate red mesh
    // (#291) and still read gaps from the full-row pair list.
    expect(webglSrc).not.toMatch(/partitionIntervalTickIndices/);
    expect(webglSrc).not.toMatch(/tickChunks/);
    expect(webglSrc).not.toMatch(/drawTickChunks/);
    expect(webglSrc).not.toMatch(/rebuildTickLodMeshes/);
    expect(webglSrc).not.toMatch(/collapseSameXTicks/);
    expect(webglSrc).not.toMatch(/createDensityChunksFromMarks/);
    expect(webglSrc).toMatch(/createChunksFromPairs\(gl, pairs\)/);
    // Light lane planes source-over durable fills so additive white-wash does not hide series.
    expect(webglSrc).toMatch(/lanePlaneWantsSrcOver\(this\.chrome\.laneFill\)/);
    expect(webglSrc).toMatch(/srcOverFill = !!\(meshes\.summary \|\| lightPlane\)/);

    // One blend equation for the whole interval pass: durables emit alpha 0 (=> additive),
    // ticks emit the density alpha (=> source-over accumulation).
    expect(webglSrc).toMatch(
      /blendFuncSeparate\(gl\.ONE, gl\.ONE_MINUS_SRC_ALPHA, gl\.ONE, gl\.ONE_MINUS_SRC_ALPHA\)/,
    );
    // Tick knobs are uniforms; the bar is one CSS px wide in device px.
    expect(webglSrc).toMatch(/uTickBand/);
    expect(webglSrc).toMatch(/uTickAlphaMax/);
    expect(webglSrc).toMatch(/uTickWidthPx/);
    expect(webglSrc).toMatch(/Math\.max\(1, dpr\)/);
    // The replaced per-pipe count metric / density cap / stipple are gone.
    expect(webglSrc).not.toMatch(/uUseCountMetric/);
    expect(webglSrc).not.toMatch(/uDensityCap/);
    expect(webglSrc).not.toMatch(/uStipplePeriod/);
    expect(webglSrc).not.toMatch(/aHit/);

    const shaderSrc = (await import('../../src/swimlane/shaders.ts?raw')).default as string;
    // A tick is the only degenerate encoded pair (encoder contract) - no extra attribute.
    expect(shaderSrc).toMatch(/vTick = \(lX == rX\) \? 1\.0 : 0\.0;/);
    // Always-extended bar, one CSS px wide (unrounded so the FS can anti-alias it).
    expect(shaderSrc).toMatch(/tickWpx = max\(1\.0, uTickWidthPx\)/);
    // Ticks are always extended to uTickWidthPx and leave the pixel grid unquantised: the FS
    // derives coverage from the exact span, so sub-pixel position is visible.
    expect(shaderSrc).toMatch(/vLrScreen = vec2\(exactL, exactR\);/);
    expect(shaderSrc).not.toMatch(/screenL = tickL;/);
    // A covered column converges to uTickBand for any density: 1 - (1 - band)^(bars per px).
    expect(shaderSrc).toMatch(/1\.0 - pow\(1\.0 - uTickBand, overlap\)/);
    // Premultiplied output; durables carry alpha 0 in the shared pass.
    // Always-extended tick span (unconditional), then analytical coverage - not a snapped quad.
    expect(shaderSrc).toMatch(/tickC - tickWpx \* 0\.5/);
    expect(shaderSrc).toMatch(/tickC \+ tickWpx \* 0\.5/);

    // Behavioural half: pin the AA identity the shader relies on. jsdom cannot run GL, so
    // `columnCoverage` mirrors the FS hCoverage. Total ink must equal the exact span width
    // and be independent of the sub-pixel offset, while two offsets inside one column must
    // differ - the pre-fix snapped column rendered them identically.
    const tickW = 1.65;
    for (const centre of [10, 10.25, 10.5, 10.9]) {
      let total = 0;
      for (let col = 8; col <= 12; col++) {
        total += columnCoverage(centre - tickW / 2, centre + tickW / 2, col);
      }
      expect(total).toBeCloseTo(tickW, 10);
    }
    // A 1 CSS px bar always leaves one column fully covered, so sub-pixel position lives in the
    // two *edge* fractions: shifting the centre moves ink from one edge column to the other.
    const inkInLeadingColumn = (centre: number) =>
      columnCoverage(centre - tickW / 2, centre + tickW / 2, 9);
    expect(inkInLeadingColumn(10.2)).toBeCloseTo(0.625, 10);
    expect(inkInLeadingColumn(10.4)).toBeCloseTo(0.425, 10);
    // Tie the mirror to the shader: these are the FS lines `columnCoverage` reproduces, so a
    // change to the clip or the subtraction breaks the test instead of silently drifting.
    expect(shaderSrc).toMatch(/float lPx = max\(l, vScreenPos\.x - 0\.5\);/);
    expect(shaderSrc).toMatch(/float rPx = min\(r, vScreenPos\.x \+ 0\.5\);/);
    expect(shaderSrc).toMatch(/float hCoverage = rPx - lPx;/);

    // Durables keep the same identity over their exact extended span.
    let durableInk = 0;
    for (let col = 9; col <= 14; col++) durableInk += columnCoverage(10.2, 13.7, col);
    expect(durableInk).toBeCloseTo(13.7 - 10.2, 10);

    // Premultiplied: rgb scales by the tick alpha only (uColor.xyz already carries uColor.a),
    // alpha carries uColor.a * tickK * cov.
    expect(shaderSrc).toMatch(/cov \* mix\(1\.0, tickK, vTick\)/);
    expect(shaderSrc).toMatch(/uColor\.a \* tickK \* cov/);
    expect(shaderSrc).not.toMatch(/uColor\.a \* tickK, vTick/);
    // Durables keep the pre-tick sub-pixel snap (continuous centre on a 1/2 px grid).
    expect(shaderSrc).toMatch(/extW < 1\.0/);
    expect(shaderSrc).toMatch(/screenL = c - 0\.5;/);
    // Blend is chosen per row: additive for durable-only rows, source-over for tick rows.
    expect(webglSrc).toMatch(/tickRow/);
    expect(webglSrc).toMatch(/setRowBlend/);
    // The blend cache must be updated by the same setter: a raw blendFuncSeparate inside the row
    // loop would desync it (the restore would then early-return and leave the wrong mode).
    expect(webglSrc).toMatch(/setRowBlend\(true\)/);
    expect(shaderSrc).not.toMatch(/uUseCountMetric/);
    expect(shaderSrc).not.toMatch(/vStippleAlt/);
    expect(shaderSrc).not.toMatch(/uDensityCap/);
    expect(shaderSrc).not.toMatch(/aHit/);
    // Canvas keeps the stipple constant; the WebGL shader must not read it.
    expect(thinEventAlternateFactor).toBe(TICK_ALTERNATE_FACTOR);
  });

  it('PR-RENDER-065: duration-0 encodes a degenerate pair; durables keep a width (#205)', () => {
    // Tick width is not encoded: the vertex shader detects the degenerate pair and paints a
    // fixed-width bar, so the pair must not depend on the timestamp magnitude / float32 ULP.
    for (const base of [0, 4300, 10_000_000, 1e9]) {
      for (const t of [base, base + 0.606, base + 0.606 * 39]) {
        const [a, b] = encodeIntervalPair(t, 0, 0);
        expect(a).toBe(b);
      }
    }
    // Durables must stay distinguishable from a tick: a duration below the float32 ULP of the
    // timestamp still gets the >= 1 ns nudge, so the pair never collapses.
    const [a, b] = encodeIntervalPair(10_000_000, 0.1, 0);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeGreaterThanOrEqual(1);
  });

  it('PR-RENDER-066: dense ticks use continuous density LOD with similarity alternate (#205)', async () => {
    expect(TICK_ALTERNATE_MAX_GAP).toBe(1);
    // Multi-hit curve: count 1 → minDim (assign maps count 1 → dim 1); cap → 1.
    expect(tickDensityDim(1)).toBeCloseTo(TICK_DENSITY_MIN_DIM, 5);
    expect(tickDensityDim(2)).toBeGreaterThan(TICK_DENSITY_MIN_DIM);
    expect(tickDensityDim(2)).toBeLessThan(1);
    expect(tickDensityDim(16)).toBeCloseTo(1, 5);
    expect(tickDensityDim(8)).toBeGreaterThan(tickDensityDim(4));
    expect(tickDensityDim(32)).toBe(1);

    expect(tickCountSimilarity(9, 9)).toBeCloseTo(1, 5);
    expect(tickCountSimilarity(9, 8)).toBeGreaterThan(0.7);
    expect(tickCountSimilarity(9, 2)).toBeLessThan(0.15);

    // Four ticks in two CSS columns of a 2px-wide view (viewStart=0 → world cols 0,1).
    const bins = binTicksByCssColumn([0.1, 0.2, 0.6, 0.7], 0, 1, 2);
    expect(bins).toHaveLength(2);
    expect(bins[0]).toMatchObject({ col: 0, count: 2, t0: 0, t1: 0.5 });
    expect(bins[1]).toMatchObject({ col: 1, count: 2, t0: 0.5, t1: 1 });
    // viewEnd is inclusive and lands in the last overlapping column, not a
    // column that starts at viewEnd (that quad paints at x == width).
    const endTick = binTicksByCssColumn([10, 100], 0, 100, 10);
    expect(endTick.reduce((sum, bin) => sum + bin.count, 0)).toBe(2);
    expect(endTick[endTick.length - 1]).toMatchObject({ col: 9, t0: 90, t1: 100 });
    expect(binTicksByCssColumn([100], 0, 100, 10)).toEqual([
      expect.objectContaining({ col: 9, count: 1, t0: 90, t1: 100 }),
    ]);
    expect(binTicksByCssColumn([100.1], 0, 100, 10)).toEqual([]);

    // Same dt + same in-window ticks → identical bins under horizontal pan (PR-RENDER-066).
    const panTimes = [5.05, 5.15, 5.25, 5.85, 5.95];
    const panA = binTicksByCssColumn(panTimes, 5.0, 6.0, 10);
    const panB = binTicksByCssColumn(panTimes, 5.03, 6.03, 10);
    expect(panA).toEqual(panB);
    expect(assignTickDensityDims(panA)).toEqual(assignTickDensityDims(panB));

    // Per-column dim + alternate (no ink budget washout).
    const equalPlateau = assignTickDensityDims([
      { col: 0, count: 9, t0: 0, t1: 1 },
      { col: 1, count: 9, t0: 1, t1: 2 },
      { col: 2, count: 9, t0: 2, t1: 3 },
    ]);
    const base9 = tickDensityDim(9);
    expect(equalPlateau[0]!.dim).toBeCloseTo(base9, 5);
    expect(equalPlateau[1]!.dim).toBeCloseTo(base9 * TICK_ALTERNATE_FACTOR, 5);
    expect(equalPlateau[2]!.dim).toBeCloseTo(base9, 5);

    const nearCounts = assignTickDensityDims([
      { col: 0, count: 9, t0: 0, t1: 1 },
      { col: 1, count: 8, t0: 1, t1: 2 },
    ]);
    const base8 = tickDensityDim(8);
    const sim98 = tickCountSimilarity(8, 9);
    expect(nearCounts[0]!.dim).toBeCloseTo(base9, 5);
    expect(nearCounts[1]!.dim).toBeCloseTo(base8 * (1 - (1 - TICK_ALTERNATE_FACTOR) * sim98), 5);

    const farCounts = assignTickDensityDims([
      { col: 0, count: 9, t0: 0, t1: 1 },
      { col: 1, count: 2, t0: 1, t1: 2 },
    ]);
    const base2 = tickDensityDim(2);
    const sim92 = tickCountSimilarity(2, 9);
    expect(farCounts[0]!.dim).toBeCloseTo(base9, 5);
    expect(farCounts[1]!.dim).toBeCloseTo(base2 * (1 - (1 - TICK_ALTERNATE_FACTOR) * sim92), 5);

    // Gap of 1 empty col still joins the alternate group.
    const nearGap = assignTickDensityDims([
      { col: 0, count: 9, t0: 0, t1: 1 },
      { col: 2, count: 9, t0: 2, t1: 3 },
    ]);
    expect(nearGap[0]!.dim).toBeCloseTo(base9, 5);
    expect(nearGap[1]!.dim).toBeCloseTo(base9 * TICK_ALTERNATE_FACTOR, 5);

    // Gap of 2 empty cols resets — both stay at base (no striping).
    const farGap = assignTickDensityDims([
      { col: 0, count: 9, t0: 0, t1: 1 },
      { col: 3, count: 9, t0: 3, t1: 4 },
    ]);
    expect(farGap[0]!.dim).toBeCloseTo(base9, 5);
    expect(farGap[1]!.dim).toBeCloseTo(base9, 5);

    // Adjacent / gap-1 singles stipple at full base brightness (visible, not 1/N).
    const adjacentSingles = assignTickDensityDims([
      { col: 0, count: 1, t0: 0, t1: 1 },
      { col: 1, count: 1, t0: 1, t1: 2 },
      { col: 2, count: 1, t0: 2, t1: 3 },
    ]);
    expect(adjacentSingles[0]!.dim).toBe(1);
    expect(adjacentSingles[1]!.dim).toBeCloseTo(TICK_ALTERNATE_FACTOR, 5);
    expect(adjacentSingles[2]!.dim).toBe(1);

    const gap1Singles = assignTickDensityDims([
      { col: 0, count: 1, t0: 0, t1: 1 },
      { col: 2, count: 1, t0: 2, t1: 3 },
    ]);
    expect(gap1Singles[0]!.dim).toBe(1);
    expect(gap1Singles[1]!.dim).toBeCloseTo(TICK_ALTERNATE_FACTOR, 5);

    const lone = assignTickDensityDims([{ col: 5, count: 1, t0: 5, t1: 6 }]);
    expect(lone[0]!.dim).toBe(1);

    // Wide plateau stays bright (no ink-budget washout).
    const wide = assignTickDensityDims(
      Array.from({ length: 16 }, (_, i) => ({ col: i, count: 1, t0: i, t1: i + 1 })),
    );
    expect(wide.every((m) => m.dim >= TICK_ALTERNATE_FACTOR - 1e-6)).toBe(true);
    expect(wide.filter((_, i) => i % 2 === 0).every((m) => m.dim === 1)).toBe(true);

    const denseLeft = Array.from({ length: 8 }, (_, i) => i * 0.05);
    const sparseRight = [0.9];
    const marks = assignTickDensityDims(
      binTicksByCssColumn([...denseLeft, ...sparseRight], 0, 1, 5),
    );
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.some((m) => m.count >= 2)).toBe(true);
    expect(marks.some((m) => m.count === 1 && m.dim === 1)).toBe(true);

    // WebGL: single additive mesh (no tickChunks / density VBO rebuild).
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toMatch(/createChunksFromPairs\(gl, pairs\)/);
    expect(webglSrc).not.toMatch(/collapsed\?\.hits/);
    expect(webglSrc).not.toMatch(/tickChunks/);
    expect(webglSrc).not.toMatch(/rebuildTickLodMeshes/);
    expect(webglSrc).not.toMatch(/createDensityChunksFromMarks/);
    expect(webglSrc).not.toMatch(/assignTickDensityDims/);
    expect(webglSrc).not.toMatch(/TICK_DENSITY_BAND_SCALE/);
    expect(webglSrc).not.toMatch(/tickDensityChunks/);
    expect(webglSrc).not.toMatch(/partitionTickLodByRuns/);

    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/assignTickDensityDims/);
    expect(canvasSrc).toMatch(/buildTickDensityCap/);
    expect(canvasSrc).toMatch(/sampleTickDensityCap/);
    const canvasClass = canvasSrc.slice(canvasSrc.indexOf('export class CanvasSwimlaneRenderer'));
    expect(classMethodBody(canvasClass, 'setModel')).toMatch(/rebuildTickDensityCaps/);
    expect(classMethodBody(canvasClass, 'rebuildTickDensityCaps')).toMatch(/buildTickDensityCap/);
    expect(classMethodBody(canvasClass, 'render')).not.toMatch(/buildTickDensityCap/);
    expect(canvasSrc).toMatch(/!hasSearch && !hasSelection && !hasMulti/);
    const densityMarks = canvasSrc.match(/for \(const m of marks\) \{[\s\S]*?\n {10}\}/)?.[0];
    expect(densityMarks).toMatch(/snapEventRect/);
    expect(densityMarks).not.toMatch(/eventPaintRect/);
    expect(canvasSrc).not.toMatch(/TICK_DENSITY_BAND_SCALE/);
    expect(canvasSrc).not.toMatch(/partitionTickLodByRuns/);

    // 2-point zoom-adaptive density cap (Canvas only now): wide median -> cap=1 at the
    // median gap. ~10 events per ref column at W=1024 over [0,100] (gap 0.01, dtWide~0.0977).
    const dense = Array.from({ length: 10_001 }, (_, i) => i * 0.01);
    const densCap = buildTickDensityCap(dense, 0, 100);
    expect(densCap.dtOne).toBeCloseTo(0.01, 5);
    expect(densCap.capWide).toBeGreaterThan(1);
    expect(sampleTickDensityCap(densCap, densCap.dtWide)).toBeCloseTo(densCap.capWide, 5);
    expect(sampleTickDensityCap(densCap, densCap.dtOne)).toBe(1);
    const midDt = Math.exp(0.5 * (Math.log(densCap.dtWide) + Math.log(densCap.dtOne)));
    const midCap = sampleTickDensityCap(densCap, midDt);
    expect(midCap).toBeGreaterThan(1);
    expect(midCap).toBeLessThan(densCap.capWide);
    // Wider than the 1024-column anchor: the cap keeps growing (a frozen capWide clips white).
    const wideDt = densCap.dtWide * 4;
    const wideCap = sampleTickDensityCap(densCap, wideDt);
    const logWide = Math.log(densCap.dtWide);
    const logOne = Math.log(densCap.dtOne);
    const wideT = (logWide - Math.log(wideDt)) / (logWide - logOne);
    expect(wideCap).toBeCloseTo(Math.exp((1 - wideT) * Math.log(densCap.capWide)), 5);
    expect(wideCap).toBeGreaterThan(densCap.capWide * 2);
  });

  it('PR-RENDER-036: ClearType label backdrop matches the fill and mutes to gray', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // The label pass carries its own hovered-row chrome (#363636) and bakes it into the opaque
    // backdrop with the same solid fill as the event pass, so a muted label rect does not brighten
    // the surrounding gray node. A muted event still uses the gray fill/label colors.
    expect(webglSrc).toMatch(/laneHoverBg = hexToRgb\(this\.chrome\.laneHover\)/);
    expect(webglSrc).toMatch(/compositeLabelBackdrop\(bg, fill, 1\)/);
    expect(webglSrc).toMatch(/hexToRgb\(selectionMutedLabel\(this\.laneTheme\)\)/);
    // keep-bright via shared helper (not an inline disjunct regex — reorder-safe).
    expect(webglSrc).toMatch(/\bisKeepBright\(/);
  });

  it('PR-RENDER-039: ClearType label quad origin snaps to integer device px', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // Glyph quads draw 1:1 with NEAREST sampling; a half-pixel origin (odd visible width or the
    // event's -0.5 optical nudge) shifts the baked ClearType subpixel RGB off the display grid.
    // Both axes must round the quad origin to a whole device pixel.
    expect(webglSrc).toMatch(/const gx = Math\.round\(anchor\.cx - glyph\.width \/ 2\)/);
    expect(webglSrc).toMatch(/const gy = Math\.round\(cy - glyph\.height \/ 2\)/);
  });

  it('PR-RENDER-040: ClearType label pass skips summary bars (overlay owns "N tasks")', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // Summary bars get their dimmed "N tasks" label from the overlay, not the ClearType pass.
    // The label loop must skip `item.summary` before it reaches the `atlas.get(gl, ev.name, …)`
    // rasterization, so a colored additive quad and `ev.name` never show through.
    expect(webglSrc).toMatch(/if \(item\.summary\) continue;/);
  });

  it('PR-RENDER-041: empty scissor box skips the label draw (no stale-clip leak)', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // An event clipped to an empty box must not draw: the scissor is only updated for a
    // non-degenerate rect, and drawing anyway would reuse the previous event's (or frame's)
    // scissor, leaking the label into a different event.
    expect(webglSrc).toMatch(/if \(sRight <= sLeft \|\| sBottom <= sTop\) continue;/);
  });

  it('PR-RENDER-038: resize clears the atlas on a dpr change (new fontPx invalidates glyphs)', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    // A browser-zoom dpr change mints a new `fontPx` key for every cached glyph; resize must
    // free the old-font textures (inside `if (dprChanged)`) instead of leaving them to the LRU.
    expect(classMethodBody(webglSrc, 'resize')).toMatch(/if \(dprChanged\) \{[\s\S]*?this\.atlas\?\.clear\(gl\);/);
    // Names persist across collapse/unfold — setModel must not wipe glyphs that pan will reuse.
    // Brace-match the method (not a slice between two names) so a reorder cannot empty the
    // haystack and make `.not.toMatch` pass vacuously.
    const setModel = classMethodBody(webglSrc, 'setModel');
    expect(setModel.length).toBeGreaterThan(20);
    expect(setModel).not.toMatch(/atlas\?\.clear/);
  });

  it('PR-RENDER-038: setModel does not delete atlas textures', () => {
    // Pre-PR clear was `if (this.gl) this.atlas?.clear(this.gl)` at the end of setModel.
    // Plant a stub gl so that guard is truthy; `{}` would throw in rebuildMeshes.
    const renderer = new WebGlSwimlaneRenderer();
    const clear = vi.fn();
    const noop = () => {};
    const buf = {};
    const gl = {
      createVertexArray: () => buf,
      createBuffer: () => buf,
      bindVertexArray: noop,
      bindBuffer: noop,
      bufferData: noop,
      enableVertexAttribArray: noop,
      vertexAttribPointer: noop,
      deleteVertexArray: noop,
      deleteBuffer: noop,
      ARRAY_BUFFER: 34962,
      ELEMENT_ARRAY_BUFFER: 34963,
      STATIC_DRAW: 35044,
      FLOAT: 5126,
    };
    Object.assign(renderer, { atlas: { clear }, gl });
    renderer.setModel(tinyModel());
    renderer.setModel(tinyModel());
    expect(clear).not.toHaveBeenCalled();
  });
});

describe('PR-RENDER: SwimlaneRenderer surface', () => {
  it('PR-RENDER-014: setDependencyMode, setDependencyDepth and setHoveredLane are optional', () => {
    const stub: SwimlaneRenderer = {
      attach() {},
      resize(_w: number, _h: number, _dpr: number) {},
      setModel() {},
      setView() {},
      setSelection() {},
      setSearchQuery() {},
      contentHeight: () => 0,
      eventScreenRect: () => null,
      findEvent: () => null,
      render() {},
      hitTest: () => null,
      dispose() {},
    };
    // Compiles without the three optionals; calling through ?. is the host contract.
    expect(stub.setDependencyMode).toBeUndefined();
    expect(stub.setDependencyDepth).toBeUndefined();
    expect(stub.setHoveredLane).toBeUndefined();
    // Marquee support is optional too: a host renderer predating it stays valid.
    expect(stub.setMultiSelection).toBeUndefined();
  });

  it('PR-RENDER-015: setMultiSelection dims non-selected events like a single click', () => {
    // Multi-selected ids act as the "bright" set; the rest use the shared solid muted fill.
    const multi = new Set(['e-long']);
    expect(eventEmphasis(true, multi.has('e-long'), false, multi.size > 0)).toEqual({ alpha: 1, muted: false });
    expect(eventEmphasis(true, multi.has('e-short'), false, multi.size > 0)).toEqual({ alpha: 1, muted: true });
    // Empty selection clears the dim entirely.
    expect(eventEmphasis(true, false, false, false)).toEqual({ alpha: 1, muted: false });

    const canvas = document.createElement('canvas');
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setMultiSelection(['e-long']);
    expect(() => renderer.render()).not.toThrow();
    renderer.setMultiSelection([]);
    expect(() => renderer.render()).not.toThrow();
    renderer.dispose();
  });

  it.skipIf(!hasWebGl2)('PR-RENDER-017: WebGL setMultiSelection rebuilds emphasis', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGlSwimlaneRenderer();
    expect(renderer.attach(canvas)).toBe(true);
    renderer.resize(400, 120, 1);
    renderer.setModel(tinyModel());
    renderer.setView({ startTime: 0, endTime: 1000, scrollY: 0 });
    renderer.setMultiSelection(['e-long']);
    expect(() => renderer.render()).not.toThrow();
    renderer.setMultiSelection([]);
    expect(() => renderer.render()).not.toThrow();
    renderer.dispose();
  });

  it('WebGL keeps search alpha and selection muting in separate layers', async () => {
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toContain('const key = `${muted ? 1 : 0}|${lifted ? 1 : 0}|${alpha}|${fill}`;');
    expect(webglSrc).toMatch(/byKey\.get\(key\)/);
  });
});

describe('PR-RENDER: marquee hit collection', () => {
  const layout = rebuildLayout(tinyModel());
  const view = { startTime: 0, endTime: 1000, scrollY: 0 };
  /** Both fixture events start at t=0 on the one lane (overlapping → two sub-rows); e-long runs to 800, e-short to 1. */
  const laneY = layout.eventsById.get('e-long')!.y;

  it('PR-RENDER-049: collects every event whose block intersects the rect', () => {
    const all = eventsIntersectingRect(layout, view, 400, {
      x0: 0,
      y0: laneY - view.scrollY,
      x1: 400,
      y1: laneY + LANE_HEIGHT * 2,
    });
    expect(all.map((e) => e.id).sort()).toEqual(['e-long', 'e-short']);

    // Right half intersects e-long (e-short is 1ns wide at x≈0).
    const right = eventsIntersectingRect(layout, view, 400, {
      x0: 200,
      y0: laneY - view.scrollY,
      x1: 400,
      y1: laneY + LANE_HEIGHT,
    });
    expect(right.map((event) => event.id)).toEqual(['e-long']);
  });

  it('PR-RENDER-050: rect order is normalized and misses collect nothing', () => {
    const dragUpLeft = eventsIntersectingRect(layout, view, 400, {
      x0: 400,
      y0: laneY + LANE_HEIGHT,
      x1: 0,
      y1: laneY - view.scrollY,
    });
    expect(dragUpLeft.map((e) => e.id)).toEqual(['e-long']);

    // Below the only lane: a rect over empty space / group headers collects nothing.
    expect(
      eventsIntersectingRect(layout, view, 400, {
        x0: 0,
        y0: laneY + LANE_HEIGHT * 4,
        x1: 400,
        y1: laneY + LANE_HEIGHT * 6,
      }),
    ).toEqual([]);
  });

  it('PR-RENDER-060: skips lanes outside the rect Y band and bisects time', async () => {
    const layoutSrc = (await import('../../src/swimlane/layout.ts?raw')).default as string;
    const at = layoutSrc.indexOf('\nexport function eventsIntersectingRect(');
    expect(at).toBeGreaterThan(0);
    const brace = layoutSrc.indexOf('{', at);
    let depth = 0;
    let end = brace;
    for (let i = brace; i < layoutSrc.length; i++) {
      if (layoutSrc[i] === '{') depth++;
      else if (layoutSrc[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = layoutSrc.slice(brace, end + 1);
    expect(body).toMatch(/laneEventRange/);
    expect(body).toMatch(/lane\.y/);
    expect(body).toMatch(/flatLaneHeight/);

    const twoLane = rebuildLayout({
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            { id: 't-a', name: 'A', events: [{ id: 'e-a', name: 'a', startTime: 0, duration: 100 }] },
            { id: 't-b', name: 'B', events: [{ id: 'e-b', name: 'b', startTime: 500, duration: 100 }] },
          ],
        },
      ],
    });
    const twoView = { startTime: 0, endTime: 1000, scrollY: 0 };
    const ya = twoLane.eventsById.get('e-a')!.y;
    const yb = twoLane.eventsById.get('e-b')!.y;
    expect(yb).toBeGreaterThan(ya);
    expect(
      eventsIntersectingRect(twoLane, twoView, 400, {
        x0: 0,
        y0: ya,
        x1: 400,
        y1: ya + LANE_HEIGHT,
      }).map((e) => e.id),
    ).toEqual(['e-a']);
    expect(
      eventsIntersectingRect(twoLane, twoView, 400, {
        x0: 0,
        y0: yb,
        x1: 400,
        y1: yb + LANE_HEIGHT,
      }).map((e) => e.id),
    ).toEqual(['e-b']);
    // Right half of the track misses e-a (t=0..100 → x=0..40).
    expect(
      eventsIntersectingRect(twoLane, twoView, 400, {
        x0: 200,
        y0: ya,
        x1: 400,
        y1: ya + LANE_HEIGHT,
      }),
    ).toEqual([]);
  });
});

describe('PR-RENDER: collapsed-group summary events', () => {
  function summaryModel(taskCount: number): SwimlaneModel {
    return {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            {
              id: 'folder',
              name: '计算',
              events: [],
              children: [],
              summaryEvents: [
                { id: 'folder/summary/0', name: '', startTime: 10, duration: 40, taskCount },
              ],
            },
          ],
        },
      ],
    };
  }

  it('PR-RENDER-025: summary events lay out gray, are hit-testable, and magnetize like leaf events', () => {
    const layout = rebuildLayout(summaryModel(4));
    const summary = layout.events.find((e) => e.id === 'folder/summary/0');
    expect(summary).toBeTruthy();
    expect(summary!.summary).toBe(true);
    expect(summary!.color).toBe(SUMMARY_EVENT_FILL);

    // Hit-testable: the folder lane resolves to the summary bar (click-to-expand).
    const view = { startTime: 0, endTime: 100, scrollY: 0 };
    const y = LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2;
    expect(hitTestLayout(layout, view, 400, 100, y)).toBe('folder/summary/0');

    // `summaryFolderId` maps the bar back to its grouping node.
    expect(summaryFolderId(layout, 'folder/summary/0')).toBe('folder');
    expect(summaryFolderId(layout, 'no-such-id')).toBeNull();

    // Edge magnet + exact-edge matches treat summary borders like leaf events (start 10 / end 50).
    const startX = (10 / 100) * 400;
    const mag = nearestEventEdgeAtPoint(layout, view, 400, startX + 2, y, 10);
    expect(mag).toEqual({ time: 10, edge: 'start', eventId: 'folder/summary/0', xPx: startX });
    expect(findExactEdgeMatches(layout, 10, 50).map((m) => m.eventId)).toEqual([
      'folder/summary/0',
      'folder/summary/0',
    ]);
  });

  it('marquee ignores summary bars', () => {
    const layout = rebuildLayout(summaryModel(4));
    const view = { startTime: 0, endTime: 100, scrollY: 0 };
    expect(
      eventsIntersectingRect(layout, view, 400, {
        x0: 0,
        y0: LANE_GROUP_HEADER_HEIGHT,
        x1: 400,
        y1: LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT,
      }),
    ).toEqual([]);
  });

  it('PR-RENDER-026: summary bars render a gray fill with a dimmed task-count label and a hover lift', () => {
    const { canvas, fills, texts } = recordingCanvas();
    const renderer = new CanvasSwimlaneRenderer();
    renderer.attach(canvas);
    renderer.resize(400, 120, 1);
    renderer.setModel(summaryModel(4));
    renderer.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    renderer.render();

    // Resting: gray fill + dimmed "4 tasks" label.
    expect(fills).toContain(SUMMARY_EVENT_FILL);
    expect(texts.get('4 tasks')).toBe(SUMMARY_LABEL_COLOR);

    // Hover: the fill lifts off the gray via the OKLCH hover state.
    const hoverCanvas = recordingCanvas();
    const hovered = new CanvasSwimlaneRenderer();
    hovered.attach(hoverCanvas.canvas);
    hovered.resize(400, 120, 1);
    hovered.setModel(summaryModel(4));
    hovered.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    hovered.setSelection(null, 'folder/summary/0');
    hovered.render();
    expect(hoverCanvas.fills).toContain(eventFill(SUMMARY_EVENT_FILL, 'hover'));
  });

  it('PR-RENDER-026b: light theme summary bars use 1230 gray + muted label', async () => {
    const { setLaneColorTheme } = await import('../../src/domain/laneColors');
    const {
      SUMMARY_EVENT_FILL_LIGHT,
      SUMMARY_LABEL_COLOR_LIGHT,
    } = await import('../../src/swimlane/layout');
    setLaneColorTheme('dark');
    try {
      const { canvas, fills, texts } = recordingCanvas();
      const renderer = new CanvasSwimlaneRenderer();
      renderer.attach(canvas);
      renderer.resize(400, 120, 1);
      renderer.setLaneTheme('light');
      renderer.setModel(summaryModel(4));
      renderer.setView({ startTime: 0, endTime: 100, scrollY: 0 });
      renderer.render();
      expect(fills).toContain(SUMMARY_EVENT_FILL_LIGHT);
      expect(texts.get('4 tasks')).toBe(SUMMARY_LABEL_COLOR_LIGHT);
    } finally {
      setLaneColorTheme('dark');
    }
  });

  it('PR-CANVAS-104: live-scroll overlay still paints collapsed-folder summary bars and labels', () => {
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p-1',
          name: 'P',
          threads: [
            {
              id: 'folder',
              name: 'PIPE',
              events: [],
              children: [
                {
                  id: 'leaf',
                  name: 'leaf',
                  events: [{ id: 'e1', name: 'HIDDEN_LEAF', startTime: 10, duration: 40 }],
                },
              ],
            },
            {
              id: 'open',
              name: 'open',
              events: [{ id: 'e2', name: 'OPEN_LEAF', startTime: 10, duration: 40 }],
            },
          ],
        },
      ],
    };
    const { canvas, fills, texts } = recordingCanvas();
    const overlay = new SwimlaneOverlayPainter();
    overlay.attach(canvas);
    overlay.resize(400, 200, 1);
    overlay.setLayout(rebuildLayout(model));
    overlay.setCollapsedIds(['folder']);
    overlay.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    overlay.render();
    expect(fills).toContain(SUMMARY_EVENT_FILL);
    expect(texts.get('1 task')).toBe(SUMMARY_LABEL_COLOR);
    expect(texts.has('OPEN_LEAF')).toBe(true);
    expect(texts.has('HIDDEN_LEAF')).toBe(false);
  });

  it('PR-RENDER-068: visibleIndexRange slices Y-monotonic bands; empty ClearType overlay skips clearRect', async () => {
    const yAt = (i: number) => i * 40;
    const hAt = () => 22;
    expect(visibleIndexRange(0, yAt, hAt, 0, 100)).toEqual([0, 0]);
    expect(visibleIndexRange(5, yAt, hAt, 0, 0)).toEqual([0, 5]);
    expect(visibleIndexRange(5, yAt, hAt, 90, 50)).toEqual([2, 4]);
    // In-flight fold: tall band end sits below the next lane, so the end search skips it.
    const ys = [51, 139, 150];
    const hs = [176, 22, 22];
    expect(visibleIndexRange(3, (i) => ys[i]!, (i) => hs[i]!, 161, 120)[0]).toBeGreaterThan(0);
    expect(visibleIndexRange(3, (i) => ys[i]!, (i) => hs[i]!, 161, 120, false)).toEqual([0, 3]);

    const tall = rebuildLayout({
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: Array.from({ length: 40 }, (_, i) => ({
            id: `t${i}`,
            name: `T${i}`,
            events: [{ id: `e${i}`, name: 'e', startTime: 0, duration: 10 }],
          })),
        },
      ],
    });
    const last = tall.lanes[tall.lanes.length - 1]!;
    expect(laneAtContentY(tall, last.y + 1)?.lane.thread.id).toBe(last.thread.id);
    expect(laneAtContentY(tall, last.y + last.rowCount * LANE_HEIGHT)?.lane).toBeUndefined();

    const counterLayout = rebuildLayout({
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'ctr',
              name: 'UB',
              events: [],
              counter: { points: [{ t: 0, v: 1 }], yMax: 1 },
            },
          ],
        },
      ],
    });
    const counterLane = counterLayout.lanes.find((l) => l.thread.id === 'ctr')!;
    expect(laneAtContentY(counterLayout, counterLane.y + COUNTER_LANE_HEIGHT - 1)?.lane.thread.id).toBe(
      'ctr',
    );
    expect(laneAtContentY(counterLayout, counterLane.y + COUNTER_LANE_HEIGHT)?.lane).toBeUndefined();

    let clears = 0;
    const ctx = new Proxy({} as CanvasRenderingContext2D, {
      get(_t, p) {
        if (p === 'clearRect') return () => {
          clears += 1;
        };
        return () => undefined;
      },
      set() {
        return true;
      },
    });
    const canvas = document.createElement('canvas');
    canvas.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
    const overlay = new SwimlaneOverlayPainter();
    overlay.attach(canvas);
    overlay.resize(400, 120, 1);
    overlay.setLayout(rebuildLayout({
      minTime: 0,
      maxTime: 100,
      processes: [{ id: 'p', name: 'P', threads: [{ id: 't', name: 'T', events: [] }] }],
    }));
    overlay.setView({ startTime: 0, endTime: 100, scrollY: 0 });
    overlay.setDrawEventLabels(false);
    overlay.render();
    overlay.render();
    expect(clears).toBe(1);
    overlay.setSelection('missing', null);
    overlay.render();
    expect(clears).toBe(2);

    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toMatch(/visibleIndexRange\(/);
    const overlaySrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(overlaySrc).toMatch(/overlayBlank/);
    expect(overlaySrc).toMatch(/visibleIndexRange\(/);
    const counterSrc = (await import('../../src/swimlane/counterLanePaint.ts?raw')).default as string;
    expect(counterSrc).toMatch(/visibleIndexRange\(/);
    const layoutSrc = (await import('../../src/swimlane/layout.ts?raw')).default as string;
    expect(layoutSrc).toMatch(/visibleIndexRange\(\s*lanes\.length/);
  });

  it('PR-RENDER-069: time-windowed drawElements uses encoded starts and chunk pairOffset', async () => {
    const starts = new Float32Array([0, 10, 50, 100]);
    expect(overlappingEncodedRange(starts, 40, 60, 5)).toEqual([2, 3]);
    expect(overlappingEncodedRange(starts, 8, 12, 20)[0]).toBe(0);
    // fround(start) sits a ulp below the f64 start while fround(start+duration) still crosses the view.
    const start = 17179870208;
    const duration = 1e9;
    const viewStart = start + duration - 500;
    const encodedStart = Math.fround(start);
    expect(Math.fround(start + duration)).toBeGreaterThan(viewStart);
    expect(encodedStart).toBeLessThan(viewStart - duration);
    expect(overlappingEncodedRange(Float32Array.of(encodedStart), viewStart, viewStart + 1e6, duration)).toEqual([
      0, 1,
    ]);
    // Sibling: fround(start) steps past viewEnd while the true start still overlaps.
    const viewEnd = 17179871200;
    const rightStart = 17179870209;
    expect(rightStart).toBeLessThan(viewEnd);
    expect(Math.fround(rightStart)).toBeGreaterThan(viewEnd);
    expect(overlappingEncodedRange(Float32Array.of(Math.fround(rightStart)), 0, viewEnd, 0)).toEqual([0, 1]);
    expect(drawChunkQuadRange(0, 8, 2, 5)).toEqual({ count: 18, byteOffset: 24 });
    expect(drawChunkQuadRange(100, 50, 0, 80)).toBeNull();
    expect(drawChunkQuadRange(0, 8, 0, 8)).toEqual({ count: 48, byteOffset: 0 });

    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(webglSrc).toMatch(/overlappingEncodedRange\(/);
    expect(webglSrc).toMatch(/drawChunkQuads\(/);
    expect(webglSrc).toMatch(/pairOffset/);
    expect(webglSrc).toMatch(/quadStarts/);
  });

  it('PR-RENDER-070: ICACHE_MISS ticks paint red on a separate mesh over hits (#291)', async () => {
    // Layout color: misses get the red accent; hits keep the ICACHE_READ lane blue.
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 't',
              name: 'ICACHE_READ',
              events: [
                { id: 'hit', name: 'ICACHE_HIT', startTime: 10, duration: 0 },
                { id: 'miss', name: 'ICACHE_MISS', startTime: 20, duration: 0 },
              ],
            },
          ],
        },
      ],
    };
    const layout = rebuildLayout(model);
    expect(layout.eventsById.get('miss')!.color).toBe(ICACHE_MISS_COLOR);
    expect(layout.eventsById.get('hit')!.color).toBe(colorForThread('ICACHE_READ'));
    expect(layout.lanes[0]!.color).toBe(colorForThread('ICACHE_READ'));
    expect(isIcacheMissEvent('ICACHE_MISS')).toBe(true);
    expect(isIcacheMissEvent('icache_miss')).toBe(true);
    expect(isIcacheMissEvent('ICACHE_HIT')).toBe(false);

    // Sparse chunk culling maps the visible global pair range through sorted pairIndices.
    const sparse = [0, 3, 7, 10];
    expect(drawChunkIndicesRange(sparse, 2, 8)).toEqual({ count: 12, byteOffset: 12 });
    expect(drawChunkIndicesRange(sparse, 4, 11)).toEqual({ count: 12, byteOffset: 24 });
    expect(drawChunkIndicesRange(sparse, 4, 7)).toBeNull();
    expect(drawChunkIndicesRange(sparse, -5, 100)).toEqual({ count: 24, byteOffset: 0 });

    // WebGL: hits + durables stay on the base mesh; misses are a separate red mesh drawn after
    // the base (and after keep-bright overlays), using the same tick-row blend/alpha.
    const webglSrc = (await import('../../src/swimlane/WebGlSwimlaneRenderer.ts?raw'))
      .default as string;
    const rebuild = classMethodBody(webglSrc, 'rebuildMeshes');
    expect(rebuild).toMatch(/isIcacheMissEvent\(item\.event\.name\)/);
    expect(rebuild).toMatch(/missPairs/);
    expect(rebuild).toMatch(/missChunks:/);
    expect(rebuild).toMatch(/createChunksFromPairs\(gl, missPairs\)/);
    expect(rebuild).toMatch(/missQuadStarts:/);
    expect(webglSrc).toMatch(/pairIndices = indices\.slice/);
    expect(webglSrc).toMatch(/drawChunkIndicesRange\(chunk\.pairIndices, lo, hi\)/);
    const renderBody = classMethodBody(webglSrc, 'render');
    expect(renderBody).toMatch(/overlappingEncodedRange\(row\.missQuadStarts/);
    const baseAt = renderBody.indexOf('drawChunks(row.chunks');
    const liftAt = renderBody.indexOf('drawChunks(row.liftChunks');
    const missAt = renderBody.indexOf('drawChunks(row.missChunks');
    expect(baseAt).toBeGreaterThanOrEqual(0);
    expect(liftAt).toBeGreaterThan(baseAt);
    expect(missAt).toBeGreaterThan(liftAt);
    expect(renderBody).toMatch(/ICACHE_MISS_COLOR/);
    const split = classMethodBody(webglSrc, 'rebuildEmphasisSplit');
    expect(split).toMatch(/Number\(a\.miss\) - Number\(b\.miss\)/);
    expect(split).toMatch(/fill\}`/);

    // Canvas dense tick path paints hits first and red misses after.
    const canvasSrc = (await import('../../src/swimlane/CanvasSwimlaneRenderer.ts?raw'))
      .default as string;
    expect(canvasSrc).toMatch(/isIcacheMissEvent\(item\.event\.name\)/);
    expect(canvasSrc).toMatch(/paintClass\(hits, lane\.color\)/);
    expect(canvasSrc).toMatch(/paintClass\(misses, ICACHE_MISS_COLOR\)/);
    expect(canvasSrc.indexOf('paintClass(hits')).toBeLessThan(canvasSrc.indexOf('paintClass(misses'));
    // Layout is the single source of the per-event accent.
    const layoutSrc = (await import('../../src/swimlane/layout.ts?raw')).default as string;
    expect(layoutSrc).toMatch(/isIcacheMissEvent\(ev\.name\) \? ICACHE_MISS_COLOR : color/);
  });
});
