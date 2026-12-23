import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { SourceCorrelationModel, SourceFileModel, SourceMetricsColumn } from '../../domain/types';
import { t } from '../../i18n';
import { resetSuduRuntimeForTests } from '../SourceView/suduRuntime';
import { missingSourceEmbedText } from '../../adapters/sourceCorrelation/resolveSourceFile';
import SourceDiffPane from './SourceDiffPane.vue';
import SourceDiffView from './SourceDiffView.vue';
import type { DiffRow } from './diffAlign';

type SelectionShape = {
  $startPos: { $line1: number; $charPos: number };
  $endPos: { $line1: number; $charPos: number };
  $active: boolean;
};

const sudu = vi.hoisted(() => ({
  pool: { getNumThreads: () => 3 },
  dpr: 1,
  holdPool: null as Promise<void> | null,
  diffModels: [] as {
    dispose: ReturnType<typeof vi.fn>;
    getLinesInfo: () => Promise<unknown>;
    $javaModel0: { $diffModel0: { $ranges: { data: unknown[] } } };
  }[],
  ranges: [] as { $fromL: number; $lenL: number; $fromR: number; $lenR: number; $type?: number }[],
  sides: [] as boolean[],
  views: [] as {
    setModel: ReturnType<typeof vi.fn>;
    setVScrollVisible: ReturnType<typeof vi.fn>;
    setVScrollListener: ReturnType<typeof vi.fn>;
    setVScrollPos: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
    setTheme: ReturnType<typeof vi.fn>;
    setCodeMapVisible: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    setCaretPos: ReturnType<typeof vi.fn>;
    setCaretListener: ReturnType<typeof vi.fn>;
    caretLine: number;
    /** Range Sudu paints while the pointer drags; a caret write collapses it. */
    selection: SelectionShape | null;
    caretListener: ((lineNumber: number) => void) | null;
    getCaretPos: () => { lineNumber: number; column: number };
    getLineHeight: () => number;
    getViewportRows: () => number;
    getEditorHeight: () => number;
    getVScrollPos: () => number;
    getMaxVScrollPos: () => number;
    getDevicePixelRatio: () => number;
    getFontSize: () => number;
    getFontFamily: () => string;
  }[],
  args: [] as Record<string, unknown>[],
  /** Left/right canvas text handed to the diff model. */
  texts: [] as [string, string][],
}));

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => {
    if (sudu.holdPool) await sudu.holdPool;
    return sudu.pool;
  }),
  newDiffModel: vi.fn((_pool: unknown, leftText: string, rightText: string) => {
    sudu.texts.push([leftText, rightText]);
    // A real model returns ranges that partition both texts; an empty list makes
    // diffRowsFromModel fall back to LCS rows. Tests that need custom hunks push
    // them first and keep the shared array.
    const lineCount = (text: string) => (text === '' ? 0 : text.split('\n').length);
    const data = sudu.ranges.length
      ? sudu.ranges
      : [{ $fromL: 0, $lenL: lineCount(leftText), $fromR: 0, $lenR: lineCount(rightText), $type: 0 }];
    const model = {
      dispose: vi.fn(),
      getLinesInfo: () => Promise.resolve({}),
      $javaModel0: { $diffModel0: { $ranges: { data } } },
    };
    sudu.diffModels.push(model);
    return model;
  }),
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
      focus: vi.fn(),
      caretLine: 1,
      selection: null as SelectionShape | null,
      caretListener: null as ((lineNumber: number) => void) | null,
      getCaretPos: () => ({ lineNumber: view.caretLine, column: 1 }),
      getLineHeight: () => 18,
      getViewportRows: () => 20,
      getEditorHeight: () => 360,
      getVScrollPos: () => 0,
      getMaxVScrollPos: () => 10_000,
      getDevicePixelRatio: () => 1,
      getFontSize: () => 12,
      getFontFamily: () => 'monospace',
    };
    view.setCaretListener.mockImplementation(
      (listener: ((lineNumber: number) => void) | null) => {
        view.caretListener = listener;
      },
    );
    view.setCaretPos.mockImplementation((pos: { lineNumber: number; column: number }) => {
      const lineChanged = pos.lineNumber !== view.caretLine;
      view.caretLine = pos.lineNumber;
      // Sudu collapses any range to the caret it writes and clears the flag.
      if (view.selection) {
        const caret = { $line1: pos.lineNumber - 1, $charPos: 0 };
        view.selection.$startPos = { ...caret };
        view.selection.$endPos = { ...caret };
        view.selection.$active = false;
      }
      if (lineChanged) view.caretListener?.(pos.lineNumber);
    });
    // A real SideDiff commits an arrow key to the registered caret listener on the
    // next microtask; this fake listens on the host the pane exposes for it.
    const host = document.getElementById(String(args.containerId));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      queueMicrotask(() => {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        view.setCaretPos({ lineNumber: Math.max(1, view.caretLine + step), column: 1 });
      });
    };
    host?.addEventListener('keydown', onKeyDown);
    view.dispose.mockImplementation(() => host?.removeEventListener('keydown', onKeyDown));
    sudu.views.push(view);
    return view;
  }),
  // Measurement-only editor: the pane never attaches or scrolls it.
  newEditor: vi.fn(() => ({
    dispose: vi.fn(),
    getDevicePixelRatio: () => sudu.dpr,
    getLineHeight: () => 18 * sudu.dpr,
    getFontSize: () => 12,
    getFontFamily: () => 'monospace',
  })),
}));

function file(id: string, text: string, metricsColumns: SourceMetricsColumn[] = []): SourceFileModel {
  return {
    id,
    path: `/tmp/${id}.asc`,
    language: 'ascend-c',
    text,
    metricsColumns,
    lines: [],
  };
}

function correlation(files: SourceFileModel[]): SourceCorrelationModel {
  return {
    files,
    assembly: file('asm', ''),
    asmToSource: new Map(),
    navigateBy: [],
    mock: false,
  };
}

