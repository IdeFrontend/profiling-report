import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { ITextDiffModel } from '@sudu-ide/code-review';
import { newSideDiff } from '@sudu-ide/code-review';
import type { SourceFileModel } from '../../domain/types';
import { missingSourceEmbedText } from '../../adapters/sourceCorrelation/resolveSourceFile';
import { t } from '../../i18n';
import SourceDiffPane from './SourceDiffPane.vue';
import { rowsFromRanges, type DiffRow } from './diffAlign';

// Row separators and the plane divider are CSS contracts; unit tests inject no SFC styles.
const paneSrc = readFileSync(resolve(__dirname, 'SourceDiffPane.vue'), 'utf8');
const tableSrc = readFileSync(resolve(__dirname, '../SourceView/SourceMetricsTable.vue'), 'utf8');

const sudu = vi.hoisted(() => ({
  pool: { getNumThreads: () => 3 },
  dpr: 1,
  lineHeight: (_born?: number, _serial?: number): number => 18,
  editors: 0,
  args: [] as Record<string, unknown>[],
  diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel & {
    dispose: ReturnType<typeof vi.fn>;
  },
  sides: [] as boolean[],
  /** Code-map alpha seen at each setTheme call, before that theme rebuilds it. */
  themeAlpha: [] as number[],
  views: [] as {
    setModel: ReturnType<typeof vi.fn>;
    setVScrollVisible: ReturnType<typeof vi.fn>;
    setVScrollListener: ReturnType<typeof vi.fn>;
    setVScrollPos: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
    setTheme: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    $w4: {
      $rootView0: {
        $editor3: {
          $model: { $caretLine0: number };
          $size6: { $y: number };
          $colors: {
            $codeMapBg: {
              $deletedColor: { $r: number; $g1: number; $b: number; $a: number };
              $insertedColor: { $r: number; $g1: number; $b: number; $a: number };
              $editedColor: { $r: number; $g1: number; $b: number; $a: number };
              $editedColor2: { $r: number; $g1: number; $b: number; $a: number };
              $excludedColor: { $r: number; $g1: number; $b: number; $a: number };
            };
          };
        };
      };
    };
  }[],
}));

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => sudu.pool),
  newDiffModel: vi.fn(() => sudu.diffModel),
  newSideDiff: vi.fn((args: Record<string, unknown>, left: boolean) => {
    sudu.args.push(args);
    sudu.sides.push(left);
    // Real SideDiff rebuilds the palette on setTheme/setModel, which discards
    // the code-map clear; the mock does the same so the regression is visible.
    const opaqueMap = () => {
      const opaque = { $r: 56, $g1: 85, $b: 112, $a: 255 };
      return {
        $deletedColor: { ...opaque },
        $insertedColor: { ...opaque },
        $editedColor: { ...opaque },
        $editedColor2: { ...opaque },
        $excludedColor: { ...opaque },
      };
    };
    const view = {
      setModel: vi.fn(),
      setVScrollVisible: vi.fn(),
      setVScrollListener: vi.fn(),
      setVScrollPos: vi.fn(),
      highlightRanges: vi.fn(),
      setTheme: vi.fn(),
      dispose: vi.fn(),
      $w4: {
        $rootView0: {
          $editor3: {
            $model: { $caretLine0: 0 },
            $size6: { $y: 360 },
            $colors: { $codeMapBg: opaqueMap() },
          },
        },
      },
    };
    const rebuild = () => {
      view.$w4.$rootView0.$editor3.$colors.$codeMapBg = opaqueMap();
    };
    view.setTheme.mockImplementation(() => {
      sudu.themeAlpha.push(view.$w4.$rootView0.$editor3.$colors.$codeMapBg.$deletedColor.$a);
      rebuild();
    });
    view.setModel.mockImplementation(rebuild);
    sudu.views.push(view);
    return view;
  }),
  // Measurement-only editor. getDevicePixelRatio tracks sudu.dpr, matching
  // Sudu (`window.devicePixelRatio`). lineHeight receives the ratio this
  // editor was created at, so a test can keep a pre-zoom device height on it.
  newEditor: vi.fn(() => {
    const born = sudu.dpr;
    const serial = sudu.editors;
    sudu.editors += 1;
    return {
      dispose: vi.fn(),
      getDevicePixelRatio: () => sudu.dpr,
      getLineHeight: () => sudu.lineHeight(born, serial),
      getFontSize: () => 12 * sudu.dpr,
      getFontFamily: () => 'monospace',
    };
  }),
}));

const metrics: SourceFileModel = {
  id: 'f1',
  path: '/tmp/demo.asc',
  language: 'ascend-c',
  text: 'a\nb\nc',
  metricsColumns: [{ id: 'cycles', label: 'Cycles', kind: 'number' }],
  lines: [
    { line: 1, values: { cycles: 10 } },
    { line: 7, values: { cycles: 70 } },
  ],
};

function row(over: Partial<DiffRow>): DiffRow {
  return { kind: 'same', leftLine: null, rightLine: null, leftText: '', rightText: '', ...over };
}

/**
 * Deterministic animation frames: each `frame()` runs the callbacks queued for
 * that frame. The caret retry cap is a frame count, so a real clock cannot pin it.
 */
function installFrameQueue(): { frame: () => void; restore: () => void } {
  const pending = new Map<number, FrameRequestCallback>();
  let nextHandle = 0;
  const realRaf = window.requestAnimationFrame;
  const realCancel = window.cancelAnimationFrame;
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    nextHandle += 1;
    pending.set(nextHandle, cb);
    return nextHandle;
  };
  window.cancelAnimationFrame = (handle: number): void => {
    pending.delete(handle);
  };
  return {
    frame: (): void => {
      const due = [...pending.values()];
      pending.clear();
      for (const cb of due) cb(performance.now());
    },
    restore: (): void => {
      window.requestAnimationFrame = realRaf;
      window.cancelAnimationFrame = realCancel;
    },
  };
}

/** Rows the view produces for a blanked placeholder side: same grid, blank left text. */
function blankedRows(count: number): DiffRow[] {
  return Array.from({ length: count }, (_, i) =>
    row({ leftLine: i + 1, rightLine: i + 1, leftText: '', rightText: `line ${i + 1}` }),
  );
}

async function mountPane(
  rows: DiffRow[],
  side: 'left' | 'right',
  file: SourceFileModel = metrics,
  extra: Record<string, unknown> = {},
) {
  const wrapper = mount(SourceDiffPane, {
    props: {
      rows,
      side,
      metrics: file,
      locale: 'en-US',
      diffModel: sudu.diffModel,
      workers: sudu.pool,
      ...extra,
    },
    attachTo: document.body,
  });
  await flushPromises();
  await nextTick();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await nextTick();
  return wrapper;
}

