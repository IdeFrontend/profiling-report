import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { ITextDiffModel } from '@sudu-ide/code-review';
import type { SourceFileModel } from '../../domain/types';
import SourceDiffPane from './SourceDiffPane.vue';
import { deviceScrollFromCss } from '../SourceView/editorTableSync';
import { SOURCE_TAB_EDITOR_FONT } from '../SourceView/sourceFonts';
import type { DiffRow } from './diffAlign';

// Row separators and the plane divider are CSS contracts; unit tests inject no SFC styles.
const paneSrc = readFileSync(resolve(__dirname, 'SourceDiffPane.vue'), 'utf8');
const tableSrc = readFileSync(resolve(__dirname, '../SourceView/SourceMetricsTable.vue'), 'utf8');

const sudu = vi.hoisted(() => ({
  pool: { getNumThreads: () => 3 },
  dpr: 1,
  lineHeight: (_born?: number, _serial?: number): number => 18,
  fontSize: null as number | null,
  editors: 0,
  args: [] as Record<string, unknown>[],
  diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel & {
    dispose: ReturnType<typeof vi.fn>;
  },
  sides: [] as boolean[],
  views: [] as {
    setModel: ReturnType<typeof vi.fn>;
    setVScrollVisible: ReturnType<typeof vi.fn>;
    setVScrollListener: ReturnType<typeof vi.fn>;
    setVScrollPos: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    getEditorHeight: ReturnType<typeof vi.fn>;
    $w4: {
      $rootView0: {
        $editor3: {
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
    const opaque = { $r: 56, $g1: 85, $b: 112, $a: 255 };
    const view = {
      setModel: vi.fn(),
      setVScrollVisible: vi.fn(),
      setVScrollListener: vi.fn(),
      setVScrollPos: vi.fn(),
      highlightRanges: vi.fn(),
      dispose: vi.fn(),
      getEditorHeight: vi.fn(() => 360),
      $w4: {
        $rootView0: {
          $editor3: {
            $colors: {
              $codeMapBg: {
                $deletedColor: { ...opaque },
                $insertedColor: { ...opaque },
                $editedColor: { ...opaque },
                $editedColor2: { ...opaque },
                $excludedColor: { ...opaque },
              },
            },
          },
        },
      },
    };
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
      getFontSize: () => sudu.fontSize ?? 12 * sudu.dpr,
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
    sudu.lineHeight = () => 18;
    sudu.fontSize = null;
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

  it('PR-DIFF-223: a stackBar header uses the value-metric pad', async () => {
    const file: SourceFileModel = {
      ...metrics,
      metricsColumns: [
        { id: 'simdStallSampling', label: 'SIMD Stall Sampling', kind: 'stackBar' },
      ],
    };
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1 })],
      'left',
      file,
    );
    const th = wrapper.get('[data-testid="source-diff-head"] th[title="SIMD Stall Sampling"]');
    expect(th.classes()).toContain('pr-src-diff-pane__metric-th--pad');
    expect(th.classes()).toContain('pr-src-diff-pane__metric-th--first');
    expect(th.classes()).toContain('pr-src-diff-pane__metric-th--last');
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
    // Hover clear is more specific than the band rules, so added rows must be excluded or they lose the green.
    expect(tableSrc).toMatch(
      /tr:not\(\.pr-src-metrics__row--removed\):not\(\.pr-src-metrics__row--added\):not\(\s*\.pr-src-metrics__row--modified\s*\):hover[\s\S]*?background: transparent;/,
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
    expect(paneSrc).toContain('deviceFont / dpr');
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

  it('PR-DIFF-113: a zero editor font size falls back to the source tab font size', async () => {
    // A ratio no other test uses, so the theme cache cannot serve the measurement.
    const dpr = 9;
    sudu.dpr = dpr;
    sudu.fontSize = 0;
    Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const state = (wrapper.vm as unknown as {
      $: { setupState: { measurement: { fontSize: number } | null } };
    }).$.setupState;
    expect(state.measurement?.fontSize).toBe(SOURCE_TAB_EDITOR_FONT.size);
    wrapper.unmount();
  });

  it('a metrics row click before the table is bound emits no scroll', async () => {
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
    await nextTick();
    const state = (wrapper.vm as unknown as {
      $: { setupState: { tableScrollEl: HTMLElement | null } };
    }).$.setupState;
    expect(state.tableScrollEl).toBeNull();
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }).setScrollDevice(40);
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenCalledWith(40);
    // The parent seed is authoritative; boot must not echo it back to the sibling.
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("drops a pre-boot device seed after a resize and opens at the pane's own offset", async () => {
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      80,
      2,
    );
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    scroll.scrollTop = 36;
    // A browser zoom while the pane is still booting rewrites the device ratio.
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    // The resize cleared the seed, so boot keeps the pane's own 36 CSS px offset
    // instead of the seed's 40.
    expect(scroll.scrollTop).toBe(36);
    expect(view.setVScrollPos.mock.calls.filter(([pos]) => pos === 80)).toHaveLength(0);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(36);
    wrapper.unmount();
  });

  it('keeps a pre-boot device seed when a resize keeps the ratio', async () => {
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      80,
      2,
    );
    // The ratio is unchanged, so the resize must not drop the seed.
    window.dispatchEvent(new Event('resize'));
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    const view = sudu.views.at(-1)!;
    expect(scroll.scrollTop).toBe(40);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(80);
    wrapper.unmount();
  });

  it('drops a pre-boot device seed when a resize raises the ratio', async () => {
    // The seed was produced at ratio 1; a zoom to ratio 2 makes it stale.
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      120,
      1,
    );
    const state = (wrapper.vm as unknown as {
      $: { setupState: { pendingScroll: unknown; pendingScrollCss: unknown } };
    }).$.setupState;
    expect(state.pendingScroll).toEqual({ devicePos: 120, dpr: 1 });
    expect(sudu.views).toHaveLength(0);
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(state.pendingScroll).toBeNull();
    expect(state.pendingScrollCss).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    // A kept seed would boot as 240 device px: 120 CSS px at the live ratio 2.
    expect(view.setVScrollPos.mock.calls.filter(([pos]) => pos === 240)).toHaveLength(0);
    expect(state.pendingScroll).toBeNull();
    expect(state.pendingScrollCss).toBeNull();
    wrapper.unmount();
  });

  it('a second boot does not re-apply a consumed device seed', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const props = {
      rows: [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      side: 'left' as const,
      metrics,
      locale: 'en-US',
      diffModel: sudu.diffModel,
    };
    const first = mount(SourceDiffPane, {
      props: { ...props, workers: null },
      attachTo: document.body,
    });
    (first.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      80,
      2,
    );
    await first.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const firstView = sudu.views.at(-1)!;
    expect(firstView.setVScrollPos.mock.calls.filter(([pos]) => pos === 80)).toHaveLength(1);
    // The applied seeds are cleared at boot, so a later boot cannot push them again.
    const state = (first.vm as unknown as {
      $: { setupState: { pendingScroll: unknown; pendingScrollCss: unknown } };
    }).$.setupState;
    expect(state.pendingScroll).toBeNull();
    expect(state.pendingScrollCss).toBeNull();
    first.unmount();
    // One view per mount, so the second mount is the second boot.
    const second = mount(SourceDiffPane, {
      props: { ...props, workers: sudu.pool },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const secondView = sudu.views.at(-1)!;
    expect(secondView).not.toBe(firstView);
    const seeded = sudu.views
      .flatMap((view) => view.setVScrollPos.mock.calls)
      .filter(([pos]) => pos === 80);
    expect(seeded).toHaveLength(1);
    second.unmount();
  });

  it('converts a device seed at the ratio it was produced at when no resize event fires', async () => {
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      80,
      2,
    );
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    scroll.scrollTop = 36;
    // The ratio moves without a resize event: the producing ratio stays with the seed.
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    expect(scroll.scrollTop).toBe(40);
    expect(view.setVScrollPos.mock.calls.filter(([pos]) => pos === 80)).toHaveLength(0);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('drops a pre-boot CSS seed when a device seed from the parent arrives', async () => {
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
    const pane = wrapper.vm as unknown as {
      scrollToRow: (index: number) => number | null;
      setScrollDevice: (devicePos: number, dpr: number) => void;
    };
    // A navigation jump before boot leaves its CSS offset as the pending seed.
    expect(pane.scrollToRow(2)).toBeNull();
    pane.setScrollDevice(80, 2);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    const view = sudu.views.at(-1)!;
    // The parent seed is device px, so the stale 36 CSS px jump seed must not win.
    expect(scroll.scrollTop).toBe(40);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('removes the window resize listener on unmount', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const resizeHandler = add.mock.calls.find(([type]) => type === 'resize')?.[1];
    expect(resizeHandler).toBeTypeOf('function');
    wrapper.unmount();
    expect(remove).toHaveBeenCalledWith('resize', resizeHandler);
    add.mockRestore();
    remove.mockRestore();
  });

  it('converts a pre-boot device seed at its producing ratio, not the live ratio', async () => {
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      80,
      2,
    );
    // The live ratio moves before boot; the seed still carries the ratio that produced it.
    sudu.dpr = 3;
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    const view = sudu.views.at(-1)!;
    // 80 device px produced at ratio 2 is 40 CSS px, not the 80/3 the live ratio would give.
    expect(scroll.scrollTop).toBe(40);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(120);
    wrapper.unmount();
  });

  it('PR-DIFF-235: a scroll after a ratio change without a resize emits at the live ratio', async () => {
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
    // The measurement stays at 2; the live ratio moves with no resize event to re-measure it.
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    table.scrollTop = 120;
    table.dispatchEvent(new Event('scroll'));
    // The sibling pane reads device px, so it must receive 120 at ratio 1, not 240 at ratio 2.
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(120);
    expect(listener).toHaveBeenLastCalledWith(120, 1);
    wrapper.unmount();
  });

  it('PR-DIFF-235: onEditorScroll converts a device scroll at the live ratio', async () => {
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
    const onEditorScroll = view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void;
    // The measurement stays at 2; the live ratio moves with no resize event to re-measure it.
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    onEditorScroll(120);
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // 120 device px at the live ratio 1 is 120 CSS px; the measured ratio 2 would halve it.
    expect(table.scrollTop).toBe(120);
    expect(listener).toHaveBeenLastCalledWith(120, 1);
    wrapper.unmount();
  });

  it('forwards the clamped table offset to the sibling and canvas', async () => {
    const dpr = 2;
    sudu.dpr = dpr;
    Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
    const listener = vi.fn();
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { scrollListener: listener },
    );
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // jsdom clamps nothing, so the setter models the table's own scroll range.
    let stored = table.scrollTop;
    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      get: () => stored,
      set: (value: number) => {
        stored = Math.min(value, 400);
      },
    });
    const onEditorScroll = view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void;
    // 1200 device px is 600 CSS px, past the table's 400 CSS px range.
    onEditorScroll(deviceScrollFromCss(600, dpr));
    const clampedDevice = deviceScrollFromCss(400, dpr);
    expect(clampedDevice).toBe(800);
    expect(listener).toHaveBeenLastCalledWith(clampedDevice, dpr);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(clampedDevice);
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
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }).setScrollDevice(0);
    scroll.scrollTop = 240;
    scroll.dispatchEvent(new Event('scroll'));
    expect(listener).toHaveBeenLastCalledWith(240, 1);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(240);

    // A restore that did move the table must not swallow the user's next scroll either.
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }).setScrollDevice(100);
    scroll.scrollTop = 300;
    scroll.dispatchEvent(new Event('scroll'));
    expect(listener).toHaveBeenLastCalledWith(300, 1);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(300);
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
    expect(listener).toHaveBeenLastCalledWith(54, 1);
    wrapper.unmount();
  });

  it('a metrics row click asks the sibling pane to follow', async () => {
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
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(listener).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('a programmatic scroll does not bounce back into the editor', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number) => void }).setScrollDevice(40);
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

  it('PR-DIFF-112: workspace pick button follows availability and emits', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1 })];
    const bare = await mountPane(rows, 'left');
    expect(bare.find('[data-testid="source-diff-workspace-left"]').exists()).toBe(false);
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
    const button = wrapper.find('[data-testid="source-diff-workspace-right"]');
    expect(button.exists()).toBe(true);
    expect(button.attributes('aria-label')).toBe('Pick baseline source workspace');
    expect(button.classes()).toContain('pr-src-diff-pane__icon-btn');
    await button.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-115: the SideDiff code-map palette is cleared before setModel', async () => {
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
    expect(listener).toHaveBeenLastCalledWith(240, 2);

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

  it('PR-DIFF-235: a navigation jump before the ratio is measured returns no device offset', async () => {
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
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    // rowH is still 18. `dpr ?? 1` would hand back 72 CSS px through the device-px contract.
    expect(scrollToRow(4)).toBeNull();

    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    // Line height 18 at ratio 2 is 9 CSS px; row 4 is 36 CSS px = 72 device px.
    expect(scrollToRow(4)).toBe(72);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-235: setScrollDevice converts at the ratio the offset was produced at', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // The measurement stays at 2; the live ratio moves without a resize event.
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    (wrapper.vm as unknown as { setScrollDevice: (devicePos: number, dpr: number) => void }).setScrollDevice(
      300,
      2,
    );
    // 300 device px produced at ratio 2 is row offset 150, not 300 (the live ratio 1).
    expect(table.scrollTop).toBe(150);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(150);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-235: scrollToRow returns the offset at the live ratio, not the measured one', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // Row height stays 9 CSS px from the ratio-2 measure; the live ratio is now 1.
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    const result = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow(4);
    // Row 4 is 36 CSS px; at the live ratio 1 that is 36 device px, not 72.
    expect(result).toBe(table.scrollTop * 1);
    expect(result).toBe(36);
    expect(result).not.toBe(table.scrollTop * 2);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-235: scrollToRow returns the table-clamped offset', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    let stored = table.scrollTop;
    // jsdom clamps nothing, so the setter models a table that stops at 30 CSS px.
    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      get: () => stored,
      set: (value: number) => {
        stored = Math.min(value, 30);
      },
    });
    // Row 10 is 90 CSS px; the table keeps 30. The seed must name the applied row.
    const result = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow(10);
    expect(table.scrollTop).toBe(30);
    expect(result).toBe(60);
    wrapper.unmount();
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
    // Boot already called setVScrollPos(0). A non-zero table offset and a cleared
    // mock make a deleted snap fail, and a snap that follows the notification fail.
    table.scrollTop = 40;
    view.getEditorHeight.mockReturnValue(0);
    view.setVScrollPos.mockClear();

    const notify = view.setVScrollListener.mock.calls.at(-1)?.[0] as (pos: number) => void;
    notify(246);

    expect(table.scrollTop).toBe(40);
    expect(listener).not.toHaveBeenCalled();
    expect(view.setVScrollPos).toHaveBeenCalledTimes(1);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(40);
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
    view.getEditorHeight.mockReturnValue(360);

    const notify = view.setVScrollListener.mock.calls.at(-1)?.[0] as (pos: number) => void;
    notify(120);

    expect(table.scrollTop).toBe(120);
    expect(listener).toHaveBeenLastCalledWith(120, 1);
    pane.unmount();
  });
});
