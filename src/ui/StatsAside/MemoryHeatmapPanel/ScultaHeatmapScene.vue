<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch, type CSSProperties } from 'vue';
import { t } from '../../../i18n';
import type {
  MemoryHeatmapBlock,
  MemoryHeatmapView,
} from '../../../domain/types';
import { FIXED_TIP_OFFSET_PX, placeFixedTip } from '../../placeFixedTip';

/**
 * Canvas 2D axonometric board + extruded columns for one memory heat view.
 * Colors match MemoryHeatmapPanel's Free→Used Access Count legend.
 */
const props = withDefaults(
  defineProps<{
    view: MemoryHeatmapView | null;
    locale?: string;
  }>(),
  { locale: undefined },
);

const hostEl = ref<HTMLElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);
let resizeObserver: ResizeObserver | null = null;
let dprCleanup: (() => void) | null = null;

const FILL_LO = [0xaf, 0xc6, 0xfe] as const;
const FILL_HI = [0x3d, 0x64, 0xad] as const;
const BOARD_FILL = '#303f5e';
const BOARD_STROKE = '#6e798d';
/** Flat marker for cells whose block exists but has zero accesses. */
const EMPTY_CELL_FILL = '#3b4a6b';
/** Half-extent of an empty tile, inset from the cell edge so gaps stay visible. */
const EMPTY_TILE_HALF = 0.42;
const MAX_HEIGHT_UNITS = 6;
const SIDE_RIGHT_SHADE = 0.78;
const SIDE_LEFT_SHADE = 0.6;
const SIDE_BACK_RIGHT_SHADE = 0.68;
const SIDE_BACK_LEFT_SHADE = 0.52;

const DEFAULT_YAW = Math.PI / 4;
const DEFAULT_PITCH = Math.PI / 6;
const PITCH_MIN = 0.12;
const PITCH_MAX = Math.PI / 2 - 0.08;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3.5;
const ROTATE_SPEED = 0.01;
const PITCH_SPEED = 0.008;
const KEY_ROTATE_STEP = 0.12;
const KEY_PITCH_STEP = 0.08;
const KEY_ZOOM_FACTOR = 1.15;
const WHEEL_ZOOM_SPEED = 0.0015;
/** World height unit chosen so the default view matches the original axonometric height. */
const HEIGHT_SCALE =
  (MAX_HEIGHT_UNITS * 0.5) / (Math.SQRT2 * Math.cos(DEFAULT_PITCH));
const TIP_EST_W = 220;
const TIP_EST_H = 88;

let cameraYaw = DEFAULT_YAW;
let cameraPitch = DEFAULT_PITCH;
let cameraZoom = 1;
const keyboardHintId = useId();
const dragging = ref(false);
let dragState: { pointerId: number; lastX: number; lastY: number } | null = null;

type Point2D = [number, number];