const LEFT_LINES = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10'];
const RIGHT_LINES = ['l1', 'l2', 'l3', 'CHANGED', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10'];

/** The pane settles its own geometry on the second frame at a stable device ratio. */
async function settleGeometry(): Promise<void> {
  await flushPromises();
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
  await flushPromises();
  await nextTick();
}

async function mountView(leftText = LEFT_LINES.join('\n'), rightText = RIGHT_LINES.join('\n')) {
  const wrapper = mount(SourceDiffView, {
    props: {
      current: correlation([file('cur', leftText)]),
      baseline: correlation([file('cur', rightText)]),
      locale: 'en-US',
    },
    attachTo: document.body,
  });
  await settleGeometry();
  return wrapper;
}

/** Three rows with Navigate By data on both sides, for the navigation-jump focus tests. */
async function mountJumpView() {
  const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
  const left = file('cur', 'a\nb\nc', columns);
  left.lines = [
    { line: 1, values: { cycles: 1 } },
    { line: 2, values: { cycles: 9 } },
    { line: 3, values: { cycles: 3 } },
  ];
  const right = file('cur', 'a\nb\nc', columns);
  right.lines = [
    { line: 1, values: { cycles: 2 } },
    { line: 2, values: { cycles: 4 } },
    { line: 3, values: { cycles: 8 } },
  ];
  const wrapper = mount(SourceDiffView, {
    props: {
      current: correlation([left]),
      baseline: correlation([right]),
      locale: 'en-US',
    },
    attachTo: document.body,
  });
  await settleGeometry();
  for (const view of sudu.views) view.focus.mockClear();
  return wrapper;
}

describe('SourceDiffView', () => {
  beforeEach(() => {
    resetSuduRuntimeForTests();
    sudu.diffModels.length = 0;
    sudu.ranges.length = 0;
    sudu.sides.length = 0;
    sudu.views.length = 0;
    sudu.dpr = 1;
    sudu.holdPool = null;
    sudu.args.length = 0;
    sudu.texts.length = 0;
  });

  it('rows follow the library ranges once the worker diff lands', async () => {
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 2, $fromR: 1, $lenR: 1, $type: 3 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb\nc')]),
        baseline: correlation([file('cur', 'a\nc')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as { kind: string }[];
    // The LCS would pair 'b' with nothing and keep 'c' same; the library hunks win.
    // Edition excess on the longer side is changed (yellow), not onlyLeft (red).
    expect(rows.map((row) => row.kind)).toEqual(['same', 'changed', 'changed']);
    wrapper.unmount();
  });

  it('rebuilds the rows when the token pass replaces the line-only diff', async () => {
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 2, $fromR: 1, $lenR: 1, $type: 3 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb\nc')]),
        baseline: correlation([file('cur', 'a\nc')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const kinds = () =>
      (wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as DiffRow[]).map(
        (row) => row.kind,
      );
    expect(kinds()).toEqual(['same', 'changed', 'changed']);

    // The post-lex token diff lands after getLinesInfo and replaces $diffModel0.
    const model = sudu.diffModels.at(-1)!;
    (model.$javaModel0 as { $diffModel0: unknown }).$diffModel0 = {
      $ranges: {
        data: [
          { $fromL: 0, $lenL: 2, $fromR: 0, $lenR: 2, $type: 0 },
          { $fromL: 2, $lenL: 1, $fromR: 2, $lenR: 0, $type: 1 },
        ],
      },
    };
    await nextTick();
    // Rows follow the token pass, not the line-only kinds held from getLinesInfo.
    expect(kinds()).toEqual(['same', 'changed', 'onlyLeft']);
    wrapper.unmount();
  });

  it('PR-DIFF-105: multi-line placeholders keep canvas and metrics rows aligned', async () => {
    // Four padded rows: banner plus three blank lines.
    const placeholder = '// missing source embed: /p/cur.asc\n\n\n\n';
    const wrapper = await mountView(placeholder, placeholder);
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as DiffRow[];
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.leftLine !== null && row.rightLine !== null)).toBe(true);
    // Two placeholders blank both sides, so the first padded row reads as 'same'.
    expect(rows[0]!.kind).toBe('same');
    // The canvas gets blank text with the same row count; an empty string made
    // every canvas row vanish while the metrics rows stayed padded.
    const [leftText, rightText] = sudu.texts.at(-1)!;
    expect(leftText).not.toContain('missing source embed');
    expect(leftText.split('\n')).toHaveLength(4);
    expect(rightText.split('\n')).toHaveLength(4);
    wrapper.unmount();
  });

  it('PR-DIFF-210: both panes share one diff model, rebuilt and disposed on text change', async () => {
    const wrapper = await mountView();
    expect(sudu.sides).toEqual([true, false]);
    const model = sudu.diffModels.at(-1)!;
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('diffModel')).toBe(model);
    expect(panes[1]!.props('diffModel')).toBe(model);
    expect(sudu.views[0]!.setModel).toHaveBeenLastCalledWith(model);
    expect(sudu.views[1]!.setModel).toHaveBeenLastCalledWith(model);
    expect(wrapper.find('[data-row-tint]').exists()).toBe(false);

    await wrapper.setProps({ current: correlation([file('cur', 'x\ny')]) });
    await flushPromises();
    await nextTick();
    await nextTick();
    const next = sudu.diffModels.at(-1)!;
    expect(next).not.toBe(model);
    expect(panes[0]!.props('diffModel')).toBe(next);
    expect(panes[1]!.props('diffModel')).toBe(next);
    expect(sudu.views[0]!.setModel).toHaveBeenLastCalledWith(next);
    expect(sudu.views[1]!.setModel).toHaveBeenLastCalledWith(next);
    expect(model.dispose).toHaveBeenCalled();

    wrapper.unmount();
    expect(next.dispose).toHaveBeenCalled();
  });

  it('PR-DIFF-201: Escape emits exit', async () => {
    const wrapper = await mountView();
    await wrapper.find('[data-testid="source-diff-view"]').trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('exit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-203: the bottom dock is gone', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid^="source-diff-tab-"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-DIFF-109: a pointerdown moves the focus ring to the pressed pane', async () => {
    const wrapper = await mountView();
    const focused = () => wrapper.findAll('.pr-src-diff-pane__surface--focused');
    expect(focused()).toHaveLength(1);
    expect(
      wrapper.find('[data-testid="source-diff-pane-left"] .pr-src-diff-pane__surface--focused').exists(),
    ).toBe(true);

    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    expect(focused()).toHaveLength(1);
    expect(
      wrapper.find('[data-testid="source-diff-pane-right"] .pr-src-diff-pane__surface--focused').exists(),
    ).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-109: a metric divider press moves the focus ring to its pane', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'cycles', label: 'Cycles', kind: 'number' },
      { id: 'stall', label: 'Stall', kind: 'number' },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'), columns)]),
        baseline: correlation([file('cur', RIGHT_LINES.join('\n'), columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    await wrapper.find('[data-testid="source-diff-pane-host-left"]').trigger('pointerdown');
    await wrapper
      .get('[data-testid="source-diff-pane-right"] [data-testid="source-col-resize"]')
      .trigger('pointerdown', { button: 0, clientX: 100, pointerId: 1 });
    await nextTick();
    expect(
      wrapper.find('[data-testid="source-diff-pane-right"] .pr-src-diff-pane__surface--focused').exists(),
    ).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-207: Navigate By highlights one shared metric; scroll sync is always on', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
      { id: 'samplingStall', label: 'Sampling Stall', kind: 'countBar' },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'), columns)]),
        baseline: correlation([file('cur', RIGHT_LINES.join('\n'), columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('highlightColumn')).toBe('instructionsExecuted');
    expect(panes[1]!.props('highlightColumn')).toBe('instructionsExecuted');

    panes[1]!.vm.$emit('update:navigateBy', 'samplingStall');
    await nextTick();
    expect(panes[0]!.props('highlightColumn')).toBe('samplingStall');
    expect(panes[1]!.props('highlightColumn')).toBe('samplingStall');

    type ScrollPane = { setScrollDevice: (devicePos: number, dpr?: number) => void };
    const rightSetScroll = vi.spyOn(panes[1]!.vm.$.exposed as unknown as ScrollPane, 'setScrollDevice');
    const leftSetScroll = vi.spyOn(panes[0]!.vm.$.exposed as unknown as ScrollPane, 'setScrollDevice');
    const leftListener = panes[0]!.props('scrollListener') as (devicePos: number, dpr: number) => void;
    const rightListener = panes[1]!.props('scrollListener') as (devicePos: number, dpr: number) => void;
    leftListener(126, 2);
    expect(rightSetScroll).toHaveBeenLastCalledWith(126, 2);
    rightListener(54, 2);
    expect(leftSetScroll).toHaveBeenLastCalledWith(54, 2);
    wrapper.unmount();
  });

  it('PR-DIFF-212: disjoint file paths still pair the panes through the first-file fallback', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('left-only', LEFT_LINES.join('\n'))]),
        baseline: correlation([file('right-only', RIGHT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes).toHaveLength(2);
    expect((panes[0]!.props('metrics') as SourceFileModel).id).toBe('left-only');
    expect((panes[1]!.props('metrics') as SourceFileModel).id).toBe('right-only');
    expect(sudu.diffModels).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-111: a replacement DiffInfo nulls $elementTypes before paint', async () => {
    const wrapper = await mountView();
    const model = sudu.diffModels.at(-1)!;
    const line = { $elementTypes: { data: [1, 3, 2] } };
    (model.$javaModel0 as { $diffModel0: unknown }).$diffModel0 = {
      $ranges: { data: sudu.ranges },
      $lineDiffsL: { data: [line, null] },
      $lineDiffsR: { data: [line] },
    };
    expect(line.$elementTypes).toBeNull();
    wrapper.unmount();
  });

  it('PR-DIFF-213: each pane forwards its own workspace availability and emit', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        baseline: correlation([file('cur', RIGHT_LINES.join('\n'))]),
        locale: 'en-US',
        currentWorkspaceAvailable: true,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('workspaceAvailable')).toBe(true);
    expect(panes[1]!.props('workspaceAvailable')).toBe(false);
    expect(panes[0]!.props('workspaceTitle')).toBe(t('sourceWorkspacePick', 'en-US'));
    expect(panes[1]!.props('workspaceTitle')).toBe(t('sourceWorkspaceBaselinePick', 'en-US'));
    panes[0]!.vm.$emit('pick-workspace');
    panes[1]!.vm.$emit('pick-workspace');
    expect(wrapper.emitted('pick-current-workspace')).toHaveLength(1);
    expect(wrapper.emitted('pick-baseline-workspace')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-DIFF-216: a missing baseline renders the left pane and an explicit empty right pane', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-testid="source-diff-pane-left"]').exists()).toBe(true);
    const empty = wrapper.get('[data-testid="source-diff-baseline-empty"]');
    expect(empty.text()).toBe(t('sourceDiffBaselineEmpty', 'en-US'));
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(false);
    // A missing baseline must not paint the open report as removed.
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as { kind: string }[];
    expect(rows).toHaveLength(LEFT_LINES.length);
    expect(rows.every((row) => row.kind === 'same')).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-216: an empty current pane shows its hint and workspace pick', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([]),
        baseline: correlation([file('cur', RIGHT_LINES.join('\n'))]),
        locale: 'en-US',
        currentWorkspaceAvailable: true,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    expect(wrapper.get('[data-testid="source-diff-current-empty"]').text()).toContain(
      t('sourceDiffCurrentEmpty', 'en-US'),
    );
    expect(wrapper.find('[data-testid="source-diff-workspace-left"]').exists()).toBe(true);
    expect(wrapper.findAllComponents(SourceDiffPane)[0]!.props('focused')).toBe(true);
    await wrapper.get('[data-testid="source-diff-pane-host-left"]').trigger('pointerdown');
    expect(wrapper.findAllComponents(SourceDiffPane)[0]!.props('focused')).toBe(true);
    await wrapper.get('[data-testid="source-diff-workspace-left"]').trigger('click');
    expect(wrapper.emitted('pick-current-workspace')).toHaveLength(1);
    await wrapper.setProps({ current: correlation([file('cur', LEFT_LINES.join('\n'))]) });
    await nextTick();
    expect(wrapper.find('[data-testid="source-diff-pane-left"] .pr-src-diff-pane__surface--focused').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-216: an empty current pane focuses the available baseline pane', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([]),
        baseline: correlation([file('cur', RIGHT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes).toHaveLength(1);
    expect(panes[0]!.props('side')).toBe('right');
    expect(panes[0]!.props('focused')).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a pane filled after an empty current view focuses after boot', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();

    await wrapper.setProps({ current: correlation([file('cur', LEFT_LINES.join('\n'))]) });
    await nextTick();
    releasePool();
    sudu.holdPool = null;
    await settleGeometry();

    expect(sudu.views[0]!.focus).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a focused placeholder swap restores canvas focus after boot', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', missingSourceEmbedText('/home/build/cur.asc', 3))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const emptyCard = wrapper.get('[data-testid="source-diff-no-content-left"]').element as HTMLElement;
    emptyCard.focus();
    await wrapper.setProps({ current: correlation([file('cur', LEFT_LINES.join('\n'))]) });
    await nextTick();
    releasePool();
    sudu.holdPool = null;
    await settleGeometry();

    expect(sudu.views[0]!.focus).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a metrics control keeps focus during delayed pane boot', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    const metrics = wrapper.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
    await flushPromises();
    metrics.focus();
    releasePool();
    sudu.holdPool = null;
    await settleGeometry();

    expect(document.activeElement).toBe(metrics);
    expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a compare search input keeps focus during delayed pane boot', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const compareSearch = document.createElement('input');
    compareSearch.dataset.testid = 'compare-search';
    document.body.append(compareSearch);
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      expect(wrapper.findAllComponents(SourceDiffPane)[0]!.props('focused')).toBe(true);
      compareSearch.focus();
      releasePool();
      sudu.holdPool = null;
      await flushPromises();
      await settleGeometry();
      await flushPromises();
      expect(document.activeElement).toBe(compareSearch);
      expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      compareSearch.remove();
    }
  });

  it('PR-DIFF-230: a placeholder swap keeps compare search focus during geometry wait', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const compareSearch = document.createElement('input');
    document.body.append(compareSearch);
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', missingSourceEmbedText('/home/build/cur.asc', 3))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      compareSearch.focus();
      await wrapper.setProps({ current: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await nextTick();
      releasePool();
      sudu.holdPool = null;
      await flushPromises();
      compareSearch.focus();
      await settleGeometry();
      expect(document.activeElement).toBe(compareSearch);
      expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      compareSearch.remove();
    }
  });

  it('PR-DIFF-230: boot does not reclaim focus moved outside the diff view', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const outside = document.createElement('input');
    document.body.append(outside);
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const viewRoot = wrapper.get('[data-testid="source-diff-view"]').element as HTMLElement;
      viewRoot.focus();
      releasePool();
      sudu.holdPool = null;
      await flushPromises();
      outside.focus();
      await settleGeometry();
      expect(document.activeElement).toBe(outside);
      expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      outside.remove();
    }
  });

  it('PR-DIFF-217: renders the same explicit empty right pane and no workspace button', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        baseline: correlation([]),
        locale: 'en-US',
        baselineWorkspaceAvailable: true,
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-testid="source-diff-pane-left"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-diff-baseline-empty"]').exists()).toBe(true);
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as { kind: string }[];
    expect(rows.every((row) => row.kind === 'same')).toBe(true);
    expect(wrapper.find('[data-testid="source-diff-workspace-pick-right"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('an empty baseline still marks a canvas row before the model lands', async () => {
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', LEFT_LINES.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('rowsFromModel')).toBe(false);
    panes[0]!.vm.$emit('select-view-row', 2, 'table');
    await nextTick();
    expect(wrapper.findAllComponents(SourceDiffPane)[0]!.props('currentViewRow')).toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-201: window Escape exits before the view is focused, and mount focuses the view', async () => {
    const wrapper = await mountView();
    const root = wrapper.get('[data-testid="source-diff-view"]').element as HTMLElement;
    expect(document.activeElement).toBe(root);
    root.blur();
    const swallowed = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    swallowed.preventDefault();
    window.dispatchEvent(swallowed);
    expect(wrapper.emitted('exit')).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wrapper.emitted('exit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('a new baseline file set keeps the file the user picked', async () => {
    const current = correlation([file('a', 'alpha'), file('b', 'beta')]);
    const baseline = correlation([file('a', 'ALPHA'), file('b', 'BETA')]);
    const wrapper = mount(SourceDiffView, {
      props: { current, baseline, locale: 'en-US' },
      attachTo: document.body,
    });
    await flushPromises();
    const panes = () => wrapper.findAllComponents(SourceDiffPane);
    panes()[0]!.vm.$emit('select-file', 'b');
    await nextTick();
    expect((panes()[0]!.props('metrics') as SourceFileModel).id).toBe('b');

    await wrapper.setProps({
      baseline: correlation([file('a', 'ALPHA'), file('b', 'BETA'), file('c', 'GAMMA')]),
    });
    await nextTick();
    expect((panes()[0]!.props('metrics') as SourceFileModel).id).toBe('b');
    expect((panes()[1]!.props('metrics') as SourceFileModel).id).toBe('b');
    wrapper.unmount();
  });

  it('PR-DIFF-218: a file pick pairs the other pane by path and survives a same-file overlay', async () => {
    const leftA = file('a', 'alpha');
    const leftB = file('b', 'beta');
    const rightA = file('a', 'ALPHA');
    const rightB = file('b', 'BETA');
    const current = correlation([leftA, leftB]);
    const baseline = correlation([rightA, rightB]);
    const wrapper = mount(SourceDiffView, {
      props: { current, baseline, locale: 'en-US' },
      attachTo: document.body,
    });
    await flushPromises();
    const panes = () => wrapper.findAllComponents(SourceDiffPane);
    panes()[0]!.vm.$emit('select-file', 'b');
    await nextTick();
    expect((panes()[0]!.props('metrics') as SourceFileModel).id).toBe('b');
    expect((panes()[1]!.props('metrics') as SourceFileModel).id).toBe('b');

    panes()[1]!.vm.$emit('select-file', 'a');
    await nextTick();
    expect((panes()[0]!.props('metrics') as SourceFileModel).id).toBe('a');
    expect((panes()[1]!.props('metrics') as SourceFileModel).id).toBe('a');

    panes()[0]!.vm.$emit('select-file', 'b');
    await nextTick();
    await wrapper.setProps({
      current: { ...current, files: [{ ...leftA }, { ...leftB, text: 'beta changed' }] },
    });
    await nextTick();
    expect((panes()[0]!.props('metrics') as SourceFileModel).id).toBe('b');
    expect((panes()[1]!.props('metrics') as SourceFileModel).id).toBe('b');
    wrapper.unmount();
  });

  it('PR-DIFF-219: search and Navigate By follow the focused pane, and search keeps its own cursor', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'keep\nkeep\nkeep', columns);
    left.lines = [
      { line: 1, values: { cycles: 1 } },
      { line: 2, values: { cycles: 1 } },
      { line: 3, values: { cycles: 1 } },
    ];
    const right = file('cur', 'right-only\nkeep\nkeep', columns);
    right.lines = [
      { line: 1, values: { cycles: 0 } },
      { line: 2, values: { cycles: 4 } },
      { line: 3, values: { cycles: 8 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
        searchQuery: 'right-only',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const rightScroll = vi.spyOn(panes[1]!.vm.$.exposed as { scrollToRow: (index: number) => void }, 'scrollToRow');
    const vm = wrapper.vm as unknown as {
      findNext: () => void;
      findSearch: (dir: 1 | -1) => void;
    };

    vm.findSearch(1);
    expect(rightScroll).not.toHaveBeenCalled();

    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    vm.findNext();
    expect(rightScroll).toHaveBeenLastCalledWith(1);

    rightScroll.mockClear();
    vm.findSearch(1);
    expect(rightScroll).toHaveBeenLastCalledWith(0);

    rightScroll.mockClear();
    vm.findNext();
    expect(rightScroll).toHaveBeenLastCalledWith(2);
    wrapper.unmount();
  });

  it('PR-DIFF-245: navigation reveals target rows in both panes', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const text = Array.from({ length: 30 }, (_, index) => `l${index + 1}`).join('\n');
    const left = file('cur', text, columns);
    left.lines = [
      { line: 4, values: { cycles: 1 } },
      { line: 20, values: { cycles: 2 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([file('cur', text, columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    try {
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      for (const table of [leftTable, rightTable]) {
        Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
        table.scrollTop = 36;
      }
      const vm = wrapper.vm as unknown as { findNext: () => void; findPrev: () => void };

      // Row 4 (index 3) is fully visible at offset 36: neither pane scrolls.
      vm.findNext();
      expect(leftTable.scrollTop).toBe(36);
      expect(rightTable.scrollTop).toBe(36);

      // Row 20 (index 19) is below the viewport: reveal row 19 plus neighbors.
      vm.findNext();
      expect(leftTable.scrollTop).toBe(198);
      expect(rightTable.scrollTop).toBe(198);
      const leftView = sudu.views[sudu.sides.indexOf(true)]!;
      const rightView = sudu.views[sudu.sides.lastIndexOf(false)]!;
      expect(leftView.setVScrollPos).toHaveBeenLastCalledWith(198);
      expect(rightView.setVScrollPos).toHaveBeenLastCalledWith(198);

      // Row 4 is above the viewport now: reveal its previous neighbor row 2.
      vm.findPrev();
      expect(leftTable.scrollTop).toBe(36);
      expect(rightTable.scrollTop).toBe(36);
    } finally {
      wrapper.unmount();
    }
  });

  it('PR-DIFF-245: navigation handles first, last and no-change files', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const text = Array.from({ length: 30 }, (_, index) => `l${index + 1}`).join('\n');
    const left = file('cur', text, columns);
    left.lines = [
      { line: 1, values: { cycles: 1 } },
      { line: 30, values: { cycles: 2 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([file('cur', text, columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    try {
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      for (const table of [leftTable, rightTable]) {
        Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
      }
      const vm = wrapper.vm as unknown as { findNext: () => void; findPrev: () => void };

      vm.findNext();
      expect(leftTable.scrollTop).toBe(0);
      expect(rightTable.scrollTop).toBe(0);

      vm.findNext();
      expect(leftTable.scrollTop).toBe(30 * 18 - 180);
      expect(rightTable.scrollTop).toBe(30 * 18 - 180);

      vm.findPrev();
      expect(leftTable.scrollTop).toBe(0);
      expect(rightTable.scrollTop).toBe(0);
    } finally {
      wrapper.unmount();
    }

    const empty = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', text, columns)]),
        baseline: correlation([file('cur', text, columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    try {
      const leftTable = empty
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      const rightTable = empty
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      for (const table of [leftTable, rightTable]) {
        Object.defineProperty(table, 'clientHeight', { configurable: true, value: 180 });
      }
      leftTable.scrollTop = 54;
      rightTable.scrollTop = 72;
      const vm = empty.vm as unknown as { findNext: () => void; findPrev: () => void };
      vm.findNext();
      vm.findPrev();
      expect(leftTable.scrollTop).toBe(54);
      expect(rightTable.scrollTop).toBe(72);
    } finally {
      empty.unmount();
    }
  });

  it('PR-DIFF-222: both panes paint their own source matches', async () => {
    const wrapper = await mountView('alpha\nkeep', 'keep\nALPHA');
    await wrapper.setProps({ searchQuery: 'alpha' });
    await nextTick();
    const left = sudu.views[sudu.sides.indexOf(true)]!;
    const right = sudu.views[sudu.sides.indexOf(false)]!;
    expect(left.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 },
    ]);
    expect(right.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 6 },
    ]);

    await wrapper.setProps({ searchQuery: '' });
    expect(left.highlightRanges).toHaveBeenLastCalledWith(null);
    expect(right.highlightRanges).toHaveBeenLastCalledWith(null);
    wrapper.unmount();
  });

  it('an empty right pane does not steal search or Navigate By', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'keep\nkeep', columns);
    left.lines = [
      { line: 1, values: { cycles: 3 } },
      { line: 2, values: { cycles: 0 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([left]), locale: 'en-US' },
      attachTo: document.body,
    });
    await flushPromises();
    const leftScroll = vi.spyOn(
      wrapper.findAllComponents(SourceDiffPane)[0]!.vm.$.exposed as { scrollToRow: (index: number) => void },
      'scrollToRow',
    );
    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    expect(
      wrapper.find('[data-testid="source-diff-pane-left"] .pr-src-diff-pane__surface--focused').exists(),
    ).toBe(true);
    (wrapper.vm as unknown as { findNext: () => void }).findNext();
    expect(leftScroll).toHaveBeenCalledWith(0);
    wrapper.unmount();
  });

  it('the focused pane snaps Navigate By onto a column it actually has', async () => {
    const left = file('cur', 'a\nb', [{ id: 'instructionsExecuted', label: 'Instructions', kind: 'number' }]);
    const right = file('cur', 'a\nb', [{ id: 'relTime', label: 'Rel Time', kind: 'number' }]);
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = () => wrapper.findAllComponents(SourceDiffPane);
    expect(panes()[0]!.props('highlightColumn')).toBe('instructionsExecuted');
    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    expect(panes()[0]!.props('highlightColumn')).toBe('relTime');
    expect(panes()[1]!.props('highlightColumn')).toBe('relTime');
    wrapper.unmount();
  });

  it('PR-DIFF-235: a jump before measurement does not seed a baseline that appears later', async () => {
    let release: () => void = () => {};
    sudu.holdPool = new Promise<void>((resolve) => {
      release = resolve;
    });
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    resetSuduRuntimeForTests();
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc\nd\ne', columns);
    left.lines = [{ line: 5, values: { cycles: 9 } }];
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([left]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await nextTick();
      const leftScroll = vi.spyOn(
        wrapper.findAllComponents(SourceDiffPane)[0]!.vm.$.exposed as unknown as {
          scrollToRow: (index: number) => number | null;
        },
        'scrollToRow',
      );
      (wrapper.vm as unknown as { findNext: () => void }).findNext();
      // rowH is still 18, so index 4 is 72 CSS px. The old `dpr ?? 1` path returned 72.
      expect(leftScroll).toHaveReturnedWith(null);

      release();
      sudu.holdPool = null;
      await flushPromises();
      await nextTick();
      await wrapper.setProps({
        baseline: correlation([file('cur', 'a\nb\nc\nd\ne', columns)]),
      });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();

      const rightView = sudu.views[sudu.sides.lastIndexOf(false)];
      const deviceCalls = (rightView?.setVScrollPos as ReturnType<typeof vi.fn> | undefined)?.mock.calls.map(
        (call) => call[0],
      );
      expect(deviceCalls ?? []).not.toContain(72);
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      expect(rightTable.scrollTop).toBe(0);
    } finally {
      release();
      sudu.holdPool = null;
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      resetSuduRuntimeForTests();
      wrapper.unmount();
    }
  });

  it('keeps the shared scroll seed when a window resize keeps the device ratio', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const leftListener = wrapper.findAllComponents(SourceDiffPane)[0]!.props('scrollListener') as (
        devicePos: number,
        dpr: number,
      ) => void;
      leftListener(72, 2);
      // The ratio is unchanged, so the resize must keep the seed.
      window.dispatchEvent(new Event('resize'));
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      // 72 device px at ratio 2 is 36 CSS px, the seed's own row.
      expect(rightTable.scrollTop).toBe(36);
    } finally {
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      wrapper.unmount();
    }
  });

  it('clears the shared scroll seed when a window resize changes the device ratio', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const leftListener = wrapper.findAllComponents(SourceDiffPane)[0]!.props('scrollListener') as (
        devicePos: number,
        dpr: number,
      ) => void;
      leftListener(72, 2);
      // A browser zoom rewrites the ratio before the baseline pane mounts.
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      window.dispatchEvent(new Event('resize'));
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      expect(rightTable.scrollTop).toBe(0);
    } finally {
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      wrapper.unmount();
    }
  });

  it('opens a later-mounted pane at its own offset after a window resize clears the shared seed', async () => {
    sudu.dpr = 2;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const leftListener = wrapper.findAllComponents(SourceDiffPane)[0]!.props('scrollListener') as (
        devicePos: number,
        dpr: number,
      ) => void;
      leftListener(72, 2);
      // A browser zoom rewrites the ratio before the baseline pane mounts.
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      window.dispatchEvent(new Event('resize'));
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      // The resize cleared the pre-zoom seed, so the late pane opens at its own offset 0
      // instead of the seed's 36 CSS px.
      expect(rightTable.scrollTop).toBe(0);
    } finally {
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      wrapper.unmount();
    }
  });

  it("PR-DIFF-235: a zero seed does not overwrite a late pane’s own offset", async () => {
    let release: () => void = () => {};
    sudu.holdPool = new Promise<void>((resolve) => {
      release = resolve;
    });
    resetSuduRuntimeForTests();
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await nextTick();
      const leftListener = wrapper.findAllComponents(SourceDiffPane)[0]!.props('scrollListener') as (
        devicePos: number,
        dpr: number,
      ) => void;
      // A wheel at the top emits a zero device offset into the shared seed.
      leftListener(0, 1);
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      // The late pane already holds its own offset before its boot finishes.
      rightTable.scrollTop = 36;
      release();
      sudu.holdPool = null;
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      expect(rightTable.scrollTop).toBe(36);
    } finally {
      release();
      sudu.holdPool = null;
      resetSuduRuntimeForTests();
      wrapper.unmount();
    }
  });

  it('delivers a non-zero seed to a pane that mounts after the wheel', async () => {
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      leftTable.scrollTop = 54;
      leftTable.dispatchEvent(new Event('scroll'));
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      expect(rightTable.scrollTop).toBe(54);
    } finally {
      wrapper.unmount();
    }
  });

  it('PR-DIFF-235: a measured navigation jump seeds a pane that mounts later', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [{ line: 3, values: { cycles: 9 } }];
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([left]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await settleGeometry();
      (wrapper.vm as unknown as { findNext: () => void }).findNext();
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      // View row 2 at 18 CSS px is 36 device px at ratio 1.
      expect(leftTable.scrollTop).toBe(36);
      await wrapper.setProps({ baseline: correlation([file('cur', 'a\nb\nc', columns)]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      expect(rightTable.scrollTop).toBe(36);
    } finally {
      wrapper.unmount();
    }
  });

  it('converts a seed produced at ratio 1 after a zoom to ratio 2 with no resize event', async () => {
    const wrapper = mount(SourceDiffView, {
      props: { current: correlation([file('cur', LEFT_LINES.join('\n'))]), locale: 'en-US' },
      attachTo: document.body,
    });
    try {
      await flushPromises();
      await nextTick();
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      leftTable.scrollTop = 72;
      leftTable.dispatchEvent(new Event('scroll'));
      // Zoom to ratio 2 without a resize event; the baseline pane mounts late.
      sudu.dpr = 2;
      Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
      await wrapper.setProps({ baseline: correlation([file('cur', LEFT_LINES.join('\n'))]) });
      await flushPromises();
      await nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await nextTick();
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      // The mock line height scales with the ratio, so a row is 18 CSS px on both panes.
      const rowHeightCss = 18;
      // Produced at ratio 1, 72 device px stays 72 CSS px; the live ratio 2 would halve it.
      expect(leftTable.scrollTop / rowHeightCss).toBe(4);
      expect(rightTable.scrollTop / rowHeightCss).toBe(4);
      expect(rightTable.scrollTop).toBe(leftTable.scrollTop);
    } finally {
      sudu.dpr = 1;
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
      wrapper.unmount();
    }
  });

  it('PR-DIFF-223: Navigate By marks the current view row on both panes', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [
      { line: 1, values: { cycles: 1 } },
      { line: 2, values: { cycles: 9 } },
      { line: 3, values: { cycles: 3 } },
    ];
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [
      { line: 1, values: { cycles: 2 } },
      { line: 2, values: { cycles: 4 } },
      { line: 3, values: { cycles: 8 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();

    const bootTheme = sudu.args[0]!.theme as Record<number | string, unknown>;
    expect(bootTheme[13]).toBe('#1a1a1a');
    expect(bootTheme[14]).toBe('#1a1a1a');
    expect(wrapper.find('.source-diff-current-line').exists()).toBe(false);
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();

    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('currentViewRow')).toBe(2);
    expect(panes[1]!.props('currentViewRow')).toBe(2);
    expect(wrapper.findAll('tr[data-line="2"].pr-src-metrics__row--current')).toHaveLength(2);
    for (const view of sudu.views) {
      expect(view.getCaretPos().lineNumber).toBe(2);
      // The current line is the caret band, so no range is painted here.
      expect(view.highlightRanges).toHaveBeenLastCalledWith(null);
      const theme = view.setTheme.mock.calls.at(-1)?.[0] as Record<number | string, unknown>;
      expect(theme[13]).toBe('#2a2a2a');
      expect(theme[14]).toBe('#2a2a2a');
    }

    await wrapper.setProps({ searchQuery: 'a' });
    (wrapper.vm as unknown as { findSearch: (dir: 1 | -1) => void }).findSearch(1);
    await nextTick();
    // Search scrolls but keeps the Navigate By cursor / current mark.
    expect(panes[0]!.props('currentViewRow')).toBe(2);
    expect(wrapper.findAll('tr[data-line="2"].pr-src-metrics__row--current')).toHaveLength(2);

    // A metrics click marks both panes but scrolls neither code plane.
    sudu.views[0]!.setVScrollPos.mockClear();
    sudu.views[1]!.setVScrollPos.mockClear();
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(3);
    expect(panes[1]!.props('currentViewRow')).toBe(3);
    expect(wrapper.findAll('tr[data-line="3"].pr-src-metrics__row--current')).toHaveLength(2);
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(3);
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(3);
    expect(sudu.views[0]!.setVScrollPos).not.toHaveBeenCalled();
    expect(sudu.views[1]!.setVScrollPos).not.toHaveBeenCalled();

    // Canvas click marks the post-mousedown caret row and scrolls it to the top.
    const leftScroll = panes[0]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    const rightScroll = panes[1]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    // A three-row viewport, so a row already at the top needs no reveal.
    Object.defineProperty(leftScroll, 'clientHeight', { value: 3 * 18, configurable: true });
    Object.defineProperty(rightScroll, 'clientHeight', { value: 3 * 18, configurable: true });
    leftScroll.scrollTop = 54;
    sudu.views[0]!.setCaretPos({ lineNumber: 1, column: 1 });
    await panes[0]!.get('.pr-src-diff-pane__editor').trigger('mousedown', { button: 0 });
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    expect(panes[1]!.props('currentViewRow')).toBe(1);
    expect(leftScroll.scrollTop).toBe(0);
    expect(rightScroll.scrollTop).toBe(0);
    wrapper.unmount();
  });

  it('PR-DIFF-225: a metrics row click marks the caret without scrolling or moving focus', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc\nd', columns);
    left.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc\nd', columns);
    right.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const leftScroll = panes[0]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    const rightScroll = panes[1]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    leftScroll.scrollTop = 36;
    rightScroll.scrollTop = 36;

    // The right pane is not focused: its metrics row must not take the focus.
    const row = panes[1]!.get('tr[data-line="4"]');
    await row.trigger('pointerdown');
    await row.trigger('click');
    await nextTick();

    expect(panes[0]!.props('focused')).toBe(true);
    expect(panes[1]!.props('focused')).toBe(false);
    expect(panes[0]!.props('currentViewRow')).toBe(4);
    expect(panes[1]!.props('currentViewRow')).toBe(4);
    expect(wrapper.findAll('tr[data-line="4"].pr-src-metrics__row--current')).toHaveLength(2);
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(4);
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(4);
    expect(leftScroll.scrollTop).toBe(36);
    expect(rightScroll.scrollTop).toBe(36);
    wrapper.unmount();
  });

  it('PR-DIFF-225: a metrics click writes the caret a canvas click left on another row', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const leftView = sudu.views[0]!;
    const rightView = sudu.views[1]!;
    const host = panes[0]!.get('.pr-src-diff-pane__editor');

    // Canvas click on row 2: the capture reads the old caret, Sudu moves it,
    // then the pane emits the caret origin.
    await host.trigger('pointerdown', { button: 0 });
    leftView.setCaretPos({ lineNumber: 2, column: 1 });
    await host.trigger('mousedown', { button: 0 });
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(2);
    expect(panes[1]!.props('currentViewRow')).toBe(2);
    expect(leftView.getCaretPos().lineNumber).toBe(2);
    // The unchanged row reaches both panes, so the sibling caret lands too.
    expect(rightView.getCaretPos().lineNumber).toBe(2);

    // The same row clicked in the right metrics table still writes the right caret.
    await panes[1]!.get('tr[data-line="2"]').trigger('click');
    await nextTick();
    expect(panes[1]!.props('currentViewRow')).toBe(2);
    expect(rightView.getCaretPos().lineNumber).toBe(2);
    expect(leftView.getCaretPos().lineNumber).toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a rows change keeps the mark on the same side line', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'cycles', label: 'Cycles', kind: 'number' },
      { id: 'time', label: 'Time', kind: 'number' },
    ];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line, time: line } }));
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 2, time: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(wrapper.findAll('tr[data-line="3"].pr-src-metrics__row--current')).toHaveLength(2);

    // The worker model lands with a baseline line inserted above row 3: that row
    // moves down one index, so the mark must follow the line and not the index.
    const grown = file('cur', 'a\ny\nb\nc', columns);
    grown.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line, time: line } }));
    // The library aligns on content, so the inserted baseline line gets its own
    // filler row above row 3 instead of pairing every line by index.
    sudu.ranges.length = 0;
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 0, $lenL: 0, $fromR: 1, $lenR: 1, $type: 2 },
      { $fromL: 1, $lenL: 2, $fromR: 2, $lenR: 2, $type: 0 },
    );
    await wrapper.setProps({ baseline: correlation([grown]) });
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(4);
    // The mark follows the source line's shifted view row, not its old index.
    expect(
      wrapper.findAll('tr.pr-src-metrics__row--current').map((row) => row.attributes('data-line')),
    ).toEqual(['4', '4']);
    // The caret follows the same view row to each side's own document line.
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(3);
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(4);

    // A line that leaves the row set clears the mark instead of pointing at a stranger.
    sudu.ranges.length = 0;
    await wrapper.setProps({
      current: correlation([file('cur', 'a\nb', columns)]),
      baseline: correlation([file('cur', 'a\nb', columns)]),
    });
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    // The line came back, but the dropped mark must not come back with it.
    await wrapper.setProps({
      current: correlation([file('cur', 'a\nb\nc', columns)]),
      baseline: correlation([file('cur', 'a\nb\nc', columns)]),
    });
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();

    await panes[0]!.get('tr[data-line="2"]').trigger('click');
    await nextTick();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(2);

    // A pane's own Navigate By pick keeps the mark row.
    panes[0]!.vm.$emit('update:navigateBy', 'time');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(2);
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(2);

    // A rows change after Navigate By keeps the mark on the same side line.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 0, $lenL: 0, $fromR: 1, $lenR: 1, $type: 2 },
      { $fromL: 1, $lenL: 2, $fromR: 2, $lenR: 2, $type: 0 },
    );
    await wrapper.setProps({ baseline: correlation([file('cur', 'a\nb\nc\nd', columns)]) });
    await flushPromises();
    await nextTick();
    // Line 2 sits below the pushed filler row, so the mark follows it to view row 3.
    expect(panes[0]!.props('currentViewRow')).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a right-pane mark remaps by the right line', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 3 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    await panes[1]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[1]!.props('currentViewRow')).toBe(3);

    // A baseline line lands above, so left line 3 and right line 3 split rows.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 0, $lenL: 0, $fromR: 1, $lenR: 1, $type: 2 },
      { $fromL: 1, $lenL: 2, $fromR: 2, $lenR: 2, $type: 0 },
    );
    await wrapper.setProps({ baseline: correlation([file('cur', 'a\ny\nb\nc', columns)]) });
    await flushPromises();
    await nextTick();
    const markedIndex = (panes[1]!.props('currentViewRow') as number) - 1;
    expect(panes[1]!.props('rows')[markedIndex].rightLine).toBe(3);
    expect(panes[1]!.props('currentViewRow')).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a right-only marked row keeps its right line', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb', columns);
    left.lines = [1, 2].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nx\nb', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 4 } }));
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 0, $lenL: 0, $fromR: 1, $lenR: 1, $type: 2 },
      { $fromL: 1, $lenL: 1, $fromR: 2, $lenR: 1, $type: 0 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    await panes[1]!.get('tr[data-line="2"]').trigger('click');
    await nextTick();
    expect(panes[1]!.props('rows')[1].rightLine).toBe(2);
    expect(panes[1]!.props('rows')[1].leftLine).toBeNull();

    // Same right line 2, now paired with a left line: the mark must survive.
    await wrapper.setProps({
      current: correlation([file('cur', 'a\nb', columns)]),
      baseline: correlation([file('cur', 'a\nb', columns)]),
    });
    await flushPromises();
    await nextTick();
    expect(panes[1]!.props('currentViewRow')).toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-223: a file switch drops the mark', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const first = file('one', 'a\nb\nc', columns);
    first.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const second = file('two', 'a\nb\nc', columns);
    second.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 5 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([first, second]),
        baseline: correlation([file('one', 'a\nb\nc', columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(3);

    // Same text and line count, so only the file identity tells the mark to drop.
    panes[0]!.vm.$emit('select-file', 'two');
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    wrapper.unmount();
  });

  it('PR-DIFF-223b: a file switch sends Next to the new file data, not the old row', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const first = file('one', 'a\nb\nc', columns);
    first.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const second = file('two', 'a\nb\nc', columns);
    second.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 5 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([first, second]),
        baseline: correlation([file('one', 'a\nb\nc', columns)]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    await vi.waitFor(() => expect(panes[0]!.props('rowsFromModel')).toBe(true));
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(3);

    // Same text and line count: no display-rows rebuild clears the old cursor.
    panes[0]!.vm.$emit('select-file', 'two');
    await nextTick();
    const leftScroll = vi.spyOn(
      panes[0]!.vm.$.exposed as { scrollToRow: (index: number) => void },
      'scrollToRow',
    );
    (wrapper.vm as unknown as { findNext: () => void }).findNext();
    await nextTick();
    expect(leftScroll).toHaveBeenLastCalledWith(0);
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    wrapper.unmount();
  });

  it('PR-DIFF-233: a SideDiff caret move marks the current row in both panes', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc\nd\ne\nf', columns);
    left.lines = [1, 2, 3, 4, 5, 6].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc\nd\ne\nf', columns);
    right.lines = [1, 2, 3, 4, 5, 6].map((line) => ({ line, values: { cycles: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
        searchQuery: 'c',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    for (const pane of panes) {
      const table = pane.get('[data-testid="source-metrics-scroll"]').element as HTMLElement;
      // Every row is visible, so a caret step moves the mark without scrolling.
      Object.defineProperty(table, 'clientHeight', { value: 6 * 18, configurable: true });
    }
    const leftScroll = vi.spyOn(
      panes[0]!.vm.$.exposed as { scrollToRow: (index: number) => void },
      'scrollToRow',
    );
    // The pane subscribes to SideDiff's caret listener at boot; deleting that
    // subscription leaves the moved row unmarked.
    expect(sudu.views[0]!.setCaretListener).toHaveBeenCalledWith(expect.any(Function));
    // A real keyboard move reaches the fake canvas as a non-bubbling keydown. The
    // fake commits it through the registered listener on the next microtask.
    const host = document.getElementById(String(sudu.args[0]!.containerId))!;
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    await Promise.resolve();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await flushPromises();
    await nextTick();

    expect(sudu.views[0]!.caretLine).toBe(3);
    expect(panes[0]!.props('currentViewRow')).toBe(3);
    expect(panes[1]!.props('currentViewRow')).toBe(3);
    expect(wrapper.findAll('tr[data-line="3"].pr-src-metrics__row--current')).toHaveLength(2);
    // The pane maps the settled caret to view row 3 and emits it; the parent re-marks both panes.
    expect(panes[0]!.emitted('select-view-row')?.at(-1)).toEqual([3, 'caret']);
    // The unchanged row reaches the sibling, so its caret lands on the same row.
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(3);
    // Row 3 holds the search match already in view: the mark needs no reveal.
    expect(leftScroll).not.toHaveBeenCalled();

    // The metrics click path still marks the same row in both panes.
    await panes[1]!.get('tr[data-line="5"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(5);
    expect(panes[1]!.props('currentViewRow')).toBe(5);
    wrapper.unmount();
  });

  it('PR-DIFF-248: Navigate By and vertical caret keys keep a short pane target visible', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', Array.from({ length: 10 }, (_, i) => `l${i + 1}`).join('\n'), columns);
    left.lines = [{ line: 6, values: { cycles: 9 } }];
    const right = file('cur', left.text, columns);
    right.lines = [{ line: 6, values: { cycles: 3 } }];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    try {
      await settleGeometry();
      const leftTable = wrapper
        .get('[data-testid="source-diff-pane-left"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      const rightTable = wrapper
        .get('[data-testid="source-diff-pane-right"] [data-testid="source-metrics-scroll"]')
        .element as HTMLElement;
      Object.defineProperty(leftTable, 'clientHeight', { configurable: true, value: 27 });
      Object.defineProperty(rightTable, 'clientHeight', { configurable: true, value: 27 });

      (wrapper.vm as unknown as { findNext: () => void }).findNext();
      await nextTick();
      // Row 6 is below the 1.5-row viewport: clamp at its top (90 CSS px), not 99.
      expect(leftTable.scrollTop).toBe(90);
      expect(rightTable.scrollTop).toBe(90);

      const host = document.getElementById(String(sudu.args[0]!.containerId))!;
      for (let i = 0; i < 4; i += 1) {
        host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
      }
      await Promise.resolve();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await flushPromises();
      await nextTick();
      // The caret key path follows the edge rule: row 10 ends at 180, so the 27px viewport starts at 153.
      expect(leftTable.scrollTop).toBe(153);
      expect(rightTable.scrollTop).toBe(153);
    } finally {
      wrapper.unmount();
    }
  });

  it('PR-DIFF-237: a left-pane caret move on a changed row leaves the right-pane range intact', async () => {
    // Row 2 is a changed hunk, so a left caret move leaves the right row unmarked.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 1, $fromR: 1, $lenR: 1, $type: 3 },
      { $fromL: 2, $lenL: 8, $fromR: 2, $lenR: 8, $type: 0 },
    );
    const wrapper = await mountView();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const leftView = sudu.views[0]!;
    const rightView = sudu.views[1]!;
    rightView.selection = {
      $startPos: { $line1: 3, $charPos: 1 },
      $endPos: { $line1: 4, $charPos: 2 },
      $active: true,
    };
    rightView.setCaretPos.mockClear();
    // A caret move in the left canvas emits a caret-origin row mark.
    leftView.setCaretPos({ lineNumber: 2, column: 1 });
    await nextTick();
    expect(panes[1]!.props('currentViewRow')).toBeNull();
    expect(rightView.setCaretPos).not.toHaveBeenCalled();
    expect(rightView.selection.$active).toBe(true);
    expect(rightView.selection.$startPos).not.toEqual(rightView.selection.$endPos);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a changed row stays marked on the pane that owns the caret', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nB\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 2 } }));
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 1, $fromR: 1, $lenR: 1, $type: 3 },
      { $fromL: 2, $lenL: 1, $fromR: 2, $lenR: 1, $type: 0 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('rows')[1]!.kind).toBe('changed');
    const leftView = sudu.views[0]!;
    const rightView = sudu.views[1]!;
    leftView.setCaretPos({ lineNumber: 2, column: 1 });
    await nextTick();

    expect(panes[0]!.props('currentViewRow')).toBe(2);
    expect(panes[1]!.props('currentViewRow')).toBeNull();
    expect(panes[0]!.findAll('tr[data-line="2"].pr-src-metrics__row--current')).toHaveLength(1);
    expect(panes[1]!.findAll('tr[data-line="2"].pr-src-metrics__row--current')).toHaveLength(0);
    expect(rightView.getCaretPos().lineNumber).toBe(1);
    wrapper.unmount();
  });

  it('PR-DIFF-237: a table-origin row writes the caret in each pane that owns a source line there', async () => {
    // Three view rows: row 3 has no right source line, so it is a right filler.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 2, $fromR: 0, $lenR: 2, $type: 0 },
      { $fromL: 2, $lenL: 1, $fromR: 2, $lenR: 0, $type: 1 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb\nc')]),
        baseline: correlation([file('cur', 'a\nb')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const leftView = sudu.views[0]!;
    const rightView = sudu.views[1]!;
    expect(panes[0]!.props('rows')).toHaveLength(3);
    expect(panes[1]!.props('rows')[2]!.rightLine).toBeNull();

    // A plain press and release in the left canvas without a move is not a drag.
    const host = panes[0]!.get('.pr-src-diff-pane__editor');
    await host.trigger('pointerdown', { button: 0 });
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();

    // Row 2 exists in both panes: the table-origin mark writes each own line.
    leftView.setCaretPos.mockClear();
    rightView.setCaretPos.mockClear();
    await panes[0]!.get('tr[data-line="2"]').trigger('click');
    await nextTick();
    expect(leftView.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });
    expect(rightView.setCaretPos).toHaveBeenCalledWith({ lineNumber: 2, column: 1 });

    // Row 3 is a right filler: only the pane that owns a source line writes.
    leftView.setCaretPos.mockClear();
    rightView.setCaretPos.mockClear();
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(leftView.setCaretPos).toHaveBeenCalledWith({ lineNumber: 3, column: 1 });
    expect(rightView.setCaretPos).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a navigation jump focuses the active pane canvas at the new row', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [
      { line: 1, values: { cycles: 1 } },
      { line: 2, values: { cycles: 9 } },
      { line: 3, values: { cycles: 3 } },
    ];
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [
      { line: 1, values: { cycles: 2 } },
      { line: 2, values: { cycles: 4 } },
      { line: 3, values: { cycles: 8 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    for (const view of sudu.views) view.focus.mockClear();

    expect(sudu.views).toHaveLength(2);

    // The left pane is active: its canvas takes focus, the sibling does not.
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();
    expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[1]!.focus).not.toHaveBeenCalled();
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(2);

    // After a pointerdown marks the right pane active, the next jump focuses it.
    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();
    expect(sudu.views[1]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-230: a navigation jump before boot focuses the canvas after boot', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [
      { line: 1, values: { cycles: 1 } },
      { line: 2, values: { cycles: 9 } },
      { line: 3, values: { cycles: 3 } },
    ];
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [
      { line: 1, values: { cycles: 2 } },
      { line: 2, values: { cycles: 4 } },
      { line: 3, values: { cycles: 8 } },
    ];
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    releasePool();
    sudu.holdPool = null;
    await settleGeometry();

    expect(sudu.views[0]!.focus).toHaveBeenCalled();
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(2);
    button.remove();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a pre-boot focus intent is dropped after focus moves outside', async () => {
    let releasePool!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      releasePool = resolve;
    });
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb\nc')]),
        baseline: correlation([file('cur', 'a\nb\nc')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();
    releasePool();
    sudu.holdPool = null;
    await settleGeometry();

    expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    button.remove();
    outside.remove();
    wrapper.unmount();
  });

  it('PR-DIFF-230: a jump after Tab into the right canvas keeps focus in the right pane', async () => {
    const wrapper = await mountJumpView();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const rightCanvas = document.createElement('canvas');
    rightCanvas.tabIndex = 0;
    panes[1]!.get('.pr-src-diff-pane__editor').element.append(rightCanvas);
    // The real canvas takes focus on view.focus(); the mock stands in for it.
    sudu.views[1]!.focus.mockImplementation(() => rightCanvas.focus());

    // Tab into the right canvas: focusin bubbles to the pane host.
    rightCanvas.focus();
    await nextTick();
    expect(document.activeElement).toBe(rightCanvas);
    expect(panes[1]!.props('focused')).toBe(true);
    expect(panes[0]!.props('focused')).toBe(false);

    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();
    expect(sudu.views[1]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rightCanvas);
    wrapper.unmount();
  });

  it('PR-DIFF-230: navHighest moves focus from a focused button to the active canvas', async () => {
    const wrapper = await mountJumpView();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const leftCanvas = document.createElement('canvas');
    leftCanvas.tabIndex = 0;
    panes[0]!.get('.pr-src-diff-pane__editor').element.append(leftCanvas);
    sudu.views[0]!.focus.mockImplementation(() => leftCanvas.focus());

    // The toolbar wiring is outside this view; call the exposed method directly.
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();

    expect(document.activeElement).toBe(leftCanvas);
    expect(button).not.toBe(document.activeElement);
    button.remove();
    wrapper.unmount();
  });

  it.each(['findNext', 'findPrev', 'navHighest', 'navLowest', 'sortAsc', 'sortDesc'])(
    'PR-DIFF-230: %s focuses the active canvas at the row it jumps to',
    async (method) => {
      const wrapper = await mountJumpView();
      const panes = wrapper.findAllComponents(SourceDiffPane);
      const before = sudu.views[0]!.getCaretPos().lineNumber;
      (wrapper.vm as unknown as Record<string, () => void>)[method]!();
      await nextTick();

      expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
      expect(sudu.views[1]!.focus).not.toHaveBeenCalled();
      const row = panes[0]!.props('currentViewRow') as number;
      expect(row).not.toBeNull();
      expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(row);
      // A jump that lands on the caret row writes no caret; focus still came first.
      const writes = sudu.views[0]!.setCaretPos.mock.invocationCallOrder;
      if (writes.length > 0) {
        expect(before).not.toBe(row);
        expect(sudu.views[0]!.focus.mock.invocationCallOrder[0]).toBeLessThan(writes[0]!);
      } else {
        expect(before).toBe(row);
      }
      wrapper.unmount();
    },
  );

  it('PR-DIFF-230: a metrics row click never focuses a canvas', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    sudu.views[0]!.focus.mockClear();
    sudu.views[1]!.focus.mockClear();
    const panes = wrapper.findAllComponents(SourceDiffPane);

    const row = panes[1]!.get('tr[data-line="3"]');
    await row.trigger('pointerdown');
    await row.trigger('click');
    await nextTick();

    expect(panes[0]!.props('focused')).toBe(true);
    expect(panes[1]!.props('focused')).toBe(false);
    expect(sudu.views[0]!.focus).not.toHaveBeenCalled();
    expect(sudu.views[1]!.focus).not.toHaveBeenCalled();
    expect(sudu.views[0]!.getCaretPos().lineNumber).toBe(3);
    expect(sudu.views[1]!.getCaretPos().lineNumber).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-227b: a row click before the model lands marks nothing, then marks after it lands', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc', columns);
    left.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc', columns);
    right.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line * 2 } }));
    let release!: () => void;
    sudu.holdPool = new Promise<void>((resolve) => {
      release = resolve;
    });
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('rowsFromModel')).toBe(false);

    // The LCS fallback can pair a blank side by index, so a click waits for ranges.
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();

    sudu.holdPool = null;
    release();
    await vi.waitFor(() => expect(panes[0]!.props('rowsFromModel')).toBe(true));
    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(3);
    wrapper.unmount();
  });

  it('PR-DIFF-240: a blanked placeholder search finds no banner row', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    // A blanked placeholder keeps the raw banner in the baseline-empty grid, but
    // search reads no text: a banner query marks no row and reveals nothing.
    const blanked = file('cur', missingSourceEmbedText('/home/build/gather_2d.asc', 3));
    blanked.metricsColumns = columns;
    blanked.lines = [1, 2, 3].map((line) => ({ line, values: { cycles: line } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([blanked]),
        locale: 'en-US',
        searchQuery: 'gather_2d',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    // The blanked side's grid carries no searchable text.
    expect((panes[0]!.props('rows') as DiffRow[])[0]!.leftText).toBe('');
    const scroll = vi.spyOn(
      panes[0]!.vm.$.exposed as { scrollToRow: (index: number) => void },
      'scrollToRow',
    );
    (wrapper.vm as unknown as { findSearch: (dir: 1 | -1) => void }).findSearch(1);
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    expect(panes[0]!.emitted('select-view-row')).toBeUndefined();
    expect(wrapper.findAll('.pr-src-metrics__row--current')).toHaveLength(0);
    expect(scroll).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-DIFF-227: a missing-source placeholder keeps its lines and follows the canvas ranges', async () => {
    // The real library split for a blank 310-line side against this text: insert
    // lines 1-5, match the empty line 6, then edit the remaining 309 vs 304.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 0, $fromR: 0, $lenR: 5, $type: 2 },
      { $fromL: 0, $lenL: 1, $fromR: 5, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 309, $fromR: 6, $lenR: 304, $type: 3 },
    );
    const real = Array.from({ length: 310 }, (_, i) => (i === 5 ? '' : `line ${i + 1}`));
    const placeholder = file('cur', missingSourceEmbedText('/home/build/gather_2d.asc', 310));
    placeholder.metricsColumns = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    placeholder.lines = real.map((_, i) => ({ line: i + 1, values: { cycles: i } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([placeholder]),
        baseline: correlation([file('cur', real.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as DiffRow[];
    // Grid mapping comes from the canvas ranges, not index pairing: the five
    // inserted real lines carry no left line, and blank line 1 pairs right line 6.
    expect(rows).toHaveLength(5 + 1 + 309);
    expect(rows.slice(0, 5).map((row) => row.kind)).toEqual(Array(5).fill('onlyRight'));
    expect(rows[5]).toMatchObject({ kind: 'same', leftLine: 1, rightLine: 6, leftText: '' });
    expect(rows[6]).toMatchObject({ kind: 'changed', leftLine: 2, rightLine: 7 });
    expect(rows.at(-1)).toMatchObject({ kind: 'changed', leftLine: 310, rightLine: null });
    // Every placeholder line keeps a row, so the metrics grid loses none.
    expect(rows.flatMap((row) => row.leftLine ?? [])).toEqual(Array.from({ length: 310 }, (_, i) => i + 1));
    expect(wrapper.findAll('tr.pr-src-metrics__row--modified').length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('PR-DIFF-239: a blanked grid takes kind and row mapping from the canvas ranges, not the index', async () => {
    // Real library output for blank left lines against right text whose line 6 is
    // empty: insert 5, equal 1, edit 9 vs 4. Index pairing would call row 1
    // changed with leftLine 1, while the canvas paints a right-only insert.
    sudu.ranges.push(
      { $fromL: 0, $lenL: 0, $fromR: 0, $lenR: 5, $type: 2 },
      { $fromL: 0, $lenL: 1, $fromR: 5, $lenR: 1, $type: 0 },
      { $fromL: 1, $lenL: 9, $fromR: 6, $lenR: 4, $type: 3 },
    );
    const real = Array.from({ length: 10 }, (_, i) => (i === 5 ? '' : `line ${i + 1}`));
    const placeholder = file('cur', missingSourceEmbedText('/home/build/gather_2d.asc', 10));
    placeholder.metricsColumns = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    placeholder.lines = real.map((_, i) => ({ line: i + 1, values: { cycles: i } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([placeholder]),
        baseline: correlation([file('cur', real.join('\n'))]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await flushPromises();
    await nextTick();
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as DiffRow[];
    expect(rows).toHaveLength(5 + 1 + 9);
    expect(rows.slice(0, 5)).toEqual(
      Array.from({ length: 5 }, (_, i) => ({
        kind: 'onlyRight',
        leftLine: null,
        rightLine: i + 1,
        leftText: '',
        rightText: `line ${i + 1}`,
      })),
    );
    expect(rows[5]).toMatchObject({ kind: 'same', leftLine: 1, rightLine: 6, leftText: '', rightText: '' });
    expect(rows[6]).toMatchObject({ kind: 'changed', leftLine: 2, rightLine: 7 });
    expect(rows[10]).toMatchObject({ kind: 'changed', leftLine: 6, rightLine: null, leftText: '' });
    expect(rows[14]).toMatchObject({ kind: 'changed', leftLine: 10, rightLine: null });
    wrapper.unmount();
  });

  it('PR-DIFF-234: a missing-source embed keeps rowsFromModel true on both panes', async () => {
    const real = await mountView();
    expect(real.findAllComponents(SourceDiffPane)[0]!.props('rowsFromModel')).toBe(true);
    real.unmount();

    const placeholder = file('cur', missingSourceEmbedText('/home/build/gather_2d.asc', 3));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([placeholder]),
        baseline: correlation([file('cur', 'line 1\nline 2\nline 3')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect(panes[0]!.props('rowsFromModel')).toBe(true);
    expect(panes[1]!.props('rowsFromModel')).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-234: a right filler canvas click keeps the current row and side', async () => {
    sudu.ranges.push(
      { $fromL: 0, $lenL: 2, $fromR: 0, $lenR: 2, $type: 0 },
      { $fromL: 2, $lenL: 1, $fromR: 2, $lenR: 0, $type: 1 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb\nc')]),
        baseline: correlation([file('cur', 'a\nb')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect((panes[1]!.props('rows') as DiffRow[])[2]).toMatchObject({ leftLine: 3, rightLine: null });
    const host = panes[1]!.get('.pr-src-diff-pane__editor');
    const rightView = sudu.views[1]!;
    const clickRightRow3 = async () => {
      rightView.setCaretPos({ lineNumber: 1, column: 1 });
      await host.trigger('pointerdown', { button: 0 });
      const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
      Object.defineProperty(event, 'offsetY', { value: 2 * 18 + 1 });
      host.element.dispatchEvent(event);
      await nextTick();
    };

    await clickRightRow3();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    expect(panes[1]!.props('currentViewRow')).toBeNull();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    await panes[0]!.get('tr[data-line="1"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    expect(panes[1]!.props('currentViewRow')).toBe(1);

    await clickRightRow3();
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    expect(panes[1]!.props('currentViewRow')).toBe(1);
    expect(
      wrapper.findAll('tr.pr-src-metrics__row--current').map((row) => row.attributes('data-line')),
    ).toEqual(['1', '1']);
    wrapper.unmount();
  });

  it('PR-DIFF-234: a left filler canvas click keeps the current row and side', async () => {
    sudu.ranges.push(
      { $fromL: 0, $lenL: 2, $fromR: 0, $lenR: 2, $type: 0 },
      { $fromL: 2, $lenL: 0, $fromR: 2, $lenR: 1, $type: 2 },
    );
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([file('cur', 'a\nb')]),
        baseline: correlation([file('cur', 'a\nb\nc')]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    expect((panes[0]!.props('rows') as DiffRow[])[2]).toMatchObject({ leftLine: null, rightLine: 3 });
    const host = panes[0]!.get('.pr-src-diff-pane__editor');
    const leftView = sudu.views[0]!;
    const clickLeftRow3 = async () => {
      leftView.setCaretPos({ lineNumber: 1, column: 1 });
      await host.trigger('pointerdown', { button: 0 });
      const event = new MouseEvent('mousedown', { button: 0, bubbles: true });
      Object.defineProperty(event, 'offsetY', { value: 2 * 18 + 1 });
      host.element.dispatchEvent(event);
      await nextTick();
    };

    await clickLeftRow3();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    expect(panes[1]!.props('currentViewRow')).toBeNull();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    await panes[1]!.get('tr[data-line="1"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    expect(panes[1]!.props('currentViewRow')).toBe(1);

    await clickLeftRow3();
    expect(panes[0]!.props('currentViewRow')).toBe(1);
    expect(panes[1]!.props('currentViewRow')).toBe(1);
    expect(
      wrapper.findAll('tr.pr-src-metrics__row--current').map((row) => row.attributes('data-line')),
    ).toEqual(['1', '1']);
    wrapper.unmount();
  });

  it('PR-DIFF-219: a pane switch resumes Next from the marked row', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'cycles', label: 'Cycles', kind: 'number' },
      { id: 'time', label: 'Time', kind: 'number' },
    ];
    const left = file('cur', 'a\nb\nc\nd', columns);
    left.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line, time: line } }));
    const right = file('cur', 'a\nb\nc\nd', columns);
    right.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line * 2, time: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const rightScroll = vi.spyOn(panes[1]!.vm.$.exposed as { scrollToRow: (index: number) => void }, 'scrollToRow');
    const vm = wrapper.vm as unknown as { findNext: () => void };

    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    rightScroll.mockClear();

    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    vm.findNext();
    // Row 3 is marked (index 2), so Next steps past it instead of starting at the top.
    expect(rightScroll).toHaveBeenLastCalledWith(3);

    rightScroll.mockClear();
    panes[1]!.vm.$emit('update:navigateBy', 'time');
    await nextTick();
    // A pane's own Navigate By pick keeps the marked row.
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(2);
    wrapper.unmount();
  });

  it('PR-DIFF-219: a pane Navigate By snap keeps the marked row', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'cycles', label: 'Cycles', kind: 'number' },
      { id: 'time', label: 'Time', kind: 'number' },
    ];
    const left = file('cur', 'a\nb\nc\nd', columns);
    left.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line, time: line } }));
    // The right pane has no Cycles column, so focusing it snaps the shared column to Time.
    const right = file('cur', 'a\nb\nc\nd', [{ id: 'time', label: 'Time', kind: 'number' }]);
    right.lines = [1, 2, 3, 4].map((line) => ({ line, values: { time: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const state = (wrapper.vm as unknown as { $: { setupState: { navCursor: number; markCursor: number } } }).$;
    const vm = wrapper.vm as unknown as { findNext: () => void; findPrev: () => void };

    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(state.setupState.markCursor).toBe(2);

    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    // The snap clears the mark refs only when keepMarkOnColumnChange is false.
    expect(state.setupState.markCursor).toBe(2);
    expect(state.setupState.navCursor).toBe(2);

    const rightScroll = vi.spyOn(panes[1]!.vm.$.exposed as { scrollToRow: (index: number) => void }, 'scrollToRow');
    vm.findNext();
    expect(rightScroll).toHaveBeenLastCalledWith(3);
    // Prev walks back to the marked row.
    vm.findPrev();
    expect(rightScroll).toHaveBeenLastCalledWith(2);
    expect(state.setupState.markCursor).toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-219: a row rebuild keeps Next resuming from the mark', async () => {
    const columns: SourceMetricsColumn[] = [{ id: 'cycles', label: 'Cycles', kind: 'number' }];
    const left = file('cur', 'a\nb\nc\nd', columns);
    left.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line } }));
    const right = file('cur', 'a\nb\nc\nd', columns);
    right.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const rightScroll = vi.spyOn(panes[1]!.vm.$.exposed as { scrollToRow: (index: number) => void }, 'scrollToRow');
    const vm = wrapper.vm as unknown as { findNext: () => void };
    const state = (
      wrapper.vm as unknown as { $: { setupState: { navCursor: number; markCursor: number } } }
    ).$.setupState;

    expect(state.markCursor).toBe(-1);
    expect(state.navCursor).toBe(-1);
    // A rebuild without a mark leaves the cursor unset.
    await wrapper.setProps({ baseline: correlation([file('cur', 'a\nb\nc\nd\ne', columns)]) });
    await settleGeometry();
    expect(state.navCursor).toBe(-1);

    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(state.markCursor).toBe(2);
    // The rebuild must keep navCursor on the mark instead of resetting it to the top.
    await wrapper.setProps({ baseline: correlation([file('cur', 'a\nb\nc\nd\ne\nf', columns)]) });
    await settleGeometry();
    expect(state.navCursor).toBe(state.markCursor);

    rightScroll.mockClear();
    vm.findNext();
    expect(rightScroll).toHaveBeenLastCalledWith(3);
    wrapper.unmount();
  });

  it('PR-DIFF-219: a repeated pane Navigate By emit leaves the next column change clearing the mark', async () => {
    const columns: SourceMetricsColumn[] = [
      { id: 'cycles', label: 'Cycles', kind: 'number' },
      { id: 'time', label: 'Time', kind: 'number' },
    ];
    const left = file('cur', 'a\nb\nc\nd', columns);
    left.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line, time: line } }));
    const right = file('cur', 'a\nb\nc\nd', columns);
    right.lines = [1, 2, 3, 4].map((line) => ({ line, values: { cycles: line * 2, time: line * 2 } }));
    const wrapper = mount(SourceDiffView, {
      props: {
        current: correlation([left]),
        baseline: correlation([right]),
        locale: 'en-US',
      },
      attachTo: document.body,
    });
    await settleGeometry();
    const panes = wrapper.findAllComponents(SourceDiffPane);
    const state = (wrapper.vm as unknown as { $: { setupState: { navigateBy: string; markCursor: number } } }).$
      .setupState;

    await panes[0]!.get('tr[data-line="3"]').trigger('click');
    await nextTick();
    expect(state.markCursor).toBe(2);
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(2);

    // A pane re-emits the column already in use; it must not arm the keep-mark latch.
    panes[0]!.vm.$emit('update:navigateBy', 'cycles');
    await nextTick();

    // The view mounts no pill, so a genuine column change reaches the shared ref directly.
    state.navigateBy = 'time';
    await nextTick();
    expect(state.markCursor).toBe(-1);
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    wrapper.unmount();
  });
});
