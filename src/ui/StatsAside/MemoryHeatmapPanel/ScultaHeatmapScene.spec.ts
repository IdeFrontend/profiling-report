import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import ScultaHeatmapScene from './ScultaHeatmapScene.vue';
import { NEAR_PLANE, clipPolygonNear, computeFitFocal } from './scultaProjection';
import type {
  MemoryHeatmapBlock,
  MemoryHeatmapView,
} from '../../../domain/types';

type FakeCtx = {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  textAlign: string;
  textBaseline: string;
  font: string;
  setTransform: () => void;
  clearRect: () => void;
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  closePath: () => void;
  fill: () => void;
  stroke: () => void;
  fillText: (text: string, x: number, y: number) => void;
  strokeText: (text: string, x: number, y: number) => void;
};

type StrokeCall = { strokeStyle: string; lineWidth: number };
type TextCall = {
  text: string;
  x: number;
  y: number;
  fillStyle?: string;
  strokeStyle?: string;
  font?: string;
  textAlign?: string;
  textBaseline?: string;
};

let calls: { clear: number; fills: number; strokes: number };
let points: [number, number][];
let currentPolygon: [number, number][];
let fillPolygons: { points: [number, number][]; fillStyle: string }[];
let strokeCalls: StrokeCall[];
let fillTextCalls: TextCall[];
let strokeTextCalls: TextCall[];
let ctx: FakeCtx;
let resizeCallbacks: ResizeObserverCallback[];
let frames: Map<number, FrameRequestCallback>;
let frameSeq: number;
const realResizeObserver = globalThis.ResizeObserver;

function flushFrame() {
  const queued = [...frames.values()];
  frames.clear();
  for (const cb of queued) cb(16);
}

function pendingFrames(): number {
  return frames.size;
}

function block(index: number, accessCount: number, intensity: number): MemoryHeatmapBlock {
  return {
    index,
    state: accessCount > 0 || intensity > 0 ? 'withData' : 'withoutData',
    intensity,
    accessCount,
  };
}

function makeView(
  columns: number,
  rows: number,
  blocks: MemoryHeatmapBlock[],
): MemoryHeatmapView {
  return {
    coreId: 0,
    coreTypeId: 1,
    memoryName: 'UB',
    columns,
    rows,
    cellSize: 128,
    baseAddress: 0,
    blocks,
  };
}

async function mountScene(
  view: MemoryHeatmapView | null,
  width = 300,
  height = 200,
  dpr = 2,
  component: typeof ScultaHeatmapScene = ScultaHeatmapScene,
): Promise<VueWrapper> {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: dpr });
  const wrapper = mount(component, {
    props: { view, locale: 'en' },
    attachTo: document.body,
  });
  const host = wrapper.element as HTMLElement;
  Object.defineProperty(host, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => height });
  await nextTick();
  await nextTick();
  flushFrame();
  return wrapper;
}

function pointer(type: string, clientX: number, clientY: number, extra: PointerEventInit = {}) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    pointerId: 1,
    button: 0,
    ...extra,
  });
}

async function mountFreshScene(view: MemoryHeatmapView | null): Promise<VueWrapper> {
  vi.resetModules();
  const { default: FreshScene } = await import('./ScultaHeatmapScene.vue');
  return mountScene(view, 300, 200, 2, FreshScene);
}

function expectPointsInCanvas(width: number, height: number) {
  expect(points.length).toBeGreaterThan(0);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...xs)).toBeLessThanOrEqual(width);
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...ys)).toBeLessThanOrEqual(height);
  expect(points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
}

