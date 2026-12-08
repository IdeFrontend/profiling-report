import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { SourceCorrelationModel, SourceFileModel, SourceMetricsColumn } from '../../domain/types';
import { t } from '../../i18n';
import { resetSuduRuntimeForTests } from '../SourceView/suduRuntime';
import SourceDiffPane from './SourceDiffPane.vue';
import SourceDiffView from './SourceDiffView.vue';

const sudu = vi.hoisted(() => ({
  pool: { getNumThreads: () => 3 },
  dpr: 1,
  holdPool: null as Promise<void> | null,
  diffModels: [] as {
    dispose: ReturnType<typeof vi.fn>;
    getLinesInfo: () => Promise<unknown>;
    $javaModel0: { $diffModel0: { $ranges: { data: unknown[] } } };
  }[],
  ranges: [] as { $fromL: number; $lenL: number; $fromR: number; $lenR: number }[],
  sides: [] as boolean[],
  views: [] as {
    setModel: ReturnType<typeof vi.fn>;
    setVScrollPos: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => {
    if (sudu.holdPool) await sudu.holdPool;
    return sudu.pool;
  }),
  newDiffModel: vi.fn(() => {
    const model = {
      dispose: vi.fn(),
      getLinesInfo: () => Promise.resolve({}),
      $javaModel0: { $diffModel0: { $ranges: { data: sudu.ranges } } },
    };
    sudu.diffModels.push(model);
    return model;
  }),
  newSideDiff: vi.fn((_args: unknown, left: boolean) => {
    sudu.sides.push(left);
    const view = {
      setModel: vi.fn(),
      setVScrollVisible: vi.fn(),
      setVScrollListener: vi.fn(),
      setVScrollPos: vi.fn(),
      highlightRanges: vi.fn(),
      dispose: vi.fn(),
    };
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

describe('SourceDiffView', () => {
  beforeEach(() => {
    sudu.diffModels.length = 0;
    sudu.ranges.length = 0;
    sudu.sides.length = 0;
    sudu.views.length = 0;
    sudu.dpr = 1;
    sudu.holdPool = null;
  });

  it('rows follow the library ranges once the worker diff lands', async () => {
    sudu.ranges.push(
      { $fromL: 0, $lenL: 1, $fromR: 0, $lenR: 1 },
      { $fromL: 1, $lenL: 2, $fromR: 1, $lenR: 1 },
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
      await flushPromises();
      await nextTick();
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
});