describe('SourceDiffPane', () => {
  beforeEach(() => {
    sudu.sides.length = 0;
    sudu.views.length = 0;
    sudu.args.length = 0;
    sudu.dpr = 1;
    sudu.editors = 0;
    sudu.themeAlpha.length = 0;
    sudu.lineHeight = () => 18;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-101: each pane renders the shared model through native SideDiff', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1 }), row({ kind: 'changed', leftLine: 2, rightLine: 2 })];
    for (const side of ['left', 'right'] as const) {
      const wrapper = await mountPane(rows, side);
      const index = sudu.sides.length - 1;
      expect(sudu.sides[index]).toBe(side === 'left');
      expect(sudu.views[index]!.setModel).toHaveBeenCalledWith(sudu.diffModel);
      // Sudu paints the change regions itself; no overlay is rendered.
      expect(wrapper.find('[data-row-tint]').exists()).toBe(false);
      expect(wrapper.find('.pr-src-diff-pane__tint').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('PR-DIFF-102: a one-sided row still feeds both panes their native diff model', async () => {
    const rows = [row({ kind: 'onlyLeft', leftLine: 4, rightLine: null, leftText: 'x' })];
    for (const side of ['left', 'right'] as const) {
      const wrapper = await mountPane(rows, side);
      const index = sudu.sides.length - 1;
      expect(sudu.sides[index]).toBe(side === 'left');
      expect(sudu.views[index]!.setModel).toHaveBeenCalledWith(sudu.diffModel);
      expect(wrapper.find('[data-row-tint]').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('PR-DIFF-108: no element in the code plane paints a repeating-linear-gradient', async () => {
    const rows = [
      row({ kind: 'onlyLeft', leftLine: 4, rightLine: null, leftText: 'x' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 5, rightText: 'y' }),
      row({ kind: 'changed', leftLine: 6, rightLine: 6, leftText: 'a', rightText: 'b' }),
    ];
    for (const side of ['left', 'right'] as const) {
      const wrapper = await mountPane(rows, side);
      // Code plane = the editor host and its descendants.
      // Metric cells are out of scope: their occupancy hatch stays.
      const codePlane = [
        ...wrapper.findAll('.pr-src-diff-pane__editor'),
        ...wrapper.findAll('.pr-src-diff-pane__editor *'),
      ];
      expect(codePlane.length).toBeGreaterThan(0);
      const hatched = codePlane.filter((el) =>
        window.getComputedStyle(el.element).backgroundImage.includes('repeating-linear-gradient'),
      );
      expect(hatched).toEqual([]);
      wrapper.unmount();
    }
  });

  it('PR-DIFF-109: a row this side lacks renders no occupancy capsule', async () => {
    const barMetrics: SourceFileModel = {
      ...metrics,
      metricsColumns: [{ id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' }],
      lines: [{ line: 1, values: { warpOccupancy: 0.5 } }],
    };
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyLeft', leftLine: 2, rightLine: null, leftText: 'b' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: { rows, side: 'right', metrics: barMetrics, locale: 'en-US' },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    expect(wrapper.findAll('tr[data-line="1"] .pr-src-metrics__bar-track')).toHaveLength(1);
    const blank = wrapper.get('tr[data-line="2"]');
    expect(blank.classes()).toContain('pr-src-metrics__row--blank');
    expect(blank.find('.pr-src-metrics__bar-track').exists()).toBe(false);
    expect(blank.get('[data-col="warpOccupancy"]').text()).toBe('');
    wrapper.unmount();
  });

  it('PR-DIFF-107: a row this side lacks paints no overlay and leaves its metrics cell blank', async () => {
    const rows = [row({ kind: 'onlyRight', leftLine: null, rightLine: 5, rightText: 'y' })];
    const wrapper = await mountPane(rows, 'left');
    expect(wrapper.find('[data-row-tint]').exists()).toBe(false);
    // The missing line comes from the native model as a spacer, never an invented row.
    expect(sudu.views.at(-1)!.setModel).toHaveBeenCalledWith(sudu.diffModel);
    const blank = wrapper.get('tr[data-line="1"]');
    expect(blank.classes()).toContain('pr-src-metrics__row--blank');
    expect(blank.get('[data-col="cycles"]').text()).toBe('');
    wrapper.unmount();
  });

  it('PR-DIFF-104: header row labels #, Source and every metric column', async () => {
    const wrapper = await mountPane([row({ kind: 'same', leftLine: 1, rightLine: 1 })], 'left');
    const labels = wrapper
      .findAll('[data-testid="source-diff-head"] th')
      .map((th) => th.text());
    expect(labels).toEqual(['#', 'Source', 'Cycles']);
    wrapper.unmount();
  });

  it('PR-DIFF-105: no tint overlay renders; native SideDiff paints row backgrounds', async () => {
    const wrapper = await mountPane([row({ kind: 'changed', leftLine: 1, rightLine: 1 })], 'left');
    expect(wrapper.find('.pr-src-diff-pane__tint').exists()).toBe(false);
    expect(wrapper.find('[data-row-tint]').exists()).toBe(false);
    expect(sudu.views.at(-1)!.setModel).toHaveBeenCalledWith(sudu.diffModel);
    wrapper.unmount();
  });

  it('PR-DIFF-105: the editor host carries no overlay element', async () => {
    const wrapper = await mountPane([row({ kind: 'same', leftLine: 1, rightLine: 1 })], 'left');
    const host = wrapper.get('.pr-src-diff-pane__editor').element;
    expect(host.children).toHaveLength(0);
    wrapper.unmount();
  });

  it('PR-DIFF-106: each pane is a region named for its side', async () => {
    const left = await mountPane([], 'left');
    expect(left.attributes('role')).toBe('region');
    expect(left.attributes('aria-label')).toBe('Left source pane');
    left.unmount();
    const right = await mountPane([], 'right');
    expect(right.attributes('aria-label')).toBe('Right source pane');
    right.unmount();
  });

  it('PR-DIFF-103: aligned rows drive the metrics table while SideDiff owns gutter numbers', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'changed', leftLine: 7, rightLine: null, leftText: 'b', rightText: '' }),
    ];
    const wrapper = await mountPane(rows, 'left');
    expect(wrapper.get('tr[data-line="1"] [data-col="cycles"]').text()).toBe('10');
    expect(wrapper.get('tr[data-line="2"] [data-col="cycles"]').text()).toBe('70');
    expect(sudu.sides.at(-1)).toBe(true);
    expect(sudu.views.at(-1)!.setModel).toHaveBeenCalledWith(sudu.diffModel);
    wrapper.unmount();

    const rightWrapper = await mountPane(rows, 'right');
    expect(rightWrapper.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--blank');
    rightWrapper.unmount();
  });

  it('PR-DIFF-111: left-only green 15, right-only red 17, edited 23', async () => {
    const file: SourceFileModel = {
      ...metrics,
      lines: [1, 2, 3, 5].map((line) => ({ line, values: { cycles: line * 10 } })),
    };
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1 }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'a', rightText: 'b' }),
      row({ kind: 'onlyLeft', leftLine: 3, rightLine: null, leftText: 'x' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 5, rightText: 'y' }),
    ];

    const right = await mountPane(rows, 'right', file);
    const theme = (sudu.args.at(-1) as { theme: Record<number, unknown> }).theme;
    // Index 15 = current-only (added) green; 17 = baseline-only (removed) red.
    expect(theme[15]).toBe('#224332');
    expect(theme[17]).toBe('#432224');
    // Index 23 is the edited band for a changed row both files have.
    expect(theme[23]).toBe('#463520');
    // Index 24 is the edited-token overlay; match 23 so word bands stay yellow.
    expect(theme[24]).toBe('#463520');
    expect(right.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--modified');
    expect(right.get('tr[data-line="4"]').classes()).toContain('pr-src-metrics__row--removed');
    // onlyLeft is a spacer on this side, so its metrics row stays untinted.
    expect(right.get('tr[data-line="3"]').classes()).not.toContain('pr-src-metrics__row--removed');
    expect(right.get('tr[data-line="3"]').classes()).not.toContain('pr-src-metrics__row--added');
    right.unmount();

    const left = await mountPane(rows, 'left', file);
    expect(left.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--modified');
    expect(left.get('tr[data-line="3"]').classes()).toContain('pr-src-metrics__row--added');
    expect(left.get('tr[data-line="4"]').classes()).not.toContain('pr-src-metrics__row--removed');
    left.unmount();
  });

  it('PR-DIFF-117: an edition range tints its identical line like the canvas band', async () => {
    // Sudu paints every cell of a type-3 range, even a paired line whose text matches.
    const text = ['a', '  // shared line', 'c'];
    const rows = rowsFromRanges(
      [{ $fromL: 0, $lenL: 3, $fromR: 0, $lenR: 3, $type: 3 }],
      text,
      text,
    )!;
    expect(rows.map((r) => r.kind)).toEqual(['changed', 'changed', 'changed']);
    const file: SourceFileModel = {
      ...metrics,
      lines: [1, 2, 3].map((line) => ({ line, values: { cycles: line } })),
    };

    const left = await mountPane(rows, 'left', file);
    expect(left.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--modified');
    left.unmount();

    const right = await mountPane(rows, 'right', file);
    expect(right.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--modified');
    right.unmount();
  });

  it('PR-DIFF-111: plane divider and inset row separators match the design CSS', () => {
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--removed td,\s*\.pr-src-metrics__row--removed:hover td \{\s*background: #472628;/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--added td,\s*\.pr-src-metrics__row--added:hover td \{\s*background: #284728;/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--modified td,\s*\.pr-src-metrics__row--modified:hover td \{\s*background: #4a3924;/,
    );
    // Inset line on bar cells only. Tinted/blank rows are excluded on the setter
    // (a later box-shadow: none is less specific and does not clear them).
    expect(tableSrc).toContain('box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.05)');
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--removed)');
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--added)');
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--modified)');
    expect(tableSrc).toContain('.pr-src-metrics__row--blank');
    expect(tableSrc).not.toContain('box-shadow: none;');
    // Inset line does not add a pixel to the measured row height, draws on tinted rows only, and skips blank/current rows.
    expect(tableSrc).toMatch(
      /tr\[data-line\]:not\(\.pr-src-metrics__row--blank\):not\(\.pr-src-metrics__row--current\):is\(\s*\.pr-src-metrics__row--removed,\s*\.pr-src-metrics__row--added,\s*\.pr-src-metrics__row--modified\s*\)[\s\S]*?box-shadow: inset 0 -1px 0 rgba\(255, 255, 255, 0\.08\);/,
    );
    // Hover clear is more specific than the band rules, so added rows must be excluded or they lose the green.
    expect(tableSrc).toMatch(
      /tr:not\(\.pr-src-metrics__row--removed\):not\(\.pr-src-metrics__row--added\):not\(\s*\.pr-src-metrics__row--modified\s*\):not\(\.pr-src-metrics__row--current\):hover[\s\S]*?background: transparent;/,
    );
    // 1px divider on the metrics side of the boundary, both panes share this rule.
    expect(paneSrc).toContain('border-left: 1px solid #2a2a2a;');
    // Metrics/header plane bottom edge is lighter than the #2a2a2a head.
    expect(paneSrc).toContain('border-bottom: 1px solid #353535;');
    // Value-metric headers match SourceMetricsTable 16/6/16 (not uniform 0 8px).
    expect(paneSrc).toContain('pr-src-diff-pane__metric-th--pad');
    expect(paneSrc).toContain('pr-src-diff-pane__metric-th--first');
    expect(paneSrc).toContain('padding-left: 16px');
    expect(paneSrc).toContain('padding-right: 16px');
    expect(paneSrc).toContain('deviceFont / (dpr || 1)');
    // The pane draws no current-row layer; the metrics row is the only marker.
    // The toned metrics table adds no accent of its own, so nothing doubles it.
    expect(tableSrc).toMatch(
      /\.pr-src-metrics--toned \.pr-src-metrics__row--current td \{[^}]*box-shadow: inset 0 -1px 0 rgba\(255, 255, 255, 0\.08\)/,
    );
    expect(tableSrc).not.toMatch(
      /\.pr-src-metrics--toned \.pr-src-metrics__row--current td \{[^}]*#c8c8c8/,
    );
  });

  it('PR-DIFF-118: onlyLeft metrics are added green; onlyRight are removed red', async () => {
    const file: SourceFileModel = {
      ...metrics,
      lines: [1, 2].map((line) => ({ line, values: { cycles: line * 10 } })),
    };
    const rows = [
      row({ kind: 'onlyLeft', leftLine: 1, rightLine: null, leftText: 'new' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, rightText: 'old' }),
    ];
    const left = await mountPane(rows, 'left', file);
    expect(left.get('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--added');
    expect(left.get('tr[data-line="1"]').classes()).not.toContain('pr-src-metrics__row--removed');
    expect(left.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--blank');
    left.unmount();

    const right = await mountPane(rows, 'right', file);
    expect(right.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--removed');
    expect(right.get('tr[data-line="2"]').classes()).not.toContain('pr-src-metrics__row--added');
    expect(right.get('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--blank');
    right.unmount();
  });

  it('PR-DIFF-110: browser zoom re-measures geometry and keeps the visible source row', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    const rowHeight = () => parseFloat(rowEl.style.height);
    expect(rowHeight()).toBe(18);
    scroll.scrollTop = 600;
    scroll.dispatchEvent(new Event('scroll'));
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(600);
    const topRow = Math.floor(600 / rowHeight());
    expect(topRow).toBeGreaterThan(0);

    // Browser zoom: device ratio doubles, so one CSS px is two device px.
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();

    // The row height halves, but the table still starts at the same source row.
    expect(rowHeight()).toBe(9);
    expect(scroll.scrollTop).toBe(topRow * rowHeight());
    expect(Math.floor(scroll.scrollTop / rowHeight())).toBe(topRow);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(topRow * rowHeight() * 2);

    // A second resize at the same ratio must not re-measure or re-scroll.
    const calls = view.setVScrollPos.mock.calls.length;
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(view.setVScrollPos).toHaveBeenCalledTimes(calls);

    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-110: a zoom whose first line-height read is 0 applies on the next frame', async () => {
    const start = 8;
    const zoomed = 9;
    sudu.dpr = start;
    sudu.lineHeight = () => 20;
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    const rowHeight = () => parseFloat(rowEl.style.height);
    expect(rowHeight()).toBe(20 / start);
    scroll.scrollTop = 50;
    scroll.dispatchEvent(new Event('scroll'));
    const topRow = Math.floor(50 / rowHeight());

    let reads = 0;
    sudu.lineHeight = () => {
      reads += 1;
      return reads === 1 ? 0 : 36;
    };
    sudu.dpr = zoomed;
    Object.defineProperty(window, 'devicePixelRatio', { value: zoomed, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(rowHeight()).toBe(20 / start);

    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    expect(rowHeight()).toBe(36 / zoomed);
    expect(scroll.scrollTop).toBe(topRow * rowHeight());
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(Math.round(topRow * rowHeight() * zoomed));
    wrapper.unmount();
  });

  it('PR-DIFF-110: a second zoom during the first probe keeps the later row', async () => {
    const start = 10;
    const mid = 11;
    const end = 12;
    sudu.dpr = start;
    sudu.lineHeight = () => 20;
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    const rowHeight = () => parseFloat(rowEl.style.height);
    scroll.scrollTop = 40;
    scroll.dispatchEvent(new Event('scroll'));

    sudu.lineHeight = (born) => (born === end ? 30 : 0);
    sudu.dpr = mid;
    Object.defineProperty(window, 'devicePixelRatio', { value: mid, configurable: true });
    window.dispatchEvent(new Event('resize'));
    sudu.dpr = end;
    Object.defineProperty(window, 'devicePixelRatio', { value: end, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    // 30/12 is 2.5, not the pre-zoom 20/10. Device scroll moves with the ratio.
    expect(rowHeight()).toBe(30 / end);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(Math.round(20 * (30 / end) * end));
    const calls = view.setVScrollPos.mock.calls.length;

    for (let i = 0; i < 12; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await nextTick();
    expect(rowHeight()).toBe(30 / end);
    expect(view.setVScrollPos).toHaveBeenCalledTimes(calls);
    wrapper.unmount();
  });

  it('PR-DIFF-110: zooming back does not apply the probe a later zoom replaced', async () => {
    const start = 30;
    const mid = 31;
    const end = 32;
    sudu.dpr = start;
    sudu.lineHeight = () => 20;
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    const rowHeight = () => parseFloat(rowEl.style.height);
    const oldSerial = sudu.editors;
    let releaseOld = false;
    sudu.lineHeight = (born, serial) => {
      if (serial === oldSerial) return releaseOld ? 80 : 0;
      if (born === end) return 16;
      if (born === mid) return 62;
      return 20;
    };

    sudu.dpr = mid;
    Object.defineProperty(window, 'devicePixelRatio', { value: mid, configurable: true });
    window.dispatchEvent(new Event('resize'));
    sudu.dpr = end;
    Object.defineProperty(window, 'devicePixelRatio', { value: end, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(rowHeight()).toBe(16 / end);

    const editorsBeforeBack = sudu.editors;
    sudu.dpr = mid;
    Object.defineProperty(window, 'devicePixelRatio', { value: mid, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(sudu.editors).toBe(editorsBeforeBack + 1);
    expect(rowHeight()).toBe(62 / mid);

    releaseOld = true;
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await nextTick();
    expect(rowHeight()).toBe(62 / mid);
    wrapper.unmount();
  });

  it('PR-DIFF-113: a zero first line-height read does not stick the row at 18px', async () => {
    // The theme cache keeps one ratio. 4 is not a ratio an earlier test left
    // behind, and 35/4 is an exact CSS px so the style string round-trips.
    const dpr = 4;
    let reads = 0;
    sudu.dpr = dpr;
    sudu.lineHeight = () => {
      reads += 1;
      if (reads === 1) {
        const host = document.querySelector('[id^="pr-src-diff-measure-"]');
        const box = host as HTMLElement | null;
        expect(box?.getAttribute('aria-hidden')).toBe('true');
        expect(box?.hasAttribute('inert')).toBe(true);
        expect(box?.style.pointerEvents).toBe('none');
        expect(box?.style.display).toBe('');
        expect(box?.style.width).toBe('64px');
        expect(box?.style.height).toBe('64px');
        return 0;
      }
      return 35;
    };
    Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    const height = parseFloat(
      (wrapper.get('tr[data-line="1"]').element as HTMLElement).style.height,
    );
    expect(height).toBe(35 / dpr);
    expect(height).not.toBe(18);
    expect(document.querySelector('[id^="pr-src-diff-measure-"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-DIFF-113: a timed-out zero falls back to 18px and is not cached', async () => {
    const dpr = 5;
    let positive = false;
    sudu.dpr = dpr;
    sudu.lineHeight = () => (positive ? 40 : 0);
    Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const heightOf = (wrapper: { get: (selector: string) => { element: Element } }) =>
      parseFloat((wrapper.get('tr[data-line="1"]').element as HTMLElement).style.height);
    const first = await mountPane(rows, 'left');
    for (
      let i = 0;
      i < 20 && document.querySelector('[id^="pr-src-diff-measure-"]');
      i += 1
    ) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await nextTick();
    // The probe finished (host removed) on a string of zeros, so 18 is the
    // fallback rather than the row's initial value, and it was not cached.
    expect(document.querySelector('[id^="pr-src-diff-measure-"]')).toBeNull();
    expect(heightOf(first)).toBe(18);
    first.unmount();

    positive = true;
    const second = await mountPane(rows, 'left');
    expect(heightOf(second)).toBe(40 / dpr);
    second.unmount();
  });

  it('PR-DIFF-114: a zoom during the cold probe scrolls at the new ratio', async () => {
    const start = 6;
    const zoomed = 7;
    let reads = 0;
    sudu.dpr = start;
    sudu.lineHeight = (born) => {
      reads += 1;
      if (reads === 1) {
        const scroll = document.querySelector('[data-testid="source-metrics-scroll"]') as HTMLElement | null;
        if (scroll) scroll.scrollTop = 40;
        sudu.dpr = zoomed;
        Object.defineProperty(window, 'devicePixelRatio', { value: zoomed, configurable: true });
        return 0;
      }
      // The editor created before the zoom keeps 35 device px. The editor
      // created at the new ratio reports 28, so reusing the old one fails.
      return born === start ? 35 : 28;
    };
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    expect(parseFloat(rowEl.style.height)).toBe(28 / zoomed);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(Math.round(40 * zoomed));
    wrapper.unmount();
  });

  async function mountRetriedPane() {
    const base = 20;
    const seen = new Set<number>();
    sudu.dpr = base;
    Object.defineProperty(window, 'devicePixelRatio', { value: base, configurable: true });
    sudu.lineHeight = (born = base) => {
      if (!seen.has(born)) {
        seen.add(born);
        const next = (window.devicePixelRatio || 1) + 1;
        sudu.dpr = next;
        Object.defineProperty(window, 'devicePixelRatio', { value: next, configurable: true });
        return 0;
      }
      return 22;
    };
    const before = sudu.views.length;
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows: [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
      },
      attachTo: document.body,
    });
    await flushPromises();
    for (let i = 0; i < 40 && sudu.views.length === before; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await flushPromises();
    }
    expect(sudu.views.length).toBe(before + 1);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    return {
      wrapper,
      rowEl,
      stale: parseFloat(rowEl.style.height),
      live: window.devicePixelRatio || 1,
    };
  }

  it('PR-DIFF-114: exhausting the cold-probe retry still remeasures on the next resize', async () => {
    const { wrapper, rowEl, stale, live } = await mountRetriedPane();
    // An exact CSS px so the style string round-trips. The stale row is 22 / live.
    sudu.lineHeight = () => live * 2;
    sudu.dpr = live;
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(parseFloat(rowEl.style.height)).toBe(2);
    expect(stale).not.toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-114: a resize back at the probe start ratio remeasures after the cap', async () => {
    const { wrapper, rowEl, stale, live } = await mountRetriedPane();
    const started = live - 1;
    sudu.lineHeight = () => started * 3;
    sudu.dpr = started;
    Object.defineProperty(window, 'devicePixelRatio', { value: started, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(parseFloat(rowEl.style.height)).toBe(3);
    expect(stale).not.toBe(3);
    wrapper.unmount();
  });

  it('an unsampled source line keeps its separator and is not a filler', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'alpha', rightText: 'alpha' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'beta', rightText: 'beta' }),
    ];
    const file = {
      ...metrics,
      metricsColumns: [{ id: 'cycles', label: 'Cycles', kind: 'bar' as const }],
      lines: [{ line: 1, values: { cycles: 3 } }],
    };
    const wrapper = await mountPane(rows, 'left', file);
    const beta = wrapper.get('tr[data-line="2"]');
    expect(beta.classes()).not.toContain('pr-src-metrics__row--blank');
    // 1130: missing / zero metrics stay blank (no empty bar stub).
    expect(beta.find('[data-testid="source-metric-bar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-103: view rows past source lineCount still render', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyLeft', leftLine: 2, rightLine: null, leftText: 'b' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 3, rightText: 'c' }),
    ];
    const wrapper = await mountPane(rows, 'left', { ...metrics, lineCount: 1 });
    expect(wrapper.findAll('tr[data-line]')).toHaveLength(3);
    wrapper.unmount();
  });

  it('applies a scroll that arrived before SideDiff finished booting', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    (wrapper.vm as unknown as { setScrollCss: (css: number) => void }).setScrollCss(40);
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenCalledWith(40);
    // The parent seed is authoritative; boot must not echo it back to the sibling.
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('a no-op scroll restore does not swallow the next scroll', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const listener = vi.fn();
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    await wrapper.setProps({ scrollListener: listener });

    // Row 0 is already at the top: the restore writes the same value.
    (wrapper.vm as unknown as { setScrollCss: (css: number) => void }).setScrollCss(0);
    scroll.scrollTop = 240;
    scroll.dispatchEvent(new Event('scroll'));
    expect(listener).toHaveBeenLastCalledWith(240);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(240);

    // A restore that did move the table must not swallow the user's next scroll either.
    (wrapper.vm as unknown as { setScrollCss: (css: number) => void }).setScrollCss(100);
    scroll.scrollTop = 300;
    scroll.dispatchEvent(new Event('scroll'));
    expect(listener).toHaveBeenLastCalledWith(300);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(300);
    wrapper.unmount();
  });

  it('keeps the pane scroll when a baseline rebuilds the model', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    scroll.scrollTop = 240;
    scroll.dispatchEvent(new Event('scroll'));
    expect(scroll.scrollTop).toBe(240);

    // Real SideDiff.setModel resets vScrollPos and echoes 0 to its listener.
    const echo = view.setVScrollListener.mock.calls.at(-1)?.[0] as (pos: number) => void;
    view.setModel.mockImplementationOnce(() => echo(0));
    await wrapper.setProps({ diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel });
    await nextTick();

    expect(scroll.scrollTop).toBe(240);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(240);
    wrapper.unmount();
  });

  it('a table scroll before boot is applied once SideDiff boots', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    scroll.scrollTop = 54;
    scroll.dispatchEvent(new Event('scroll'));
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(54);
    // The adopted offset is a real scroll, so the sibling pane must follow it.
    expect(listener).toHaveBeenLastCalledWith(54);
    wrapper.unmount();
  });

  it('PR-DIFF-235: the pane mirror crosses the boundary in device pixels', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const listener = vi.fn();
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { scrollListener: listener },
    );
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    table.scrollTop = 120;
    table.dispatchEvent(new Event('scroll'));
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(240);
    expect(listener).toHaveBeenLastCalledWith(240);

    const setScrollDevice = (
      wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }
    ).setScrollDevice;
    setScrollDevice(300);
    expect(table.scrollTop).toBe(150);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(300);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-235: a pre-boot mirror is applied once the ratio is measured', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows: [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    const setScrollDevice = (
      wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }
    ).setScrollDevice;
    setScrollDevice(80);
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    expect(table.scrollTop).toBe(40);
    expect(view.setVScrollPos.mock.calls.filter(([pos]) => pos === 80)).toHaveLength(1);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-235: a pre-boot mirror does not echo back to the sibling', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows: [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }).setScrollDevice(80);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-225: a metrics row click marks both panes without scrolling either plane', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    scroll.scrollTop = 36;
    const view = sudu.views.at(-1)!;
    view.setVScrollPos.mockClear();
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(scroll.scrollTop).toBe(36);
    expect(listener).not.toHaveBeenCalled();
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1]);
    wrapper.unmount();
  });

  it('PR-DIFF-234: a filler metrics row is not clickable and never current', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'left');
    await flushPromises();
    await nextTick();
    const filler = wrapper.get('tr[data-line="2"]');
    await filler.trigger('click');
    expect(wrapper.emitted('select-view-row')).toBeUndefined();
    expect(filler.classes()).not.toContain('pr-src-metrics__row--current');
    wrapper.unmount();
  });

  it('PR-DIFF-223: currentViewRow paints metrics current and a silent SideDiff caret', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'B' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: [
            { line: 1, values: { cycles: 10 } },
            { line: 2, values: { cycles: 20 } },
          ],
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: null,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const bootTheme = sudu.args.at(-1)!.theme as Record<number | string, unknown>;
    expect(bootTheme[13]).toBe('#1a1a1a');
    expect(bootTheme[14]).toBe('#1a1a1a');
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    const rangeCalls = view.highlightRanges.mock.calls.length;
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(wrapper.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(1);
    // The search query is empty, so no range is painted after the mark; the
    // diff fill is library-side and the mock cannot observe it.
    const markCalls = view.highlightRanges.mock.calls.slice(rangeCalls);
    expect(markCalls.length).toBeGreaterThan(0);
    for (const call of markCalls) expect(call[0]).toBeNull();
    const caretTheme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number | string, unknown>;
    expect(caretTheme[13]).toBe('#2a2a2a');
    expect(caretTheme[14]).toBe('#2a2a2a');
    expect(caretTheme[15]).toBe('#224332');

    await wrapper.setProps({ currentViewRow: null });
    await nextTick();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    expect(view.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 13: '#1a1a1a', 14: '#1a1a1a' }),
    );
    expect(wrapper.find('.source-diff-current-line').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-228: the blanked placeholder side paints no gutter numbers', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const base = {
      rows,
      side: 'left' as const,
      locale: 'en-US',
      diffModel: sudu.diffModel,
      workers: sudu.pool,
      currentViewRow: null,
    };
    const blanked = mount(SourceDiffPane, {
      props: { ...base, metrics: { ...metrics, text: missingSourceEmbedText('/home/build/k.asc', 1) } },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const blankedTheme = sudu.args.at(-1)!.theme as Record<number | string, unknown>;
    expect(blankedTheme[19]).toBe('#1a1a1a');
    expect(blankedTheme[20]).toBe('#1a1a1a');
    expect(blankedTheme[21]).toBe('#1a1a1a');

    // A workspace fill swaps the placeholder for real text and restores numbers.
    await blanked.setProps({ metrics: { ...metrics, text: 'int main() { return 0; }\n' } });
    await nextTick();
    const filledView = sudu.views.at(-1)!;
    expect(filledView.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 19: '#575757', 20: '#575757', 21: '#575757' }),
    );
    blanked.unmount();

    const real = mount(SourceDiffPane, {
      props: { ...base, metrics: { ...metrics, text: 'int main() { return 0; }\n' } },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const realTheme = sudu.args.at(-1)!.theme as Record<number | string, unknown>;
    expect(realTheme[19]).toBe('#575757');

    // The reverse direction hides the numbers again when the fill is replaced.
    await real.setProps({
      metrics: { ...metrics, text: missingSourceEmbedText('/home/build/k.asc', 1) },
    });
    await nextTick();
    expect(sudu.views.at(-1)!.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 19: '#1a1a1a', 20: '#1a1a1a', 21: '#1a1a1a' }),
    );
    real.unmount();
  });

  it('PR-DIFF-223: a boot failure keeps the error text and draws no overlay', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const broken = {
      setModel: vi.fn(),
      setVScrollVisible: () => {
        throw new Error('boom');
      },
      setVScrollListener: vi.fn(),
      setVScrollPos: vi.fn(),
      highlightRanges: vi.fn(),
      setTheme: vi.fn(),
      dispose: vi.fn(),
      $w4: {
        $rootView0: { $editor3: { $model: { $caretLine0: 0 }, $colors: { $codeMapBg: {} } } },
      },
    };
    vi.mocked(newSideDiff).mockImplementationOnce(() => broken as never);

    const failed = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    expect(failed.get('.pr-src-diff-pane__error').text()).toContain('boom');
    failed.unmount();
  });

  it('PR-DIFF-236: a notification before the editor has height is dropped', async () => {
    const listener = vi.fn();
    const pane = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { scrollListener: listener },
    );
    const view = sudu.views.at(-1)!;
    const table = pane.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    view.$w4.$rootView0.$editor3.$size6.$y = 0;

    const notify = view.setVScrollListener.mock.calls.at(-1)?.[0] as (pos: number) => void;
    notify(246);

    expect(table.scrollTop).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(0);
    pane.unmount();
  });

  it('PR-DIFF-236: a notification at normal editor height moves the table', async () => {
    const listener = vi.fn();
    const pane = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { scrollListener: listener },
    );
    const view = sudu.views.at(-1)!;
    const table = pane.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    view.$w4.$rootView0.$editor3.$size6.$y = 360;

    const notify = view.setVScrollListener.mock.calls.at(-1)?.[0] as (pos: number) => void;
    notify(120);

    expect(table.scrollTop).toBe(120);
    expect(listener).toHaveBeenLastCalledWith(120);
    pane.unmount();
  });

  it('PR-DIFF-223: toned current lightens band tints and drops the select ring', () => {
    expect(tableSrc).toMatch(
      /\.pr-src-metrics--toned tbody tr\.pr-src-metrics__row--current td,[\s\S]*?background:\s*#3a3a3a/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--removed\.pr-src-metrics__row--current[\s\S]*?background:\s*#5a3236/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--added\.pr-src-metrics__row--current[\s\S]*?background:\s*#355a35/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--modified\.pr-src-metrics__row--current[\s\S]*?background:\s*#5c4a30/,
    );
    expect(tableSrc).not.toMatch(/box-shadow:\s*inset 0 0 0 2px/);
  });

  it('PR-SOURCE-035: tinted metrics rows draw the 0.08 line, untinted text cells stay clear', () => {
    expect(tableSrc).toMatch(
      /\.pr-src-metrics\s+tbody\s+tr\[data-line\]:not\(\.pr-src-metrics__row--blank\):not\(\.pr-src-metrics__row--current\):is\(\s*\.pr-src-metrics__row--removed,\s*\.pr-src-metrics__row--added,\s*\.pr-src-metrics__row--modified\s*\)\s*td\s*\{\s*box-shadow:\s*inset 0 -1px 0 rgba\(255,\s*255,\s*255,\s*0\.08\)/,
    );
    // The current row keeps its line on both planes; the bar paint excludes it.
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current td \{[^}]*box-shadow:\s*inset 0 -1px 0 #353535/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current\)\s*td\.pr-src-metrics__bar-cell/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current td:first-child \{[^}]*box-shadow:\s*inset 2px 0 0 #c8c8c8/,
    );
    expect(tableSrc).not.toMatch(/\.pr-src-metrics--toned\s+tbody\s+tr\[data-line\]/);
  });

  it('PR-DIFF-223: canvas mousedown emits the clicked caret row, not a preset one', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'B' }),
      row({ kind: 'same', leftLine: 3, rightLine: 3, leftText: 'c', rightText: 'c' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: [
            { line: 1, values: { cycles: 10 } },
            { line: 2, values: { cycles: 20 } },
            { line: 3, values: { cycles: 30 } },
          ],
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    // Capture old caret, then simulate SideDiff moveCaret before host mousedown.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 2;
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([3]);
    await host.trigger('mousedown', { button: 2 });
    expect(wrapper.emitted('select-view-row')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-229: a mousedown on the hidden code-map strip never reaches SideDiff', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      right: 200,
      left: 0,
      top: 0,
      bottom: 100,
      width: 200,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    // Last 15px hold the hidden code map; a press there must be cancelled.
    const inside = new MouseEvent('mousedown', { button: 0, clientX: 190, bubbles: true, cancelable: true });
    host.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(true);
    const outside = new MouseEvent('mousedown', { button: 0, clientX: 180, bubbles: true, cancelable: true });
    host.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-223: canvas click marks the row and scrolls only at the viewport edge', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((t, i) =>
      row({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: t, rightText: t }),
    );
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: rows.map((_, i) => ({ line: i + 1, values: { cycles: (i + 1) * 10 } })),
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // A three-row viewport: a click on an already visible row must not jump.
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    // View row 2 is on screen, so the click only marks it.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
    await host.trigger('mousedown', { button: 0 });
    expect(table.scrollTop).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2]);
    await host.trigger('pointerdown', { button: 0 });
    // View row 6 is below the viewport: scroll it to the bottom edge.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 5;
    await host.trigger('mousedown', { button: 0 });
    expect(table.scrollTop).toBe(5 * 18 + 18 - 3 * 18);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(5 * 18 + 18 - 3 * 18);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(5 * 18 + 18 - 3 * 18);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6]);
    wrapper.unmount();
  });

  it('PR-DIFF-223: canvas click maps document caret past a filler to the view row', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
      row({ kind: 'same', leftLine: 2, rightLine: 3, leftText: 'c', rightText: 'c' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: [
            { line: 1, values: { cycles: 10 } },
            { line: 2, values: { cycles: 20 } },
          ],
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    // Left doc line 2 (0-based 1) is view row 3 after the onlyRight filler.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([3]);
    wrapper.unmount();
  });

  it('PR-DIFF-223: caret-static click on the marked row marks without scrolling', async () => {
    const rows = [1, 2, 3, 4, 5].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 4,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const clickAt = (y: number): void => {
      const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
      Object.defineProperty(event, 'offsetY', { value: y });
      host.element.dispatchEvent(event);
    };
    // Five rows in a three-row viewport: a two-row scroll is within the real maximum.
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    Object.defineProperty(table, 'scrollHeight', { value: 5 * 18, configurable: true });
    (wrapper.vm as unknown as { setScrollCss: (css: number) => void }).setScrollCss(2 * 18);
    expect(table.scrollTop).toBe(2 * 18);
    view.setVScrollPos.mockClear();
    listener.mockClear();
    // The click lands on the line the caret already sits on: the mark stays put.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 3;
    await host.trigger('pointerdown', { button: 0 });
    clickAt(1 * 18 + 2);
    expect(table.scrollTop).toBe(2 * 18);
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([4]);
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a filler-row click does not scroll back to the marked row', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
      row({ kind: 'same', leftLine: 2, rightLine: 3, leftText: 'c', rightText: 'c' }),
      row({ kind: 'same', leftLine: 3, rightLine: 4, leftText: 'd', rightText: 'd' }),
    ];
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    Object.defineProperty(table, 'scrollHeight', { value: 4 * 18, configurable: true });
    // The browser scroll is pending: only scrollTop moved, the scroll event has not run.
    table.scrollTop = 1 * 18;
    expect(table.scrollTop).toBe(1 * 18);
    view.setVScrollPos.mockClear();
    listener.mockClear();
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    // Scrolled by one row, y 0 is view row 2 — filler on this side, so the caret stays on row 1.
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: 2 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    expect(table.scrollTop).toBe(1 * 18);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a canvas click after a metrics mark sets the clicked row current', async () => {
    const rows = [1, 2, 3, 4, 5].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 5 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    // Row 5 was clicked first: it is current and holds the caret.
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 4;
    // A metrics row 2 click moves the shared mark and the silent caret to row 2.
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(1);
    // Back on canvas row 5: a code-map or scrollbar click leaves the caret on
    // row 2, so the click must mark the pointer row, not the caret line.
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: 4 * 18 + 1 });
    await host.trigger('pointerdown', { button: 0 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([5]);
    wrapper.unmount();
  });

  it('PR-DIFF-223: first canvas click on the boot caret line still marks', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
      row({ kind: 'same', leftLine: 2, rightLine: 3, leftText: 'c', rightText: 'c' }),
    ];
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1]);
    wrapper.unmount();
  });

  it('PR-DIFF-223: caret-static click marks the caret line over a filler current', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
      row({ kind: 'same', leftLine: 2, rightLine: 3, leftText: 'c', rightText: 'c' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        // Filler on this side — caret stays on the previous document line.
        currentViewRow: 2,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1]);
    wrapper.unmount();
  });

  it('PR-DIFF-223: filler view rows keep the caret and clear the previous highlight', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(0);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    view.highlightRanges.mockClear();
    view.setTheme.mockClear();
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    // Filler has no left line: caret stays put, no range is painted.
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(0);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    expect(view.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 13: '#1a1a1a', 14: '#1a1a1a' }),
    );
    wrapper.unmount();
  });

  it('PR-DIFF-224: a keyboard caret move marks the mapped row and scrolls only at the edge', async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const listener = vi.fn();
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: rows.map((_, index) => ({ line: index + 1, values: { cycles: (index + 1) * 10 } })),
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 1,
        scrollListener: listener,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    // The SideDiff mock appends no DOM: a stub canvas stands in for the library's,
    // whose own keydown listener stops propagation before the event bubbles.
    const canvas = document.createElement('canvas');
    host.append(canvas);
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // A three-row viewport: row 2 is already visible, so the caret step must not scroll.
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    // Non-bubbling: only the pane's capture-phase listener can see this key.
    const pressKey = async (key: string, caret0: number, ctrl = false): Promise<void> => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: ctrl, bubbles: false }));
      // The mock never moves its own caret; SideDiff commits the move after the
      // dispatch, in its own microtask, so the test writes it the same way.
      queueMicrotask(() => {
        view.$w4.$rootView0.$editor3.$model.$caretLine0 = caret0;
      });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await flushPromises();
    };
    const nextFrame = (): Promise<void> => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    // A keydown with no caret move leaves the mark alone.
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    await nextFrame();
    await flushPromises();
    expect(wrapper.emitted('select-view-row')).toBeUndefined();
    // One keydown and its caret write mark row 2 once the dispatch ends.
    await pressKey('ArrowDown', 1);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2]);
    expect(table.scrollTop).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    // Row 6 sits past the viewport bottom, so the table scrolls to reveal it.
    await pressKey('ArrowDown', 5);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6]);
    expect(table.scrollTop).toBe(3 * 18);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(3 * 18);
    expect(listener).toHaveBeenLastCalledWith(3 * 18);
    // A horizontal key moves within the line and leaves the mark alone.
    await pressKey('ArrowRight', 5);
    expect(wrapper.emitted('select-view-row')).toHaveLength(2);
    // The table is scrolled: a move to an above row brings it back to the top.
    await pressKey('ArrowUp', 1);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2]);
    expect(table.scrollTop).toBe(1 * 18);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(1 * 18);
    expect(listener).toHaveBeenLastCalledWith(1 * 18);
    // Ctrl+PageDown / PageUp move the caret to the last / first visible line.
    await pressKey('PageDown', 5, true);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6]);
    expect(table.scrollTop).toBe(3 * 18);
    expect(listener).toHaveBeenLastCalledWith(3 * 18);
    await pressKey('PageUp', 0, true);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1]);
    expect(table.scrollTop).toBe(0);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(0);
    expect(listener).toHaveBeenLastCalledWith(0);
    // Ctrl with an arrow only scrolls the canvas, so the mark stays.
    await pressKey('ArrowDown', 1, true);
    expect(wrapper.emitted('select-view-row')).toHaveLength(5);
    wrapper.unmount();
  });

  it('PR-DIFF-224: a second caret key replaces the pending read instead of marking twice', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    const canvas = document.createElement('canvas');
    host.append(canvas);
    const press = (): void => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    };
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    press();
    // A second key before the caret lands replaces the first pending read.
    press();
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await flushPromises();
    expect(wrapper.emitted('select-view-row')).toEqual([[2]]);
    wrapper.unmount();
  });

  it('PR-DIFF-224: a caret that lands two frames late still marks the row', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    const canvas = document.createElement('canvas');
    host.append(canvas);
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    // Non-bubbling: only the pane's capture-phase listener sees this key.
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    // A slow editor commits its caret two frames after the key, past the first read.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
          // The pane's next retry read is already queued before this callback.
          requestAnimationFrame(() => resolve());
        });
      });
    });
    await flushPromises();
    expect(wrapper.emitted('select-view-row')).toEqual([[2]]);
    wrapper.unmount();
  });

  it('PR-DIFF-224: a caret that lands three frames late still marks the row', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    const canvas = document.createElement('canvas');
    host.append(canvas);
    const frames = installFrameQueue();
    try {
      view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
      // Three quiet reads; the caret then lands before the last retry read.
      frames.frame();
      frames.frame();
      frames.frame();
      view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
      frames.frame();
      await flushPromises();
      expect(wrapper.emitted('select-view-row')).toEqual([[2]]);
    } finally {
      frames.restore();
      wrapper.unmount();
    }
  });

  it('PR-DIFF-224: a caret that lands four frames late stops at the retry cap', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor').element as HTMLElement;
    const canvas = document.createElement('canvas');
    host.append(canvas);
    const frames = installFrameQueue();
    try {
      view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
      // Four quiet reads exhaust the cap, so the late caret has no read left.
      frames.frame();
      frames.frame();
      frames.frame();
      frames.frame();
      view.$w4.$rootView0.$editor3.$model.$caretLine0 = 1;
      frames.frame();
      await flushPromises();
      expect(wrapper.emitted('select-view-row')).toBeUndefined();
    } finally {
      frames.restore();
      wrapper.unmount();
    }
  });

  it('PR-DIFF-223: caret uses the document line after a filler above', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
      row({ kind: 'same', leftLine: 2, rightLine: 3, leftText: 'c', rightText: 'c' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: {
          ...metrics,
          lines: [
            { line: 1, values: { cycles: 10 } },
            { line: 2, values: { cycles: 20 } },
          ],
        },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: null,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    view.highlightRanges.mockClear();
    await wrapper.setProps({ currentViewRow: 3 });
    await nextTick();
    // View row 3 → left document line 2 → caret 1; no range, the caret band marks it.
    expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(1);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    wrapper.unmount();
  });

  it('a programmatic scroll does not bounce back into the editor', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    (wrapper.vm as unknown as { setScrollCss: (css: number) => void }).setScrollCss(40);
    view.setVScrollPos.mockClear();
    wrapper.get('[data-testid="source-metrics-scroll"]').element.dispatchEvent(new Event('scroll'));
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('labels each file with its path', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1 })];
    const wrapper = await mountPane(rows, 'left', {
      ...metrics,
      path: 'src/kernel.asc',
      id: 'src/kernel.asc',
    });
    expect(wrapper.get('[data-testid="source-diff-file-left-label"]').text()).toBe('src/kernel.asc');
    wrapper.unmount();
  });

  it('PR-DIFF-112: the pick is the last pane-bar control, after Navigate By, and emits', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1 })];
    const bare = await mountPane(rows, 'left');
    expect(bare.find('[data-testid="source-diff-workspace-pick-left"]').exists()).toBe(false);
    bare.unmount();

    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'right',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        workspaceAvailable: true,
        workspaceTitle: 'Pick baseline source workspace',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const button = wrapper.get('[data-testid="source-diff-workspace-pick-right"]');
    const bar = wrapper.get('.pr-src-diff-pane__bar');
    expect(button.element.closest('.pr-src-diff-pane__bar')).not.toBeNull();
    expect(bar.element.lastElementChild).toBe(button.element);
    expect(button.element.previousElementSibling?.classList.contains('pr-src-diff-pane__nav')).toBe(
      true,
    );
    // No canvas overlay: the pick is a header control only.
    expect(wrapper.find('[data-testid="source-diff-workspace-overlay-right"]').exists()).toBe(false);
    expect(button.attributes('aria-label')).toBe('Pick baseline source workspace');
    expect(button.classes()).toContain('pr-src-diff-pane__workspace-pick');
    await button.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-226: the pane-bar pick hides for a placeholder and a load error', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: '// missing source embed: /home/build/k.asc\n',
    };

    const bare = await mountPane(rows, 'left', placeholder);
    expect(bare.find('[data-testid="source-diff-workspace-pick-left"]').exists()).toBe(false);
    bare.unmount();

    const real = await mountPane(rows, 'left', metrics, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick source workspace',
    });
    expect(real.find('[data-testid="source-diff-workspace-pick-left"]').exists()).toBe(true);
    expect(real.get('.pr-src-diff-pane__editor').attributes('inert')).toBeUndefined();
    real.unmount();

    const wrapper = await mountPane(rows, 'right', placeholder, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick baseline source workspace',
    });
    // The placeholder pick lives in the code-plane card; the bar control is hidden.
    expect(wrapper.find('[data-testid="source-diff-workspace-overlay-right"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-diff-workspace-right"]').exists()).toBe(false);
    expect(
      wrapper.findAll(
        '[data-testid="source-diff-workspace-pick-right"], [data-testid="source-diff-workspace-right"]',
      ),
    ).toHaveLength(1);
    const pick = wrapper.get('[data-testid="source-diff-workspace-pick-right"]');
    expect(pick.text()).toBe('');
    expect(pick.find('.pr-icon--add-baseline').exists()).toBe(true);
    expect(pick.attributes('aria-label')).toBe('Pick baseline source workspace');
    expect(wrapper.get('.pr-src-diff-pane__editor').attributes('inert')).toBeUndefined();
    // The metrics table stays beside the code plane.
    expect(wrapper.find('[data-testid="source-metrics"]').exists()).toBe(true);
    await pick.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();

    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*height:\s*28px/);
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*margin-left:\s*auto/);
    expect(paneSrc).not.toMatch(/\.pr-src-diff-pane__workspace\s*\{/);
  });

  it('PR-DIFF-226: a pane-level boot error hides the pick button', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: '// missing source embed: /home/build/k.asc\n',
    };
    vi.mocked(newSideDiff).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const wrapper = await mountPane(rows, 'left', placeholder, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick source workspace',
    });
    expect(wrapper.get('[data-testid="source-diff-error-left"]').text()).toContain('boot failed');
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-left"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-231: a placeholder pane shows the code-plane card and moves the pick into it', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: '// missing source embed: /home/build/k.asc\n',
    };
    const wrapper = await mountPane(rows, 'right', placeholder, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick baseline source workspace',
    });
    const card = wrapper.get('[data-testid="source-diff-no-content-right"]');
    expect(card.classes()).toContain('pr-src-diff__empty');
    expect(card.element.closest('.pr-src-diff-pane__code')).not.toBeNull();
    expect(card.text()).toBe(t('sourceDiffNoContent', 'en-US'));
    // The bar pick is hidden while the card stands in for the blank canvas.
    expect(
      wrapper
        .find('.pr-src-diff-pane__bar [data-testid="source-diff-workspace-pick-right"]')
        .exists(),
    ).toBe(false);
    const pick = card.get('[data-testid="source-diff-workspace-pick-right"]');
    expect(pick.find('.pr-icon--add-baseline').exists()).toBe(true);
    expect(pick.attributes('aria-label')).toBe('Pick baseline source workspace');
    await pick.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();

    const real = await mountPane(rows, 'right', metrics, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick baseline source workspace',
    });
    expect(real.find('[data-testid="source-diff-no-content-right"]').exists()).toBe(false);
    expect(
      real.find('.pr-src-diff-pane__bar [data-testid="source-diff-workspace-pick-right"]').exists(),
    ).toBe(true);
    real.unmount();
  });

  it('PR-DIFF-115: the SideDiff code-map palette is cleared after setModel', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const mapBg = view.$w4.$rootView0.$editor3.$colors.$codeMapBg;
    for (const key of [
      '$deletedColor',
      '$insertedColor',
      '$editedColor',
      '$editedColor2',
      '$excludedColor',
    ] as const) {
      expect(mapBg[key].$a).toBe(0);
    }
    expect(view.setModel).toHaveBeenCalledWith(sudu.diffModel);
    wrapper.unmount();
  });

  it('PR-DIFF-115: the code map stays hidden after every theme and model update', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const mapAlpha = () => {
      const mapBg = view.$w4.$rootView0.$editor3.$colors.$codeMapBg;
      return [
        mapBg.$deletedColor.$a,
        mapBg.$insertedColor.$a,
        mapBg.$editedColor.$a,
        mapBg.$editedColor2.$a,
        mapBg.$excludedColor.$a,
      ];
    };
    expect(mapAlpha()).toEqual([0, 0, 0, 0, 0]);
    // setTheme rebuilds $colors from the scheme; the clear must survive it.
    await wrapper.setProps({ currentViewRow: 1 });
    await nextTick();
    expect(view.setTheme).toHaveBeenCalled();
    expect(mapAlpha()).toEqual([0, 0, 0, 0, 0]);
    // A later model swap redraws the palette too.
    const nextModel = { dispose: vi.fn() } as unknown as ITextDiffModel;
    await wrapper.setProps({ diffModel: nextModel });
    await nextTick();
    expect(view.setModel).toHaveBeenLastCalledWith(nextModel);
    expect(mapAlpha()).toEqual([0, 0, 0, 0, 0]);
    wrapper.unmount();
  });

  it('PR-DIFF-115: a model-less boot still hides the code map', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = mount(SourceDiffPane, {
      props: { rows, side: 'left', metrics, locale: 'en-US', workers: sudu.pool },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const mapBg = view.$w4.$rootView0.$editor3.$colors.$codeMapBg;
    for (const key of [
      '$deletedColor',
      '$insertedColor',
      '$editedColor',
      '$editedColor2',
      '$excludedColor',
    ] as const) {
      expect(mapBg[key].$a).toBe(0);
    }
    // No setModel ran, so the boot hide is the only clear before the boot theme.
    expect(view.setModel).not.toHaveBeenCalled();
    expect(sudu.themeAlpha[0]).toBe(0);
    wrapper.unmount();
  });

  it('PR-DIFF-116: SideDiff hides the vertical scrollbar like SuduCodePane', async () => {
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1 })],
      'left',
    );
    expect(sudu.views.at(-1)!.setVScrollVisible).toHaveBeenCalledWith(false);
    wrapper.unmount();
  });

  it('PR-DIFF-117: edition excess metrics rows are modified, not removed', async () => {
    const file: SourceFileModel = {
      ...metrics,
      lines: [1, 2, 3].map((line) => ({ line, values: { cycles: line * 10 } })),
    };
    // Unequal edition: first row paired, next two excess on the left (Sudu paints all yellow).
    const rows = [
      row({ kind: 'changed', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'A' }),
      row({ kind: 'changed', leftLine: 2, rightLine: null, leftText: 'b' }),
      row({ kind: 'changed', leftLine: 3, rightLine: null, leftText: 'c' }),
    ];
    const left = await mountPane(rows, 'left', file);
    expect(left.get('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--modified');
    expect(left.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--modified');
    expect(left.get('tr[data-line="3"]').classes()).toContain('pr-src-metrics__row--modified');
    expect(left.get('tr[data-line="2"]').classes()).not.toContain('pr-src-metrics__row--removed');
    left.unmount();

    const right = await mountPane(rows, 'right', file);
    expect(right.get('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--modified');
    // Excess view rows are spacers on the short side — blank, not red.
    expect(right.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--blank');
    expect(right.get('tr[data-line="3"]').classes()).toContain('pr-src-metrics__row--blank');
    right.unmount();
  });

  it('PR-DIFF-119: metrics head resize trades with the next column', async () => {
    const file: SourceFileModel = {
      ...metrics,
      metricsColumns: [
        { id: 'cycles', label: 'Cycles', kind: 'number' },
        { id: 'stall', label: 'Stall', kind: 'number' },
        { id: 'occupancy', label: 'Occupancy', kind: 'percent' },
      ],
      lines: [{ line: 1, values: { cycles: 10, stall: 2, occupancy: 0.5 } }],
    };
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1 })],
      'left',
      file,
    );
    const head = wrapper.find('.pr-src-diff-pane__head-metrics');
    const handle = head.find('[data-testid="source-col-resize"][data-col="cycles"]');
    expect(handle.exists()).toBe(true);
    // Last column has no right neighbor — no handle.
    expect(head.find('[data-testid="source-col-resize"][data-col="occupancy"]').exists()).toBe(
      false,
    );
    const pct = (el: { attributes: (n: string) => string | undefined }) =>
      Number.parseFloat((el.attributes('style') ?? '').match(/width:\s*([\d.]+)%/)?.[1] ?? '0');
    const cycles = head.find('col.pr-src-metrics__col--cycles');
    const stall = head.find('col.pr-src-metrics__col--stall');
    const occupancy = head.find('col.pr-src-metrics__col--occupancy');
    const beforeCycles = pct(cycles);
    const beforeStall = pct(stall);
    const beforeOcc = pct(occupancy);
    await handle.trigger('pointerdown', { button: 0, clientX: 100, pointerId: 1 });
    await handle.trigger('pointermove', { clientX: 160, pointerId: 1 });
    await handle.trigger('pointerup', { pointerId: 1 });
    await nextTick();
    expect(pct(cycles)).toBeGreaterThan(beforeCycles);
    expect(pct(stall)).toBeLessThan(beforeStall);
    expect(pct(occupancy)).toBeCloseTo(beforeOcc, 5);
    // Body table tracks the same widths.
    const bodyCycles = wrapper.find(
      '[data-testid="source-metrics-scroll"] col.pr-src-metrics__col--cycles',
    );
    expect(pct(bodyCycles)).toBeCloseTo(pct(cycles), 5);
    wrapper.unmount();
  });

  it('PR-DIFF-221: only the generated placeholder banner is chrome, not marker text in a real file', async () => {
    const text = missingSourceEmbedText('/home/build/gather_2d.asc', 3);
    const rows = Array.from({ length: 3 }, (_, i) =>
      row({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: '', rightText: '' }),
    );
    const wrapper = await mountPane(
      rows,
      'left',
      { ...metrics, text },
      { searchQuery: 'missing source embed' },
    );
    const view = sudu.views.at(-1)!;
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);

    // The embedded path also sits on the banner line, so it is chrome as well.
    await wrapper.setProps({ searchQuery: 'gather_2d' });
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    wrapper.unmount();

    // A real file that quotes the marker is not the placeholder: its first line paints.
    const quoted = await mountPane(
      rows,
      'left',
      { ...metrics, text: `// missing source embed: x\nalpha\nbeta\n` },
      { searchQuery: 'missing source embed' },
    );
    expect(sudu.views.at(-1)!.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 1, startColumn: 4, endLineNumber: 1, endColumn: 24 },
    ]);
    quoted.unmount();
  });

  it('PR-DIFF-221: search paints this side through highlightRanges and clears when empty', async () => {
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'Alpha', rightText: 'nope' })],
      'left',
      { ...metrics, text: 'Alpha\nkeep' },
      { searchQuery: 'alpha' },
    );
    const view = sudu.views.at(-1)!;
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 },
    ]);

    await wrapper.setProps({ searchQuery: 'keep' });
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 },
    ]);

    await wrapper.setProps({ searchQuery: '' });
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);

    await wrapper.setProps({ searchQuery: 'alpha' });
    view.highlightRanges.mockClear();
    const nextModel = { dispose: vi.fn() } as unknown as ITextDiffModel;
    await wrapper.setProps({ diffModel: nextModel });
    expect(view.setModel).toHaveBeenLastCalledWith(nextModel);
    expect(view.highlightRanges).toHaveBeenCalledTimes(1);
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 },
    ]);
    wrapper.unmount();
  });

  it('PR-DIFF-221: the search matches survive a current-row change', async () => {
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'Alpha', rightText: 'nope' })],
      'left',
      { ...metrics, text: 'Alpha\nkeep' },
      { searchQuery: 'keep', currentViewRow: null },
    );
    const view = sudu.views.at(-1)!;
    await wrapper.setProps({ currentViewRow: 1 });
    // The current line is the caret band, so only the search match is a range.
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 },
    ]);

    await wrapper.setProps({ currentViewRow: null });
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 },
    ]);
    wrapper.unmount();
  });

  it('PR-DIFF-221: a newer file text does not paint onto the previous diff model', async () => {
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'Alpha', rightText: 'nope' })],
      'left',
      { ...metrics, text: 'Alpha\nkeep' },
      { searchQuery: 'alpha' },
    );
    const view = sudu.views.at(-1)!;
    view.highlightRanges.mockClear();
    view.setModel.mockClear();

    await wrapper.setProps({ metrics: { ...metrics, text: 'x\nx\nx\nx\nalpha' } });
    expect(view.setModel).not.toHaveBeenCalled();
    expect(view.highlightRanges).not.toHaveBeenCalled();

    await wrapper.setProps({ searchQuery: 'keep' });
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 5 },
    ]);

    await wrapper.setProps({ searchQuery: 'alpha' });
    view.highlightRanges.mockClear();
    const nextModel = { dispose: vi.fn() } as unknown as ITextDiffModel;
    await wrapper.setProps({ diffModel: nextModel });
    expect(view.setModel).toHaveBeenLastCalledWith(nextModel);
    expect(view.highlightRanges).toHaveBeenCalledTimes(1);
    expect(view.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 5, startColumn: 1, endLineNumber: 5, endColumn: 6 },
    ]);
    wrapper.unmount();
  });

  it('PR-DIFF-227: a click on visible line 6 marks row 6, not the LCS filler row', async () => {
    const rows = blankedRows(310);
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/gather_2d.asc', 310),
    };
    const wrapper = await mountPane(rows, 'right', placeholder, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    // The card covers the editor host, so the click must pass through it.
    expect(wrapper.find('[data-testid="source-diff-no-content-right"]').exists()).toBe(true);
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
    await host.trigger('pointerdown', { button: 0 });
    view.$w4.$rootView0.$editor3.$model.$caretLine0 = 5;
    await host.trigger('mousedown', { button: 0 });
    // The blanked map pairs by index, so document line 6 is view row 6.
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6]);
    wrapper.unmount();
  });

  it('PR-DIFF-227: the no-content card is transparent to the pointer', () => {
    // jsdom cannot hit-test; pin the two declarations that keep the card transparent.
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__no-content\s*\{[^}]*pointer-events:\s*none/s);
    expect(paneSrc).toMatch(/\.pr-src-diff__empty-btn\s*\{[^}]*pointer-events:\s*auto/s);
  });

  it('PR-DIFF-227: current row 6 writes caret line 5 on both panes', async () => {
    const rows = blankedRows(310);
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/gather_2d.asc', 310),
    };
    const left = await mountPane(rows, 'left', placeholder, { currentViewRow: 1 });
    const leftView = sudu.views.at(-1)!;
    const right = await mountPane(rows, 'right', placeholder, { currentViewRow: 1 });
    const rightView = sudu.views.at(-1)!;
    await left.setProps({ currentViewRow: 6 });
    await right.setProps({ currentViewRow: 6 });
    await nextTick();
    expect(leftView.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(5);
    expect(rightView.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(5);
    left.unmount();
    right.unmount();
  });
});