type SceneFace = {
  points: Point2D[];
  fill: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

type SceneColumn = {
  hitKey: string;
  blockIndex: number;
  col: number;
  row: number;
  norm: number;
  depth: number;
  faces: SceneFace[];
  view: MemoryHeatmapView;
};

type SceneBoard = {
  points: Point2D[];
  fill: string;
};

type SceneGeometry = {
  columns: SceneColumn[];
  boards: SceneBoard[];
};

let sceneCache: {
  view: MemoryHeatmapView | null;
  yaw: number;
  pitch: number;
  zoom: number;
  cssW: number;
  cssH: number;
  dpr: number;
  scene: SceneGeometry | null;
} | null = null;
let paintRaf: number | null = null;
let unmounted = false;

const tipContent = ref<{
  hitKey: string;
  blockIndex: number;
  startAddress: string;
  cellSize: number;
  accessCount: number;
} | null>(null);
const tipPointer = ref({ x: 0, y: 0 });
const hoveredKey = ref<string | null>(null);

const gridLabel = computed(() =>
  t('memoryHeatGridLabel', props.locale)
    .replace(
      '{used}',
      String(props.view?.blocks.filter((b) => b.state === 'withData').length ?? 0),
    )
    .replace('{total}', String(props.view?.blocks.length ?? 0)),
);

const tipStyle = computed<CSSProperties>(() => {
  if (!tipContent.value) {
    return { position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto' };
  }
  const pos = placeFixedTip({
    x: tipPointer.value.x,
    y: tipPointer.value.y,
    tipW: TIP_EST_W,
    tipH: TIP_EST_H,
    viewportW: typeof window !== 'undefined' ? window.innerWidth : 1024,
    viewportH: typeof window !== 'undefined' ? window.innerHeight : 768,
    offset: FIXED_TIP_OFFSET_PX,
  });
  return {
    position: 'fixed',
    zIndex: 1000,
    left: pos.left == null ? 'auto' : `${pos.left}px`,
    right: pos.right == null ? 'auto' : `${pos.right}px`,
    top: pos.top == null ? 'auto' : `${pos.top}px`,
    bottom: pos.bottom == null ? 'auto' : `${pos.bottom}px`,
  };
});

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function resetCamera() {
  cameraYaw = DEFAULT_YAW;
  cameraPitch = DEFAULT_PITCH;
  cameraZoom = 1;
}

function zoomCamera(factor: number) {
  cameraZoom = clamp(cameraZoom * factor, ZOOM_MIN, ZOOM_MAX);
}

function onResetClick() {
  resetCamera();
  clearTip(false);
  schedulePaint();
}

function onKeyDown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.shiftKey && e.key !== '+' && e.key !== '_') return;
  if (e.key === 'ArrowLeft') {
    cameraYaw = normalizeYaw(cameraYaw - KEY_ROTATE_STEP);
  } else if (e.key === 'ArrowRight') {
    cameraYaw = normalizeYaw(cameraYaw + KEY_ROTATE_STEP);
  } else if (e.key === 'ArrowUp') {
    cameraPitch = clamp(cameraPitch + KEY_PITCH_STEP, PITCH_MIN, PITCH_MAX);
  } else if (e.key === 'ArrowDown') {
    cameraPitch = clamp(cameraPitch - KEY_PITCH_STEP, PITCH_MIN, PITCH_MAX);
  } else if (e.key === '+' || e.key === '=') {
    zoomCamera(KEY_ZOOM_FACTOR);
  } else if (e.key === '-' || e.key === '_') {
    zoomCamera(1 / KEY_ZOOM_FACTOR);
  } else if (e.key === 'Home' || e.key === '0') {
    resetCamera();
  } else {
    return;
  }
  e.preventDefault();
  clearTip(false);
  schedulePaint();
}

