import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { deviceScrollFromCss } from '../SourceView/editorTableSync';
import { SOURCE_TAB_EDITOR_FONT } from '../SourceView/sourceFonts';
import { rowsFromRanges, type DiffRow } from './diffAlign';

// A failed test must not leak vi.stubGlobal into the next case.
afterEach(() => {
  vi.unstubAllGlobals();
});

// Row separators and the plane divider are CSS contracts; unit tests inject no SFC styles.
type SelectionShape = {
  $startPos: { $line1: number; $charPos: number };
  $endPos: { $line1: number; $charPos: number };
  $active: boolean;
};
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
    setCaretPos: ReturnType<typeof vi.fn>;
    setCaretListener: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
    setTheme: ReturnType<typeof vi.fn>;
    setCodeMapVisible: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    calls: string[];
    caretLine: number;
    scrollPos: number;
    editorHeight: number;
    /** Range Sudu paints while the pointer drags; a caret write collapses it on the next move. */
    selection: SelectionShape | null;
    scrollListener: ((pos: number) => void) | null;
    caretListener: ((lineNumber: number) => void) | null;
    getCaretPos: () => { lineNumber: number; column: number };
    getLineHeight: () => number;
    getViewportRows: () => number;
    getEditorHeight: ReturnType<typeof vi.fn>;
    getVScrollPos: () => number;
    getMaxVScrollPos: () => number;
    getDevicePixelRatio: () => number;
    getFontSize: () => number;
    getFontFamily: () => string;
  }[],
}));

const runtimeMock = vi.hoisted(() => ({
  failLoad: false,
  /** When set, the mock import waits for this promise before it resolves. */
  loadGate: null as Promise<void> | null,
}));

// Only `loadSuduApi` is controllable; every other runtime helper stays real.
vi.mock('../SourceView/suduRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../SourceView/suduRuntime')>();
  return {
    ...actual,
    loadSuduApi: (...args: Parameters<typeof actual.loadSuduApi>) => {
      const load = () =>
        runtimeMock.failLoad
          ? Promise.reject(new Error('boot failed'))
          : actual.loadSuduApi(...args);
      // Keep the plain call's timing except when a test parks the import.
      return runtimeMock.loadGate ? runtimeMock.loadGate.then(load) : load();
    },
  };
});

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => sudu.pool),
  newDiffModel: vi.fn(() => sudu.diffModel),
  newSideDiff: vi.fn((args: Record<string, unknown>, left: boolean) => {
    sudu.args.push(args);
    sudu.sides.push(left);
    const view = {
      setModel: vi.fn(),
      setVScrollVisible: vi.fn(),
      setVScrollListener: vi.fn(),
      setVScrollPos: vi.fn(),
      setCaretPos: vi.fn(),
      setCaretListener: vi.fn(),
      highlightRanges: vi.fn(),
      setTheme: vi.fn(),
      setCodeMapVisible: vi.fn(),
      dispose: vi.fn(),
      calls: [] as string[],
      caretLine: 1,
      caretColumn: 1,
      scrollPos: 0,
      editorHeight: 360,
      selection: null as SelectionShape | null,
      scrollListener: null as ((pos: number) => void) | null,
      caretListener: null as ((lineNumber: number) => void) | null,
      getCaretPos: () => ({ lineNumber: view.caretLine, column: view.caretColumn }),
      getLineHeight: () => sudu.lineHeight(),
      getViewportRows: () => {
        const lineHeight = sudu.lineHeight();
        return lineHeight > 0 ? Math.floor(view.editorHeight / lineHeight) : 0;
      },
      getEditorHeight: vi.fn(() => view.editorHeight),
      getVScrollPos: () => view.scrollPos,
      getMaxVScrollPos: () => 10_000,
      getDevicePixelRatio: () => sudu.dpr,
      getFontSize: () => 12 * sudu.dpr,
      getFontFamily: () => 'monospace',
    };
    view.setTheme.mockImplementation(() => {
      view.calls.push('theme');
    });
    view.setModel.mockImplementation(() => {
      view.calls.push('model');
      // Sudu resets the notified caret line and reports the new one.
      const lineChanged = view.caretLine !== 1;
      view.caretLine = 1;
      view.caretColumn = 1;
      if (lineChanged) view.caretListener?.(1);
    });
    view.setCodeMapVisible.mockImplementation(() => {
      view.calls.push('codeMap');
    });
    view.setVScrollListener.mockImplementation((listener: ((pos: number) => void) | null) => {
      view.scrollListener = listener;
    });
    view.setCaretListener.mockImplementation(
      (listener: ((lineNumber: number) => void) | null) => {
        view.caretListener = listener;
      },
    );
    view.setVScrollPos.mockImplementation((pos: number) => {
      view.scrollPos = pos;
    });
    view.setCaretPos.mockImplementation((pos: { lineNumber: number; column: number }) => {
      const lineChanged = pos.lineNumber !== view.caretLine;
      view.caretLine = pos.lineNumber;
      view.caretColumn = pos.column;
      // Sudu keeps $startPos, moves only $endPos and clears the started flag, so
      // the range collapses on the next drag move, not at once.
      if (view.selection) {
        view.selection.$endPos = { $line1: pos.lineNumber - 1, $charPos: pos.column - 1 };
        view.selection.$active = false;
      }
      // Sudu scrolls a caret outside the viewport into view; a silent pane mark
      // must restore the offset instead of dragging the metrics table.
      const lineHeight = sudu.lineHeight();
      const rows = view.getViewportRows();
      if (lineHeight > 0 && rows > 0) {
        const top = Math.floor(view.scrollPos / lineHeight);
        if (pos.lineNumber <= top || pos.lineNumber > top + rows) {
          view.scrollPos = Math.max(0, (pos.lineNumber - 1) * lineHeight);
          view.scrollListener?.(view.scrollPos);
        }
      }
      // Mirror Sudu: the caret listener reports a line change, never a column move.
      if (lineChanged) view.caretListener?.(pos.lineNumber);
    });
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
  // The pane settles a measured line height only when the ratio held for two
  // frames, so boot needs two.
  await nextFrames(2);
  await flushPromises();
  await nextTick();
  return wrapper;
}

/** Let queued animation frames and the Vue update they schedule run. */
async function nextFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  // A settled geometry read resolves inside its frame; let its `.then` and the
  // Vue render it schedules run before the assertions.
  await flushPromises();
  await nextTick();
}

