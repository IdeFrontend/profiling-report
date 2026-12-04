import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { SourceCorrelationModel, SourceFileModel, SourceMetricsColumn } from '../../domain/types';
import { t } from '../../i18n';
import { missingSourceEmbedText } from '../../adapters/sourceCorrelation/resolveSourceFile';
import SourceDiffPane from './SourceDiffPane.vue';
import SourceDiffView from './SourceDiffView.vue';
import type { DiffRow } from './diffAlign';

const sudu = vi.hoisted(() => ({
  pool: { getNumThreads: () => 3 },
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
    dispose: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    $w4: { $rootView0: { $editor3: { $model: { $caretLine0: number } } } };
  }[],
  args: [] as Record<string, unknown>[],
  /** Left/right canvas text handed to the diff model. */
  texts: [] as [string, string][],
}));

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => sudu.pool),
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
      highlightRanges: vi.fn(),
      setTheme: vi.fn(),
      dispose: vi.fn(),
      focus: vi.fn(),
      $w4: { $rootView0: { $editor3: { $model: { $caretLine0: 0 } } } },
    };
    sudu.views.push(view);
    return view;
  }),
  // Measurement-only editor: the pane never attaches or scrolls it.
  newEditor: vi.fn(() => ({
    dispose: vi.fn(),
    getDevicePixelRatio: () => 1,
    getLineHeight: () => 18,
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

async function mountView(leftText = LEFT_LINES.join('\n'), rightText = RIGHT_LINES.join('\n')) {
  const wrapper = mount(SourceDiffView, {
    props: {
      current: correlation([file('cur', leftText)]),
      baseline: correlation([file('cur', rightText)]),
      locale: 'en-US',
    },
    attachTo: document.body,
  });
  await flushPromises();
  await nextTick();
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
  await flushPromises();
  await nextTick();
  return wrapper;
}

describe('SourceDiffView', () => {
  beforeEach(() => {
    sudu.diffModels.length = 0;
    sudu.ranges.length = 0;
    sudu.sides.length = 0;
    sudu.views.length = 0;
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
    expect(wrapper.find('[data-testid="source-diff-dock-toggle"]').exists()).toBe(false);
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

    expect(wrapper.find('[data-testid="source-diff-link-left"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-diff-link-right"]').exists()).toBe(false);

    type ScrollPane = { setScrollCss: (css: number) => void };
    const rightSetScroll = vi.spyOn(panes[1]!.vm.$.exposed as unknown as ScrollPane, 'setScrollCss');
    const leftSetScroll = vi.spyOn(panes[0]!.vm.$.exposed as unknown as ScrollPane, 'setScrollCss');
    const leftListener = panes[0]!.props('scrollListener') as (css: number) => void;
    const rightListener = panes[1]!.props('scrollListener') as (css: number) => void;
    leftListener(126);
    expect(rightSetScroll).toHaveBeenLastCalledWith(126);
    rightListener(54);
    expect(leftSetScroll).toHaveBeenLastCalledWith(54);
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

  it('PR-DIFF-111: a replacement DiffInfo loses word overlays before paint', async () => {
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
    expect(wrapper.find('[data-testid="source-diff-workspace-right"]').exists()).toBe(false);
    // A missing baseline must not paint the open report as removed.
    const rows = wrapper.findAllComponents(SourceDiffPane)[0]!.props('rows') as { kind: string }[];
    expect(rows).toHaveLength(LEFT_LINES.length);
    expect(rows.every((row) => row.kind === 'same')).toBe(true);
    wrapper.unmount();
  });

  it('PR-DIFF-217: an empty baseline with a workspace hook shows a disabled right workspace button', async () => {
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
    const button = wrapper.get('[data-testid="source-diff-workspace-right"]');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('title')).toBe(t('sourceDiffWorkspaceBaselineDisabled', 'en-US'));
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
    await flushPromises();
    await nextTick();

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
      expect(view.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(1);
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
    expect(sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
    expect(sudu.views[1]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
    expect(sudu.views[0]!.setVScrollPos).not.toHaveBeenCalled();
    expect(sudu.views[1]!.setVScrollPos).not.toHaveBeenCalled();

    // Canvas click marks the post-mousedown caret row and scrolls it to the top.
    const leftScroll = panes[0]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    const rightScroll = panes[1]!.get('[data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    leftScroll.scrollTop = 54;
    sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0 = 0;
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
    await flushPromises();
    await nextTick();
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
    expect(sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(3);
    expect(sudu.views[1]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(3);
    expect(leftScroll.scrollTop).toBe(36);
    expect(rightScroll.scrollTop).toBe(36);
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
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1, $type: 0 },
      { $fromL: 0, $lenL: 0, $fromR: 1, $lenR: 1, $type: 2 },
      { $fromL: 1, $lenL: 2, $fromR: 2, $lenR: 2, $type: 0 },
    );
    await wrapper.setProps({ baseline: correlation([grown]) });
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(4);
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(2);

    // A line that leaves the row set clears the mark instead of pointing at a stranger.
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

    // Navigate By still drops the mark.
    panes[0]!.vm.$emit('update:navigateBy', 'time');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
    expect(wrapper.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    // A rows change after Navigate By must not revive the mark either.
    await wrapper.setProps({ baseline: correlation([file('cur', 'a\nb\nc\nd', columns)]) });
    await flushPromises();
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBeNull();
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

  it('PR-DIFF-233: a keyboard caret move marks the current row in both panes', async () => {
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
    const host = panes[0]!.get('.pr-src-diff-pane__editor').element as HTMLElement;
    // Only the pane's capture-phase listener sees a non-bubbling canvas key.
    const canvas = document.createElement('canvas');
    host.append(canvas);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: false }));
    // SideDiff commits the caret after the dispatch, in its own microtask.
    queueMicrotask(() => {
      sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0 = 2;
    });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await flushPromises();
    await nextTick();

    expect(panes[0]!.props('currentViewRow')).toBe(3);
    expect(panes[1]!.props('currentViewRow')).toBe(3);
    expect(wrapper.findAll('tr[data-line="3"].pr-src-metrics__row--current')).toHaveLength(2);
    // The pane maps the settled caret to view row 3 and emits it; the parent re-marks both panes.
    expect(panes[0]!.emitted('select-view-row')?.at(-1)).toEqual([3]);
    expect(sudu.views[1]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
    const accents = wrapper.findAll('.pr-src-diff-pane__current-accent');
    expect(accents).toHaveLength(2);
    for (const accent of accents) {
      expect(accent.attributes('style')).toContain('top: 36px');
    }

    // The metrics click path still marks the same row in both panes.
    await panes[1]!.get('tr[data-line="5"]').trigger('click');
    await nextTick();
    expect(panes[0]!.props('currentViewRow')).toBe(5);
    expect(panes[1]!.props('currentViewRow')).toBe(5);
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

    expect(sudu.views).toHaveLength(2);
    expect(sudu.views[0]!.focus).not.toHaveBeenCalled();

    // The left pane is active: its canvas takes focus, the sibling does not.
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();
    expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[1]!.focus).not.toHaveBeenCalled();
    expect(sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(1);

    // After a pointerdown marks the right pane active, the next jump focuses it.
    await wrapper.find('[data-testid="source-diff-pane-host-right"]').trigger('pointerdown');
    await nextTick();
    (wrapper.vm as unknown as { navHighest: () => void }).navHighest();
    await nextTick();
    expect(sudu.views[1]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
    expect(sudu.views[1]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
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
      (wrapper.vm as unknown as Record<string, () => void>)[method]!();
      await nextTick();

      expect(sudu.views[0]!.focus).toHaveBeenCalledTimes(1);
      expect(sudu.views[1]!.focus).not.toHaveBeenCalled();
      const row = panes[0]!.props('currentViewRow') as number;
      expect(row).not.toBeNull();
      expect(sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(row - 1);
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
    const panes = wrapper.findAllComponents(SourceDiffPane);

    const row = panes[1]!.get('tr[data-line="3"]');
    await row.trigger('pointerdown');
    await row.trigger('click');
    await nextTick();

    expect(panes[0]!.props('focused')).toBe(true);
    expect(panes[1]!.props('focused')).toBe(false);
    expect(sudu.views[0]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
    expect(sudu.views[1]!.$w4.$rootView0.$editor3.$model.$caretLine0).toBe(2);
    wrapper.unmount();
  });

  it('PR-DIFF-227: a missing-source placeholder keeps its line count and pairs rows by index', async () => {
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
    // Pairing by index, not LCS: the metrics grid keeps every placeholder line.
    expect(rows).toHaveLength(placeholder.lines.length);
    expect(rows[5]).toMatchObject({ leftLine: 6, rightLine: 6, leftText: '' });
    expect(rows.at(-1)!.rightLine).toBe(310);
    // Blank against real text is changed; blank against the real empty line 6 is same.
    expect(rows[0]!.kind).toBe('changed');
    expect(rows[5]!.kind).toBe('same');
    expect(wrapper.findAll('tr.pr-src-metrics__row--modified').length).toBeGreaterThan(0);
    wrapper.unmount();
  });
});