function normalizeYaw(yaw: number): number {
  const twoPi = Math.PI * 2;
  return ((((yaw + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

function heatRgb(intensity: number): [number, number, number] {
  const v = clamp01(intensity);
  return [
    Math.round(FILL_LO[0] + (FILL_HI[0] - FILL_LO[0]) * v),
    Math.round(FILL_LO[1] + (FILL_HI[1] - FILL_LO[1]) * v),
    Math.round(FILL_LO[2] + (FILL_HI[2] - FILL_LO[2]) * v),
  ];
}

function rgbCss(rgb: [number, number, number], shade = 1): string {
  const r = Math.round(rgb[0] * shade);
  const g = Math.round(rgb[1] * shade);
  const b = Math.round(rgb[2] * shade);
  return `rgb(${r}, ${g}, ${b})`;
}

function currentDpr(): number {
  return typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
}

/** Thousands grouped by hand — same as MemoryHeatmapPanel's cell tip. */
function formatAccessCount(n: number): string {
  return String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** SA tip: `0x` + lowercase hex (no forced pad). */
function formatStartAddress(baseAddress: number, index: number, cellSize: number): string {
  const addr = Math.max(0, Math.floor(baseAddress + index * cellSize));
  return `0x${addr.toString(16)}`;
}

function makeFace(points: Point2D[], fill: string): SceneFace {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { points, fill, bounds: { minX, minY, maxX, maxY } };
}

function buildScene(view: MemoryHeatmapView, cssW: number, cssH: number): SceneGeometry | null {
  const columns = Math.floor(view.columns);
  const rows = Math.floor(view.rows);
  if (!(columns > 0) || !(rows > 0) || !(cssW > 0) || !(cssH > 0)) return null;

  const cellCount = Math.min(view.blocks.length, columns * rows);
  let maxCount = 0;
  for (let i = 0; i < cellCount; i++) {
    const count = view.blocks[i]?.accessCount;
    if (typeof count === 'number' && Number.isFinite(count) && count > maxCount) {
      maxCount = count;
    }
  }

  const pad = 16;
  const availW = Math.max(0, cssW - pad * 2);
  const availH = Math.max(0, cssH - pad * 2);
  if (availW <= 0 || availH <= 0) return null;

  const cosY = Math.cos(cameraYaw);
  const sinY = Math.sin(cameraYaw);
  const cosP = Math.cos(cameraPitch);
  const sinP = Math.sin(cameraPitch);
  const halfCols = columns / 2;
  const halfRows = rows / 2;
  const maxHeight = HEIGHT_SCALE;
  const rotatedHalfW = halfCols * Math.abs(cosY) + halfRows * Math.abs(sinY);
  const rotatedHalfH = halfCols * Math.abs(sinY) + halfRows * Math.abs(cosY);
  const projW = rotatedHalfW * 2;
  const projH = rotatedHalfH * 2 * sinP + maxHeight * cosP;
  const baseScale = Math.min(availW / projW, availH / projH);
  if (!(baseScale > 0) || !Number.isFinite(baseScale)) return null;
  const floorCenterX = cssW / 2;
  const floorCenterY = cssH / 2 + (maxHeight * cosP * baseScale) / 2;
  const viewCenterX = cssW / 2;
  const viewCenterY = cssH / 2;

  const project = (x: number, y: number, z: number): Point2D => {
    const x1 = x * cosY - y * sinY;
    const y1 = x * sinY + y * cosY;
    const px = floorCenterX + baseScale * x1;
    const py = floorCenterY + baseScale * (y1 * sinP - z * cosP);
    return [
      viewCenterX + (px - viewCenterX) * cameraZoom,
      viewCenterY + (py - viewCenterY) * cameraZoom,
    ];
  };

  const board: Point2D[] = [
    project(-halfCols, -halfRows, 0),
    project(halfCols, -halfRows, 0),
    project(halfCols, halfRows, 0),
    project(-halfCols, halfRows, 0),
  ];

  // Camera points toward the viewer in world space; faces with positive dot are visible.
  const camX = sinY * cosP;
  const camY = cosY * cosP;
  const camZ = sinP;

  const list: SceneColumn[] = [];
  for (let i = 0; i < cellCount; i++) {
    const block = view.blocks[i];
    if (!block) continue;
    const access = Number.isFinite(block.accessCount) ? Math.max(0, block.accessCount) : 0;
    const norm = maxCount > 0 ? clamp01(access / maxCount) : 0;

    const col = i % columns;
    const row = Math.floor(i / columns);
    const cx = col - (columns - 1) / 2;
    const cy = row - (rows - 1) / 2;
    const y1 = cx * sinY + cy * cosY;
    const depth = y1 * cosP;

    if (norm <= 0) {
      const x0 = cx - EMPTY_TILE_HALF;
      const x1 = cx + EMPTY_TILE_HALF;
      const y0 = cy - EMPTY_TILE_HALF;
      const y1Cell = cy + EMPTY_TILE_HALF;
      list.push({
        hitKey: `single:${i}`,
        blockIndex: i,
        col,
        row,
        norm: 0,
        depth,
        faces: [
          makeFace(
            [
              project(x0, y0, 0),
              project(x1, y0, 0),
              project(x1, y1Cell, 0),
              project(x0, y1Cell, 0),
            ],
            EMPTY_CELL_FILL,
          ),
        ],
        view,
      });
      continue;
    }

    const height = Math.max(0.001, norm * HEIGHT_SCALE);
    const baseX0 = cx - 0.5;
    const baseX1 = cx + 0.5;
    const baseY0 = cy - 0.5;
    const baseY1 = cy + 0.5;
    const rgb = heatRgb(norm);
    const faces: SceneFace[] = [];

    if (camX > 0) {
      faces.push(
        makeFace(
          [
            project(baseX1, baseY0, 0),
            project(baseX1, baseY1, 0),
            project(baseX1, baseY1, height),
            project(baseX1, baseY0, height),
          ],
          rgbCss(rgb, SIDE_RIGHT_SHADE),
        ),
      );
    } else if (camX < 0) {
      faces.push(
        makeFace(
          [
            project(baseX0, baseY0, 0),
            project(baseX0, baseY1, 0),
            project(baseX0, baseY1, height),
            project(baseX0, baseY0, height),
          ],
          rgbCss(rgb, SIDE_BACK_RIGHT_SHADE),
        ),
      );
    }
    if (camY > 0) {
      faces.push(
        makeFace(
          [
            project(baseX0, baseY1, 0),
            project(baseX1, baseY1, 0),
            project(baseX1, baseY1, height),
            project(baseX0, baseY1, height),
          ],
          rgbCss(rgb, SIDE_LEFT_SHADE),
        ),
      );
    } else if (camY < 0) {
      faces.push(
        makeFace(
          [
            project(baseX0, baseY0, 0),
            project(baseX1, baseY0, 0),
            project(baseX1, baseY0, height),
            project(baseX0, baseY0, height),
          ],
          rgbCss(rgb, SIDE_BACK_LEFT_SHADE),
        ),
      );
    }
    if (camZ > 0) {
      faces.push(
        makeFace(
          [
            project(baseX0, baseY0, height),
            project(baseX1, baseY0, height),
            project(baseX1, baseY1, height),
            project(baseX0, baseY1, height),
          ],
          rgbCss(rgb),
        ),
      );
    }

    list.push({
      hitKey: `single:${i}`,
      blockIndex: i,
      col,
      row,
      norm,
      depth,
      faces,
      view,
    });
  }

  list.sort((a, b) => a.depth - b.depth || a.row - b.row || a.col - b.col);
  return { columns: list, boards: [{ points: board, fill: BOARD_FILL }] };
}

function drawPolygon(ctx: CanvasRenderingContext2D, points: Point2D[]) {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i]![0], points[i]![1]);
  }
  ctx.closePath();
}

function ensureScene(
  cssW: number,
  cssH: number,
  dpr: number,
): SceneGeometry | null {
  const view = props.view;
  if (
    sceneCache &&
    sceneCache.view === view &&
    sceneCache.yaw === cameraYaw &&
    sceneCache.pitch === cameraPitch &&
    sceneCache.zoom === cameraZoom &&
    sceneCache.cssW === cssW &&
    sceneCache.cssH === cssH &&
    sceneCache.dpr === dpr
  ) {
    return sceneCache.scene;
  }
  const scene = view ? buildScene(view, cssW, cssH) : null;
  sceneCache = {
    view,
    yaw: cameraYaw,
    pitch: cameraPitch,
    zoom: cameraZoom,
    cssW,
    cssH,
    dpr,
    scene,
  };
  return scene;
}

function paintNow() {
  const canvas = canvasEl.value;
  const host = hostEl.value;
  if (!canvas || !host) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const rect = host.getBoundingClientRect();
  const cssW = host.clientWidth || rect.width;
  const cssH = host.clientHeight || rect.height;
  const dpr = currentDpr();
  const bw = Math.max(1, Math.round(cssW * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const scene = ensureScene(cssW, cssH, dpr);
  if (!scene) return;

  for (const board of scene.boards) {
    ctx.strokeStyle = BOARD_STROKE;
    ctx.lineWidth = 1.5;
    drawPolygon(ctx, board.points);
    ctx.fillStyle = board.fill;
    ctx.fill();
    ctx.stroke();
  }

  for (const column of scene.columns) {
    const highlighted = column.hitKey === hoveredKey.value;
    for (const face of column.faces) {
      drawPolygon(ctx, face.points);
      ctx.fillStyle = face.fill;
      ctx.fill();
    }
    if (highlighted) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      for (const face of column.faces) {
        drawPolygon(ctx, face.points);
        ctx.stroke();
      }
    }
  }
}

function schedulePaint() {
  if (unmounted) return;
  if (paintRaf !== null) return;
  if (typeof requestAnimationFrame !== 'function') {
    paintNow();
    return;
  }
  paintRaf = requestAnimationFrame(() => {
    paintRaf = null;
    paintNow();
  });
}

function cancelPendingPaint() {
  if (paintRaf === null) return;
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(paintRaf);
  paintRaf = null;
}

function pointInPolygon(x: number, y: number, points: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i]![0];
    const yi = points[i]![1];
    const xj = points[j]![0];
    const yj = points[j]![1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function hitTest(x: number, y: number): SceneColumn | null {
  const host = hostEl.value;
  if (!host) return null;
  const rect = host.getBoundingClientRect();
  const cssW = host.clientWidth || rect.width;
  const cssH = host.clientHeight || rect.height;
  const scene = ensureScene(cssW, cssH, currentDpr());
  if (!scene) return null;
  for (let i = scene.columns.length - 1; i >= 0; i--) {
    const column = scene.columns[i]!;
    for (const face of column.faces) {
      const b = face.bounds;
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
      if (pointInPolygon(x, y, face.points)) return column;
    }
  }
  return null;
}

function clearTip(repaint = true) {
  const hadHover = hoveredKey.value !== null || tipContent.value !== null;
  tipContent.value = null;
  hoveredKey.value = null;
  if (repaint && hadHover) schedulePaint();
}

function applyHover(column: SceneColumn, clientX: number, clientY: number) {
  const view = column.view;
  const block: MemoryHeatmapBlock | undefined = view.blocks[column.blockIndex];
  if (!block) return;
  tipPointer.value = { x: clientX, y: clientY };
  if (hoveredKey.value === column.hitKey && tipContent.value?.hitKey === column.hitKey) {
    return;
  }
  hoveredKey.value = column.hitKey;
  tipContent.value = {
    hitKey: column.hitKey,
    blockIndex: block.index,
    startAddress: formatStartAddress(view.baseAddress, block.index, view.cellSize),
    cellSize: view.cellSize,
    accessCount: Number.isFinite(block.accessCount) ? Math.max(0, block.accessCount) : 0,
  };
  schedulePaint();
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  hostEl.value?.focus();
  dragState = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
  dragging.value = true;
  clearTip();
  hostEl.value?.setPointerCapture?.(e.pointerId);
  e.preventDefault();
}

function onPointerMove(e: PointerEvent) {
  if (dragState && e.pointerId === dragState.pointerId) {
    const dx = e.clientX - dragState.lastX;
    const dy = e.clientY - dragState.lastY;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    if (dx !== 0 || dy !== 0) {
      cameraYaw = normalizeYaw(cameraYaw + dx * ROTATE_SPEED);
      cameraPitch = clamp(cameraPitch + dy * PITCH_SPEED, PITCH_MIN, PITCH_MAX);
      clearTip(false);
      schedulePaint();
    }
    return;
  }
  const host = hostEl.value;
  if (!host) return;
  const rect = host.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const column = hitTest(x, y);
  if (!column) {
    clearTip();
    return;
  }
  applyHover(column, e.clientX, e.clientY);
}

function endDrag(e?: PointerEvent) {
  if (!dragState) return;
  if (e && e.pointerId !== dragState.pointerId) return;
  const { pointerId } = dragState;
  const host = hostEl.value;
  if (host?.hasPointerCapture?.(pointerId)) {
    host.releasePointerCapture?.(pointerId);
  }
  dragState = null;
  dragging.value = false;
}

function onPointerUp(e: PointerEvent) {
  endDrag(e);
}

function onPointerLeave() {
  clearTip();
}

function onWheel(e: WheelEvent) {
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * WHEEL_ZOOM_SPEED);
  zoomCamera(factor);
  clearTip(false);
  schedulePaint();
}

watch(
  () => props.view,
  () => {
    sceneCache = null;
    clearTip(false);
    void nextTick(() => schedulePaint());
  },
  { immediate: true, deep: true },
);

function bindResizeObserver(el: HTMLElement | null) {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (!el || typeof ResizeObserver === 'undefined') return;
  resizeObserver = new ResizeObserver(() => schedulePaint());
  resizeObserver.observe(el);
}

function bindDprListener() {
  dprCleanup?.();
  dprCleanup = null;
  if (typeof window === 'undefined') return;
  const onResize = () => schedulePaint();
  const mql =
    typeof window.matchMedia === 'function'
      ? window.matchMedia(`(resolution: ${currentDpr()}dppx)`)
      : null;
  const onMediaChange = () => {
    schedulePaint();
    bindDprListener();
  };
  if (mql) {
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onMediaChange);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onMediaChange);
    }
  }
  window.addEventListener('resize', onResize);
  dprCleanup = () => {
    if (mql) {
      if (typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', onMediaChange);
      } else if (typeof mql.removeListener === 'function') {
        mql.removeListener(onMediaChange);
      }
    }
    window.removeEventListener('resize', onResize);
  };
}

watch(hostEl, (el) => {
  bindResizeObserver(el);
  if (el) void nextTick(() => schedulePaint());
});

onMounted(() => {
  resetCamera();
  bindResizeObserver(hostEl.value);
  bindDprListener();
  void nextTick(() => schedulePaint());
});

onBeforeUnmount(() => {
  unmounted = true;
  cancelPendingPaint();
  endDrag();
  resizeObserver?.disconnect();
  resizeObserver = null;
  dprCleanup?.();
  dprCleanup = null;
  clearTip(false);
});
</script>

<template>
  <div
    ref="hostEl"
    class="pr-sculta-heat"
    :class="{ 'pr-sculta-heat--dragging': dragging }"
    :style="{ cursor: 'crosshair' }"
    data-testid="sculta-heatmap-scene"
    role="group"
    tabindex="0"
    :aria-describedby="keyboardHintId"
    aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - Home 0"
    @keydown="onKeyDown"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="onPointerLeave"
    @wheel="onWheel"
  >
    <canvas
      ref="canvasEl"
      class="pr-sculta-heat__canvas"
      data-testid="sculta-heatmap-canvas"
      role="img"
      :aria-label="gridLabel"
    />
    <button
      type="button"
      class="pr-sculta-heat__reset"
      data-testid="sculta-heatmap-reset"
      :aria-label="t('memoryHeatResetView', locale)"
      :title="t('memoryHeatResetView', locale)"
      @pointerdown.stop
      @pointermove.stop="clearTip()"
      @click.stop="onResetClick"
    >
      {{ t('memoryHeatResetView', locale) }}
    </button>
    <span
      :id="keyboardHintId"
      class="pr-sculta-heat__hint"
    >
      {{ t('memoryHeatKeyboardHint', locale) }}
    </span>
    <Teleport to="body">
      <div
        v-if="tipContent"
        class="pr-tooltip pr-sculta-tip"
        data-testid="sculta-heat-tooltip"
        :style="tipStyle"
      >
        <div
          class="pr-sculta-tip__row"
          data-testid="sculta-heat-tip-address"
        >
          <span class="pr-sculta-tip__label">{{ t('memoryHeatStartAddress', locale) }}</span>
          <span
            class="pr-sculta-tip__value"
            data-testid="sculta-heat-tip-address-value"
          >{{ tipContent.startAddress }}</span>
        </div>
        <div
          class="pr-sculta-tip__row"
          data-testid="sculta-heat-tip-cell-size"
        >
          <span class="pr-sculta-tip__label">{{ t('memoryHeatCellSize', locale) }}</span>
          <span
            class="pr-sculta-tip__value"
            data-testid="sculta-heat-tip-cell-size-value"
          >{{ tipContent.cellSize }} {{ t('memoryHeatBytes', locale) }}</span>
        </div>
        <div
          class="pr-sculta-tip__row"
          data-testid="sculta-heat-tip-accesses"
        >
          <span class="pr-sculta-tip__label">{{ t('memoryHeatAccessesCount', locale) }}</span>
          <span
            class="pr-sculta-tip__value"
            data-testid="sculta-heat-tip-accesses-value"
          >{{ formatAccessCount(tipContent.accessCount) }}</span>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-sculta-heat {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}

.pr-sculta-heat:focus-visible {
  outline: 2px solid #8ab4ff;
  outline-offset: -2px;
}

.pr-sculta-heat__canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.pr-sculta-heat__reset {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 1;
  padding: 4px 8px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 6px;
  background: rgba(38, 38, 38, 0.85);
  color: #e8e8e8;
  font-size: 12px;
  cursor: pointer;
}

.pr-sculta-heat__reset:hover,
.pr-sculta-heat__reset:focus-visible {
  background: #3a3a3a;
}

.pr-sculta-heat__reset:focus-visible {
  outline: 2px solid #8ab4ff;
  outline-offset: 2px;
}

.pr-sculta-heat__hint {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>

<!-- Unscoped: Teleport → body (same chrome as MemoryHeatmapPanel's cell tip). -->
<style>
.pr-sculta-tip.pr-tooltip {
  position: fixed;
  z-index: 1000;
  pointer-events: none;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: #b3b3b3;
  font-size: 12px;
  line-height: 1.45;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pr-sculta-tip__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.pr-sculta-tip__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: #e8e8e8;
}

.pr-sculta-tip__value {
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: #e8e8e8;
}
</style>