describe('SourceDiffPane', () => {
  beforeEach(() => {
    runtimeMock.failLoad = false;
    runtimeMock.loadGate = null;
    sudu.sides.length = 0;
    sudu.views.length = 0;
    sudu.args.length = 0;
    sudu.dpr = 1;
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

  it('PR-DIFF-107: a row this side lacks renders no occupancy capsule', async () => {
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

  it('PR-DIFF-232: a stackBar header uses the value-metric pad', async () => {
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
    const theme = (sudu.args.at(-1) as { theme: Record<number, string> }).theme;
    // Index 15 = current-only (added) green; 17 = baseline-only (removed) red.
    expect(theme[15]).toBe('#224332');
    expect(theme[17]).toBe('#432224');
    // Index 23 is the edited band for a changed row both files have.
    expect(theme[23]).toBe('#463520');
    // Index 24 is the edited-token overlay; match 23 so word bands stay yellow.
    expect(theme[24]).toBe('#463520');
    // 46-49 repeat the idle band values, so no caret band shows before a mark.
    expect(theme[46]).toBe('#224332');
    expect(theme[47]).toBe('#432224');
    expect(theme[48]).toBe('#463520');
    expect(theme[49]).toBe('#463520');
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

  it('PR-DIFF-111: light theme uses pastel SideDiff bands and baseTheme light', async () => {
    const host = document.createElement('div');
    host.className = 'pr-root';
    host.setAttribute('data-theme', 'light');
    document.body.appendChild(host);
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows: [row({ kind: 'changed', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'b' })],
        side: 'right',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
      },
      attachTo: host,
    });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await flushPromises();
    const theme = (sudu.args.at(-1) as { theme: Record<number | string, string> }).theme;
    expect(theme.baseTheme).toBe('light');
    expect(theme[11]).toBe('#ffffff');
    expect(theme[15]).toBe('#e8f5e8');
    expect(theme[17]).toBe('#fce8e8');
    expect(theme[23]).toBe('#f5eedc');
    expect(theme[13]).toBe('#ffffff');
    wrapper.unmount();
    host.remove();
  });

  it('PR-DIFF-111: the caret-line theme keys are lighter than their row bands', async () => {
    const wrapper = await mountPane(
      [row({ kind: 'changed', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'b' })],
      'right',
      metrics,
      { currentViewRow: 1 },
    );
    const theme = sudu.views.at(-1)!.setTheme.mock.calls.at(-1)![0] as unknown as Record<
      number,
      string
    >;
    expect([theme[46], theme[47], theme[48], theme[49]]).toEqual([
      '#365746',
      '#573638',
      '#5a4934',
      '#5a4934',
    ]);
    const channels = (hex: string): number[] =>
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const delta = (caret: number, band: number): number[] =>
      channels(theme[caret]!).map((v, i) => v - channels(theme[band]!)[i]);
    // The caret band must read as a lighter row, so every channel adds 0x14.
    for (const [caret, band] of [
      [46, 15],
      [47, 17],
      [48, 23],
      [49, 24],
    ] as const) {
      expect(delta(caret, band)).toEqual([0x14, 0x14, 0x14]);
      expect(theme[caret]).not.toBe(theme[band]);
    }
    wrapper.unmount();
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
      /\.pr-src-metrics__row--removed td,\s*\.pr-src-metrics__row--removed:hover td \{\s*background: var\(--pr-src-row-removed/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--added td,\s*\.pr-src-metrics__row--added:hover td \{\s*background: var\(--pr-src-row-added/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--modified td,\s*\.pr-src-metrics__row--modified:hover td \{\s*background: var\(--pr-src-row-modified/,
    );
    // Inset line on bar cells only. Tinted/blank rows are excluded on the setter
    // (a later box-shadow: none is less specific and does not clear them).
    expect(tableSrc).toContain(
      'box-shadow: inset 0 -1px 0 var(--pr-src-bar-track-border, rgba(255, 255, 255, 0.05))',
    );
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--removed)');
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--added)');
    expect(tableSrc).toContain(':not(.pr-src-metrics__row--modified)');
    expect(tableSrc).toContain('.pr-src-metrics__row--blank');
    expect(tableSrc).not.toContain('box-shadow: none;');
    // Inset line does not add a pixel to the measured row height, draws on tinted rows only, and skips blank/current rows.
    expect(tableSrc).toMatch(
      /tr\[data-line\]:not\(\.pr-src-metrics__row--blank\):not\(\.pr-src-metrics__row--current\):is\(\s*\.pr-src-metrics__row--removed,\s*\.pr-src-metrics__row--added,\s*\.pr-src-metrics__row--modified\s*\)[\s\S]*?box-shadow: inset 0 -1px 0 var\(--pr-src-bar-track-border/,
    );
    // Hover clear is more specific than the band rules, so added rows must be excluded or they lose the green.
    expect(tableSrc).toMatch(
      /tr:not\(\.pr-src-metrics__row--removed\):not\(\.pr-src-metrics__row--added\):not\(\s*\.pr-src-metrics__row--modified\s*\):not\(\.pr-src-metrics__row--current\):hover[\s\S]*?background: transparent;/,
    );
    // 1px divider on the metrics side of the boundary, both panes share this rule.
    expect(paneSrc).toContain('border-left: 1px solid var(--pr-src-border-soft, #2a2a2a);');
    // The head wrapper reserves the body scrollbar width, so the static head and
    // the scrolling body keep the same columns. The measured gutter wins when a
    // browser hides the native scrollbar.
    expect(paneSrc).toContain(
      'padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));',
    );
    // Metrics/header plane bottom edge uses the soft source border token.
    expect(paneSrc).toContain('border-bottom: 1px solid var(--pr-src-border, #353535);');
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

  it('PR-DIFF-241: the head metric columns follow the body horizontal scroll', async () => {
    // Four value columns make the body wider than its viewport.
    const wide: SourceFileModel = {
      ...metrics,
      metricsColumns: [
        { id: 'cycles', label: 'Cycles', kind: 'number' },
        { id: 'inst', label: 'Instructions', kind: 'number' },
        { id: 'ticks', label: 'Instruction Ticks', kind: 'number' },
        { id: 'stalls', label: 'Sampling Stall', kind: 'number' },
      ],
      lines: [
        { line: 1, values: { cycles: 10, inst: 20, ticks: 30, stalls: 40 } },
      ],
    };
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      wide,
    );
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const head = wrapper.get('[data-testid="source-diff-head-cols"]').element as HTMLElement;
    // No layout engine in the unit run: the four columns are 110px each.
    Object.defineProperty(scroll, 'scrollWidth', { value: 440, configurable: true });
    Object.defineProperty(scroll, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(head, 'scrollWidth', { value: 440, configurable: true });
    Object.defineProperty(head, 'clientWidth', { value: 300, configurable: true });
    expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
    scroll.scrollLeft = 48;
    scroll.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(head.scrollLeft).toBe(48);
    wrapper.unmount();
  });

  it('PR-DIFF-243: the head reserve falls back until the table publishes a gutter', async () => {
    // Without ResizeObserver the table publishes nothing, so the token supplies the reserve.
    vi.stubGlobal('ResizeObserver', undefined);
    const idle = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { workers: null },
    );
    const idleHead = idle.get('.pr-src-diff-pane__head-metrics').element as HTMLElement;
    // No inline var: the rule's 12px token still supplies the reserve.
    expect(idleHead.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('');
    idle.unmount();

    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const head = wrapper.get('.pr-src-diff-pane__head-metrics').element as HTMLElement;
    // The mount read publishes 0, so the head already overrides the token.
    expect(head.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('0px');
    // The first read may be 0; it still publishes and overrides the token.
    for (const callback of observers) callback();
    await nextTick();
    expect(head.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('0px');
    // A 10px native scrollbar removes 10px from the body content width.
    Object.defineProperty(scroll, 'offsetWidth', { value: 100, configurable: true });
    Object.defineProperty(scroll, 'clientWidth', { value: 90, configurable: true });
    for (const callback of observers) callback();
    await nextTick();
    expect(head.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('10px');
    // A browser with no reserved gutter publishes 0, which reserves 0.
    Object.defineProperty(scroll, 'offsetWidth', { value: 100, configurable: true });
    Object.defineProperty(scroll, 'clientWidth', { value: 100, configurable: true });
    for (const callback of observers) callback();
    await nextTick();
    expect(head.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('0px');
    // The head rule names the measured var, so the published 0 wins over the token.
    expect(paneSrc).toContain(
      'padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));',
    );
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-DIFF-243: a pane without ResizeObserver keeps the CSS token and no inline gutter', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
      metrics,
      { workers: null },
    );
    const head = wrapper.get('.pr-src-diff-pane__head-metrics').element as HTMLElement;
    expect(head.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('');
    expect(paneSrc).toContain(
      'padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));',
    );
    wrapper.unmount();
    vi.unstubAllGlobals();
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
    // Sudu recomputes its device line height in its own resize handler; the pane
    // reads the settled geometry on the next frame.
    await nextFrames(2);

    // The row height halves, but the table still starts at the same source row.

    expect(rowHeight()).toBe(9);
    expect(scroll.scrollTop).toBe(topRow * rowHeight());
    expect(Math.floor(scroll.scrollTop / rowHeight())).toBe(topRow);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(topRow * rowHeight() * 2);

    // A second resize at the same ratio must not re-measure or re-scroll.
    const calls = view.setVScrollPos.mock.calls.length;
    window.dispatchEvent(new Event('resize'));
    await nextFrames(2);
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

    await nextFrames(2);
    expect(rowHeight()).toBe(36 / zoomed);
    expect(scroll.scrollTop).toBe(topRow * rowHeight());
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(Math.round(topRow * rowHeight() * zoomed));
    wrapper.unmount();
  });

  it('PR-DIFF-110: a second zoom during a pending read keeps the later row', async () => {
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

    let reads = 0;
    sudu.lineHeight = () => {
      reads += 1;
      return reads === 1 ? 0 : 30;
    };
    sudu.dpr = mid;
    Object.defineProperty(window, 'devicePixelRatio', { value: mid, configurable: true });
    window.dispatchEvent(new Event('resize'));
    sudu.dpr = end;
    Object.defineProperty(window, 'devicePixelRatio', { value: end, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextFrames(2);
    // 30/12 is 2.5, not the pre-zoom 20/10. Device scroll moves with the ratio.
    expect(rowHeight()).toBe(30 / end);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(Math.round(20 * (30 / end) * end));
    const calls = view.setVScrollPos.mock.calls.length;

    await nextFrames(12);
    expect(rowHeight()).toBe(30 / end);
    expect(view.setVScrollPos).toHaveBeenCalledTimes(calls);
    wrapper.unmount();
  });

  it('PR-DIFF-110: zooming back re-reads the current ratio', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    sudu.lineHeight = () => 20;
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    const rowHeight = () => parseFloat(rowEl.style.height);
    const zoom = async (dpr: number): Promise<void> => {
      sudu.dpr = dpr;
      Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
      window.dispatchEvent(new Event('resize'));
      await nextFrames(2);
    };
    scroll.scrollTop = 200;
    scroll.dispatchEvent(new Event('scroll'));
    expect(rowHeight()).toBe(20);
    await zoom(2);
    expect(rowHeight()).toBe(10);
    // Row 10 stays at the top; the CSS offset follows the new row height.
    expect(scroll.scrollTop).toBe(100);
    await zoom(1);
    expect(rowHeight()).toBe(20);
    expect(scroll.scrollTop).toBe(200);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(200);
    wrapper.unmount();
  });

  it('PR-DIFF-113: a zero first line-height read does not stick the row at 18px', async () => {
    // 35/4 is an exact CSS px so the style string round-trips.
    const dpr = 4;
    let reads = 0;
    sudu.dpr = dpr;
    sudu.lineHeight = () => {
      reads += 1;
      return reads === 1 ? 0 : 35;
    };
    Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(2);
    const height = parseFloat(
      (wrapper.get('tr[data-line="1"]').element as HTMLElement).style.height,
    );
    expect(height).toBe(35 / dpr);
    expect(height).not.toBe(18);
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
    await nextFrames(10);
    // The font never resolved, so 18 is the fallback and it is not cached.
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

  it('binds the table scroll before boot and a metrics row click emits no scroll', async () => {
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
    expect(state.tableScrollEl).not.toBeNull();
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-114: a zoom during the cold probe scrolls at the new ratio', async () => {
    const start = 6;
    const zoomed = 7;
    let reads = 0;
    sudu.dpr = start;
    sudu.lineHeight = () => {
      reads += 1;
      if (reads === 1) {
        const scroll = document.querySelector('[data-testid="source-metrics-scroll"]') as HTMLElement | null;
        if (scroll) scroll.scrollTop = 40;
        sudu.dpr = zoomed;
        Object.defineProperty(window, 'devicePixelRatio', { value: zoomed, configurable: true });
        return 0;
      }
      return 28;
    };
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(2);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    expect(parseFloat(rowEl.style.height)).toBe(28 / zoomed);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(Math.round(40 * zoomed));
    wrapper.unmount();
  });

  it('PR-DIFF-114: a line height read at the ratio before a zoom is not applied', async () => {
    const start = 1;
    const zoomed = 2;
    let reads = 0;
    sudu.dpr = start;
    Object.defineProperty(window, 'devicePixelRatio', { value: start, configurable: true });
    // Per-ratio line height: 20 device px at ratio 1, 40 at ratio 2. The first read
    // is the frame the zoom lands on, so it still carries the ratio-1 height.
    sudu.lineHeight = () => {
      reads += 1;
      if (reads === 1) {
        sudu.dpr = zoomed;
        Object.defineProperty(window, 'devicePixelRatio', { value: zoomed, configurable: true });
        return 20;
      }
      return 40;
    };
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(2);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    // The stale 20 under ratio 2 would read as 10px; the settled read is 40/2 = 20px.
    expect(parseFloat(rowEl.style.height)).toBe(40 / zoomed);
    wrapper.unmount();
  });

  it('PR-DIFF-114: a boot that never resolves its line height falls back to 18px', async () => {
    sudu.dpr = 20;
    sudu.lineHeight = () => 0;
    Object.defineProperty(window, 'devicePixelRatio', { value: 20, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(10);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    expect(parseFloat(rowEl.style.height)).toBe(18);
    wrapper.unmount();
  });

  it('PR-DIFF-114: a resize after a boot without geometry re-measures', async () => {
    sudu.dpr = 20;
    sudu.lineHeight = () => 0;
    Object.defineProperty(window, 'devicePixelRatio', { value: 20, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(10);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    expect(parseFloat(rowEl.style.height)).toBe(18);

    sudu.lineHeight = () => 40;
    sudu.dpr = 21;
    Object.defineProperty(window, 'devicePixelRatio', { value: 21, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await nextFrames(2);
    expect(parseFloat(rowEl.style.height)).toBeCloseTo(40 / 21);
    wrapper.unmount();
  });

  it('PR-DIFF-114: a resize at the capped ratio re-measures a fallback read', async () => {
    sudu.dpr = 20;
    sudu.lineHeight = () => 0;
    Object.defineProperty(window, 'devicePixelRatio', { value: 20, configurable: true });
    const wrapper = await mountPane(
      [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
      'left',
    );
    await nextFrames(10);
    const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
    expect(parseFloat(rowEl.style.height)).toBe(18);

    // Ratio unchanged: the capped read was unsettled, so resize must re-measure.
    sudu.lineHeight = () => 40;
    window.dispatchEvent(new Event('resize'));
    await nextFrames(2);
    expect(parseFloat(rowEl.style.height)).toBeCloseTo(40 / 20);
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
    // Boot settles its line height only on the second stable-ratio frame.
    await nextFrames(2);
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
    // The seed is applied after geometry settles on the second stable-ratio frame.
    await nextFrames(2);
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
    // Geometry settles on the second stable-ratio frame; the seed applies after it.
    await nextFrames(2);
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
    // Geometry settles on the second stable-ratio frame; the seed applies after it.
    await nextFrames(2);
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
    // Geometry settles on the second stable-ratio frame; the seed applies after it.
    await nextFrames(2);
    const view = sudu.views.at(-1)!;
    expect(scroll.scrollTop).toBe(40);
    expect(view.setVScrollPos.mock.calls.filter(([pos]) => pos === 80)).toHaveLength(0);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('drops a pending pre-boot jump when a device seed from the parent arrives', async () => {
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
    // A navigation jump before boot holds row 2 as a pending jump.
    expect(pane.scrollToRow(2)).toBeNull();
    pane.setScrollDevice(80, 2);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    // Geometry settles on the second stable-ratio frame; the seed applies after it.
    await nextFrames(2);
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
    const view = sudu.views.at(-1)!;
    // The parent seed is device px, so the stale pending jump must not win.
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
    // Geometry settles on the second stable-ratio frame; the seed applies after it.
    await nextFrames(2);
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

  it('PR-DIFF-237: a model swap writes the silent caret for the marked row', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'left', metrics, {
      currentViewRow: 2,
      currentViewRowOrigin: 'caret',
    });
    const view = sudu.views.at(-1)!;
    view.setCaretPos.mockClear();
    // A new document drops the caret; the swap must write it for sideLine(2).
    await wrapper.setProps({ diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel });
    await nextTick();
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    wrapper.unmount();
  });

  it('boot writes the caret on a changed row that arrived from a caret origin', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'B' }),
    ];
    const wrapper = await mountPane(rows, 'left', metrics, {
      currentViewRow: 2,
      currentViewRowOrigin: 'caret',
    });
    const view = sudu.views.at(-1)!;
    // The boot restore is a table mark, so the caret must move to the new row.
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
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
    // Boot settles its line height only on the second stable-ratio frame.
    await nextFrames(2);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(54);
    // The adopted offset is a real scroll, so the sibling pane must follow it.
    expect(listener).toHaveBeenLastCalledWith(54, 1);
    wrapper.unmount();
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
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1, 'table']);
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
    const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    scroll.scrollTop = 36;
    await filler.trigger('click');
    expect(wrapper.emitted('select-view-row')).toBeUndefined();
    expect(scroll.scrollTop).toBe(36);
    expect(filler.classes()).not.toContain('pr-src-metrics__row--current');

    // A parent mark on the same filler row marks no metrics row current.
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(filler.classes()).not.toContain('pr-src-metrics__row--current');

    // A blank metrics row has no line either: the toned plane keeps the default cursor.
    expect(tableSrc).toMatch(
      /\.pr-src-metrics--toned \.pr-src-metrics__row--blank td\s*\{\s*cursor:\s*default;/,
    );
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
        rowsFromModel: false,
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
    // rowsFromModel does not gate the caret; only a blanked side does.
    expect(wrapper.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    expect(view.getCaretPos().lineNumber).toBe(2);
    await wrapper.setProps({ rowsFromModel: true });
    await nextTick();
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

  it('a blanked side boots no editor, so a focus jump paints no sibling caret', async () => {
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/gather_2d.asc', 1),
    };
    const wrapper = await mountPane(blankedRows(3), 'left', placeholder, { currentViewRow: 1 });
    const viewsBefore = sudu.views.length;
    (wrapper.vm as unknown as { focusCurrentRow: (row: number) => void }).focusCurrentRow(2);
    expect(sudu.views).toHaveLength(viewsBefore);
    wrapper.unmount();
  });

  it('a blanked side never boots, so a rejecting importer cannot hide the no-content card', async () => {
    runtimeMock.failLoad = true;
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/k.asc', 1),
    };
    const wrapper = await mountPane(blankedRows(3), 'left', placeholder);
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-diff-error-left"]').exists()).toBe(false);
    expect(sudu.views).toHaveLength(0);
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
    // A blanked side skips boot, so it creates no editor and paints no gutter.
    expect(sudu.views).toHaveLength(0);
    expect(blanked.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);
    // A blanked side has no source line at the row, so no metrics row is current.
    await blanked.setProps({ currentViewRow: 1 });
    await nextTick();
    expect(blanked.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    // A workspace fill swaps the placeholder for real text and boots the numbered pane.
    await blanked.setProps({ metrics: { ...metrics, text: 'int main() { return 0; }\n' } });
    await flushPromises();
    await nextFrames(2);
    await nextTick();
    const filledView = sudu.views.at(-1)!;
    expect(sudu.views).toHaveLength(1);
    expect(filledView.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 19: '#575757', 21: '#575757' }),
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
      expect.objectContaining({ 19: '#1a1a1a', 21: '#1a1a1a' }),
    );
    real.unmount();
  });

  it('PR-DIFF-228: a placeholder that replaces real text during the import boots no editor', async () => {
    let release!: () => void;
    runtimeMock.loadGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows: [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })],
        side: 'left',
        metrics: { ...metrics, text: 'int main() { return 0; }\n' },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    // The real file parks its boot on the pending import: no editor exists yet.
    expect(sudu.views).toHaveLength(0);
    await wrapper.setProps({
      metrics: { ...metrics, text: missingSourceEmbedText('/home/build/k.asc', 1) },
    });
    await nextTick();
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);
    release();
    await flushPromises();
    await nextFrames(2);
    // The resolved import must not create an editor for the placeholder that replaced the file.
    expect(sudu.views).toHaveLength(0);
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a placeholder swap re-applies the current row', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics: { ...metrics, text: missingSourceEmbedText('/home/build/k.asc', 1) },
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
        currentViewRow: 2,
        currentViewRowOrigin: 'caret',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    // A blanked side boots no editor and writes no caret.
    expect(sudu.views).toHaveLength(0);
    // Real text replaces the placeholder; the boot must apply the marked row.
    await wrapper.setProps({ metrics: { ...metrics, text: 'int main() {\n  return 0;\n}\n' } });
    await flushPromises();
    await nextFrames(2);
    const view = sudu.views.at(-1)!;
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number | string, unknown>;
    expect(theme[13]).toBe('#2a2a2a');
    wrapper.unmount();
  });

  it('PR-DIFF-223: a boot failure keeps the error text', async () => {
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
      setCaretListener: vi.fn(),
      highlightRanges: vi.fn(),
      setTheme: vi.fn(),
      setCodeMapVisible: vi.fn(),
      dispose: vi.fn(),
      getCaretPos: () => ({ lineNumber: 1, column: 1 }),
      getEditorHeight: () => 360,
    };
    vi.mocked(newSideDiff).mockImplementationOnce(() => broken as never);

    const failed = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    expect(failed.get('.pr-src-diff-pane__error').text()).toContain('boom');
    failed.unmount();
  });

  it('PR-DIFF-223: toned current lightens band tints and drops the select ring', () => {
    expect(tableSrc).toMatch(
      /\.pr-src-metrics--toned tbody tr\.pr-src-metrics__row--current td,[\s\S]*?background:\s*var\(--pr-src-row-current-toned/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--removed\.pr-src-metrics__row--current[\s\S]*?background:\s*var\(--pr-src-row-removed-current/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--added\.pr-src-metrics__row--current[\s\S]*?background:\s*var\(--pr-src-row-added-current/,
    );
    expect(tableSrc).toMatch(
      /tr\.pr-src-metrics__row--modified\.pr-src-metrics__row--current[\s\S]*?background:\s*var\(--pr-src-row-modified-current/,
    );
    expect(tableSrc).not.toMatch(/box-shadow:\s*inset 0 0 0 2px/);
  });

  it('PR-SOURCE-039: tinted metrics rows draw the 0.08 line, untinted text cells stay clear', () => {
    expect(tableSrc).toMatch(
      /\.pr-src-metrics\s+tbody\s+tr\[data-line\]:not\(\.pr-src-metrics__row--blank\):not\(\.pr-src-metrics__row--current\):is\(\s*\.pr-src-metrics__row--removed,\s*\.pr-src-metrics__row--added,\s*\.pr-src-metrics__row--modified\s*\)\s*td\s*\{\s*box-shadow:\s*inset 0 -1px 0 var\(--pr-src-bar-track-border/,
    );
    // The current row keeps its line on both planes; the bar paint excludes it.
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current td \{[^}]*box-shadow:\s*inset 0 -1px 0 var\(--pr-src-border/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current\)\s*td\.pr-src-metrics__bar-cell/,
    );
    expect(tableSrc).toMatch(
      /\.pr-src-metrics__row--current td:first-child \{[^}]*box-shadow:\s*inset 0 -1px 0 var\(--pr-src-border/,
    );
    expect(tableSrc).not.toMatch(/\.pr-src-metrics__row--current td:first-child \{[^}]*inset 2px/);
    expect(tableSrc).not.toMatch(/\.pr-src-metrics__row--current td:first-child \{[^}]*#c8c8c8/);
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
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    view.setCaretPos({ lineNumber: 3, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    // The caret listener marks the new line and the pointer fallback marks it again;
    // the parent mark is idempotent, so both emits name the same row.
    expect(wrapper.emitted('select-view-row')).toEqual([[3, 'caret'], [3, 'caret']]);
    await host.trigger('mousedown', { button: 2 });
    expect(wrapper.emitted('select-view-row')).toHaveLength(2);
    wrapper.unmount();
  });

  it('PR-DIFF-229: a hidden code map takes no mouse input, so a right-edge press is not cancelled', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    expect(view.setCodeMapVisible).toHaveBeenCalledWith(false);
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
    // No capture guard is installed; a hidden map takes no pointer input.
    const inside = new MouseEvent('mousedown', { button: 0, clientX: 190, bubbles: true, cancelable: true });
    host.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(false);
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
    // Geometry settles on the second stable-ratio frame; the caret needs it.
    await nextFrames(2);
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // A three-row viewport: a click on an already visible row must not jump.
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    // View row 2 is on screen, so the click only marks it.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    expect(table.scrollTop).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
    await host.trigger('pointerdown', { button: 0 });
    // View row 6 is below the viewport: scroll it to the bottom edge.
    view.setCaretPos({ lineNumber: 6, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    expect(table.scrollTop).toBe(5 * 18 + 18 - 3 * 18);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(5 * 18 + 18 - 3 * 18);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(5 * 18 + 18 - 3 * 18, 1);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6, 'caret']);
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
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    // Left doc line 2 (0-based 1) is view row 3 after the onlyRight filler.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([3, 'caret']);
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
    await nextFrames(2);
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
    const exposed = wrapper.vm.$.exposed as {
      setScrollDevice: (devicePos: number) => void;
    };
    exposed.setScrollDevice(2 * 18);
    expect(table.scrollTop).toBe(2 * 18);
    view.setVScrollPos.mockClear();
    listener.mockClear();
    // The click lands on the line the caret already sits on: the mark stays put.
    view.setCaretPos({ lineNumber: 4, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    clickAt(1 * 18 + 2);
    expect(table.scrollTop).toBe(2 * 18);
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([4, 'caret']);
    expect(view.getCaretPos().lineNumber).toBe(4);
    wrapper.unmount();
  });

  it('PR-DIFF-235: the pane exposes device scroll only, not the CSS setter', async () => {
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
    // The surface exposes device pixels only; the CSS setter stays internal (PR-DIFF-235).
    const exposed = wrapper.vm.$.exposed as Record<string, unknown>;
    expect(exposed).not.toHaveProperty('setScrollCss');
    expect(exposed).toHaveProperty('setScrollDevice');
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
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    // Scrolled by one row, y 0 is view row 2 — filler on this side: the mark moves to row 2, the caret stays on row 1.
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: 2 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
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
    view.setCaretPos({ lineNumber: 5, column: 1 });
    // A metrics row 2 click moves the shared mark and the silent caret to row 2.
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(2);
    // Back on canvas row 5: a code-map or scrollbar click leaves the caret on
    // row 2, so the click must mark the pointer row, not the caret line.
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: 4 * 18 + 1 });
    await host.trigger('pointerdown', { button: 0 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([5, 'caret']);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a canvas click below the last row keeps the current row', async () => {
    const rows = [1, 2, 3, 4, 5].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 5 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.setCaretPos({ lineNumber: 5, column: 1 });
    const emitted = wrapper.emitted('select-view-row')?.length ?? 0;
    await host.trigger('pointerdown', { button: 0 });
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: 5 * 18 + 2 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')?.length ?? 0).toBe(emitted);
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
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1, 'caret']);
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
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    await host.trigger('mousedown', { button: 0 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1, 'caret']);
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
    await nextFrames(2);
    const view = sudu.views.at(-1)!;
    expect(view.getCaretPos().lineNumber).toBe(1);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    view.setCaretPos({ lineNumber: 1, column: 1 });
    view.highlightRanges.mockClear();
    view.setTheme.mockClear();
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    // Filler has no left line: caret stays put, no range is painted.
    expect(view.getCaretPos().lineNumber).toBe(1);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
    expect(view.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 13: '#1a1a1a', 14: '#1a1a1a' }),
    );
    wrapper.unmount();
  });

  it('PR-DIFF-223: a sibling caret mark on an unchanged row writes the caret and its theme', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right');
    const view = sudu.views.at(-1)!;
    view.setCaretPos({ lineNumber: 1, column: 1 });
    view.setCaretPos.mockClear();
    // The sibling marks row 2 while this pane's caret still sits on line 1.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    expect(wrapper.get('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    wrapper.unmount();
  });

  it('PR-DIFF-237: a table row that holds the caret restores the caret theme after an idle write', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'onlyRight', leftLine: null, rightLine: 2, leftText: '', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    // Row 2 is a filler on this side, so the sibling caret mark writes the idle theme.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    const idle = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(idle[13]).toBe('#1a1a1a');
    // The table row that holds this pane's caret must get its band back.
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 1, currentViewRowOrigin: 'table' });
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    expect(view.setCaretPos).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-223: the current-row caret write keeps the caret column', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    // The operator left the caret at column 9 on line 1.
    view.setCaretPos({ lineNumber: 1, column: 9 });
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 3 });
    await nextTick();
    // setCaretPos resets the column and clamps horizontal scroll, so a write of
    // column 1 would move the caret sideways; the pane sends the current column.
    expect(view.setCaretPos).toHaveBeenLastCalledWith({ lineNumber: 3, column: 9 });
    wrapper.unmount();
  });

  it('PR-DIFF-224: a caret line change marks the mapped row and scrolls only at the edge', async () => {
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
    // Geometry settles on a later frame; the scroll writes need its ratio.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    await flushPromises();
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // A three-row viewport: row 2 is already visible, so the caret step must not scroll.
    Object.defineProperty(table, 'clientHeight', { value: 3 * 18, configurable: true });
    // The mock has no key handling, so a caret write stands in for the move Sudu
    // commits after the key: ArrowRight at the end of row 1 wraps to row 2.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
    expect(view.setCaretListener).toHaveBeenCalledTimes(1);
    expect(table.scrollTop).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    // Row 6 sits past the viewport bottom, so the table scrolls to reveal it.
    view.setCaretPos({ lineNumber: 6, column: 1 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6, 'caret']);
    expect(table.scrollTop).toBe(3 * 18);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(3 * 18);
    expect(listener).toHaveBeenLastCalledWith(3 * 18, 1);
    // ArrowUp brings an above row back to the top of the table.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
    expect(table.scrollTop).toBe(1 * 18);
    // SideDiff reveals its own caret; the pane mirrors that offset, it does not set it.
    expect(view.getVScrollPos()).toBe(1 * 18);
    expect(listener).toHaveBeenLastCalledWith(1 * 18, 1);
    // Ctrl+PageDown moves the caret to the last visible line.
    view.setCaretPos({ lineNumber: 6, column: 1 });
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6, 'caret']);
    expect(table.scrollTop).toBe(3 * 18);
    expect(listener).toHaveBeenLastCalledWith(3 * 18, 1);
    wrapper.unmount();
    expect(view.setCaretListener).toHaveBeenLastCalledWith(null);
  });

  it('PR-DIFF-224: a column move and a parent caret write emit nothing', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    view.setCaretPos({ lineNumber: 2, column: 1 });
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'caret']]);
    // Same line, new column: Sudu reports no line change, so the mark stays.
    view.setCaretPos({ lineNumber: 2, column: 9 });
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'caret']]);
    // The parent write moves the caret but must not echo a second emit.
    await wrapper.setProps({ currentViewRow: 3 });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(3);
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'caret']]);
    wrapper.unmount();
  });

  it('PR-DIFF-224: a replaced diff model marks no row', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    // The caret sits on line 2, so setModel's reset to line 1 is a line change.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'caret']]);
    // A file switch replaces the model; Sudu then reports caret line 1.
    await wrapper.setProps({ diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel });
    await flushPromises();
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(1);
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'caret']]);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a replaced diff model repaints the theme', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    // The boot apply records the row, so this is the caret theme line 717 picks.
    const appliedTheme = view.setTheme.mock.calls.at(-1)![0];
    view.setTheme.mockClear();
    await wrapper.setProps({ diffModel: { dispose: vi.fn() } as unknown as ITextDiffModel });
    await flushPromises();
    await nextTick();
    expect(view.setTheme).toHaveBeenCalled();
    expect(view.setTheme).toHaveBeenLastCalledWith(appliedTheme);
    wrapper.unmount();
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
    expect(view.getCaretPos().lineNumber).toBe(2);
    expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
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
    // No canvas overlay: the no-content card (the in-plane pick host) stays out.
    expect(wrapper.find('[data-testid="source-diff-no-content-right"]').exists()).toBe(false);
    expect(button.text()).toBe(t('sourceImport', 'en'));
    expect(button.attributes('aria-label')).toBe(t('sourceImport', 'en'));
    expect(button.attributes('title')).toBe(t('sourceImport', 'en'));
    expect(button.classes()).toContain('pr-src-diff-pane__workspace-pick');
    const icon = button.get('img.pr-src-diff-pane__workspace-icon');
    expect(icon.attributes('alt')).toBe('');
    expect(icon.attributes('aria-hidden')).toBe('true');
    await button.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-112: an empty workspace title hides the pick and leaves no unnamed bar button', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1 })];
    const wrapper = await mountPane(rows, 'right', metrics, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick baseline source workspace',
    });
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(true);

    await wrapper.setProps({ workspaceTitle: '' });
    await flushPromises();
    await nextTick();

    expect(wrapper.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(false);
    for (const button of wrapper.findAll('.pr-src-diff-pane__bar button')) {
      const label = button.attributes('aria-label') ?? button.text().trim();
      expect(label).not.toBe('');
    }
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
    const leftPick = real.get('[data-testid="source-diff-workspace-pick-left"]');
    expect(leftPick.text()).toBe(t('sourceImport', 'en'));
    expect(leftPick.attributes('aria-label')).toBe(t('sourceImport', 'en'));
    expect(leftPick.attributes('title')).toBe(t('sourceImport', 'en'));
    expect(real.get('.pr-src-diff-pane__editor').attributes('inert')).toBeUndefined();
    real.unmount();

    const wrapper = await mountPane(rows, 'right', placeholder, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick baseline source workspace',
    });
    // The placeholder pick lives in the code-plane card; the bar control is hidden.
    const card = wrapper.get('[data-testid="source-diff-no-content-right"]');
    expect(card.element.closest('.pr-src-diff-pane__code')).not.toBeNull();
    expect(card.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(true);
    expect(wrapper.find('.pr-src-diff-pane__bar [data-testid="source-diff-workspace-pick-right"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(true);
    expect(
      wrapper.findAll(
        '[data-testid="source-diff-workspace-pick-right"]',
      ),
    ).toHaveLength(1);
    const pick = wrapper.get('[data-testid="source-diff-workspace-pick-right"]');
    expect(pick.text()).toBe('');
    expect(pick.find('.pr-icon--add-baseline').exists()).toBe(true);
    expect(pick.attributes('aria-label')).toBe('Pick baseline source workspace');
    expect(wrapper.get('.pr-src-diff-pane__editor').attributes('inert')).toBe('');
    // The metrics table stays beside the code plane.
    expect(wrapper.find('[data-testid="source-metrics"]').exists()).toBe(true);
    await pick.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();

    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*height:\s*28px/);
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*margin-left:\s*auto/);
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*display:\s*inline-flex/);
    expect(paneSrc).toMatch(
      /\.pr-src-diff-pane__workspace-pick\s*\{[^}]*background:\s*var\(--pr-src-bg-control/,
    );
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-icon\s*\{[^}]*width:\s*13px[^}]*height:\s*13px/);
    expect(paneSrc).toMatch(
      /\.pr-src-diff-pane__bar\s*\{[^}]*--pr-src-pill-bg:\s*var\(--pr-src-bg-control/,
    );
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__bar\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__bar :deep\(\.pr-source-view__field\)\s*\{[^}]*min-width:\s*44px/);
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__workspace-pick\s*\{[^}]*min-width:\s*min\(96px,\s*100%\)/);
    expect(paneSrc).not.toMatch(/\.pr-src-diff-pane__workspace\s*\{/);
  });

  it('PR-DIFF-226: a pane-level boot error hides the pick button', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    vi.mocked(newSideDiff).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const wrapper = await mountPane(rows, 'left', metrics, {
      workspaceAvailable: true,
      workspaceTitle: 'Pick source workspace',
    });
    expect(wrapper.get('[data-testid="source-diff-error-left"]').text()).toContain('boot failed');
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-left"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-226b: a placeholder swap clears a pane-level boot error', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: '// missing source embed: /home/build/k.asc\n',
    };
    vi.mocked(newSideDiff).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const wrapper = await mountPane(rows, 'left', metrics);
    expect(wrapper.get('[data-testid="source-diff-error-left"]').text()).toContain('boot failed');

    await wrapper.setProps({ metrics: placeholder });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-diff-error-left"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-226c: real text after a placeholder retries the failed boot', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: '', rightText: '' })];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: '// missing source embed: /home/build/k.asc\n',
    };
    vi.mocked(newSideDiff).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const wrapper = await mountPane(rows, 'left', metrics);
    expect(wrapper.get('[data-testid="source-diff-error-left"]').text()).toContain('boot failed');

    // The failed boot clears its error when the side becomes a placeholder.
    await wrapper.setProps({ metrics: placeholder });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-diff-error-left"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(true);

    // Real text keeps no view, so the watcher reboots instead of showing an empty plane.
    const callsBefore = vi.mocked(newSideDiff).mock.calls.length;
    await wrapper.setProps({ metrics });
    await flushPromises();
    await nextFrames(2);
    expect(vi.mocked(newSideDiff).mock.calls.length).toBe(callsBefore + 1);
    expect(wrapper.find('[data-testid="source-diff-error-left"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-diff-no-content-left"]').exists()).toBe(false);
    expect(wrapper.find('.pr-src-diff-pane__editor').exists()).toBe(true);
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
    const barPick = real.find('.pr-src-diff-pane__bar [data-testid="source-diff-workspace-pick-right"]');
    expect(barPick.exists()).toBe(true);
    expect(barPick.text()).toBe(t('sourceImport', 'en'));
    expect(barPick.attributes('aria-label')).toBe(t('sourceImport', 'en'));
    expect(barPick.attributes('title')).toBe(t('sourceImport', 'en'));
    real.unmount();
  });

  it('PR-DIFF-115: the pane hides the code map through the public API after setModel', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    expect(view.setModel).toHaveBeenCalledWith(sudu.diffModel);
    expect(view.setCodeMapVisible).toHaveBeenCalledWith(false);
    // The hide follows the model write, which redraws the map.
    const modelAt = view.calls.lastIndexOf('model');
    expect(view.calls[modelAt + 1]).toBe('codeMap');
    wrapper.unmount();
  });

  it('PR-DIFF-115: the code map stays hidden after every theme and model update', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = await mountPane(rows, 'left');
    const view = sudu.views.at(-1)!;
    const modelAt = view.calls.lastIndexOf('model');
    expect(view.calls[modelAt + 1]).toBe('codeMap');
    // setTheme redraws the map, so the hide must follow it.
    await wrapper.setProps({ currentViewRow: 1 });
    await nextTick();
    expect(view.setTheme).toHaveBeenCalled();
    const themeAt = view.calls.lastIndexOf('theme');
    expect(view.calls[themeAt + 1]).toBe('codeMap');
    // A later model swap redraws the map too.
    const nextModel = { dispose: vi.fn() } as unknown as ITextDiffModel;
    await wrapper.setProps({ diffModel: nextModel });
    await nextTick();
    expect(view.setModel).toHaveBeenLastCalledWith(nextModel);
    const lastModelAt = view.calls.lastIndexOf('model');
    expect(view.calls[lastModelAt + 1]).toBe('codeMap');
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
    // No setModel ran, so the boot call and the boot theme are the only hides.
    expect(view.setModel).not.toHaveBeenCalled();
    expect(view.calls[0]).toBe('codeMap');
    const bootThemeAt = view.calls.lastIndexOf('theme');
    expect(view.calls[bootThemeAt + 1]).toBe('codeMap');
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
    await handle.trigger('pointermove', { clientX: 160, pointerId: 1, buttons: 1 });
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
    // A placeholder side boots no editor, so no canvas can paint the banner search.
    expect(sudu.views).toHaveLength(0);

    // The embedded path also sits on the banner line, so it stays chrome as well.
    await wrapper.setProps({ searchQuery: 'gather_2d' });
    expect(sudu.views).toHaveLength(0);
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
    // Geometry settles on the second stable-ratio frame; the mirror applies after it.
    await nextFrames(2);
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

  it('PR-DIFF-244: navigation scrolls only off-screen rows and reveals one neighbor row on each side', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = await mountPane(rows, 'left');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // 10 rows of 18 CSS px each.
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;

    // Row 4 is a strictly interior fully visible row: no scroll.
    expect(scrollToRow(4)).toBe(0);
    expect(table.scrollTop).toBe(0);

    // Row 15 is below the viewport: reveal rows 14, 15 and 16.
    expect(scrollToRow(15)).toBe(126);
    expect(table.scrollTop).toBe(126);
    expect(table.scrollTop).toBeLessThanOrEqual(14 * 18);
    expect(table.scrollTop + 180).toBeGreaterThanOrEqual(17 * 18);

    // Row 2 is above the viewport: reveal rows 1, 2 and 3.
    table.scrollTop = 180;
    expect(scrollToRow(2)).toBe(18);
    expect(table.scrollTop).toBe(18);

    // A partially clipped row scrolls to show it with its neighbors.
    table.scrollTop = 75;
    expect(scrollToRow(4)).toBe(54);
    expect(table.scrollTop).toBe(54);

    // File bounds clamp the reveal.
    table.scrollTop = 0;
    expect(scrollToRow(29)).toBe(30 * 18 - 180);
    expect(table.scrollTop).toBe(30 * 18 - 180);
    table.scrollTop = 30 * 18 - 180;
    expect(scrollToRow(0)).toBe(0);
    expect(table.scrollTop).toBe(0);

    // Rapid jumps settle on the last target without a stale offset.
    table.scrollTop = 0;
    scrollToRow(15);
    scrollToRow(2);
    scrollToRow(20);
    scrollToRow(4);
    expect(table.scrollTop).toBe(54);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a short viewport keeps the requested row visible when revealing neighbors', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = await mountPane(rows, 'left');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // 1.5 rows of 18 CSS px: neighbor rows cannot fit.
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 27 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;

    // Below-row target clamps to the row top so row 15 stays visible.
    scrollToRow(15);
    expect(table.scrollTop).toBe(270);
    expect(table.scrollTop).toBeLessThanOrEqual(15 * 18);
    expect(table.scrollTop + 27).toBeGreaterThanOrEqual(16 * 18);

    // Above-row target shifts to row 2's bottom edge so row 2 stays visible.
    table.scrollTop = 270;
    scrollToRow(2);
    expect(table.scrollTop).toBe(27);
    expect(table.scrollTop).toBeLessThanOrEqual(2 * 18);
    expect(table.scrollTop + 27).toBeGreaterThanOrEqual(3 * 18);

    // A viewport shorter than one row still starts at the requested row.
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 9 });
    table.scrollTop = 0;
    scrollToRow(15);
    expect(table.scrollTop).toBe(270);
    wrapper.unmount();
  });

  it('PR-DIFF-244: landing on a fully visible edge row reveals its neighbor', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = await mountPane(rows, 'left');
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // 10 rows of 18 CSS px each.
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;

    // Row 9 is the last fully visible row: scroll one row so row 10 appears.
    expect(scrollToRow(9)).toBe(18);
    expect(table.scrollTop).toBe(18);

    // Rows 1..10 are visible; row 1 is the first fully visible row.
    expect(scrollToRow(1)).toBe(0);
    expect(table.scrollTop).toBe(0);

    // Rows 2..11 are visible; row 2 is the first fully visible row.
    table.scrollTop = 36;
    expect(scrollToRow(2)).toBe(18);
    expect(table.scrollTop).toBe(18);

    // Bounds: the last row has no neighbor below and row 0 has none above.
    table.scrollTop = 30 * 18 - 180;
    expect(scrollToRow(29)).toBe(360);
    expect(table.scrollTop).toBe(360);
    table.scrollTop = 0;
    expect(scrollToRow(0)).toBe(0);
    expect(table.scrollTop).toBe(0);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot jump to a visible row does not scroll at boot', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    // Row 4 is fully visible at offset 0; the jump must not seed a raw 72px scroll.
    expect(scrollToRow(4)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    expect(table.scrollTop).toBe(0);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(0);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot jump to an off-screen row reveals it after boot', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    expect(scrollToRow(15)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    expect(table.scrollTop).toBe(126);
    wrapper.unmount();
  });

  it('PR-DIFF-244: multiple deferred jumps keep only the last pending row', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    expect(scrollToRow(15)).toBeNull();
    expect(scrollToRow(29)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(360);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(360);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot horizontal table scroll keeps a pending mirror seed', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(80, 1);
    table.scrollLeft = 48;
    table.dispatchEvent(new Event('scroll'));
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(80);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(80);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a no-change scroll event before boot keeps pending state and emits nothing', async () => {
    const listener = vi.fn();
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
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
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
      scrollToRow: (index: number) => number | null;
    };
    exposed.setScrollDevice(72, 1);
    // Row 6 (index 5) is an interior fully visible row at the pending 72px mirror.
    expect(exposed.scrollToRow(5)).toBeNull();
    table.dispatchEvent(new Event('scroll'));
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(72);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(72);
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot horizontal table scroll keeps a pending jump', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    expect(scrollToRow(29)).toBeNull();
    table.scrollLeft = 48;
    table.dispatchEvent(new Event('scroll'));
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(360);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(360);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a horizontal-only table scroll after boot emits nothing', async () => {
    const listener = vi.fn();
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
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
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const view = sudu.views.at(-1)!;
    listener.mockClear();
    view.setVScrollPos.mockClear();
    table.scrollLeft = 48;
    table.dispatchEvent(new Event('scroll'));
    expect(listener).not.toHaveBeenCalled();
    expect(view.setVScrollPos).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot reveal waits for the measured row height to commit', async () => {
    sudu.dpr = 2;
    sudu.lineHeight = () => 40;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    let stored = 0;
    // Model the browser clamping against the row height currently in the DOM.
    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      get: () => stored,
      set: (value: number) => {
        const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
        const rowHeight = parseFloat(rowEl.style.height);
        const max = Math.max(0, rows.length * rowHeight - 180);
        stored = Math.min(Math.max(0, value), max);
      },
    });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    expect(scrollToRow(29)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await nextTick();
    expect((wrapper.get('tr[data-line="1"]').element as HTMLElement).style.height).toBe('20px');
    expect(table.scrollTop).toBe(30 * 20 - 180);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith((30 * 20 - 180) * 2);
    wrapper.unmount();
    sudu.dpr = 1;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-244: a jump while geometry is pending defers until the measured row height commits', async () => {
    sudu.dpr = 2;
    sudu.lineHeight = () => 40;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    // The view and table exist, but geometry has not measured the 20 CSS px row yet.
    expect(scrollToRow(29)).toBeNull();
    expect(table.scrollTop).toBe(0);
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(30 * 20 - 180);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith((30 * 20 - 180) * 2);
    wrapper.unmount();
    sudu.dpr = 1;
    sudu.lineHeight = () => 18;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-244: a resize during pending geometry preserves a mirror seed and jump', async () => {
    const rows = Array.from({ length: 40 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 198 });
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const exposed = wrapper.vm as unknown as {
      scrollToRow: (index: number) => number | null;
      setScrollDevice: (devicePos: number, dpr?: number) => void;
      $: { setupState: { measurement: unknown; pendingScroll: unknown; pendingScrollRow: number | null } };
    };
    expect(sudu.views).toHaveLength(1);
    expect(exposed.$.setupState.measurement).toBeNull();
    exposed.setScrollDevice(72, 1);
    expect(exposed.scrollToRow(29)).toBeNull();
    window.dispatchEvent(new Event('resize'));
    expect(exposed.$.setupState.pendingScroll).toEqual({ devicePos: 72, dpr: 1 });
    expect(exposed.$.setupState.pendingScrollRow).toBe(29);

    await nextFrames(4);
    expect(table.scrollTop).toBe(360);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(360);
    wrapper.unmount();
  });

  it('PR-DIFF-235: bindDiffModel keeps a held pre-boot jump and mirror seed', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    table.scrollTop = 30;
    const exposed = wrapper.vm as unknown as {
      scrollToRow: (index: number) => number | null;
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(72, 1);
    // Row 6 (index 5) is an interior fully visible row at the pending 72px mirror.
    expect(exposed.scrollToRow(5)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(72);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(72);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot table scroll clears a pending mirror seed', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(80, 1);
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(40);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot table scroll clears a pending jump', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    expect(scrollToRow(29)).toBeNull();
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(40);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot table scroll to zero emits the adopted offset at boot', async () => {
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
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    // Establish a non-zero user offset, then seed a mirror and clear both by scrolling to zero.
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    exposed.setScrollDevice(80, 1);
    table.scrollTop = 0;
    table.dispatchEvent(new Event('scroll'));
    expect(listener).not.toHaveBeenCalled();

    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    expect(table.scrollTop).toBe(0);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(0);
    expect(listener).toHaveBeenLastCalledWith(0, 1);
    wrapper.unmount();
  });

  it('PR-DIFF-235: a mirror seed after a pre-boot table scroll does not echo back', async () => {
    const listener = vi.fn();
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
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
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    exposed.setScrollDevice(80, 1);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(80);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(80);
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-235: a mirror during geometry wait defers until the measured row height commits', async () => {
    sudu.dpr = 2;
    sudu.lineHeight = () => 40;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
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
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    let stored = 0;
    // Model the browser clamping against the row height currently in the DOM.
    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      get: () => stored,
      set: (value: number) => {
        const rowEl = wrapper.get('tr[data-line="1"]').element as HTMLElement;
        const rowHeight = parseFloat(rowEl.style.height);
        const max = Math.max(0, rows.length * rowHeight - 180);
        stored = Math.min(Math.max(0, value), max);
      },
    });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    // 800 device px at ratio 2 is 400 CSS px; the default 18px table would clamp it to 360.
    exposed.setScrollDevice(800, 2);
    expect(table.scrollTop).toBe(0);
    await nextFrames(2);
    await nextTick();
    expect((wrapper.get('tr[data-line="1"]').element as HTMLElement).style.height).toBe('20px');
    expect(table.scrollTop).toBe(400);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(800);
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
    sudu.dpr = 1;
    sudu.lineHeight = () => 18;
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  it('PR-DIFF-244: a user table scroll during geometry wait wins over a pending jump', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(scrollToRow(29)).toBeNull();
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(40);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a table scroll during geometry wait clears a pending mirror seed', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(80, 1);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    table.scrollTop = 40;
    table.dispatchEvent(new Event('scroll'));
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(40);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('PR-DIFF-244: an editor scroll during geometry wait clears a pending mirror seed', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(80, 1);
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    (view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void)(40);
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(40);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(40);
    wrapper.unmount();
  });

  it('PR-DIFF-244: an unchanged editor scroll during geometry wait keeps pending state and emits nothing', async () => {
    const listener = vi.fn();
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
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
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(scrollToRow(29)).toBeNull();
    const view = sudu.views.at(-1)!;
    // The editor reports its current position 0 again; no scroll happened.
    (view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void)(0);
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(360);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(360);
    expect(listener).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-244: an editor scroll during geometry wait wins over a pending jump', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const scrollToRow = (
      wrapper.vm as unknown as { scrollToRow: (index: number) => number | null }
    ).scrollToRow;
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    expect(scrollToRow(29)).toBeNull();
    const view = sudu.views.at(-1)!;
    (view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void)(100);
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(100);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(100);
    wrapper.unmount();
  });

  it('PR-DIFF-244: a pre-boot jump visible at the pending mirror offset keeps that offset', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 54 });
    const exposed = wrapper.vm as unknown as {
      scrollToRow: (index: number) => number | null;
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(72, 1);
    // Row 6 (index 5) is interior and fully visible at the pending 72px offset, but not at offset 0.
    expect(exposed.scrollToRow(5)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(72);
    expect(sudu.views.at(-1)!.setVScrollPos).toHaveBeenLastCalledWith(72);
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

  it('PR-DIFF-236: a zero-height notification during geometry wait keeps a held pre-boot jump and mirror', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row({ kind: 'same', leftLine: index + 1, rightLine: index + 1, leftText: `l${index + 1}`, rightText: `l${index + 1}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: null,
      },
      attachTo: document.body,
    });
    await nextTick();
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
    const exposed = wrapper.vm as unknown as {
      scrollToRow: (index: number) => number | null;
      setScrollDevice: (devicePos: number, dpr?: number) => void;
    };
    exposed.setScrollDevice(72, 1);
    // Row 6 (index 5) is an interior fully visible row at the pending 72px mirror.
    expect(exposed.scrollToRow(5)).toBeNull();
    await wrapper.setProps({ workers: sudu.pool });
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    view.getEditorHeight.mockReturnValue(0);
    const notify = view.setVScrollListener.mock.calls.at(-1)![0] as (pos: number) => void;
    notify(999);
    await nextFrames(2);
    await nextTick();
    expect(table.scrollTop).toBe(72);
    expect(view.setVScrollPos).toHaveBeenLastCalledWith(72);
    wrapper.unmount();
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

  it('PR-DIFF-227: a click on visible line 6 marks row 6, not the LCS filler row', async () => {
    const rows = blankedRows(310);
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.setCaretPos({ lineNumber: 1, column: 1 });
    await host.trigger('pointerdown', { button: 0 });
    view.setCaretPos({ lineNumber: 6, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    // The map pairs by index, so document line 6 is view row 6.
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([6, 'caret']);
    wrapper.unmount();
  });

  it('PR-DIFF-227: the no-content card takes the pointer and paints its plane', () => {
    // jsdom cannot hit-test; pin the declarations that keep a press off the canvas.
    expect(paneSrc).toMatch(/\.pr-src-diff-pane__no-content\s*\{[^}]*pointer-events:\s*auto/s);
    expect(paneSrc).toMatch(
      /\.pr-src-diff-pane__no-content\s*\{[^}]*background:\s*var\(--pr-src-bg-body, #1a1a1a\)/s,
    );
  });

  it('PR-DIFF-227: current row 6 writes caret line 6 only on the non-blanked pane', async () => {
    const rows = blankedRows(310);
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/gather_2d.asc', 310),
    };
    const viewsBefore = sudu.views.length;
    const left = await mountPane(rows, 'left', placeholder, { currentViewRow: 1 });
    expect(sudu.views).toHaveLength(viewsBefore);
    const right = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const rightView = sudu.views.at(-1)!;
    await left.setProps({ currentViewRow: 6 });
    await right.setProps({ currentViewRow: 6 });
    await nextTick();
    // A blanked side boots no editor; the real side still marks document line 6.
    expect(rightView.getCaretPos().lineNumber).toBe(6);
    left.unmount();
    right.unmount();
  });

  it('PR-DIFF-227: rowsFromModel false still writes the caret on a non-blanked side', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const placeholder: SourceFileModel = {
      ...metrics,
      text: missingSourceEmbedText('/home/build/gather_2d.asc', 1),
    };
    const viewsBefore = sudu.views.length;
    const left = await mountPane(rows, 'left', placeholder, {
      currentViewRow: 1,
      rowsFromModel: false,
    });
    expect(sudu.views).toHaveLength(viewsBefore);
    left.unmount();

    const right = await mountPane(rows, 'right', metrics, {
      currentViewRow: 1,
      rowsFromModel: false,
    });
    const rightView = sudu.views.at(-1)!;
    // The boot caret already sits on row 1, so a later row proves the write.
    await right.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(rightView.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    expect((rightView.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>)[13]).toBe('#2a2a2a');
    right.unmount();
  });

  it('PR-DIFF-237: a drag writes no caret and no theme on a row change', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    await host.trigger('pointermove', { buttons: 1, clientY: 30 });
    view.setCaretPos.mockClear();
    view.setTheme.mockClear();
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a pointermove with no button held is not a drag', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    // A released button reports a move with buttons 0: the pane must not latch a drag.
    await host.trigger('pointermove', { buttons: 0, clientY: 30 });
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(2);
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    wrapper.unmount();
  });

  it('PR-DIFF-237: a window pointermove with no button held ends the press', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, pointerId: 1 });
    window.dispatchEvent(new PointerEvent('pointermove', { buttons: 0, pointerId: 1 }));
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    wrapper.unmount();
  });

  it('PR-DIFF-237: a right-button move keeps the press live', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, pointerId: 1 });
    await host.trigger('pointermove', { buttons: 2, pointerId: 1 });
    view.setTheme.mockClear();
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme).not.toHaveBeenCalled();
    window.dispatchEvent(new PointerEvent('pointerup', { button: 0, pointerId: 1 }));
    await nextTick();
    expect(view.setTheme).not.toHaveBeenCalled();
    window.dispatchEvent(new PointerEvent('pointerup', { button: 2, pointerId: 1 }));
    await nextTick();
    expect(view.setTheme).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a second pointer cannot end the first press', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, pointerId: 1 });
    await host.trigger('pointermove', { buttons: 0, pointerId: 2 });
    view.setCaretPos.mockClear();
    view.setTheme.mockClear();
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a press before the first pointermove writes no caret and no theme', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    view.setCaretPos.mockClear();
    view.setTheme.mockClear();
    // The caret notification reaches the pane before any pointermove.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a table-origin row while the button is held paints only the mark', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    // Boot applies null, so the idle theme is the last write before the press.
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    view.setCaretPos.mockClear();
    const themeWrites = view.setTheme.mock.calls.length;
    // The table row arrives while the button is held, before any pointermove.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme.mock.calls.length).toBe(themeWrites);
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#1a1a1a');
    expect(wrapper.get('tr[data-line="2"]').classes()).toContain(
      'pr-src-metrics__row--current',
    );
    wrapper.unmount();
  });

  it('PR-DIFF-237: a drag that starts on a new row keeps its range', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.selection = {
      $startPos: { $line1: 1, $charPos: 0 },
      $endPos: { $line1: 1, $charPos: 0 },
      $active: false,
    };
    await host.trigger('pointerdown', { button: 0, clientY: 20 });
    // Sudu moves the caret to row 2 on press, then the drag paints a range.
    view.setCaretPos({ lineNumber: 2, column: 1 });
    view.selection.$startPos = { $line1: 1, $charPos: 0 };
    view.selection.$endPos = { $line1: 1, $charPos: 3 };
    view.selection.$active = true;
    view.setCaretPos.mockClear();
    // The parent applies the caret-origin row change after the range exists.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    await host.trigger('pointermove', { buttons: 1, clientY: 30 });
    window.dispatchEvent(new Event('pointerup'));
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.selection.$active).toBe(true);
    expect(view.selection.$startPos).not.toEqual(view.selection.$endPos);
    wrapper.unmount();
  });

  it('PR-DIFF-225: a metrics-row click still writes the caret', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    view.setCaretPos.mockClear();
    await wrapper.get('tr[data-line="2"]').trigger('click');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'table']);
    // The parent applies the table-origin row change: this one writes the caret.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(2);
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    wrapper.unmount();
  });

  it('PR-DIFF-237: a table-origin apply writes the caret exactly once', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)!;
    view.setCaretPos.mockClear();
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.setCaretPos).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a repeat apply of the applied row writes no second caret theme', async () => {
    const rows = [1, 2].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 2 });
    const view = sudu.views.at(-1)!;
    // The table-origin apply wrote the caret theme for row 2.
    expect((view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>)[13]).toBe('#2a2a2a');
    const writes = view.setTheme.mock.calls.length;
    const marks = view.highlightRanges.mock.calls.length;
    // The same row arrives with a caret origin: the repeat guard returns at once.
    await wrapper.setProps({ currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setTheme).toHaveBeenCalledTimes(writes);
    // The guard is what keeps the repeat from repainting the mark too; without it
    // the caret branch repaints and, once the later caret-on-row guard is gone,
    // rewrites the theme.
    expect(view.highlightRanges).toHaveBeenCalledTimes(marks);
    wrapper.unmount();
  });

  it('PR-DIFF-237: the caret write echo arrives inside the suppression window', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    await wrapper.get('tr[data-line="2"]').trigger('click');
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'table' });
    await nextTick();
    // Sudu calls the caret observer inside setCaretPos, while applyingCaret is set,
    // so the write leaves the table-origin emit alone.
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    expect(wrapper.emitted('select-view-row')).toEqual([[2, 'table']]);
    // The suppression covers that call only; a later real line change still emits.
    view.caretListener?.(3);
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([3, 'caret']);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a plain click releases the drag guard and the next table-origin row applies the caret', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    view.setCaretPos.mockClear();
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    window.dispatchEvent(new Event('pointerup'));
    // Sudu moves its own caret on press and the pane emits a caret origin, so the click writes nothing.
    expect(view.setCaretPos).not.toHaveBeenCalled();
    view.setTheme.mockClear();
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    expect(view.setCaretPos.mock.calls.at(-1)?.[0]).toMatchObject({ lineNumber: 2 });
    expect(view.setTheme).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a plain canvas click paints the caret theme on the clicked row', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)!;
    view.setTheme.mockClear();
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    // Sudu moves its own caret and reports it with a caret origin; the press holds the theme.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    // The press landed on a text row, so Sudu moved its own caret to that row.
    view.caretLine = 2;
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    wrapper.unmount();
  });

  it('PR-DIFF-237: a release after a caret-static click keeps the idle theme', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await flushPromises();
    view.setCaretPos.mockClear();
    // The press hit the code map, the gutter or the scrollbar, so the caret stays on line 1.
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    // The press marks row 2 with a caret origin; this pane's caret is still on line 1.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    view.setTheme.mockClear();
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#1a1a1a');
    expect(view.setCaretPos).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-237: an unchanged sibling row applies the caret theme without a press', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right');
    const view = sudu.views.at(-1)!;
    view.setCaretPos({ lineNumber: 1, column: 1 });
    // The sibling marks row 2 while this pane's caret still sits on line 1.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    const themeWrites = view.setTheme.mock.calls.length;
    // The other pane's press released on window; this pane never saw a pointerdown.
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    expect(view.setTheme).toHaveBeenCalledTimes(themeWrites);
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    wrapper.unmount();
  });

  it('PR-DIFF-237: a metrics-row click on the marked row keeps a live range', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 2 });
    const view = sudu.views.at(-1)!;
    view.selection = {
      $startPos: { $line1: 0, $charPos: 0 },
      $endPos: { $line1: 0, $charPos: 3 },
      $active: true,
    };
    // The shared mark moves to this row with a caret origin, so the pane only paints it.
    await wrapper.setProps({ currentViewRowOrigin: 'caret' });
    await nextTick();
    view.setCaretPos.mockClear();
    await wrapper.get('tr[data-line="2"]').trigger('click');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'table']);
    // The parent applies the table-origin mark; the caret already sits on row 2.
    await wrapper.setProps({ currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.selection.$active).toBe(true);
    expect(view.selection.$startPos).not.toEqual(view.selection.$endPos);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a table-origin row before any applied row keeps a live range', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    // Boot applies null, so no row is recorded even though the caret sits on row 1.
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)!;
    view.selection = {
      $startPos: { $line1: 0, $charPos: 0 },
      $endPos: { $line1: 0, $charPos: 3 },
      $active: true,
    };
    view.setCaretPos.mockClear();
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1, 'table']);
    // The caret already sits on the target row, so the apply writes nothing.
    await wrapper.setProps({ currentViewRow: 1, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.selection.$active).toBe(true);
    expect(view.selection.$startPos).not.toEqual(view.selection.$endPos);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a metrics-row click on the caret row keeps a range after another row was marked', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'l1', rightText: 'l1' }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'l2', rightText: 'L2' }),
      row({ kind: 'same', leftLine: 3, rightLine: 3, leftText: 'l3', rightText: 'l3' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    view.selection = {
      $startPos: { $line1: 0, $charPos: 0 },
      $endPos: { $line1: 0, $charPos: 3 },
      $active: true,
    };
    // A sibling drag marks changed row 2 with a caret origin: this pane paints
    // the mark, leaves its own caret on row 1 and writes the idle theme.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    // Let the earlier mark's theme write settle before the spy is cleared.
    await flushPromises();
    view.setCaretPos.mockClear();
    view.setTheme.mockClear();
    await wrapper.get('tr[data-line="1"]').trigger('click');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([1, 'table']);
    // The parent applies the table-origin mark; the clicked row is the caret row.
    await wrapper.setProps({ currentViewRow: 1, currentViewRowOrigin: 'table' });
    await nextTick();
    // The idle write left no band, so the caret row needs its theme back; the
    // caret write stays skipped so the dragged range survives.
    expect(view.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 13: '#2a2a2a', 14: '#2a2a2a' }),
    );
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.selection.$active).toBe(true);
    expect(view.selection.$startPos).not.toEqual(view.selection.$endPos);
    expect(wrapper.get('tr[data-line="1"]').classes()).toContain(
      'pr-src-metrics__row--current',
    );
    wrapper.unmount();
  });

  it('PR-DIFF-237: an unchanged sibling row writes the caret before its own caret lands', async () => {
    const rows = [1, 2].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    // The sibling marks row 2 while this pane's caret still sits on row 1: the
    // unchanged row writes this pane's caret and bands it.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect(view.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    expect((view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>)[13]).toBe('#2a2a2a');
    // This pane's own caret then lands on the already-marked row.
    view.caretLine = 2;
    view.caretListener?.(2);
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([2, 'caret']);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a changed caret-origin row leaves the idle theme until a table origin bands it', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'l1', rightText: 'l1' }),
      row({ kind: 'changed', leftLine: 2, rightLine: 2, leftText: 'l2', rightText: 'L2' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    // A changed caret-origin row this pane's caret does not hold writes the idle theme.
    await wrapper.setProps({ currentViewRow: 2, currentViewRowOrigin: 'caret' });
    await nextTick();
    expect((view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>)[13]).toBe('#1a1a1a');
    // The caret reaches the same row, then the origin flips to table for that row.
    view.caretLine = 2;
    await wrapper.setProps({ currentViewRowOrigin: 'table' });
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#2a2a2a');
    wrapper.unmount();
  });

  it('PR-DIFF-237: a blanked placeholder swap under a marked row keeps the idle theme', async () => {
    const rows = [1, 2].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 2 });
    const view = sudu.views.at(-1)!;
    // The marked row holds the caret, so its theme is the caret one.
    expect((view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>)[13]).toBe('#2a2a2a');
    // The side drops to the blanked placeholder; the model swap resets Sudu's
    // caret to line 1, so the marked row can no longer be painted.
    const swappedModel = { dispose: vi.fn() } as unknown as ITextDiffModel & {
      dispose: ReturnType<typeof vi.fn>;
    };
    await wrapper.setProps({
      diffModel: swappedModel,
      metrics: { ...metrics, text: missingSourceEmbedText('/home/build/k.asc', 1) },
    });
    await nextTick();
    const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(theme[13]).toBe('#1a1a1a');
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    wrapper.unmount();
  });

  it('PR-DIFF-237: unmount during the geometry wait reads no line height afterwards', async () => {
    const rows = [1, 2].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: `l${line}`, rightText: `l${line}` }),
    );
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'right',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
      },
      attachTo: document.body,
    });
    // Stop before the first animation frame, so the geometry wait is still pending.
    await flushPromises();
    await nextTick();
    const view = sudu.views.at(-1)!;
    const lineHeight = vi.spyOn(view, 'getLineHeight');
    wrapper.unmount();
    await nextFrames(2);
    expect(lineHeight).not.toHaveBeenCalled();
  });

  it('PR-DIFF-238: the Copy menu writes the live SideDiff selection', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    // The lookup takes the editor that owns `$model` under `$w4.$rootView0`.
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    const item = document.querySelector<HTMLButtonElement>(
      '[data-testid="source-diff-context-copy"]',
    );
    expect(item).not.toBeNull();
    item!.click();
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    expect(document.querySelector('[data-testid="source-diff-context-menu"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-DIFF-238: a right-press snapshots the selection before the menu opens', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const selection = {
      $startPos: { $line: 0, $charPos: 0 },
      $endPos: { $line: 0, $charPos: 1 },
    };
    view.$w4 = { $rootView0: { $editor3: { $model: { $selection: selection } } } };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    // Even if the range clears after the press, the snapshot already holds it.
    selection.$endPos = { $line: 0, $charPos: 0 };
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    const item = document.querySelector<HTMLButtonElement>(
      '[data-testid="source-diff-context-copy"]',
    );
    expect(item).not.toBeNull();
    item!.click();
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    wrapper.unmount();
  });

  it('PR-DIFF-238: a plain right-click with no selection copies nothing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    document.querySelector<HTMLButtonElement>('[data-testid="source-diff-context-copy"]')!.click();
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C copies the live Sudu range', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C matches the physical KeyC on a Cyrillic layout', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    // A Cyrillic layout sends key 'с'; only the physical code identifies C.
    await host.trigger('keydown', { ctrlKey: true, key: 'с', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C walks the editor once per copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const editor = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    let w4Reads = 0;
    Object.defineProperty(view, '$w4', {
      configurable: true,
      enumerable: true,
      get: () => {
        w4Reads += 1;
        return editor;
      },
    });
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    expect(w4Reads).toBe(1);
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C copies a runtime-shaped range with $line1 and $charPos', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line1: 0, $charPos: 0 },
              $endPos: { $line1: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C with a collapsed caret and no range writes nothing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line1: 1, $charPos: 0 },
              $endPos: { $line1: 1, $charPos: 0 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+Alt+C keeps the platform shortcut', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const event = new KeyboardEvent('keydown', {
      key: 'C',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    host.element.dispatchEvent(event);
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+Shift+C keeps the platform shortcut', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 0, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    const event = new KeyboardEvent('keydown', {
      key: 'C',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    host.element.dispatchEvent(event);
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-238: closing the menu drops the snapshot before the next Ctrl+C', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const selection = {
      $startPos: { $line: 0, $charPos: 0 },
      $endPos: { $line: 0, $charPos: 1 },
    };
    view.$w4 = { $rootView0: { $editor3: { $model: { $selection: selection } } } };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    // A right-press snapshots line 1, then the menu opens.
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.querySelector('[data-testid="source-diff-context-menu"]')).toBeNull();
    // A new drag selects line 2; Ctrl+C must copy it, not the old line 1 text.
    selection.$startPos = { $line: 1, $charPos: 0 };
    selection.$endPos = { $line: 1, $charPos: 1 };
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('b');
    wrapper.unmount();
  });

  it('PR-DIFF-238: Ctrl+C while the Copy menu is open copies the snapshot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const selection = {
      $startPos: { $line: 0, $charPos: 0 },
      $endPos: { $line: 0, $charPos: 1 },
    };
    view.$w4 = { $rootView0: { $editor3: { $model: { $selection: selection } } } };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    // The live range moves after the snapshot; the open menu must still write line 1.
    selection.$startPos = { $line: 1, $charPos: 0 };
    selection.$endPos = { $line: 1, $charPos: 1 };
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('a');
    wrapper.unmount();
  });

  it('PR-DIFF-238: an outside pointerdown drops the menu snapshot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const selection = {
      $startPos: { $line: 0, $charPos: 0 },
      $endPos: { $line: 0, $charPos: 1 },
    };
    view.$w4 = { $rootView0: { $editor3: { $model: { $selection: selection } } } };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(document.querySelector('[data-testid="source-diff-context-menu"]')).toBeNull();
    selection.$startPos = { $line: 1, $charPos: 0 };
    selection.$endPos = { $line: 1, $charPos: 1 };
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('b');
    wrapper.unmount();
  });

  it('PR-DIFF-238: a scroll drops the menu snapshot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    const selection = {
      $startPos: { $line: 0, $charPos: 0 },
      $endPos: { $line: 0, $charPos: 1 },
    };
    view.$w4 = { $rootView0: { $editor3: { $model: { $selection: selection } } } };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    await host.trigger('contextmenu', { clientX: 10, clientY: 10 });
    await nextTick();
    window.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(document.querySelector('[data-testid="source-diff-context-menu"]')).toBeNull();
    selection.$startPos = { $line: 1, $charPos: 0 };
    selection.$endPos = { $line: 1, $charPos: 1 };
    await host.trigger('keydown', { ctrlKey: true, key: 'c', code: 'KeyC' });
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('b');
    wrapper.unmount();
  });

  it('PR-DIFF-238: a left click and a drag write nothing to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics);
    const view = sudu.views.at(-1)! as unknown as { $w4?: unknown };
    view.$w4 = {
      $rootView0: {
        $editor3: {
          $model: {
            $selection: {
              $startPos: { $line: 0, $charPos: 0 },
              $endPos: { $line: 1, $charPos: 1 },
            },
          },
        },
      },
    };
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    window.dispatchEvent(new Event('pointerup'));
    await flushPromises();
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    await host.trigger('pointermove', { buttons: 1, clientY: 30 });
    window.dispatchEvent(new Event('pointerup'));
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-235: scrollToRow returns the offset the table adopted, not the request', async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics);
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    let adopted = 0;
    Object.defineProperty(table, 'scrollTop', {
      get: () => adopted,
      set: (value: number) => {
        adopted = Math.min(value, 5 * 18);
      },
      configurable: true,
    });
    const exposed = wrapper.vm as unknown as { scrollToRow: (index: number) => number };
    // The table stops at row 5, so the returned device offset must be 90, not 540.
    expect(exposed.scrollToRow(30)).toBe(5 * 18);
    wrapper.unmount();
  });

  it('PR-DIFF-235: scrollToRow before the pane boots returns null so the caller keeps its shared offset', async () => {
    const rows = [row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' })];
    const wrapper = mount(SourceDiffPane, {
      props: {
        rows,
        side: 'left',
        metrics,
        locale: 'en-US',
        diffModel: sudu.diffModel,
        workers: sudu.pool,
      },
      attachTo: document.body,
    });
    // No view or ratio yet: setScrollCss defers, so the deferred write returns null.
    const exposed = wrapper.vm as unknown as { scrollToRow: (index: number) => number | null };
    expect(exposed.scrollToRow(3)).toBeNull();
    wrapper.unmount();
  });

  it('PR-DIFF-225: a metrics row click on a distant row keeps the pre-write offset', async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // Caret sits on row 1 and both planes park three rows down; the fake holds 20 rows.
    table.scrollTop = 3 * 18;
    view.setVScrollPos(3 * 18);
    const before = view.getVScrollPos();
    view.setVScrollPos.mockClear();
    await wrapper.get('tr[data-line="40"]').trigger('click');
    expect(wrapper.emitted('select-view-row')?.at(-1)).toEqual([40, 'table']);
    // The parent applies the clicked row: the caret write would scroll row 40 into
    // view, so the pane must restore the offset the table already adopted.
    await wrapper.setProps({ currentViewRow: 40, currentViewRowOrigin: 'table' });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(40);
    expect(view.getVScrollPos()).toBe(before);
    expect(view.setVScrollPos).toHaveBeenCalledWith(before);
    wrapper.unmount();
  });

  it('PR-DIFF-225: a silent caret write restores the offset the table adopted', async () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: null });
    const view = sudu.views.at(-1)!;
    const table = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    // Park the pane three rows down so a caret jump to row 40 has an offset to restore.
    table.scrollTop = 3 * 18;
    view.setVScrollPos(3 * 18);
    view.setVScrollPos.mockClear();
    // The fake viewport holds 20 rows, so Sudu scrolls caret line 40 to 39 * 18
    // and the silent write must put the pre-write offset back.
    await wrapper.setProps({ currentViewRow: 40 });
    await nextTick();
    expect(view.getCaretPos().lineNumber).toBe(40);
    expect(view.getVScrollPos()).toBe(3 * 18);
    expect(view.setVScrollPos).toHaveBeenCalledWith(3 * 18);
    expect(table.scrollTop).toBe(3 * 18);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a canvas click below the last row emits no mark', async () => {
    const rows = [1, 2, 3].map((line) =>
      row({ kind: 'same', leftLine: line, rightLine: line, leftText: 'x', rightText: 'x' }),
    );
    const wrapper = await mountPane(rows, 'left', metrics, { currentViewRow: 1 });
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0 });
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(event, 'offsetY', { value: rows.length * 18 + 2 });
    host.element.dispatchEvent(event);
    expect(wrapper.emitted('select-view-row')).toBeUndefined();
    wrapper.unmount();
  });

  it('PR-DIFF-237: a drag release repaints the caret theme without moving the caret', async () => {
    const rows = [
      row({ kind: 'same', leftLine: 1, rightLine: 1, leftText: 'a', rightText: 'a' }),
      row({ kind: 'same', leftLine: 2, rightLine: 2, leftText: 'b', rightText: 'b' }),
    ];
    const wrapper = await mountPane(rows, 'right', metrics, { currentViewRow: 1 });
    const view = sudu.views.at(-1)!;
    const host = wrapper.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0, clientY: 2 });
    await host.trigger('pointermove', { buttons: 1, clientY: 30 });
    // The shared mark moves while the drag is held: the pane drops the write.
    await wrapper.setProps({ currentViewRow: 2 });
    await nextTick();
    view.caretLine = 2;
    view.setCaretPos.mockClear();
    view.setTheme.mockClear();
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    // Release repaints only the caret theme for the row the mark moved to.
    expect(view.setCaretPos).not.toHaveBeenCalled();
    expect(view.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ 46: '#365746', 47: '#573638', 48: '#5a4934', 49: '#5a4934' }),
    );
    expect(wrapper.get('tr[data-line="2"]').classes()).toContain(
      'pr-src-metrics__row--current',
    );
    wrapper.unmount();
  });
});