describe('ScultaHeatmapScene', () => {
  beforeEach(() => {
    calls = { clear: 0, fills: 0, strokes: 0 };
    points = [];
    currentPolygon = [];
    fillPolygons = [];
    strokeCalls = [];
    fillTextCalls = [];
    strokeTextCalls = [];
    ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'start',
      textBaseline: 'alphabetic',
      font: '10px sans-serif',
      setTransform: () => {},
      clearRect: () => {
        calls.clear += 1;
      },
      beginPath: () => {},
      moveTo: (x, y) => {
        points.push([x, y]);
        currentPolygon = [[x, y]];
      },
      lineTo: (x, y) => {
        points.push([x, y]);
        currentPolygon.push([x, y]);
      },
      closePath: () => {},
      fill: () => {
        calls.fills += 1;
        fillPolygons.push({
          points: currentPolygon.map(([x, y]) => [x, y]),
          fillStyle: String(ctx.fillStyle),
        });
      },
      stroke: () => {
        calls.strokes += 1;
        strokeCalls.push({
          strokeStyle: String(ctx.strokeStyle),
          lineWidth: Number(ctx.lineWidth),
        });
      },
      fillText: (text, x, y) => {
        fillTextCalls.push({
          text,
          x,
          y,
          fillStyle: String(ctx.fillStyle),
          font: String(ctx.font),
          textAlign: String(ctx.textAlign),
          textBaseline: String(ctx.textBaseline),
        });
      },
      strokeText: (text, x, y) => {
        strokeTextCalls.push({
          text,
          x,
          y,
          strokeStyle: String(ctx.strokeStyle),
          font: String(ctx.font),
          textAlign: String(ctx.textAlign),
          textBaseline: String(ctx.textBaseline),
        });
      },
    };
    resizeCallbacks = [];
    frames = new Map();
    frameSeq = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = ++frameSeq;
      frames.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ctx as unknown as CanvasRenderingContext2D,
    );
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (realResizeObserver) vi.stubGlobal('ResizeObserver', realResizeObserver);
    document.body.innerHTML = '';
  });

  it('renders arbitrary dimensions with one extruded column per nonzero block and tracks resize/DPR', async () => {
    const blocks = Array.from({ length: 15 }, (_, i) =>
      block(i, i === 0 ? 100 : i === 4 ? 50 : i === 14 ? 25 : 0, i === 0 ? 1 : i === 4 ? 0.5 : i === 14 ? 0.25 : 0),
    );
    const wrapper = await mountScene(makeView(3, 5, blocks), 300, 200, 2);
    const canvas = wrapper.get('[data-testid="sculta-heatmap-canvas"]').element as HTMLCanvasElement;
    const host = wrapper.element as HTMLElement;
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(400);

    // Trigger one deterministic resize paint at 500x200 CSS px.
    calls = { clear: 0, fills: 0, strokes: 0 };
    Object.defineProperty(host, 'clientWidth', { configurable: true, get: () => 500 });
    expect(resizeCallbacks.length).toBeGreaterThan(0);
    resizeCallbacks[0]!([], {} as ResizeObserver);
    flushFrame();
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(400);
    expect(calls.clear).toBe(1);
    // One board fill + three faces per nonzero column + one flat tile per zero-access cell.
    expect(calls.fills).toBe(1 + 3 * 3 + 12);
    expect(calls.strokes).toBe(1);

    wrapper.unmount();
  });

  it('repaints and resizes the canvas when devicePixelRatio changes without a host resize', async () => {
    const wrapper = await mountScene(makeView(2, 2, [block(0, 10, 1)]), 300, 200, 2);
    const canvas = wrapper.get('[data-testid="sculta-heatmap-canvas"]').element as HTMLCanvasElement;
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(400);

    calls = { clear: 0, fills: 0, strokes: 0 };
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    window.dispatchEvent(new Event('resize'));
    flushFrame();
    expect(canvas.width).toBe(900);
    expect(canvas.height).toBe(600);
    expect(calls.clear).toBe(1);

    wrapper.unmount();
    calls = { clear: 0, fills: 0, strokes: 0 };
    window.dispatchEvent(new Event('resize'));
    flushFrame();
    expect(calls.clear).toBe(0);
  });

  it('PR-HEAT-016: draws a flat board with one empty tile per cell for an all-zero view', async () => {
    const blocks = [
      block(0, 0, 0.9),
      block(1, 0, 0.4),
      block(2, 0, 0),
      block(3, 0, 0.1),
    ];
    const wrapper = await mountScene(makeView(2, 2, blocks));
    calls = { clear: 0, fills: 0, strokes: 0 };
    fillPolygons = [];
    resizeCallbacks[0]!([], {} as ResizeObserver);
    flushFrame();
    expect(calls.clear).toBe(1);
    expect(calls.fills).toBe(1 + 4);
    expect(calls.strokes).toBe(1);
    const emptyTiles = fillPolygons.filter((polygon) => polygon.fillStyle === '#3b4a6b');
    expect(emptyTiles).toHaveLength(4);
    expect(
      fillPolygons.every(
        (polygon) =>
          polygon.fillStyle === '#303f5e' ||
          polygon.fillStyle === '#3b4a6b',
      ),
    ).toBe(true);
    expect(fillPolygons.every((polygon) => !polygon.fillStyle.includes('NaN'))).toBe(true);
    wrapper.unmount();
  });

  it('PR-HEAT-016: treats access count as the sole column metric when intensity is positive', async () => {
    const view = {
      ...makeView(1, 1, [block(0, 0, 0.95)]),
      baseAddress: 0x100,
      cellSize: 128,
    };
    const wrapper = await mountScene(view, 300, 200, 2);
    calls = { clear: 0, fills: 0, strokes: 0 };
    fillPolygons = [];
    resizeCallbacks[0]!([], {} as ResizeObserver);
    flushFrame();
    const emptyTiles = fillPolygons.filter((polygon) => polygon.fillStyle === '#3b4a6b');
    expect(emptyTiles).toHaveLength(1);
    // Zero access stays flat even though intensity equals 0.95 (no fallback column).
    const fallbackColor = 'rgb(72, 110, 181)';
    expect(fillPolygons.some((polygon) => polygon.fillStyle === fallbackColor)).toBe(false);
    expect(calls.fills).toBe(1 + 1);

    const tile = emptyTiles[0]!;
    const cx = tile.points.reduce((sum, [x]) => sum + x, 0) / tile.points.length;
    const cy = tile.points.reduce((sum, [, y]) => sum + y, 0) / tile.points.length;
    const host = wrapper.element as HTMLElement;
    host.dispatchEvent(pointer('pointermove', cx, cy));
    await nextTick();
    const tip = document.querySelector('[data-testid="sculta-heat-tooltip"]');
    expect(tip).not.toBeNull();
    expect(
      tip!.querySelector('[data-testid="sculta-heat-tip-accesses-value"]')!.textContent,
    ).toBe('0');
    expect(
      tip!.querySelector('[data-testid="sculta-heat-tip-address-value"]')!.textContent,
    ).toBe('0x100');
    expect(
      tip!.querySelector('[data-testid="sculta-heat-tip-cell-size-value"]')!.textContent,
    ).toBe('128 Bytes');
    wrapper.unmount();
  });

  it('PR-HEAT-016: ramps column height and color from accessCount, not intensity', async () => {
    const view = {
      ...makeView(2, 1, [block(0, 100, 0.01), block(1, 50, 0.99)]),
      baseAddress: 0,
      cellSize: 128,
    };
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    // Rotate to yaw 0 so both cells sit at equal view depth for a fair height comparison.
    host.dispatchEvent(pointer('pointerdown', 150, 100));
    fillPolygons = [];
    host.dispatchEvent(
      pointer('pointermove', 150 - Math.PI / 4 / 0.01, 100),
    );
    flushFrame();
    host.dispatchEvent(pointer('pointerup', 150, 100));
    const fullTop = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    const halfTop = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(118, 149, 214)' && polygon.points.length === 4,
    );
    expect(fullTop).toBeDefined();
    expect(halfTop).toBeDefined();
    const topY = (polygon: { points: [number, number][] }) =>
      polygon.points.reduce((sum, [, y]) => sum + y, 0) / polygon.points.length;
    expect(topY(fullTop!)).toBeLessThan(topY(halfTop!));
    wrapper.unmount();
  });

  it('projects with perspective foreshortening so far columns are smaller than near columns', async () => {
    const blocks = Array.from({ length: 4 }, (_, i) => block(i, 100, 1));
    const wrapper = await mountFreshScene(makeView(1, 4, blocks));
    const tops = fillPolygons.filter(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(tops).toHaveLength(4);
    const area = (pts: [number, number][]) => {
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]!;
        const [x2, y2] = pts[(i + 1) % pts.length]!;
        sum += x1 * y2 - x2 * y1;
      }
      return Math.abs(sum) / 2;
    };
    const areas = tops.map((polygon) => area(polygon.points));
    expect(areas.every((a) => a > 0 && Number.isFinite(a))).toBe(true);
    expect(Math.max(...areas)).toBeGreaterThan(Math.min(...areas) * 1.15);
    wrapper.unmount();
  });

  it('toggles between orthographic and perspective projection and updates the label', async () => {
    const blocks = Array.from({ length: 4 }, (_, i) => block(i, 100, 1));
    const wrapper = await mountFreshScene(makeView(1, 4, blocks));
    const button = wrapper.get('[data-testid="sculta-heatmap-projection"]');
    expect(button.element.tagName).toBe('BUTTON');
    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-label')).toBe('Orthographic view');
    const perspectiveSnapshot = fillPolygons.map(({ points: pts, fillStyle }) => ({
      points: pts.map(([x, y]) => [x, y] as [number, number]),
      fillStyle,
    }));

    fillPolygons = [];
    await button.trigger('click');
    flushFrame();
    expect(button.attributes('aria-label')).toBe('Perspective view');
    expect(button.text()).toBe('Perspective view');
    const orthoSnapshot = fillPolygons.map(({ points: pts, fillStyle }) => ({
      points: pts.map(([x, y]) => [x, y] as [number, number]),
      fillStyle,
    }));
    expect(orthoSnapshot.length).toBeGreaterThan(0);
    expect(orthoSnapshot).not.toEqual(perspectiveSnapshot);

    fillPolygons = [];
    await button.trigger('click');
    flushFrame();
    expect(button.attributes('aria-label')).toBe('Orthographic view');
    const restored = fillPolygons.map(({ points: pts, fillStyle }) => ({
      points: pts.map(([x, y]) => [x, y] as [number, number]),
      fillStyle,
    }));
    expect(restored).toEqual(perspectiveSnapshot);
    wrapper.unmount();
  });

  it('projects parallel equal-size faces with equal widths and areas in orthographic mode', async () => {
    const blocks = Array.from({ length: 4 }, (_, i) => block(i, 100, 1));
    const wrapper = await mountFreshScene(makeView(1, 4, blocks));
    const button = wrapper.get('[data-testid="sculta-heatmap-projection"]');
    fillPolygons = [];
    await button.trigger('click');
    flushFrame();
    const tops = fillPolygons.filter(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(tops).toHaveLength(4);
    const area = (pts: [number, number][]) => {
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]!;
        const [x2, y2] = pts[(i + 1) % pts.length]!;
        sum += x1 * y2 - x2 * y1;
      }
      return Math.abs(sum) / 2;
    };
    const width = (pts: [number, number][]) => {
      const xs = pts.map(([x]) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    const areas = tops.map((polygon) => area(polygon.points));
    const widths = tops.map((polygon) => width(polygon.points));
    expect(areas.every((a) => a > 0 && Number.isFinite(a))).toBe(true);
    const avgArea = areas.reduce((sum, a) => sum + a, 0) / areas.length;
    const avgWidth = widths.reduce((sum, w) => sum + w, 0) / widths.length;
    expect(areas.every((a) => Math.abs(a - avgArea) / avgArea < 1e-6)).toBe(true);
    expect(widths.every((w) => Math.abs(w - avgWidth) / avgWidth < 1e-6)).toBe(true);
    wrapper.unmount();
  });

  it('keeps orthographic projection after reset and clears hover tooltip on toggle', async () => {
    const wrapper = await mountFreshScene(makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]));
    const host = wrapper.element as HTMLElement;
    const button = wrapper.get('[data-testid="sculta-heatmap-projection"]');
    const reset = wrapper.get('[data-testid="sculta-heatmap-reset"]');

    await button.trigger('click');
    flushFrame();
    fillPolygons = [];
    await reset.trigger('click');
    flushFrame();
    expect(button.attributes('aria-label')).toBe('Perspective view');
    expect(fillPolygons.length).toBeGreaterThan(0);

    const topFace = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(topFace).toBeDefined();
    const [hx, hy] = topFace!.points.reduce(
      ([sx, sy], [x, y]) => [sx + x / topFace!.points.length, sy + y / topFace!.points.length],
      [0, 0],
    );
    host.dispatchEvent(pointer('pointermove', hx, hy));
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).not.toBeNull();
    fillPolygons = [];
    await button.trigger('click');
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();
    expect(fillPolygons.length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('computeFitFocal returns finite values for degenerate inputs and differs by projection mode', () => {
    const degenerate = computeFitFocal(0, 0, 0, 0, 'perspective');
    expect(Number.isFinite(degenerate)).toBe(true);
    expect(degenerate).toBeGreaterThan(0);
    const degenerateOrtho = computeFitFocal(NaN, -1, NaN, Infinity, 'orthographic');
    expect(Number.isFinite(degenerateOrtho)).toBe(true);
    expect(degenerateOrtho).toBeGreaterThan(0);

    const radius = 2;
    const distance = radius * 2.6;
    const perspective = computeFitFocal(radius, distance, 268, 168, 'perspective');
    const orthographic = computeFitFocal(radius, distance, 268, 168, 'orthographic');
    expect(Number.isFinite(perspective)).toBe(true);
    expect(Number.isFinite(orthographic)).toBe(true);
    expect(orthographic).toBeGreaterThan(perspective);
    expect(orthographic / perspective).toBeCloseTo(
      distance / Math.sqrt(distance * distance - radius * radius),
      10,
    );
  });

  it('clips polygons against the near plane before projection', () => {
    const near = 1;
    const clipped = clipPolygonNear(
      [
        { x: 0, y: 0, depth: 0 },
        { x: 2, y: 0, depth: 0 },
        { x: 2, y: 2, depth: 2 },
        { x: 0, y: 2, depth: 2 },
      ],
      near,
    );
    expect(clipped).toHaveLength(4);
    expect(clipped.every((point) => point.depth >= near)).toBe(true);
    const atNear = clipped.filter((point) => point.depth === near);
    expect(atNear).toHaveLength(2);
    expect(atNear.map((point) => point.x).sort((a, b) => a - b)).toEqual([0, 2]);
    expect(atNear.every((point) => Math.abs(point.y - 1) < 1e-9)).toBe(true);
    expect(
      clipPolygonNear(
        [
          { x: 0, y: 0, depth: 0 },
          { x: 1, y: 0, depth: 0 },
          { x: 1, y: 1, depth: 0 },
        ],
        NEAR_PLANE,
      ),
    ).toEqual([]);
    const front = [
      { x: 0, y: 0, depth: 1 },
      { x: 1, y: 0, depth: 1 },
      { x: 1, y: 1, depth: 1 },
    ];
    expect(clipPolygonNear(front, NEAR_PLANE)).toEqual(front);
  });

  it('culls column faces whose normal points away from the camera position', async () => {
    const wrapper = await mountFreshScene(makeView(1, 1, [block(0, 100, 1)]));
    const host = wrapper.element as HTMLElement;
    const fills = () => fillPolygons.map((polygon) => polygon.fillStyle);
    expect(fills()).toContain('rgb(48, 78, 135)');
    expect(fills()).toContain('rgb(37, 60, 104)');
    expect(fills()).toContain('rgb(61, 100, 173)');
    expect(fills()).not.toContain('rgb(41, 68, 118)');
    expect(fills()).not.toContain('rgb(32, 52, 90)');

    host.dispatchEvent(pointer('pointerdown', 100, 100));
    fillPolygons = [];
    host.dispatchEvent(pointer('pointermove', -50, 100));
    flushFrame();
    expect(fills()).toContain('rgb(41, 68, 118)');
    expect(fills()).not.toContain('rgb(48, 78, 135)');
    expect(fills()).toContain('rgb(37, 60, 104)');

    fillPolygons = [];
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    host.dispatchEvent(pointer('pointermove', 100, -900));
    flushFrame();
    expect(fills()).not.toContain('rgb(61, 100, 173)');
    expect(fills().length).toBeGreaterThanOrEqual(2);
    host.dispatchEvent(pointer('pointerup', 100, -900));
    wrapper.unmount();
  });

  it('normalizes wheel deltaMode (pixel, line, page) and clamps one zoom step', async () => {
    const view = makeView(2, 2, [block(0, 100, 1)]);
    const wrapper = await mountFreshScene(view);
    const host = wrapper.element as HTMLElement;
    const resetButton = wrapper.get('[data-testid="sculta-heatmap-reset"]');
    const paintAfter = async (init: WheelEventInit) => {
      await resetButton.trigger('click');
      flushFrame();
      points = [];
      host.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }));
      flushFrame();
      return points.map(([x, y]) => [x, y] as [number, number]);
    };
    const pixel = await paintAfter({ deltaY: -100, deltaMode: 0 });
    const line = await paintAfter({ deltaY: -100 / 16, deltaMode: 1 });
    const page = await paintAfter({ deltaY: -100 / 200, deltaMode: 2 });
    expect(line).toEqual(pixel);
    expect(page).toEqual(pixel);
    const huge = await paintAfter({ deltaY: -100000, deltaMode: 0 });
    const clamped = await paintAfter({ deltaY: -600, deltaMode: 0 });
    expect(huge).toEqual(clamped);
    wrapper.unmount();
  });

  it('clears the hover tooltip when the container resizes or devicePixelRatio changes', async () => {
    const wrapper = await mountScene(makeView(1, 1, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const tip = () => document.querySelector('[data-testid="sculta-heat-tooltip"]');
    const topFace = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(topFace).toBeDefined();
    const [hx, hy] = topFace!.points.reduce(
      ([sx, sy], [x, y]) => [sx + x / topFace!.points.length, sy + y / topFace!.points.length],
      [0, 0],
    );
    host.dispatchEvent(pointer('pointermove', hx, hy));
    flushFrame();
    await nextTick();
    expect(tip()).not.toBeNull();
    resizeCallbacks[resizeCallbacks.length - 1]!([], {} as ResizeObserver);
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();

    host.dispatchEvent(pointer('pointermove', hx, hy));
    flushFrame();
    await nextTick();
    expect(tip()).not.toBeNull();
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    window.dispatchEvent(new Event('resize'));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    wrapper.unmount();
  });

  it('draws a flat board when the view has zero cells', async () => {
    const wrapper = await mountScene(makeView(4, 4, []));
    calls = { clear: 0, fills: 0, strokes: 0 };
    resizeCallbacks[0]!([], {} as ResizeObserver);
    flushFrame();
    expect(calls.clear).toBe(1);
    expect(calls.fills).toBe(1);
    expect(calls.strokes).toBe(1);
    wrapper.unmount();
  });

  it('orbits the camera on pointer drag with pointer capture, cursor state and cleanup', async () => {
    const wrapper = await mountScene(makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const setCapture = vi.fn();
    const releaseCapture = vi.fn();
    Object.defineProperty(host, 'setPointerCapture', { configurable: true, value: setCapture });
    Object.defineProperty(host, 'releasePointerCapture', { configurable: true, value: releaseCapture });
    Object.defineProperty(host, 'hasPointerCapture', { configurable: true, value: () => true });

    const before = points.map(([x, y]) => [x, y] as [number, number]);
    calls = { clear: 0, fills: 0, strokes: 0 };
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    expect(setCapture).toHaveBeenCalledWith(1);
    await nextTick();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(true);
    points = [];
    host.dispatchEvent(pointer('pointermove', 140, 115));
    flushFrame();
    expect(calls.clear).toBe(1);
    expect(points.length).toBeGreaterThan(0);
    expect(points).not.toEqual(before);
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(true);

    host.dispatchEvent(pointer('pointerup', 140, 115));
    expect(releaseCapture).toHaveBeenCalledWith(1);
    await nextTick();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(false);
    wrapper.unmount();
  });

  it('ignores a second pointer while a drag is active', async () => {
    const wrapper = await mountScene(makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const setCapture = vi.fn();
    const releaseCapture = vi.fn();
    Object.defineProperty(host, 'setPointerCapture', { configurable: true, value: setCapture });
    Object.defineProperty(host, 'releasePointerCapture', { configurable: true, value: releaseCapture });
    Object.defineProperty(host, 'hasPointerCapture', { configurable: true, value: () => true });
    const top = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(top).toBeDefined();
    const hx = top!.points.reduce((sum, [px]) => sum + px, 0) / top!.points.length;
    const hy = top!.points.reduce((sum, [, py]) => sum + py, 0) / top!.points.length;

    host.dispatchEvent(pointer('pointerdown', 100, 100));
    expect(setCapture).toHaveBeenCalledTimes(1);
    expect(setCapture).toHaveBeenLastCalledWith(1);

    // A second pointer cannot replace the active drag or capture it.
    host.dispatchEvent(pointer('pointerdown', 160, 100, { pointerId: 2 }));
    expect(setCapture).toHaveBeenCalledTimes(1);
    expect(setCapture).toHaveBeenLastCalledWith(1);

    // A second pointer move over a column neither paints hover nor rotates the camera.
    calls = { clear: 0, fills: 0, strokes: 0 };
    points = [];
    host.dispatchEvent(pointer('pointermove', hx, hy, { pointerId: 2 }));
    flushFrame();
    await nextTick();
    expect(points).toEqual([]);
    expect(calls.clear).toBe(0);
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();

    // A second pointer up does not end the first pointer's drag.
    host.dispatchEvent(pointer('pointerup', hx, hy, { pointerId: 2 }));
    await nextTick();
    expect(releaseCapture).not.toHaveBeenCalled();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(true);

    host.dispatchEvent(pointer('pointermove', 140, 115));
    flushFrame();
    expect(calls.clear).toBe(1);
    expect(points.length).toBeGreaterThan(0);
    host.dispatchEvent(pointer('pointerup', 140, 115));
    expect(releaseCapture).toHaveBeenCalledWith(1);
    await nextTick();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(false);
    wrapper.unmount();
  });

  it('zooms with wheel deltas and clamps the scale', async () => {
    const wrapper = await mountScene(makeView(2, 2, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const spread = () => {
      const xs = points.map(([x]) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    const before = spread();
    calls = { clear: 0, fills: 0, strokes: 0 };
    points = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    flushFrame();
    expect(calls.clear).toBe(1);
    const zoomedIn = spread();
    expect(zoomedIn).toBeGreaterThan(before);

    // Massive further zoom-in hits the max clamp and becomes idempotent.
    points = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100000, bubbles: true, cancelable: true }));
    flushFrame();
    const maxZoom = points.map(([x, y]) => [x, y] as [number, number]);
    points = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100000, bubbles: true, cancelable: true }));
    flushFrame();
    expect(points).toEqual(maxZoom);
    expect(Number.isFinite(spread())).toBe(true);
    wrapper.unmount();
  });

  it('shows the hover tooltip for a block and clears it on leave and view change', async () => {
    const view = {
      ...makeView(1, 1, [block(0, 1234, 1)]),
      baseAddress: 0x100,
      cellSize: 128,
    };
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;

    host.dispatchEvent(pointer('pointermove', 170, 100));
    await nextTick();
    const tip = document.querySelector('[data-testid="sculta-heat-tooltip"]');
    expect(tip).not.toBeNull();
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-address"]')!.textContent).toContain(
      'Start Address',
    );
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-address-value"]')!.textContent).toBe(
      '0x100',
    );
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-cell-size"]')!.textContent).toContain(
      'Cell Size',
    );
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-cell-size-value"]')!.textContent).toBe(
      '128 Bytes',
    );
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-accesses"]')!.textContent).toContain(
      'Access Count',
    );
    expect(tip!.querySelector('[data-testid="sculta-heat-tip-accesses-value"]')!.textContent).toBe(
      '1,234',
    );

    host.dispatchEvent(pointer('pointerleave', 170, 100));
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();

    host.dispatchEvent(pointer('pointermove', 170, 100));
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).not.toBeNull();
    await wrapper.setProps({ view: makeView(1, 1, [block(0, 0, 0)]) });
    await nextTick();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-HEAT-015: shows a crosshair cursor and keeps it while dragging', async () => {
    const wrapper = await mountScene(makeView(2, 2, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    expect(host.style.cursor).toBe('crosshair');
    expect(getComputedStyle(host).cursor).toBe('crosshair');

    host.dispatchEvent(pointer('pointerdown', 100, 100));
    await nextTick();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(true);
    expect(host.style.cursor).toBe('crosshair');
    expect(getComputedStyle(host).cursor).toBe('crosshair');

    host.dispatchEvent(pointer('pointerup', 100, 100));
    await nextTick();
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(false);
    expect(host.style.cursor).toBe('crosshair');
    wrapper.unmount();
  });

  it('PR-HEAT-015: highlights only the hovered column and clears it on leave, drag, wheel and view change', async () => {
    const view = makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const tip = () => document.querySelector('[data-testid="sculta-heat-tooltip"]');
    const highlightCalls = () =>
      strokeCalls.filter((call) => call.strokeStyle === '#ffffff' && call.lineWidth === 2);
    const repaint = () => {
      fillPolygons = [];
      strokeCalls = [];
      resizeCallbacks[0]!([], {} as ResizeObserver);
      flushFrame();
    };
    const maxTopCenter = (): [number, number] => {
      const top = fillPolygons.find(
        (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
      );
      expect(top).toBeDefined();
      const x = top!.points.reduce((sum, [px]) => sum + px, 0) / top!.points.length;
      const y = top!.points.reduce((sum, [, py]) => sum + py, 0) / top!.points.length;
      return [x, y];
    };
    const hoverMax = async () => {
      const [x, y] = maxTopCenter();
      host.dispatchEvent(pointer('pointermove', x, y));
      flushFrame();
      await nextTick();
    };

    repaint();
    strokeCalls = [];
    await hoverMax();
    expect(tip()).not.toBeNull();
    expect(highlightCalls()).toHaveLength(3);

    strokeCalls = [];
    host.dispatchEvent(pointer('pointermove', 0, 0));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);

    await hoverMax();
    expect(tip()).not.toBeNull();
    strokeCalls = [];
    host.dispatchEvent(pointer('pointerleave', 0, 0));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);

    await hoverMax();
    expect(tip()).not.toBeNull();
    strokeCalls = [];
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);
    host.dispatchEvent(pointer('pointerup', 100, 100));
    await nextTick();

    await hoverMax();
    expect(tip()).not.toBeNull();
    strokeCalls = [];
    await wrapper.setProps({ view: makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]) });
    await nextTick();
    await nextTick();
    flushFrame();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);

    await hoverMax();
    expect(tip()).not.toBeNull();
    strokeCalls = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);

    repaint();
    strokeCalls = [];
    await hoverMax();
    expect(tip()).not.toBeNull();
    expect(highlightCalls()).toHaveLength(3);
    wrapper.unmount();
    expect(tip()).toBeNull();
  });

  it('releases pointer capture and stops painting after unmount', async () => {
    const wrapper = await mountScene(makeView(2, 2, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const setCapture = vi.fn();
    const releaseCapture = vi.fn();
    Object.defineProperty(host, 'setPointerCapture', { configurable: true, value: setCapture });
    Object.defineProperty(host, 'releasePointerCapture', { configurable: true, value: releaseCapture });
    Object.defineProperty(host, 'hasPointerCapture', { configurable: true, value: () => true });

    host.dispatchEvent(pointer('pointerdown', 100, 100));
    expect(setCapture).toHaveBeenCalledWith(1);
    wrapper.unmount();
    expect(releaseCapture).toHaveBeenCalledWith(1);

    calls = { clear: 0, fills: 0, strokes: 0 };
    host.dispatchEvent(pointer('pointermove', 140, 115));
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(calls.clear).toBe(0);
  });

  it('clears the canvas without drawing for a blank view', async () => {
    const wrapper = await mountScene(null);
    const canvas = wrapper.get('[data-testid="sculta-heatmap-canvas"]').element as HTMLCanvasElement;
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(400);
    calls = { clear: 0, fills: 0, strokes: 0 };
    resizeCallbacks[0]!([], {} as ResizeObserver);
    flushFrame();
    expect(calls.clear).toBe(1);
    expect(calls.fills).toBe(0);
    expect(calls.strokes).toBe(0);
    wrapper.unmount();
  });

  it('fits the single scene inside the canvas after rotating yaw and steepening pitch', async () => {
    const blocks = Array.from({ length: 64 }, (_, i) =>
      block(i, i === 0 ? 100 : i === 63 ? 50 : 0, i === 0 ? 1 : i === 63 ? 0.5 : 0),
    );
    const wrapper = await mountFreshScene(makeView(8, 8, blocks));
    const host = wrapper.element as HTMLElement;
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    points = [];
    host.dispatchEvent(pointer('pointermove', 220, 900));
    flushFrame();
    expectPointsInCanvas(300, 200);
    host.dispatchEvent(pointer('pointerup', 220, 900));
    wrapper.unmount();
  });

  it('paints a tall rear single column before a nearer short column after rotation', async () => {
    const view = makeView(2, 2, [
      block(0, 0, 0),
      block(1, 10, 0.1),
      block(2, 100, 1),
      block(3, 0, 0),
    ]);
    const wrapper = await mountFreshScene(view);
    const host = wrapper.element as HTMLElement;
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    points = [];
    fillPolygons = [];
    host.dispatchEvent(pointer('pointermove', 110, 100));
    flushFrame();
    const tallTop = fillPolygons.findIndex(
      (p) => p.fillStyle === 'rgb(61, 100, 173)' && p.points.length === 4,
    );
    const shortTop = fillPolygons.findIndex(
      (p) => p.fillStyle === 'rgb(164, 188, 246)' && p.points.length === 4,
    );
    expect(tallTop).toBeGreaterThanOrEqual(0);
    expect(shortTop).toBeGreaterThan(tallTop);
    host.dispatchEvent(pointer('pointerup', 110, 100));
    wrapper.unmount();
  });

  function keydown(key: string, extra: KeyboardEventInit = {}) {
    return new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  }

  function singlePaintPoints(): [number, number][] {
    points = [];
    resizeCallbacks[resizeCallbacks.length - 1]!([], {} as ResizeObserver);
    flushFrame();
    return points.map(([x, y]) => [x, y] as [number, number]);
  }

  it('PR-HEAT-015: reset button restores default camera and never starts a drag', async () => {
    const view = makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const setCapture = vi.fn();
    Object.defineProperty(host, 'setPointerCapture', { configurable: true, value: setCapture });
    const initial = singlePaintPoints();
    const resetButton = wrapper.get('[data-testid="sculta-heatmap-reset"]');
    expect(resetButton.element.tagName).toBe('BUTTON');
    expect(resetButton.attributes('aria-label')).toBe('Reset view');

    host.dispatchEvent(pointer('pointerdown', 100, 100));
    host.dispatchEvent(pointer('pointermove', 160, 130));
    host.dispatchEvent(pointer('pointerup', 160, 130));
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    points = [];
    resetButton.element.dispatchEvent(pointer('pointerdown', 260, 20));
    await nextTick();
    expect(setCapture).toHaveBeenCalledTimes(1);
    expect(host.classList.contains('pr-sculta-heat--dragging')).toBe(false);

    points = [];
    await resetButton.trigger('click');
    flushFrame();
    expect(points.map(([x, y]) => [x, y] as [number, number])).toEqual(initial);
    wrapper.unmount();
  });

  it('PR-HEAT-015: pointermove over reset button never hovers columns behind it', async () => {
    const view = makeView(1, 1, [block(0, 1234, 1)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const tip = () => document.querySelector('[data-testid="sculta-heat-tooltip"]');
    const highlightCalls = () =>
      strokeCalls.filter((call) => call.strokeStyle === '#ffffff' && call.lineWidth === 2);
    const resetButton = wrapper.get('[data-testid="sculta-heatmap-reset"]');
    const hitX = 170;
    const hitY = 100;

    host.dispatchEvent(pointer('pointermove', hitX, hitY));
    flushFrame();
    await nextTick();
    expect(tip()).not.toBeNull();

    strokeCalls = [];
    resetButton.element.dispatchEvent(pointer('pointermove', hitX, hitY));
    flushFrame();
    await nextTick();
    expect(tip()).toBeNull();
    expect(highlightCalls()).toHaveLength(0);
    wrapper.unmount();
  });

  it('PR-HEAT-015: keyboard arrows rotate, clear hover tip and prevent default only when handled', async () => {
    const view = makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const initial = points.map(([x, y]) => [x, y] as [number, number]);

    const right = keydown('ArrowRight');
    host.dispatchEvent(right);
    flushFrame();
    expect(right.defaultPrevented).toBe(true);
    expect(points.map(([x, y]) => [x, y] as [number, number])).not.toEqual(initial);

    const beforeLeft = points.map(([x, y]) => [x, y] as [number, number]);
    const left = keydown('ArrowLeft');
    host.dispatchEvent(left);
    flushFrame();
    expect(left.defaultPrevented).toBe(true);
    expect(points.map(([x, y]) => [x, y] as [number, number])).not.toEqual(beforeLeft);

    const beforeUp = points.map(([x, y]) => [x, y] as [number, number]);
    const up = keydown('ArrowUp');
    host.dispatchEvent(up);
    flushFrame();
    expect(up.defaultPrevented).toBe(true);
    expect(points.map(([x, y]) => [x, y] as [number, number])).not.toEqual(beforeUp);

    const beforeDown = points.map(([x, y]) => [x, y] as [number, number]);
    const down = keydown('ArrowDown');
    host.dispatchEvent(down);
    flushFrame();
    expect(down.defaultPrevented).toBe(true);
    expect(points.map(([x, y]) => [x, y] as [number, number])).not.toEqual(beforeDown);

    const unhandled = keydown('a');
    host.dispatchEvent(unhandled);
    expect(unhandled.defaultPrevented).toBe(false);

    const modified = keydown('ArrowRight', { ctrlKey: true });
    host.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(false);

    host.dispatchEvent(pointer('pointermove', 170, 100));
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).not.toBeNull();
    points = [];
    host.dispatchEvent(keydown('ArrowRight'));
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-HEAT-015: keyboard plus/minus zoom and Home/0 reset the view', async () => {
    const view = makeView(2, 2, [block(0, 100, 1)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const spread = () => {
      const xs = points.map(([x]) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    const initial = singlePaintPoints();
    const before = spread();

    for (const key of ['+', '=']) {
      points = [];
      const event = keydown(key, { shiftKey: key === '+' });
      host.dispatchEvent(event);
      flushFrame();
      expect(event.defaultPrevented).toBe(true);
      expect(spread()).toBeGreaterThan(before);
    }

    for (const key of ['-', '_']) {
      points = [];
      const event = keydown(key, { shiftKey: key === '_' });
      host.dispatchEvent(event);
      flushFrame();
      expect(event.defaultPrevented).toBe(true);
    }
    points = [];
    host.dispatchEvent(keydown('-'));
    flushFrame();
    expect(spread()).toBeLessThan(before);

    host.dispatchEvent(keydown('ArrowRight'));
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true, cancelable: true }));
    flushFrame();
    points = [];
    host.dispatchEvent(keydown('Home'));
    flushFrame();
    expect(points.map(([x, y]) => [x, y] as [number, number])).toEqual(initial);

    host.dispatchEvent(keydown('ArrowLeft'));
    flushFrame();
    points = [];
    host.dispatchEvent(keydown('0'));
    flushFrame();
    expect(points.map(([x, y]) => [x, y] as [number, number])).toEqual(initial);
    wrapper.unmount();
  });

  it('PR-HEAT-015: scene is focusable with keyboard instructions and resets after remount', async () => {
    const view = makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const initial = singlePaintPoints();
    expect(host.getAttribute('tabindex')).toBe('0');
    expect(host.getAttribute('aria-keyshortcuts')).toContain('ArrowLeft');
    expect(host.getAttribute('aria-keyshortcuts')).toContain('Home');
    expect(host.getAttribute('aria-keyshortcuts')).toContain('0');
    const describedBy = host.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toContain('Arrow keys rotate');

    host.focus();
    expect(document.activeElement).toBe(host);
    host.dispatchEvent(keydown('ArrowRight'));
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    flushFrame();
    points = [];
    host.dispatchEvent(keydown('ArrowRight'));
    flushFrame();
    expect(points.map(([x, y]) => [x, y] as [number, number])).not.toEqual(initial);
    wrapper.unmount();

    const reopened = await mountScene(view, 300, 200, 2);
    expect(singlePaintPoints()).toEqual(initial);
    reopened.unmount();
  });


  it('PR-HEAT-017: coalesces rapid repaints through requestAnimationFrame and paints the final camera state', async () => {
    const view = makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;

    calls = { clear: 0, fills: 0, strokes: 0 };
    points = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    host.dispatchEvent(keydown('ArrowRight'));
    expect(pendingFrames()).toBe(1);
    expect(calls.clear).toBe(0);
    flushFrame();
    expect(calls.clear).toBe(1);
    const batched = points.map(([x, y]) => [x, y] as [number, number]);

    const resetButton = wrapper.get('[data-testid="sculta-heatmap-reset"]');
    await resetButton.trigger('click');
    flushFrame();

    calls = { clear: 0, fills: 0, strokes: 0 };
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    flushFrame();
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }));
    flushFrame();
    points = [];
    host.dispatchEvent(keydown('ArrowRight'));
    flushFrame();
    expect(calls.clear).toBe(3);
    const sequential = points.map(([x, y]) => [x, y] as [number, number]);
    expect(batched).toEqual(sequential);
    wrapper.unmount();
  });

  it('PR-HEAT-017: reuses cached projected geometry for hover and invalidates on camera, size, DPR and view changes', async () => {
    const view = makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const snapshot = () =>
      fillPolygons.map(({ points: pts, fillStyle }) => ({
        points: pts.map(([x, y]) => [x, y] as [number, number]),
        fillStyle,
      }));
    const initial = snapshot();
    const topFace = fillPolygons.find(
      (polygon) => polygon.fillStyle === 'rgb(61, 100, 173)' && polygon.points.length === 4,
    );
    expect(topFace).toBeDefined();
    const [hx, hy] = topFace!.points.reduce(
      ([sx, sy], [x, y]) => [sx + x / topFace!.points.length, sy + y / topFace!.points.length],
      [0, 0],
    );
    fillPolygons = [];
    host.dispatchEvent(pointer('pointermove', hx, hy));
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).not.toBeNull();
    expect(snapshot()).toEqual(initial);

    host.dispatchEvent(pointer('pointerleave', 0, 0));
    flushFrame();
    await nextTick();
    fillPolygons = [];
    host.dispatchEvent(keydown('ArrowRight'));
    flushFrame();
    const yawed = snapshot();
    expect(yawed).not.toEqual(initial);

    fillPolygons = [];
    host.dispatchEvent(keydown('ArrowUp'));
    flushFrame();
    const pitched = snapshot();
    expect(pitched).not.toEqual(yawed);

    fillPolygons = [];
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    flushFrame();
    const zoomed = snapshot();
    expect(zoomed).not.toEqual(pitched);

    fillPolygons = [];
    host.dispatchEvent(keydown('Home'));
    flushFrame();
    const reset = snapshot();
    expect(reset).toEqual(initial);

    fillPolygons = [];
    Object.defineProperty(host, 'clientWidth', { configurable: true, get: () => 400 });
    resizeCallbacks[resizeCallbacks.length - 1]!([], {} as ResizeObserver);
    flushFrame();
    const resized = snapshot();
    expect(resized).not.toEqual(reset);

    calls = { clear: 0, fills: 0, strokes: 0 };
    const canvas = wrapper.get('[data-testid="sculta-heatmap-canvas"]').element as HTMLCanvasElement;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    window.dispatchEvent(new Event('resize'));
    flushFrame();
    expect(canvas.width).toBe(1200);
    expect(calls.clear).toBe(1);

    fillPolygons = [];
    await wrapper.setProps({ view: makeView(2, 2, [block(0, 100, 1), block(3, 50, 0.5)]) });
    await nextTick();
    await nextTick();
    flushFrame();
    expect(fillPolygons.length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('PR-HEAT-017: cancels a pending paint frame on unmount', async () => {
    const view = makeView(2, 2, [block(0, 100, 1)]);
    const wrapper = await mountScene(view, 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    calls = { clear: 0, fills: 0, strokes: 0 };
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(pendingFrames()).toBe(1);
    wrapper.unmount();
    expect(pendingFrames()).toBe(0);
    flushFrame();
    expect(calls.clear).toBe(0);
  });

  it('PR-HEAT-017: rejects points inside a face AABB but outside the face polygon', async () => {
    const wrapper = await mountScene(makeView(1, 1, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const faces = fillPolygons.filter((polygon) => polygon.fillStyle !== '#303f5e');
    expect(faces.length).toBeGreaterThan(0);
    const inPolygon = (x: number, y: number, polygon: [number, number][]): boolean => {
      let inside = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i]!;
        const [xj, yj] = polygon[j]!;
        const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        if (intersect) inside = !inside;
      }
      return inside;
    };
    const hitFace = faces[0]!;
    const hx = hitFace.points.reduce((sum, [x]) => sum + x, 0) / hitFace.points.length;
    const hy = hitFace.points.reduce((sum, [, y]) => sum + y, 0) / hitFace.points.length;
    host.dispatchEvent(pointer('pointermove', hx, hy));
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).not.toBeNull();
    host.dispatchEvent(pointer('pointerleave', 0, 0));
    flushFrame();
    await nextTick();

    let miss: [number, number] | null = null;
    outer: for (const face of faces) {
      const xs = face.points.map(([x]) => x);
      const ys = face.points.map(([, y]) => y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      for (let ix = 0; ix <= 10 && !miss; ix++) {
        for (let iy = 0; iy <= 10 && !miss; iy++) {
          const x = minX + ((maxX - minX) * ix) / 10;
          const y = minY + ((maxY - minY) * iy) / 10;
          if (!faces.some((other) => inPolygon(x, y, other.points))) {
            miss = [x, y];
            break outer;
          }
        }
      }
    }
    expect(miss).not.toBeNull();
    host.dispatchEvent(pointer('pointermove', miss![0], miss![1]));
    flushFrame();
    await nextTick();
    expect(document.querySelector('[data-testid="sculta-heat-tooltip"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-HEAT-017: invalidates cached geometry on in-place view data edits', async () => {
    const view = reactive(makeView(2, 1, [block(0, 100, 1), block(1, 50, 0.5)]));
    const wrapper = await mountScene(view, 300, 200, 2);
    const before = fillPolygons.map(({ points, fillStyle }) => ({
      points: points.map(([x, y]) => [x, y] as [number, number]),
      fillStyle,
    }));
    fillPolygons = [];
    view.blocks[1]!.accessCount = 25;
    view.blocks[1]!.intensity = 0.25;
    await nextTick();
    await nextTick();
    flushFrame();
    const after = fillPolygons.map(({ points, fillStyle }) => ({ points, fillStyle }));
    expect(after.length).toBeGreaterThan(0);
    expect(after).not.toEqual(before);
    wrapper.unmount();
  });

  it('hides shared internal side faces between equal-height adjacent columns in both projections', async () => {
    const wrapper = await mountFreshScene(
      makeView(2, 1, [block(0, 100, 1), block(1, 100, 1)]),
    );
    const checkEqualColumns = () => {
      const rightFaces = fillPolygons.filter((p) => p.fillStyle === 'rgb(48, 78, 135)');
      const leftFaces = fillPolygons.filter((p) => p.fillStyle === 'rgb(37, 60, 104)');
      const topFaces = fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(61, 100, 173)' && p.points.length === 4,
      );
      expect(topFaces).toHaveLength(2);
      // Only the exterior right face of column 1 survives; the shared face collapses.
      expect(rightFaces).toHaveLength(1);
      expect(leftFaces).toHaveLength(2);
      expect(fillPolygons.filter((p) => p.fillStyle === '#303f5e')).toHaveLength(1);
    };
    checkEqualColumns();
    fillPolygons = [];
    await wrapper.get('[data-testid="sculta-heatmap-projection"]').trigger('click');
    flushFrame();
    checkEqualColumns();
    wrapper.unmount();
  });

  it('emits only the exposed upper band between unequal-height adjacent columns', async () => {
    const wrapper = await mountFreshScene(
      makeView(2, 1, [block(0, 100, 1), block(1, 25, 0.25)]),
    );
    const yExtent = (polygon: { points: [number, number][] }) => {
      const ys = polygon.points.map(([, y]) => y);
      return Math.max(...ys) - Math.min(...ys);
    };
    const checkUnequalColumns = () => {
      const tallRight = fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(48, 78, 135)' && p.points.length === 4,
      );
      const tallLeft = fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(37, 60, 104)' && p.points.length === 4,
      );
      const shortRight = fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(115, 136, 183)' && p.points.length === 4,
      );
      expect(tallRight).toHaveLength(1);
      expect(tallLeft).toHaveLength(1);
      expect(shortRight).toHaveLength(1);
      // The shared face is clipped to its exposed 3/4 band, below the full 6-unit side.
      expect(yExtent(tallRight[0]!)).toBeLessThan(yExtent(tallLeft[0]!) * 0.9);
    };
    checkUnequalColumns();
    fillPolygons = [];
    await wrapper.get('[data-testid="sculta-heatmap-projection"]').trigger('click');
    flushFrame();
    checkUnequalColumns();
    wrapper.unmount();
  });

  it('keeps full exterior and zero-neighbor side faces', async () => {
    const interiorWrapper = await mountFreshScene(
      makeView(2, 1, [block(0, 100, 1), block(1, 0, 0)]),
    );
    const rightFaces = () =>
      fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(48, 78, 135)' && p.points.length === 4,
      );
    expect(rightFaces()).toHaveLength(1);
    expect(fillPolygons.filter((p) => p.fillStyle === '#3b4a6b')).toHaveLength(1);
    interiorWrapper.unmount();

    fillPolygons = [];
    const exteriorWrapper = await mountFreshScene(makeView(1, 1, [block(0, 100, 1)]));
    expect(rightFaces()).toHaveLength(1);
    expect(
      fillPolygons.filter(
        (p) => p.fillStyle === 'rgb(37, 60, 104)' && p.points.length === 4,
      ),
    ).toHaveLength(1);
    exteriorWrapper.unmount();
  });

  it('announces the grid label once on the canvas and not on the group host', async () => {
    const wrapper = await mountScene(makeView(1, 1, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    const canvas = host.querySelector('[role="img"]');
    const canvasLabel = canvas?.getAttribute('aria-label');
    expect(host.getAttribute('role')).toBe('group');
    expect(canvas?.tagName).toBe('CANVAS');
    expect(canvasLabel).toBeTruthy();
    expect(host.getAttribute('aria-label')).toBeNull();
    expect(host.getAttribute('aria-label')).not.toBe(canvasLabel);
    wrapper.unmount();
  });

  it('PR-HEAT-015: pointerdown focuses the scene and keeps reset button outside role=img', async () => {
    const wrapper = await mountScene(makeView(1, 1, [block(0, 100, 1)]), 300, 200, 2);
    const host = wrapper.element as HTMLElement;
    host.blur();
    host.dispatchEvent(pointer('pointerdown', 100, 100));
    expect(document.activeElement).toBe(host);
    const canvas = host.querySelector('[role="img"]');
    expect(canvas?.tagName).toBe('CANVAS');
    expect(host.querySelector('[data-testid="sculta-heatmap-reset"]')?.closest('[role="img"]')).toBeNull();
    wrapper.unmount();
  });

});
