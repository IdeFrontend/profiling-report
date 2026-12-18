import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { adaptRep, emptyReportViewModel, parseRep, ProfilingReport } from '../../src/index';
import * as adapters from '../../src/adapters';
import TimelineView from '../../src/ui/TimelineView/TimelineView.vue';
import { loadOutRepBuffer, loadOutRepBytes, loadNpuRepBuffer, loadResultNpuRepBytes, loadSampleRepBuffer, loadVectorMuladdNpuRepBytes } from '../helpers/fixtures';
import * as swimTree from '../../src/domain/swimTree';
import * as anim from '../../src/ui/TimelineView/animateViewWindow';
import type { SwimlaneModel } from '../../src/domain/types';

describe('PR-UI: ProfilingReport feature contract', () => {
  beforeEach(() => {
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Zoom-to-fit / Δt focus animate the window; tests assert final bounds instantly. */
  function stubReducedMotion() {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    }));
  }

  it('PR-UI-001: mounts with fixture source and shows timeline chrome', async () => {
    const wrapper = mount(ProfilingReport, {
      props: { source: loadOutRepBuffer() },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="profiling-report"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="swimlane"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="swimlane-canvas"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-axis"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="report-toolbar"]').exists()).toBe(true);
  });

  it('PR-UI-002: select emits detail payload', async () => {
    const parsed = parseRep(loadOutRepBytes());
    const adapted = adaptRep(parsed);
    const event = adapted.swimlaneModel!.processes[0]?.threads[0]?.events[0];
    expect(event).toBeDefined();

    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: adapted.swimlaneModel!,
        reportModel: adapted.reportModel,
      },
    });
    await flushPromises();

    await (wrapper.vm as unknown as { selectEventById: (id: string) => void }).selectEventById(
      event!.id,
    );
    await flushPromises();

    const select = wrapper.emitted('select');
    expect(select?.[0]?.[0]).toMatchObject({
      id: event!.id,
      name: event!.name,
      startTime: event!.startTime,
      duration: event!.duration,
      endTime: event!.startTime + event!.duration,
    });
  });

  it('PR-UI-003: hides optional panels when data missing (DATA-30 / interim)', async () => {
    const emptyReport = emptyReportViewModel();
    const emptySwim: SwimlaneModel = {
      processes: [],
      minTime: 0,
      maxTime: 1,
    };

    const thin = mount(ProfilingReport, {
      props: { swimlaneModel: emptySwim, reportModel: emptyReport },
    });
    await flushPromises();
    expect(thin.find('[data-testid="pipe-occupancy"]').exists()).toBe(false);
    expect(thin.find('[data-testid="overview-charts"]').exists()).toBe(false);
    expect(thin.find('[data-testid="stats-compute"]').exists()).toBe(false);

    const full = mount(ProfilingReport, {
      props: {
        swimlaneModel: emptySwim,
        reportModel: {
          ...emptyReportViewModel(),
          summary: { opName: 'add_custom', opType: 'vector', taskDurationUs: 1.8 },
          pipeOccupancy: [{ id: 'vector', label: 'Vector', ratio: 0.07, colorKey: 'vector' }],
        },
      },
    });
    await flushPromises();
    expect(full.find('[data-testid="aside-modes"]').exists()).toBe(false);
    expect(full.find('[data-testid="pipe-occupancy"]').exists()).toBe(true);
    expect(full.find('[data-testid="stats-summary"]').exists()).toBe(true);
    expect(full.find('[data-testid="overview-charts"]').exists()).toBe(false);
    expect(full.find('[data-testid="stats-compute"]').exists()).toBe(false);
  });

  it('PR-UI-009: host cycles mode falls back to time when freq is missing', async () => {
    const emptySwim: SwimlaneModel = { processes: [], minTime: 0, maxTime: 1 };
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: emptySwim,
        reportModel: emptyReportViewModel(), // summary {} → no OpBasicInfo freq
        timeDisplayMode: 'cycles',
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="toggle-display-control"]').trigger('click');
    await flushPromises();
    const select = wrapper.get('[data-testid="time-display-mode"]');
    // Fallback to wall time: the select value is `time`, and the cycles option hides.
    expect(select.attributes('value')).toBe('time');
    expect(select.findAll('option').map((o) => o.attributes('value'))).not.toContain('cycles');
  });

  it('PR-UI-010: host cycles mode holds when freq is present', async () => {
    const emptySwim: SwimlaneModel = { processes: [], minTime: 0, maxTime: 1 };
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: emptySwim,
        reportModel: { ...emptyReportViewModel(), summary: { currentFreq: 1650 } },
        timeDisplayMode: 'cycles',
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="toggle-display-control"]').trigger('click');
    await flushPromises();
    const select = wrapper.get('[data-testid="time-display-mode"]');
    expect(select.attributes('value')).toBe('cycles');
    expect(select.findAll('option').map((o) => o.attributes('value'))).toContain('cycles');
  });

  it('PR-UI-011: toolbar cycles survives freq change when host prop is omitted', async () => {
    const emptySwim: SwimlaneModel = { processes: [], minTime: 0, maxTime: 1 };
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: emptySwim,
        reportModel: { ...emptyReportViewModel(), summary: { currentFreq: 1650 } },
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="toggle-display-control"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="time-display-mode"]').setValue('cycles');
    await flushPromises();
    expect(wrapper.get('[data-testid="time-display-mode"]').attributes('value')).toBe('cycles');

    // Operator switch / reload updates freq to another valid MHz — keep cycles.
    await wrapper.setProps({
      reportModel: { ...emptyReportViewModel(), summary: { currentFreq: 1800 } },
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="time-display-mode"]').attributes('value')).toBe('cycles');

    // Freq disappears → fall back to wall time (UI-40 / UI-45).
    await wrapper.setProps({ reportModel: emptyReportViewModel() });
    await flushPromises();
    expect(wrapper.get('[data-testid="time-display-mode"]').attributes('value')).toBe('time');
  });

  it('PR-UI-004: zoom-to-fit resets time window', async () => {
    stubReducedMotion();
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: adapted.swimlaneModel!,
        reportModel: adapted.reportModel,
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="zoom-in"]').trigger('click');
    await flushPromises();
    const vm = wrapper.vm as unknown as {
      viewState: { startTime: number; endTime: number };
    };
    const spanZoomed = vm.viewState.endTime - vm.viewState.startTime;
    const full = adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime;

    expect(spanZoomed).toBeLessThan(full);

    await wrapper.get('[data-testid="zoom-to-fit"]').trigger('click');
    await flushPromises();
    expect(vm.viewState.startTime).toBe(adapted.swimlaneModel!.minTime);
    expect(vm.viewState.endTime).toBe(adapted.swimlaneModel!.maxTime);
  });

  it('PR-UI-005: search query updates view state', async () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: adapted.swimlaneModel!,
        reportModel: adapted.reportModel,
      },
    });
    await flushPromises();

    await wrapper.get('[data-testid="search-input"]').setValue('PIPE_V');
    await flushPromises();
    const vm = wrapper.vm as unknown as { viewState: { searchQuery: string } };
    expect(vm.viewState.searchQuery).toBe('PIPE_V');
  });

  it('PR-UI-006: Chrome Trace source hides analytics aside (PROC-3)', async () => {
    const { loadOutTraceBuffer } = await import('../helpers/fixtures');
    const wrapper = mount(ProfilingReport, {
      props: { source: loadOutTraceBuffer(), locale: 'en' },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="swimlane"]').exists()).toBe(true);
    // Trace-only: no pipe CSV aside, but gutter shows task/util bars from trace events
    expect(wrapper.find('[data-testid="lane-util"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pipe-occupancy"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="stats-summary"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="toggle-aside"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="toggle-display-control"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-unit"]').exists()).toBe(false);
    await wrapper.get('[data-testid="toggle-display-control"]').trigger('click');
    expect(wrapper.find('[data-testid="time-unit"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="dependency-depth"]').exists()).toBe(true);
  });

  it('PR-UI-008: CSV-only report (compute/memory, no summary/pipe) auto-opens aside', async () => {
    const emptySwim: SwimlaneModel = {
      processes: [],
      minTime: 0,
      maxTime: 1,
    };
    const csvOnly = {
      ...emptyReportViewModel(),
      computeTables: [
        {
          fileName: 'PipeUtilization.csv',
          headers: ['Block', 'Util'],
          rows: [{ Block: '0', Util: '0.5' }],
          blockIds: ['0'],
        },
      ],
      memoryTables: [
        {
          fileName: 'Memory.csv',
          headers: ['Block', 'Size'],
          rows: [{ Block: '0', Size: '1' }],
          blockIds: ['0'],
        },
      ],
    };

    const wrapper = mount(ProfilingReport, {
      props: { swimlaneModel: emptySwim, reportModel: csvOnly },
    });
    await flushPromises();

    const vm = wrapper.vm as unknown as { viewState: { asideVisible: boolean } };
    expect(vm.viewState.asideVisible).toBe(true);
    expect(wrapper.find('[data-testid="toggle-aside"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="stats-aside"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="stats-summary"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="aside-modes"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="stats-compute"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="stats-memory"]').exists()).toBe(true);
  });

  it('PR-UI-012: metrics-only source renders the aside without a timeline (no hard error)', async () => {
    // data/result.npu-rep has metric CSVs + hardware info but no trace.json:
    // it must render the aside (PIPE/memory/hardware) with no swimlane and no error.
    const wrapper = mount(ProfilingReport, {
      props: { source: loadResultNpuRepBytes() },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="load-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="swimlane"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="stats-aside"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pipe-occupancy"]').exists()).toBe(true);
    const empty = wrapper.find('[data-testid="no-timeline"]');
    expect(empty.exists()).toBe(true);
    // The notice names the missing source: msprof op CSVs carry no events.
    expect(empty.text()).toContain('trace.json');
    expect(empty.text()).toContain('PipeTrace.json');
  });

  it('DATA-39: product Sampling.json shows overview chart tracks for all counters', async () => {
    const wrapper = mount(ProfilingReport, {
      props: { source: loadVectorMuladdNpuRepBytes() },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="overview-charts"]').exists()).toBe(true);
    expect(wrapper.find('[data-series-id="CUBE"]').exists()).toBe(true);
  });

  it('PR-ROOT-004: auto-loaded source applies the adapter capabilities, the prop overrides', async () => {
    // out.rep carries roofline points, hardwareDetails and memoryDiagram; loadReportSource
    // derives all three. UI-37: no source embeds → no sourceTab.
    const auto = mount(ProfilingReport, { props: { source: loadOutRepBuffer() } });
    await flushPromises();
    expect(
      auto.find('[data-testid="profiling-report"]').attributes('data-capabilities'),
    ).toBe('roofline,hardwareDetails,memoryDiagram');
    const dependent = mount(ProfilingReport, { props: { source: loadSampleRepBuffer() } });
    await flushPromises();
    expect(dependent.find('[data-testid="profiling-report"]').attributes('data-capabilities'))
      .toContain('dependencies');
    expect(auto.find('[data-testid="tab-source"]').exists()).toBe(false);
    expect(auto.find('[data-testid="stats-roofline"]').exists()).toBe(true);
    expect(auto.find('[data-testid="roofline-panel"]').exists()).toBe(true);

    const overridden = mount(ProfilingReport, {
      props: { source: loadOutRepBuffer(), capabilities: ['roofline'] },
    });
    await flushPromises();
    expect(
      overridden.find('[data-testid="profiling-report"]').attributes('data-capabilities'),
    ).toBe('roofline');
    expect(overridden.find('[data-testid="stats-roofline"]').exists()).toBe(true);
    expect(overridden.find('[data-testid="roofline-panel"]').exists()).toBe(true);

    // Same instance switched to host-managed models: the adapter's flags must not leak.
    await auto.setProps({
      source: undefined,
      swimlaneModel: { processes: [], minTime: 0, maxTime: 1 },
    } as unknown as Record<string, unknown>);
    await flushPromises();
    expect(
      auto.find('[data-testid="profiling-report"]').attributes('data-capabilities'),
    ).toBe('');

    // Multi-op auto-load then host handoff: operator state must not outlive source.
    const multi = mount(ProfilingReport, { props: { source: loadNpuRepBuffer() } });
    await flushPromises();
    expect(multi.find('[data-testid="op-selector"]').exists()).toBe(true);
    await multi.setProps({
      source: undefined,
      swimlaneModel: { processes: [], minTime: 0, maxTime: 1 },
    } as unknown as Record<string, unknown>);
    await flushPromises();
    expect(multi.find('[data-testid="op-selector"]').exists()).toBe(false);

    // Source-only clear: no stale OP selector on the empty shell.
    const cleared = mount(ProfilingReport, { props: { source: loadNpuRepBuffer() } });
    await flushPromises();
    await cleared.setProps({ source: undefined } as unknown as Record<string, unknown>);
    await flushPromises();
    expect(cleared.find('[data-testid="op-selector"]').exists()).toBe(false);
  }, 20000);

  it('PR-UI-007: time overview brush adjusts visible window', async () => {
    stubReducedMotion();
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const wrapper = mount(ProfilingReport, {
      props: {
        swimlaneModel: adapted.swimlaneModel!,
        reportModel: adapted.reportModel,
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="time-overview"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-overview-window"]').exists()).toBe(true);

    await wrapper.get('[data-testid="zoom-in"]').trigger('click');
    await flushPromises();
    const vm = wrapper.vm as unknown as {
      viewState: { startTime: number; endTime: number };
    };
    const before = { ...vm.viewState };
    expect(before.endTime - before.startTime).toBeLessThan(
      adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime,
    );

    await wrapper.get('[data-testid="zoom-to-fit"]').trigger('click');
    await flushPromises();
    expect(vm.viewState.startTime).toBe(adapted.swimlaneModel!.minTime);
    expect(vm.viewState.endTime).toBe(adapted.swimlaneModel!.maxTime);
  });

  it('PR-UI-008: Card metric selector swaps gutter bar labels', async () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const wrapper = mount(ProfilingReport, {
      attachTo: document.body,
      props: {
        swimlaneModel: adapted.swimlaneModel!,
        reportModel: adapted.reportModel,
      },
    });
    await flushPromises();

    const select = wrapper.find('[data-testid="card-metric-select"]');
    expect(select.exists()).toBe(true);
    expect(select.attributes('data-value')).toBe('utilization');

    const utilBefore = wrapper.find('[data-testid="lane-util"]');
    const labelBefore = utilBefore.text();
    expect(labelBefore).toMatch(/%$/);

    await select.find('.pr-metric-select__trigger').trigger('click');
    await flushPromises();
    const opt = document.querySelector('[data-testid="card-metric-option-clockCycle"]') as HTMLElement | null;
    expect(opt).toBeTruthy();
    opt!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushPromises();

    const utilAfter = wrapper.find('[data-testid="lane-util"]');
    expect(utilAfter.text()).not.toMatch(/%$/);
    expect(utilAfter.text()).not.toBe(labelBefore);
    expect(wrapper.find('[data-testid="card-metric-select"]').attributes('data-value')).toBe(
      'clockCycle',
    );
  });

  it('PR-UI-013: collapse tween keeps the display model identity (no filterCollapsedTree)', async () => {
    // A default-collapsed sibling group used to re-derive displaySwim per frame.
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      metadata: { defaultCollapsedIds: ['card0/other-core'] },
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'card0/compute',
              name: 'Compute',
              categoryKey: 'compute',
              events: [],
              children: [
                {
                  id: 'card0/core-a',
                  name: 'CoreA',
                  events: [],
                  children: [
                    { id: 'card0/core-a/p0', name: 'P0', events: [{ id: 'e1', name: 'a', startTime: 0, duration: 10 }] },
                    { id: 'card0/core-a/p1', name: 'P1', events: [{ id: 'e2', name: 'b', startTime: 20, duration: 10 }] },
                  ],
                },
                {
                  id: 'card0/other-core',
                  name: 'OtherCore',
                  events: [],
                  children: [
                    { id: 'card0/other-core/p2', name: 'P2', events: [{ id: 'e3', name: 'c', startTime: 40, duration: 10 }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const filterSpy = vi.spyOn(swimTree, 'filterCollapsedTree');
    let onUpdate: ((v: number) => void) | null = null;
    let onDone: (() => void) | null = null;
    vi.spyOn(anim, 'animateProgress').mockImplementation((opts) => {
      onUpdate = opts.onUpdate ?? null;
      onDone = opts.onDone ?? null;
      return () => {};
    });

    const wrapper = mount(ProfilingReport, {
      props: { swimlaneModel: model, reportModel: emptyReportViewModel() },
    });
    await flushPromises();

    const timeline = wrapper.findComponent(TimelineView);
    const display = timeline.props('displaySwim');
    expect(display).toBe(timeline.props('pinSourceModel'));
    expect(filterSpy).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="gutter-folder-card0/core-a"]').trigger('click');
    await flushPromises();

    expect(onUpdate).toBeTruthy();
    expect(timeline.props('displaySwim')).toBe(display);
    expect(filterSpy).not.toHaveBeenCalled();

    onUpdate!(0.6);
    await flushPromises();
    onUpdate!(0.3);
    await flushPromises();
    onUpdate!(0.1);
    await flushPromises();
    expect(timeline.props('displaySwim')).toBe(display);
    expect(filterSpy).not.toHaveBeenCalled();

    onDone!();
    await flushPromises();
    wrapper.unmount();
  });

  it('PR-UI-014: mid-tween re-click reverses from the current visible', async () => {
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'card0/core-a',
              name: 'CoreA',
              events: [],
              children: [
                { id: 'card0/core-a/p0', name: 'P0', events: [{ id: 'e1', name: 'a', startTime: 0, duration: 10 }] },
                { id: 'card0/core-a/p1', name: 'P1', events: [{ id: 'e2', name: 'b', startTime: 20, duration: 10 }] },
              ],
            },
          ],
        },
      ],
    };

    const runs: { from: number; to: number }[] = [];
    let onUpdate: ((v: number) => void) | null = null;
    vi.spyOn(anim, 'animateProgress').mockImplementation((opts) => {
      runs.push({ from: opts.from, to: opts.to });
      onUpdate = opts.onUpdate ?? null;
      return () => {};
    });

    const wrapper = mount(ProfilingReport, {
      props: { swimlaneModel: model, reportModel: emptyReportViewModel() },
    });
    await flushPromises();

    await wrapper.get('[data-testid="gutter-folder-card0/core-a"]').trigger('click');
    await flushPromises();
    expect(runs).toEqual([{ from: 1, to: 0 }]);

    onUpdate!(0.4);
    await flushPromises();

    // Second click mid-collapse must expand from 0.4 → 1, not restart 1 → 0.
    await wrapper.get('[data-testid="gutter-folder-card0/core-a"]').trigger('click');
    await flushPromises();
    expect(runs).toEqual([
      { from: 1, to: 0 },
      { from: 0.4, to: 1 },
    ]);

    wrapper.unmount();
  });

  it('PR-UI-015: different-group toggle mid-tween commits the in-flight target', async () => {
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'card0/core-a',
              name: 'CoreA',
              events: [],
              children: [
                { id: 'card0/core-a/p0', name: 'P0', events: [{ id: 'e1', name: 'a', startTime: 0, duration: 10 }] },
              ],
            },
            {
              id: 'card0/core-b',
              name: 'CoreB',
              events: [],
              children: [
                { id: 'card0/core-b/p0', name: 'P0', events: [{ id: 'e2', name: 'b', startTime: 0, duration: 10 }] },
              ],
            },
          ],
        },
      ],
    };

    let onDoneA: (() => void) | null = null;
    let run = 0;
    vi.spyOn(anim, 'animateProgress').mockImplementation((opts) => {
      run += 1;
      if (run === 1) onDoneA = opts.onDone ?? null;
      return () => {};
    });

    const wrapper = mount(ProfilingReport, {
      props: { swimlaneModel: model, reportModel: emptyReportViewModel() },
    });
    await flushPromises();

    await wrapper.get('[data-testid="gutter-folder-card0/core-a"]').trigger('click');
    await flushPromises();
    expect(onDoneA).toBeTruthy();

    // Toggle B before A's onDone — A must still end up collapsed.
    await wrapper.get('[data-testid="gutter-folder-card0/core-b"]').trigger('click');
    await flushPromises();

    // Cross-group commit clears hover in the same turn (`clampScrollAfterCollapse`).
    const src = (await import('../../src/ui/ProfilingReport/ProfilingReport.vue?raw')).default as string;
    expect(src).toMatch(
      /pendingCollapseTarget\)\s*\{[^}]*clampScrollAfterCollapse\(\)/s,
    );

    // Settled collapse set includes A even though A's onDone never ran.
    expect(wrapper.find('[data-testid="gutter-lane-card0/core-a/p0"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="gutter-lane-card0/core-b/p0"]').exists()).toBe(true); // B still tweening expanded
    // Finish B's tween so both settle collapsed.
    const lastOpts = (anim.animateProgress as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    lastOpts?.onDone?.();
    await flushPromises();
    expect(wrapper.find('[data-testid="gutter-lane-card0/core-b/p0"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('PR-UI-018: collapse clamp uses viewport max (scrollHeight - clientHeight)', async () => {
    stubReducedMotion();
    const children = Array.from({ length: 12 }, (_, i) => ({
      id: `card0/p${i}`,
      name: `P${i}`,
      events: [{ id: `e${i}`, name: 'e', startTime: 0, duration: 10 }],
    }));
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [{ id: 'card0/core', name: 'Core', events: [], children }],
        },
      ],
    };
    const wrapper = mount(ProfilingReport, {
      props: { swimlaneModel: model, reportModel: emptyReportViewModel() },
    });
    await flushPromises();
    const vm = wrapper.vm as unknown as { viewState: { scrollY: number } };
    vm.viewState.scrollY = 5000;
    await flushPromises();

    const gutter = wrapper.get('[data-testid="lane-gutter"]').element as HTMLElement;
    Object.defineProperty(gutter, 'scrollHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(gutter, 'clientHeight', { configurable: true, get: () => 200 });

    await wrapper.get('[data-testid="gutter-folder-card0/core"]').trigger('click');
    await flushPromises();
    await nextTick();
    expect(vm.viewState.scrollY).toBe(100);
    wrapper.unmount();
  });
});
