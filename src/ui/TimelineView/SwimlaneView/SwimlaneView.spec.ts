import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import type { GutterMetric } from '../../../domain/gutterMetrics';
import { createViewState } from '../../../domain/viewState';
import { COUNTER_LANE_HEIGHT, LANE_GROUP_HEADER_HEIGHT, LANE_HEIGHT } from '../../../swimlane/layout';
import { OVERVIEW_HEADER_H, OVERVIEW_LANE_H } from '../OverviewCharts/overviewLayout';
import LaneGutter from './LaneGutter/LaneGutter.vue';
import SwimlaneCanvas from './SwimlaneCanvas/SwimlaneCanvas.vue';
import CounterHoverTip from './CounterHoverTip.vue';
import SwimlaneView from './SwimlaneView.vue';

describe('SwimlaneView', () => {
  it('PR-SWIMVIEW-001: renders gutter and canvas', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    expect(wrapper.find('.pr-swim-row--body').exists()).toBe(true);
  });

  it('PR-SWIMVIEW-020: Alt-measure findEvent resolves collapsed-folder summaryEvents', async () => {
    const { ALT_MEASURE_FIND_EVENT_KEY } = await import('./altMeasureShared');
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const summary = { id: 'folder/summary/0', name: '', startTime: 10, duration: 50 };
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: ['folder'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [
                {
                  id: 'folder',
                  name: 'Folder',
                  events: [],
                  children: [{ id: 'leaf', name: 'Leaf', events: [] }],
                  summaryEvents: [summary],
                },
              ],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const find = (
      wrapper.vm as unknown as {
        $: { provides: Record<symbol, (id: string) => { id: string } | null> };
      }
    ).$.provides[ALT_MEASURE_FIND_EVENT_KEY as symbol];
    expect(find('folder/summary/0')?.id).toBe('folder/summary/0');
    expect(find('missing')).toBeNull();
  });

  it('PR-SWIMVIEW-002: Card strip covers full width and emits toggle-group', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    const strip = wrapper.get('[data-testid="card-strip-card0"]');
    expect(strip.attributes('aria-expanded')).toBeUndefined();
    expect(strip.get('[role="button"]').attributes('aria-expanded')).toBe('true');
    expect(strip.text()).toContain('Card0');
    await strip.trigger('click');
    expect(wrapper.emitted('toggle-group')).toEqual([['card0']]);
  });

  it('PR-SWIMVIEW-052: card strip close emits hide-card and does not toggle', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const hide = wrapper.get('[data-testid="card-strip-hide"]');
    expect(hide.attributes('aria-label')).toBe('隐藏 Card0');
    expect(hide.element.closest('[role="button"]')).toBeNull();
    expect(wrapper.get('[data-testid="card-strip-card0"] [role="button"]').attributes('aria-label')).toBe(
      'Card0',
    );
    await hide.trigger('click');
    expect(wrapper.emitted('hide-card')).toEqual([['card0']]);
    expect(wrapper.emitted('toggle-group')).toBeUndefined();
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-card-strip__hit\s*\{[^}]*pointer-events:\s*none/);
  });

  it('PR-SWIMVIEW-047: card strip name title only while truncated', async () => {
    const longName = 'AIC_SCALAR_LDST (very_long_card_header_name_for_ellipsis)';
    const roHandles: { el: Element | null; fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
        }
        fire() {
          if (!this.el) return;
          this.cb(
            [{ target: this.el } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: longName,
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: longName,
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    const name = wrapper.get('.pr-card-strip__name');
    expect(name.text()).toBe(longName);
    expect(name.attributes('title')).toBeUndefined();

    // happy-dom measures 0×0; shadow the widths the truncation check reads.
    const el = name.element as HTMLElement;
    Object.defineProperty(el, 'scrollWidth', { value: 100, configurable: true });
    Object.defineProperty(el, 'clientWidth', { value: 100, configurable: true });
    await name.trigger('pointerenter');
    expect(name.attributes('title')).toBeUndefined();

    Object.defineProperty(el, 'scrollWidth', { value: 200, configurable: true });
    await name.trigger('pointerenter');
    expect(name.attributes('title')).toBe(longName);

    // Layout drift while parked: pointermove re-syncs.
    Object.defineProperty(el, 'scrollWidth', { value: 100, configurable: true });
    await name.trigger('pointermove');
    expect(name.attributes('title')).toBeUndefined();

    Object.defineProperty(el, 'scrollWidth', { value: 200, configurable: true });
    await name.trigger('pointermove');
    expect(name.attributes('title')).toBe(longName);

    // Name-box resize with no pointer motion (metric-select mount / gutter drag).
    Object.defineProperty(el, 'scrollWidth', { value: 100, configurable: true });
    const nameRO = roHandles.find((h) => h.el === el);
    expect(nameRO).toBeTruthy();
    nameRO!.fire();
    expect(name.attributes('title')).toBeUndefined();

    Object.defineProperty(el, 'scrollWidth', { value: 200, configurable: true });
    nameRO!.fire();
    expect(name.attributes('title')).toBe(longName);

    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-003: body hosts gutter-resize-handle under card strips', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    expect(wrapper.find('[data-testid="gutter-resize-handle"]').exists()).toBe(true);
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-gutter-resize\s*\{[^}]*z-index:\s*5/);
    expect(src).toMatch(/\.pr-card-strips\s*\{[^}]*z-index:\s*8/);
    expect(src).toMatch(/\.pr-swim-row--body\s*\{[^}]*overflow:\s*hidden/s);
  });

  it('PR-SWIMVIEW-004: swim cursor stacks under card strips and below edge marks', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    expect(wrapper.find('[data-testid="swim-cursor"]').exists()).toBe(false);
    const viewSrc = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(viewSrc).toMatch(/\.pr-card-strips\s*\{[^}]*z-index:\s*8/);
    expect(viewSrc).toMatch(/\.pr-alt-measure-cross-bridge\s*\{[^}]*z-index:\s*9/);
    const canvasSrc = (await import('./SwimlaneCanvas/SwimlaneCanvas.vue?raw')).default as string;
    expect(canvasSrc).toMatch(/\.pr-swim-cursor\s*\{[^}]*z-index:\s*9/);
    expect(canvasSrc).toMatch(/\.pr-alt-measure\s*\{[^}]*z-index:\s*9/);
    expect(canvasSrc).toMatch(/\.pr-alt-measure-anchor\s*\{[^}]*z-index:\s*9/);
    expect(canvasSrc).toMatch(/\.pr-measure-edge-mark\s*\{[^}]*z-index:\s*10/);
    expect(canvasSrc).toMatch(/\.pr-measure-edge-mark--snap\s*\{[^}]*z-index:\s*11/);
    expect(canvasSrc).toMatch(/\.pr-measure-border\s*\{[^}]*z-index:\s*3/);
  });

  it('PR-SWIMVIEW-005: Card strip pointerenter clears swim cursor immediately', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    wrapper.findComponent(SwimlaneCanvas).vm.$emit('cursor', { time: 100, xRatio: 0.4 });
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="swim-cursor"]').exists()).toBe(true);

    await wrapper.get('[data-testid="card-strip-card0"]').trigger('pointerenter');
    expect(wrapper.find('[data-testid="swim-cursor"]').exists()).toBe(false);
    const cursorEmits = wrapper.emitted('cursor') ?? [];
    expect(cursorEmits[cursorEmits.length - 1]).toEqual([null]);
  });

  it('PR-SWIMVIEW-007: parent cursorXRatio prop shows the swim cursor bar', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        cursorXRatio: 0.3,
      },
    });
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="swim-cursor"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="swim-cursor"]').attributes('style')).toMatch(
      /left:\s*30%/,
    );
    expect(wrapper.find('[data-testid="stack-cursor"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="stack-cursor"] .pr-stack-cursor').attributes('style')).toMatch(
      /left:\s*30%/,
    );
    await wrapper.setProps({ cursorXRatio: null });
    expect(wrapper.find('[data-testid="swim-cursor"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="stack-cursor"]').exists()).toBe(false);
  });

  it('PR-SWIMVIEW-009: snapped cursor grays the swim vertical bar', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        cursorXRatio: 0.3,
        cursorSnapped: true,
      },
    });
    await wrapper.vm.$nextTick();
    const cursor = wrapper.get('[data-testid="swim-cursor"]');
    expect(cursor.classes()).toContain('pr-swim-cursor--snapped');
    await wrapper.setProps({ cursorSnapped: false });
    expect(wrapper.get('[data-testid="swim-cursor"]').classes()).not.toContain(
      'pr-swim-cursor--snapped',
    );
  });

  it('PR-SWIMVIEW-006: card strip fill/hover bind to LANE_GROUP_HEADER tokens', async () => {
    const { LANE_GROUP_HEADER_FILL, LANE_GROUP_HEADER_HOVER } = await import(
      '../../../swimlane/layout'
    );
    expect(LANE_GROUP_HEADER_FILL).toBe('#2a2a2a');
    expect(LANE_GROUP_HEADER_HOVER).toBe('#323232');

    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });

    const strips = wrapper.get('[data-testid="card-strips"]');
    expect(strips.attributes('style')).toContain(`--pr-card-header-fill: ${LANE_GROUP_HEADER_FILL}`);
    expect(strips.attributes('style')).toContain(
      `--pr-card-header-hover: ${LANE_GROUP_HEADER_HOVER}`,
    );

    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/background:\s*var\(--pr-card-header-fill\)/);
    expect(src).toMatch(/background:\s*var\(--pr-card-header-hover\)/);
    expect(src).not.toMatch(/background:\s*rgb\(42,\s*42,\s*42\)/);
    expect(src).not.toMatch(/background:\s*rgb\(50,\s*50,\s*50\)/);
  });

  it('PR-SWIMVIEW-030: parent-driven multiSelectedIds change reaches the canvas (marquee commit)', async () => {
    // Regression: SwimlaneView kept a local mirror of `multiSelectedIds` for the
    // canvas but never synced it from the prop, so a parent-driven swap (the
    // marquee commit path: ProfilingReport mutates `viewState.multiSelectedIds`
    // and re-renders) was dropped — the canvas kept the stale `[]` and the
    // post-release dim disappeared. `localGutterWidth` has the same mirror
    // pattern with a watch; this test pins the fix for the multiSelect side.
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        multiSelectedIds: [],
        searchQuery: '',
      },
    });
    const canvas = wrapper.findComponent(SwimlaneCanvas);
    expect(canvas.props('multiSelectedIds')).toEqual([]);
    await wrapper.setProps({ multiSelectedIds: ['e1', 'e2'] });
    expect(canvas.props('multiSelectedIds')).toEqual(['e1', 'e2']);
  });

  it('PR-SWIMVIEW-034: unchanged marquee coverage keeps livePreviewIds identity', async () => {
    const events = [
      { id: 'a', name: 'A', startTime: 0, duration: 10 },
      { id: 'b', name: 'B', startTime: 20, duration: 10 },
    ];
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        multiSelectedIds: [],
        searchQuery: '',
      },
    });
    const canvas = wrapper.findComponent(SwimlaneCanvas);
    canvas.vm.$emit('multi-select-preview', ['a', 'b']);
    await nextTick();
    const first = canvas.props('multiSelectedIds');
    expect(first).toEqual(['a', 'b']);
    canvas.vm.$emit('multi-select-preview', ['a', 'b']);
    await nextTick();
    expect(canvas.props('multiSelectedIds')).toBe(first);
    canvas.vm.$emit('multi-select-preview', events);
    await nextTick();
    expect(canvas.props('multiSelectedIds')).toBe(first);
  });

  it('PR-SWIMVIEW-035: body canvas view is the time window only', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    view.multiSelectedIds = ['e1', 'e2'];
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        multiSelectedIds: view.multiSelectedIds,
        searchQuery: '',
      },
    });
    const canvas = wrapper.findComponent(SwimlaneCanvas);
    expect(canvas.props('view')).toEqual({
      startTime: view.startTime,
      endTime: view.endTime,
      scrollY: view.scrollY,
    });
    expect(canvas.props('view')).not.toHaveProperty('multiSelectedIds');
    const zoomed = { ...view, startTime: 10, endTime: 900 };
    await wrapper.setProps({ view: zoomed });
    expect(canvas.props('view')).toEqual({
      startTime: 10,
      endTime: 900,
      scrollY: 0,
    });
    expect(canvas.props('view')).not.toHaveProperty('multiSelectedIds');
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-031: gutter wheel is forwarded to the canvas handleWheel', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const canvas = wrapper.findComponent(SwimlaneCanvas);
    const exposed = (
      canvas.vm as unknown as { $: { exposed: { handleWheel: (e: WheelEvent) => void } } }
    ).$.exposed;
    const spy = vi.spyOn(exposed, 'handleWheel');
    await wrapper.get('[data-testid="lane-gutter"]').trigger('wheel', { deltaY: 40, deltaX: 0 });
    expect(spy).toHaveBeenCalled();
  });

  it('PR-SWIMVIEW-032: gutter scrollTop follows canvas scroll-y in the same turn', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued.push(cb);
      return queued.length;
    });
    const threads = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      events: [] as { id: string; name: string; startTime: number; duration: number }[],
    }));
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [{ id: 'c0', name: 'C0', threads }],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'c0',
            name: 'C0',
            lanes: threads.map((t) => ({ id: t.id, name: t.name, color: '#888' })),
          },
        ],
        collapsedIds: [],
        model: { minTime: 0, maxTime: 1000, processes: [{ id: 'c0', name: 'C0', threads }] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas',
      },
    });
    const gutter = wrapper.get('[data-testid="lane-gutter"]').element as HTMLElement;
    await wrapper.get('[data-testid="lane-gutter"]').trigger('wheel', { deltaY: 80, deltaX: 0 });
    expect(gutter.scrollTop).toBeGreaterThan(0);
    expect(wrapper.emitted('update:scrollY')).toBeFalsy();
    for (let i = 0; i < 40 && queued.length > 0; i++) {
      const batch = queued.splice(0);
      for (const cb of batch) cb(i);
    }
    expect(wrapper.emitted('update:scrollY')?.at(-1)?.[0]).toBe(gutter.scrollTop);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-008: overlays pin to used grid columns; track has non-zero floor', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(
      /\.pr-swim-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*var\(--pr-gutter-width[^)]*\)\)\s*minmax\(80px,\s*1fr\)/s,
    );
    // Abspos: end line must be explicit (`1 / 2`); bare `1` → auto → container edge.
    expect(src).toMatch(/\.pr-gutter-resize\s*\{[^}]*grid-column:\s*1\s*\/\s*2/s);
    expect(src).toMatch(/\.pr-gutter-resize\s*\{[^}]*right:\s*0/s);
    expect(src).not.toMatch(/\.pr-gutter-resize\s*\{[^}]*left:\s*var\(--pr-gutter-width/s);
  });

  it('PR-SWIMVIEW-013: pinned lanes render in a sticky strip above the scroll body', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    view.pinnedLaneIds = ['l1'];
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    expect(wrapper.find('[data-testid="pinned-strip"]').exists()).toBe(true);
    expect(wrapper.find('.pr-swim-row--body').exists()).toBe(true);
  });

  it('PR-SWIMVIEW-027: pinned strip height accounts for multi-row leaf', () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    view.pinnedLaneIds = ['l1'];
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', rowCount: 2 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [
                {
                  id: 'l1',
                  name: 'Lane',
                  events: [
                    { id: 'a', name: 'a', startTime: 0, duration: 100 },
                    { id: 'b', name: 'b', startTime: 50, duration: 100 },
                  ],
                },
              ],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const strip = wrapper.get('[data-testid="pinned-strip"]').element as HTMLElement;
    // Transition uses --pr-pinned-h; computed height still reflects rowCount × LANE_HEIGHT.
    expect(strip.style.getPropertyValue('--pr-pinned-h').trim() || strip.style.height).toBe('44px');
  });

  it('PR-SWIMVIEW-025: pinned strip appears/disappears with a 200ms height transition', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-pinned-strip\s*\{[^}]*height:\s*var\(--pr-pinned-h[^)]*\)/s);
    expect(src).toMatch(/\.pr-pinned-strip\s*\{[^}]*transition:\s*height\s+200ms\s+ease/s);
    // Enter/leave collapse the strip so appearing never jumps the body below it.
    expect(src).toMatch(
      /\.pr-pinned-strip\.pr-pinned-enter-from,[\s\S]*?\.pr-pinned-strip\.pr-pinned-leave-to\s*\{[^}]*height:\s*0/s,
    );
    expect(src).toMatch(/prefers-reduced-motion:\s*reduce/);
  });

  it('PR-SWIMVIEW-026: collapse tween slides canvas + Card strips + gutter', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    // Forwards the tween to the body canvas and the gutter.
    expect(src).toMatch(/:collapse-anim="collapseAnim"/);
    // Card strips share the canvas fold transform (rest + in-flight).
    expect(src).toMatch(/collapseTransformFromModel/);
    expect(src).toMatch(/collapseShiftY\(h\.y,\s*fold\)/);
    expect(src).toMatch(/LANE_GROUP_HEADER_HEIGHT/);
  });

  it('PR-SWIMVIEW-014: pinned duplicates keep the same lane ids as originals', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    expect(wrapper.findAll('[data-testid="gutter-lane-l1"]')).toHaveLength(2);
  });

  it('PR-SWIMVIEW-015: unpinned originals remain in tree order below the pinned strip', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [
              { id: 'l1', name: 'A', color: '#f00', utilization: 0.5 },
              { id: 'l2', name: 'B', color: '#0f0', utilization: 0.5 },
            ],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l2'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [
                { id: 'l1', name: 'A', events: [] },
                { id: 'l2', name: 'B', events: [] },
              ],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const body = wrapper.get('.pr-swim-row--body');
    expect(body.find('[data-testid="gutter-lane-l1"]').exists()).toBe(true);
    expect(body.find('[data-testid="gutter-lane-l2"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="pinned-gutter"]').find('[data-testid="gutter-lane-l2"]').exists()).toBe(
      true,
    );
  });

  it('PR-SWIMVIEW-016: pinned strip canvas omits dependency link rendering', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const measureRange = { startTime: 100, endTime: 400 };
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        measureMode: true,
        measureRange,
      },
    });
    const canvases = wrapper.findAllComponents(SwimlaneCanvas);
    const pinned = canvases.find((c) => c.attributes('data-testid') === 'pinned-canvas');
    expect(pinned).toBeTruthy();
    expect(pinned!.props('showDependencies')).toBe(false);
    expect(pinned!.props('measureMode')).toBe(true);
    expect(pinned!.props('measureRange')).toEqual(measureRange);
  });

  it('PR-SWIMVIEW-017: pinnedLaneIds may span multiple Cards; strip follows pin order', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            utilMidlinePercent: 50,
            lanes: [{ id: 'l1', name: 'A', color: '#f00', utilization: 0.5 }],
          },
          {
            id: 'card1',
            name: 'Card1',
            utilMidlinePercent: 75,
            lanes: [{ id: 'l2', name: 'B', color: '#0f0', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l2', 'l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'A', events: [] }],
            },
            {
              id: 'card1',
              name: 'Card1',
              threads: [{ id: 'l2', name: 'B', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    const pinnedGutter = wrapper.get('[data-testid="pinned-gutter"]');
    const pinnedLanes = pinnedGutter.findAll('[data-testid^="gutter-lane-"]');
    expect(pinnedLanes.map((n) => n.attributes('data-testid'))).toEqual([
      'gutter-lane-l2',
      'gutter-lane-l1',
    ]);
    // Same chrome as originals: each pin row gets its source Card's util midline %.
    const mids = pinnedGutter.findAll('.pr-gutter__util-mid');
    expect(mids).toHaveLength(2);
    expect(mids[0]!.attributes('style')).toContain('left: 75%');
    expect(mids[1]!.attributes('style')).toContain('left: 50%');
  });

  it('PR-SWIMVIEW-028: pinnedOverviewIds render sticky overview above lane pin strip', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const overviewSeries = [
      { id: 'CUBE', label: 'CUBE', points: [{ t: 0, v: 1 }, { t: 1000, v: 2 }] },
      { id: 'SCALAR', label: 'SCALAR', points: [{ t: 0, v: 3 }, { t: 1000, v: 4 }] },
    ];
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            utilMidlinePercent: 50,
            lanes: [{ id: 'l1', name: 'A', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        pinnedOverviewIds: ['SCALAR', 'CUBE'],
        overviewSeries,
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'A', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      // VTU stubs Transition by default, which nests the strip and breaks direct-child order.
      global: { stubs: { Transition: false } },
    });
    expect(wrapper.find('[data-testid="pinned-strip"]').exists()).toBe(true);
    const pinnedOv = wrapper.get('[data-testid="pinned-overview-charts"]');
    const ids = pinnedOv.findAll('[data-series-id]').map((n) => n.attributes('data-series-id'));
    expect(ids).toEqual(['SCALAR', 'CUBE']);
    const stackChildren = [...wrapper.get('.pr-swim-stack').element.children] as HTMLElement[];
    const pinnedStripIdx = stackChildren.findIndex((el) => el.getAttribute('data-testid') === 'pinned-strip');
    const pinnedOvIdx = stackChildren.findIndex(
      (el) => el.getAttribute('data-testid') === 'pinned-overview-wrap',
    );
    const bodyIdx = stackChildren.findIndex((el) => el.classList.contains('pr-swim-row--body'));
    expect(pinnedOvIdx).toBeGreaterThanOrEqual(0);
    expect(pinnedStripIdx).toBeGreaterThan(pinnedOvIdx);
    expect(bodyIdx).toBeGreaterThan(pinnedStripIdx);
    const wrap = wrapper.get('[data-testid="pinned-overview-wrap"]').element as HTMLElement;
    expect(wrap.style.getPropertyValue('--pr-pinned-overview-h').trim()).toBe('48px');
  });

  it('PR-SWIMVIEW-028: showOverviewCharts false hides the pinned overview strip', async () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [],
        collapsedIds: [],
        pinnedOverviewIds: ['CUBE'],
        showOverviewCharts: true,
        overviewSeries: [{ id: 'CUBE', label: 'CUBE', points: [{ t: 0, v: 1 }] }],
        model: { minTime: 0, maxTime: 1000, processes: [] },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    expect(wrapper.find('[data-testid="pinned-overview-charts"]').exists()).toBe(true);
    await wrapper.setProps({ showOverviewCharts: false });
    expect(wrapper.find('[data-testid="pinned-overview-charts"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="overview-charts"]').exists()).toBe(false);
    await wrapper.setProps({ showOverviewCharts: true });
    expect(wrapper.find('[data-testid="pinned-overview-charts"]').exists()).toBe(true);
  });

  it('PR-SWIMVIEW-028: showing the overview again keeps its scroll offset', async () => {
    const processes = Array.from({ length: 8 }, (_, i) => ({
      id: `card${i}`,
      name: `Card${i}`,
      threads: [{ id: `l${i}`, name: 'Lane', events: [] as { id: string; name: string; startTime: number; duration: number }[] }],
    }));
    const model = { minTime: 0, maxTime: 1000, processes };
    const view = createViewState(model);
    view.scrollY = 200;
    const series = [{ id: 'CUBE', label: 'CUBE', points: [{ t: 0, v: 1 }] }];
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: processes.map((p) => ({ id: p.id, name: p.name, lanes: [{ id: p.threads[0]!.id, name: 'Lane', color: '#888' }] })),
        collapsedIds: [],
        showOverviewCharts: true,
        overviewSeries: series,
        model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    await nextTick();
    const offset = () =>
      (wrapper.get('.pr-body-overview').element as HTMLElement).style.transform;
    expect(offset()).toBe('translateY(-200px)');
    await wrapper.setProps({ showOverviewCharts: false });
    await nextTick();
    await wrapper.setProps({ showOverviewCharts: true });
    await nextTick();
    await nextTick();
    expect(offset()).toBe('translateY(-200px)');
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-029: pinned overview strip appears/disappears with a 200ms height transition', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(
      /\.pr-pinned-overview\s*\{[^}]*height:\s*var\(--pr-pinned-overview-h[^)]*\)/s,
    );
    expect(src).toMatch(/\.pr-pinned-overview\s*\{[^}]*transition:\s*height\s+200ms\s+ease/s);
    expect(src).toMatch(
      /\.pr-pinned-overview\.pr-pinned-overview-enter-from,[\s\S]*?\.pr-pinned-overview\.pr-pinned-overview-leave-to\s*\{[^}]*height:\s*0/s,
    );
    expect(src).toMatch(/name="pr-pinned-overview"/);
  });

  it('PR-SWIMVIEW-018: measure magnet routes by pointer Y across pin strip and body', () => {
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l1', name: 'Lane', events: [] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });

    const stripEl = wrapper.get('[data-testid="pinned-strip"]').element as HTMLElement;
    vi.spyOn(stripEl, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      bottom: 40,
      left: 0,
      right: 200,
      width: 200,
      height: 40,
      toJSON() {
        return {};
      },
    });

    const canvases = wrapper.findAllComponents(SwimlaneCanvas);
    const pinned = canvases.find((c) => c.attributes('data-testid') === 'pinned-canvas');
    const body = canvases.find((c) => c.attributes('data-testid') !== 'pinned-canvas');
    expect(pinned).toBeTruthy();
    expect(body).toBeTruthy();

    type Mag = { time: number; xPx: number; xRatio: number; eventId: string | null };
    type CanvasExposed = {
      magnetizeAtClientLocal: (clientX: number, clientY: number) => Mag | null;
      clearEdgeSnapHighlight: () => void;
    };
    const pinnedExposed = (pinned!.vm as unknown as { $: { exposed: CanvasExposed } }).$.exposed;
    const bodyExposed = (body!.vm as unknown as { $: { exposed: CanvasExposed } }).$.exposed;

    const pinnedLocal = vi
      .spyOn(pinnedExposed, 'magnetizeAtClientLocal')
      .mockReturnValue({ time: 10, xPx: 1, xRatio: 0.1, eventId: 'pin-ev' });
    const bodyLocal = vi
      .spyOn(bodyExposed, 'magnetizeAtClientLocal')
      .mockReturnValue({ time: 20, xPx: 2, xRatio: 0.2, eventId: 'body-ev' });

    const viewVm = wrapper.vm as {
      magnetizeAtClient: (x: number, y: number) => Mag | null;
    };

    expect(viewVm.magnetizeAtClient(10, 20)).toMatchObject({ eventId: 'pin-ev' });
    expect(pinnedLocal).toHaveBeenCalled();
    expect(bodyLocal).not.toHaveBeenCalled();

    pinnedLocal.mockClear();
    bodyLocal.mockClear();

    expect(viewVm.magnetizeAtClient(10, 60)).toMatchObject({ eventId: 'body-ev' });
    expect(bodyLocal).toHaveBeenCalled();
    expect(pinnedLocal).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('PR-SWIMVIEW-020: Alt-measure works between pinned-strip and body events', async () => {
    const { nextTick } = await import('vue');
    const {
      ALT_MEASURE_FIND_EVENT_KEY,
      ALT_MEASURE_SHARED_KEY,
      createAltMeasureShared,
    } = await import('./altMeasureShared');

    // Same device-pixel RO stub as SwimlaneCanvas.spec.ts (layout needs a non-zero size).
    const roHandles: { fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
          this.fire();
        }
        fire() {
          if (!this.el) return;
          const wrap = this.el.closest('[data-testid="swimlane"]') as HTMLElement | null;
          const w = wrap?.clientWidth ?? 0;
          const h = wrap?.clientHeight ?? 0;
          if (w <= 0 || h <= 0) return;
          this.cb(
            [
              {
                target: this.el,
                devicePixelContentBoxSize: [{ inlineSize: w, blockSize: h }],
                contentBoxSize: [{ inlineSize: w, blockSize: h }],
                borderBoxSize: [],
                contentRect: this.el.getBoundingClientRect(),
              } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    const pinnedModel = {
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true as const,
      processes: [
        {
          id: 'pinned',
          name: '',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
          ],
        },
      ],
    };
    const shared = createAltMeasureShared();
    const findEvent = (id: string) => {
      for (const t of model.processes[0]!.threads) {
        const ev = t.events.find((e) => e.id === id);
        if (ev) return ev;
      }
      return null;
    };
    const provide = {
      [ALT_MEASURE_SHARED_KEY as symbol]: shared,
      [ALT_MEASURE_FIND_EVENT_KEY as symbol]: findEvent,
    };
    const nullProps = {
      selectedEventId: null,
      hoveredEventId: null,
      searchQuery: '',
      measureMode: false,
      measureRange: null,
      preferRenderer: 'canvas' as const,
      view,
    };

    async function sizeAndRefresh(wrapper: ReturnType<typeof mount>, modelProp: unknown) {
      const wrap = wrapper.find('[data-testid="swimlane"]').element as HTMLElement;
      Object.defineProperty(wrap, 'clientWidth', { value: 400, configurable: true });
      Object.defineProperty(wrap, 'clientHeight', { value: 120, configurable: true });
      Object.defineProperty(wrap, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      const canvas = wrapper.find('[data-testid="swimlane-canvas"]').element as HTMLCanvasElement;
      Object.defineProperty(canvas, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      await wrapper.setProps({ model: modelProp as never });
      await nextTick();
      for (const ro of roHandles) ro.fire();
      await nextTick();
    }

    const strip = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model: pinnedModel,
        altMeasureRole: 'strip',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    const body = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model,
        altMeasureRole: 'body',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    await sizeAndRefresh(strip, { ...pinnedModel });
    await sizeAndRefresh(body, { ...model });

    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    shared.altKeyHeld = false;
    await nextTick();

    expect(strip.find('[data-testid="alt-event-measure"]').exists()).toBe(true);
    expect(body.find('[data-testid="alt-event-measure"]').exists()).toBe(true);
    expect(strip.find('[data-testid="measure-label"]').text()).toBe('200 ns');
    expect(body.find('[data-testid="measure-label"]').exists()).toBe(false);
    expect(body.find('[data-testid="alt-measure-stick-split"]').exists()).toBe(true);

    // Body-captured anchor on a pinned lane stays on the body instance (not the strip).
    shared.anchorSurface = 'body';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    await nextTick();
    expect(strip.find('[data-testid="alt-event-measure"]').exists()).toBe(false);
    expect(body.find('[data-testid="alt-event-measure"]').exists()).toBe(true);
    expect(body.find('[data-testid="alt-measure-anchor"]').exists()).toBe(true);

    strip.unmount();
    body.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-021: pin↔body Alt-measure draws a vertical cross bridge', async () => {
    const { nextTick } = await import('vue');
    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = createViewState(model);
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [
              { id: 'l1', name: 'Pinned', color: '#f00', utilization: 0.5 },
              { id: 'l2', name: 'Body', color: '#0f0', utilization: 0.5 },
            ],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model,
        pinSourceModel: model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas' as const,
      },
      attachTo: document.body,
    });

    const stack = wrapper.find('.pr-swim-stack').element as HTMLElement;
    Object.defineProperty(stack, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 680, height: 220, right: 680, bottom: 220 }),
    });

    const canvases = wrapper.findAllComponents(SwimlaneCanvas);
    expect(canvases.length).toBe(2);
    type Bridge = { clientX: number; clientY: number; time: number } | null;
    type Exposed = { altMeasureBridgeEndpoint: () => Bridge };
    for (const c of canvases) {
      const exposed = (c.vm as unknown as { $: { exposed: Exposed } }).$.exposed;
      const isPin = c.attributes('data-testid') === 'pinned-canvas';
      vi.spyOn(exposed, 'altMeasureBridgeEndpoint').mockReturnValue({
        clientX: 400,
        clientY: isPin ? 30 : 150,
        time: isPin ? 200 : 400,
      });
    }

    const shared = (wrapper.vm as unknown as { altMeasureShared: {
      anchorId: string | null;
      anchorSurface: 'strip' | 'body' | 'solo' | null;
      target: { eventId: string; time: number; surface: 'strip' | 'body' | 'solo' } | null;
      pinned: boolean;
      altKeyHeld: boolean;
    } }).altMeasureShared;
    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    shared.altKeyHeld = false;
    await nextTick();

    expect(wrapper.find('[data-testid="alt-measure-cross-bridge"]').exists()).toBe(true);
    const bridge = wrapper.get('[data-testid="alt-measure-cross-bridge"]');
    const style = bridge.attributes('style') ?? '';
    const h = Number(/height:\s*([\d.]+)px/.exec(style)?.[1] ?? 0);
    expect(h).toBe(120);

    wrapper.unmount();
  });

  it('PR-SWIMVIEW-021: pin↔body bridge re-projects on gutter resize', async () => {
    const { nextTick } = await import('vue');
    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = createViewState(model);
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [
              { id: 'l1', name: 'Pinned', color: '#f00', utilization: 0.5 },
              { id: 'l2', name: 'Body', color: '#0f0', utilization: 0.5 },
            ],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        gutterWidth: 240,
        model,
        pinSourceModel: model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas' as const,
      },
      attachTo: document.body,
    });

    const stack = wrapper.find('.pr-swim-stack').element as HTMLElement;
    Object.defineProperty(stack, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 680, height: 220, right: 680, bottom: 220 }),
    });

    const canvases = wrapper.findAllComponents(SwimlaneCanvas);
    expect(canvases.length).toBe(2);
    let pinClientX = 400;
    type Bridge = { clientX: number; clientY: number; time: number } | null;
    type Exposed = { altMeasureBridgeEndpoint: () => Bridge };
    for (const c of canvases) {
      const exposed = (c.vm as unknown as { $: { exposed: Exposed } }).$.exposed;
      const isPin = c.attributes('data-testid') === 'pinned-canvas';
      vi.spyOn(exposed, 'altMeasureBridgeEndpoint').mockImplementation(() => ({
        clientX: isPin ? pinClientX : 480,
        clientY: isPin ? 30 : 150,
        time: isPin ? 400 : 200,
      }));
    }

    const shared = (wrapper.vm as unknown as { altMeasureShared: {
      anchorId: string | null;
      anchorSurface: 'strip' | 'body' | 'solo' | null;
      target: { eventId: string; time: number; surface: 'strip' | 'body' | 'solo' } | null;
      pinned: boolean;
      altKeyHeld: boolean;
    } }).altMeasureShared;
    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    shared.altKeyHeld = false;
    await nextTick();

    const bridge = wrapper.get('[data-testid="alt-measure-cross-bridge"]');
    const leftOf = () => Number(/left:\s*([\d.]+)px/.exec(bridge.attributes('style') ?? '')?.[1] ?? NaN);
    expect(leftOf()).toBe(400);

    pinClientX = 520;
    await wrapper.setProps({ gutterWidth: 300 });
    await nextTick();
    expect(leftOf()).toBe(520);

    wrapper.unmount();
  });

  it('PR-SWIMVIEW-021: pin↔body bridge survives when one edge is time-clipped', async () => {
    const { nextTick } = await import('vue');
    const {
      ALT_MEASURE_FIND_EVENT_KEY,
      ALT_MEASURE_SHARED_KEY,
      createAltMeasureShared,
    } = await import('./altMeasureShared');

    const roHandles: { fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
          this.fire();
        }
        fire() {
          if (!this.el) return;
          const wrap = this.el.closest('[data-testid="swimlane"]') as HTMLElement | null;
          const w = wrap?.clientWidth ?? 0;
          const h = wrap?.clientHeight ?? 0;
          if (w <= 0 || h <= 0) return;
          this.cb(
            [
              {
                target: this.el,
                devicePixelContentBoxSize: [{ inlineSize: w, blockSize: h }],
                contentBoxSize: [{ inlineSize: w, blockSize: h }],
                borderBoxSize: [],
                contentRect: this.el.getBoundingClientRect(),
              } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    // Clip the earlier edge (anchor end = 200) out of the window; later edge stays in.
    const view = { startTime: 300, endTime: 1000, scrollY: 0 };
    const pinnedModel = {
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true as const,
      processes: [
        {
          id: 'pinned',
          name: '',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
          ],
        },
      ],
    };
    const shared = createAltMeasureShared();
    const findEvent = (id: string) => {
      for (const t of model.processes[0]!.threads) {
        const ev = t.events.find((e) => e.id === id);
        if (ev) return ev;
      }
      return null;
    };
    const provide = {
      [ALT_MEASURE_SHARED_KEY as symbol]: shared,
      [ALT_MEASURE_FIND_EVENT_KEY as symbol]: findEvent,
    };
    const nullProps = {
      selectedEventId: null,
      hoveredEventId: null,
      searchQuery: '',
      measureMode: false,
      measureRange: null,
      preferRenderer: 'canvas' as const,
      view,
    };

    async function sizeAndRefresh(wrapper: ReturnType<typeof mount>, modelProp: unknown) {
      const wrap = wrapper.find('[data-testid="swimlane"]').element as HTMLElement;
      Object.defineProperty(wrap, 'clientWidth', { value: 400, configurable: true });
      Object.defineProperty(wrap, 'clientHeight', { value: 120, configurable: true });
      Object.defineProperty(wrap, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      const canvas = wrapper.find('[data-testid="swimlane-canvas"]').element as HTMLCanvasElement;
      Object.defineProperty(canvas, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      await wrapper.setProps({ model: modelProp as never });
      await nextTick();
      for (const ro of roHandles) ro.fire();
      await nextTick();
    }

    const strip = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model: pinnedModel,
        altMeasureRole: 'strip',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    const body = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model,
        altMeasureRole: 'body',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    await sizeAndRefresh(strip, { ...pinnedModel });
    await sizeAndRefresh(body, { ...model });

    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    shared.altKeyHeld = false;
    await nextTick();

    type Bridge = { clientX: number; clientY: number; time: number } | null;
    const stripEp = (
      strip.vm as unknown as { $: { exposed: { altMeasureBridgeEndpoint: () => Bridge } } }
    ).$.exposed.altMeasureBridgeEndpoint();
    const bodyEp = (
      body.vm as unknown as { $: { exposed: { altMeasureBridgeEndpoint: () => Bridge } } }
    ).$.exposed.altMeasureBridgeEndpoint();
    expect(stripEp).not.toBeNull();
    expect(bodyEp).not.toBeNull();
    // Earlier stick is clipped; local stick chrome may hide, but the bridge endpoint remains.
    expect(strip.find('[data-testid="alt-measure-stick-split"]').exists()).toBe(false);
    expect(body.find('[data-testid="alt-measure-stick-split"]').exists()).toBe(true);

    strip.unmount();
    body.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-024: strip/body pointerleave keeps ephemeral Alt target', async () => {
    const { nextTick } = await import('vue');
    const {
      ALT_MEASURE_FIND_EVENT_KEY,
      ALT_MEASURE_SHARED_KEY,
      createAltMeasureShared,
    } = await import('./altMeasureShared');

    const roHandles: { fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
          this.fire();
        }
        fire() {
          if (!this.el) return;
          const wrap = this.el.closest('[data-testid="swimlane"]') as HTMLElement | null;
          const w = wrap?.clientWidth ?? 0;
          const h = wrap?.clientHeight ?? 0;
          if (w <= 0 || h <= 0) return;
          this.cb(
            [
              {
                target: this.el,
                devicePixelContentBoxSize: [{ inlineSize: w, blockSize: h }],
                contentBoxSize: [{ inlineSize: w, blockSize: h }],
                borderBoxSize: [],
                contentRect: this.el.getBoundingClientRect(),
              } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    const pinnedModel = {
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true as const,
      processes: [
        {
          id: 'pinned',
          name: '',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
          ],
        },
      ],
    };
    const shared = createAltMeasureShared();
    const findEvent = (id: string) => {
      for (const t of model.processes[0]!.threads) {
        const ev = t.events.find((e) => e.id === id);
        if (ev) return ev;
      }
      return null;
    };
    const provide = {
      [ALT_MEASURE_SHARED_KEY as symbol]: shared,
      [ALT_MEASURE_FIND_EVENT_KEY as symbol]: findEvent,
    };
    const nullProps = {
      selectedEventId: null,
      hoveredEventId: null,
      searchQuery: '',
      measureMode: false,
      measureRange: null,
      preferRenderer: 'canvas' as const,
      view,
    };

    async function sizeAndRefresh(wrapper: ReturnType<typeof mount>, modelProp: unknown) {
      const wrap = wrapper.find('[data-testid="swimlane"]').element as HTMLElement;
      Object.defineProperty(wrap, 'clientWidth', { value: 400, configurable: true });
      Object.defineProperty(wrap, 'clientHeight', { value: 120, configurable: true });
      Object.defineProperty(wrap, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      const canvas = wrapper.find('[data-testid="swimlane-canvas"]').element as HTMLCanvasElement;
      Object.defineProperty(canvas, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      await wrapper.setProps({ model: modelProp as never });
      await nextTick();
      for (const ro of roHandles) ro.fire();
      await nextTick();
    }

    const strip = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model: pinnedModel,
        altMeasureRole: 'strip',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    const body = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model,
        altMeasureRole: 'body',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    await sizeAndRefresh(strip, { ...pinnedModel });
    await sizeAndRefresh(body, { ...model });

    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = false;
    shared.altKeyHeld = true;
    await nextTick();
    expect(shared.target?.eventId).toBe('eB');

    await strip.find('[data-testid="swimlane-canvas"]').trigger('pointerleave', {
      clientX: 10,
      clientY: -5,
      pointerId: 1,
    });
    await nextTick();
    expect(shared.target?.eventId).toBe('eB');
    expect(shared.anchorId).toBe('eA');

    await body.find('[data-testid="swimlane-canvas"]').trigger('pointerleave', {
      clientX: 10,
      clientY: -5,
      pointerId: 1,
    });
    await nextTick();
    expect(shared.target?.eventId).toBe('eB');

    // Solo still clears ephemeral live preview on leave.
    const soloShared = createAltMeasureShared();
    const soloProvide = {
      [ALT_MEASURE_SHARED_KEY as symbol]: soloShared,
      [ALT_MEASURE_FIND_EVENT_KEY as symbol]: findEvent,
    };
    const solo = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model,
        altMeasureRole: 'solo',
        pinnedLaneIds: [],
      },
      global: { provide: soloProvide },
      attachTo: document.body,
    });
    await sizeAndRefresh(solo, { ...model });
    soloShared.anchorId = 'eA';
    soloShared.anchorSurface = 'solo';
    soloShared.target = { eventId: 'eB', time: 400, surface: 'solo' };
    soloShared.pinned = false;
    soloShared.altKeyHeld = true;
    await nextTick();
    await solo.find('[data-testid="swimlane-canvas"]').trigger('pointerleave', {
      clientX: 10,
      clientY: -5,
      pointerId: 1,
    });
    await nextTick();
    expect(soloShared.anchorId).toBe('eA');
    expect(soloShared.target).toBeNull();

    strip.unmount();
    body.unmount();
    solo.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-024: no-pin SwimlaneView clears ephemeral Alt target on leave', async () => {
    const { nextTick } = await import('vue');
    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Lane',
              events: [
                { id: 'eA', name: 'a', startTime: 100, duration: 100 },
                { id: 'eB', name: 'b', startTime: 400, duration: 100 },
              ],
            },
          ],
        },
      ],
    };
    const view = createViewState(model);
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: [],
        model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas' as const,
      },
      attachTo: document.body,
    });

    expect(wrapper.find('[data-testid="pinned-canvas"]').exists()).toBe(false);
    const canvases = wrapper.findAllComponents(SwimlaneCanvas);
    expect(canvases.length).toBe(1);
    expect(canvases[0]!.props('altMeasureRole')).toBe('solo');

    const shared = (
      wrapper.vm as unknown as {
        altMeasureShared: {
          anchorId: string | null;
          anchorSurface: 'strip' | 'body' | 'solo' | null;
          target: { eventId: string; time: number; surface: 'strip' | 'body' | 'solo' } | null;
          pinned: boolean;
          altKeyHeld: boolean;
        };
      }
    ).altMeasureShared;
    shared.anchorId = 'eA';
    shared.anchorSurface = 'solo';
    shared.target = { eventId: 'eB', time: 400, surface: 'solo' };
    shared.pinned = false;
    shared.altKeyHeld = true;
    await nextTick();

    await wrapper.find('[data-testid="swimlane-canvas"]').trigger('pointerleave', {
      clientX: 10,
      clientY: -5,
      pointerId: 1,
    });
    await nextTick();
    expect(shared.anchorId).toBe('eA');
    expect(shared.target).toBeNull();

    wrapper.unmount();
  });

  it('PR-SWIMVIEW-022: free-cursor Alt target paints cursor line on strip and body', async () => {
    const { nextTick } = await import('vue');
    const {
      ALT_MEASURE_FIND_EVENT_KEY,
      ALT_MEASURE_SHARED_KEY,
      createAltMeasureShared,
    } = await import('./altMeasureShared');

    const roHandles: { fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
          this.fire();
        }
        fire() {
          if (!this.el) return;
          const wrap = this.el.closest('[data-testid="swimlane"]') as HTMLElement | null;
          const w = wrap?.clientWidth ?? 0;
          const h = wrap?.clientHeight ?? 0;
          if (w <= 0 || h <= 0) return;
          this.cb(
            [
              {
                target: this.el,
                devicePixelContentBoxSize: [{ inlineSize: w, blockSize: h }],
                contentBoxSize: [{ inlineSize: w, blockSize: h }],
                borderBoxSize: [],
                contentRect: this.el.getBoundingClientRect(),
              } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    const pinnedModel = {
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true as const,
      processes: [
        {
          id: 'pinned',
          name: '',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
          ],
        },
      ],
    };
    const shared = createAltMeasureShared();
    const findEvent = (id: string) => {
      for (const t of model.processes[0]!.threads) {
        const ev = t.events.find((e) => e.id === id);
        if (ev) return ev;
      }
      return null;
    };
    const provide = {
      [ALT_MEASURE_SHARED_KEY as symbol]: shared,
      [ALT_MEASURE_FIND_EVENT_KEY as symbol]: findEvent,
    };
    const nullProps = {
      selectedEventId: null,
      hoveredEventId: null,
      searchQuery: '',
      measureMode: false,
      measureRange: null,
      preferRenderer: 'canvas' as const,
      view,
    };

    async function sizeAndRefresh(wrapper: ReturnType<typeof mount>, modelProp: unknown) {
      const wrap = wrapper.find('[data-testid="swimlane"]').element as HTMLElement;
      Object.defineProperty(wrap, 'clientWidth', { value: 400, configurable: true });
      Object.defineProperty(wrap, 'clientHeight', { value: 120, configurable: true });
      Object.defineProperty(wrap, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      const canvas = wrapper.find('[data-testid="swimlane-canvas"]').element as HTMLCanvasElement;
      Object.defineProperty(canvas, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 120, right: 400, bottom: 120 }),
      });
      await wrapper.setProps({ model: modelProp as never });
      await nextTick();
      for (const ro of roHandles) ro.fire();
      await nextTick();
    }

    const strip = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model: pinnedModel,
        altMeasureRole: 'strip',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    const body = mount(SwimlaneCanvas, {
      props: {
        ...nullProps,
        model,
        altMeasureRole: 'body',
        pinnedLaneIds: ['l1'],
      },
      global: { provide },
      attachTo: document.body,
    });
    await sizeAndRefresh(strip, { ...pinnedModel });
    await sizeAndRefresh(body, { ...model });

    // Anchor on strip; free-cursor target captured on body.
    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: null, time: 500, surface: 'body' };
    shared.pinned = false;
    shared.altKeyHeld = true;
    await nextTick();

    expect(strip.find('[data-testid="alt-measure-cursor-line"]').exists()).toBe(true);
    expect(body.find('[data-testid="alt-measure-cursor-line"]').exists()).toBe(true);
    expect(strip.find('[data-testid="measure-label"]').text()).toBe('300 ns');
    expect(strip.find('[data-testid="alt-measure-stick-anchor"]').exists()).toBe(true);
    expect(body.find('[data-testid="measure-label"]').exists()).toBe(false);
    expect(body.find('[data-testid="alt-measure-stick-anchor"]').exists()).toBe(false);

    strip.unmount();
    body.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-023: collapse or pin-set change clears Alt-measure session', async () => {
    const { nextTick } = await import('vue');
    const model = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Pinned',
              events: [{ id: 'eA', name: 'a', startTime: 100, duration: 100 }],
            },
            {
              id: 'l2',
              name: 'Body',
              events: [{ id: 'eB', name: 'b', startTime: 400, duration: 100 }],
            },
          ],
        },
      ],
    };
    const view = createViewState(model);
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [
              { id: 'l1', name: 'Pinned', color: '#f00', utilization: 0.5 },
              { id: 'l2', name: 'Body', color: '#0f0', utilization: 0.5 },
            ],
          },
        ],
        collapsedIds: [],
        pinnedLaneIds: ['l1'],
        model,
        pinSourceModel: model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas' as const,
      },
      attachTo: document.body,
    });

    const shared = (
      wrapper.vm as unknown as {
        altMeasureShared: {
          anchorId: string | null;
          anchorSurface: 'strip' | 'body' | 'solo' | null;
          target: { eventId: string; time: number; surface: 'strip' | 'body' | 'solo' } | null;
          pinned: boolean;
          altKeyHeld: boolean;
        };
      }
    ).altMeasureShared;
    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    shared.altKeyHeld = false;
    await nextTick();
    expect(shared.anchorId).toBe('eA');

    await wrapper.setProps({ collapsedIds: ['card0'] });
    await nextTick();
    expect(shared.anchorId).toBeNull();
    expect(shared.target).toBeNull();
    expect(shared.pinned).toBe(false);

    shared.anchorId = 'eA';
    shared.anchorSurface = 'strip';
    shared.target = { eventId: 'eB', time: 400, surface: 'body' };
    shared.pinned = true;
    await nextTick();

    await wrapper.setProps({ pinnedLaneIds: [] });
    await nextTick();
    expect(shared.anchorId).toBeNull();
    expect(shared.target).toBeNull();
    expect(shared.pinned).toBe(false);

    wrapper.unmount();
  });

  it('PR-SWIMVIEW-019: pinned strip stays when ancestor Card is collapsed', () => {
    const fullModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'card0',
          name: 'Card0',
          threads: [
            {
              id: 'l1',
              name: 'Lane',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 10 }],
            },
          ],
        },
      ],
    };
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00', utilization: 0.5 }],
          },
        ],
        collapsedIds: ['card0'],
        pinnedLaneIds: ['l1'],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [{ id: 'card0', name: 'Card0', threads: [] }],
        },
        pinSourceModel: fullModel,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
    });
    expect(wrapper.find('[data-testid="pinned-strip"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="pinned-canvas"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="pinned-gutter"]').find('[data-testid="gutter-lane-l1"]').exists()).toBe(
      true,
    );
    // Collapsed Card spacer only in body — no original leaf row.
    expect(wrapper.get('.pr-swim-row--body').find('[data-testid="gutter-lane-l1"]').exists()).toBe(false);
  });

  it('PR-SWIMVIEW-010: expanded Card shows metric select; collapsed hides it', () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const baseProps = {
      groups: [
        {
          id: 'card0',
          name: 'Card0',
          lanes: [{ id: 'l1', name: 'Lane', color: '#f00' }],
        },
      ],
      model: {
        minTime: 0,
        maxTime: 1000,
        processes: [{ id: 'card0', name: 'Card0', threads: [{ id: 'l1', name: 'Lane', events: [] }] }],
      },
      view,
      selectedEventId: null,
      hoveredEventId: null,
      searchQuery: '',
      gutterMetricOptionsByCard: { card0: ['clockCycle', 'utilization'] as GutterMetric[] },
      gutterMetricByCard: { card0: 'clockCycle' as GutterMetric },
    };

    const expanded = mount(SwimlaneView, { props: { ...baseProps, collapsedIds: [] } });
    expect(expanded.find('[data-testid="card-metric-select"]').exists()).toBe(true);

    const collapsed = mount(SwimlaneView, { props: { ...baseProps, collapsedIds: ['card0'] } });
    expect(collapsed.find('[data-testid="card-metric-select"]').exists()).toBe(false);
  });

  it('PR-SWIMVIEW-010: metric select falls back when the stored metric is not offered', () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00' }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [{ id: 'card0', name: 'Card0', threads: [{ id: 'l1', name: 'Lane', events: [] }] }],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        gutterMetricOptionsByCard: { card0: ['utilization'] as GutterMetric[] },
        gutterMetricByCard: { card0: 'clockCycle' as GutterMetric },
      },
    });
    expect(wrapper.get('[data-testid="card-metric-select"]').attributes('data-value')).toBe('utilization');

    const both = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00' }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [{ id: 'card0', name: 'Card0', threads: [{ id: 'l1', name: 'Lane', events: [] }] }],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        gutterMetricOptionsByCard: { card0: ['clockCycle', 'utilization'] as GutterMetric[] },
        gutterMetricByCard: { card0: 'missing' as GutterMetric },
      },
    });
    expect(both.get('[data-testid="card-metric-select"]').attributes('data-value')).toBe('utilization');
  });

  it('PR-SWIMVIEW-011: metric select emits update:gutter-metric without toggle-group', async () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00' }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [{ id: 'card0', name: 'Card0', threads: [{ id: 'l1', name: 'Lane', events: [] }] }],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        gutterMetricOptionsByCard: { card0: ['clockCycle', 'utilization'] as GutterMetric[] },
        gutterMetricByCard: { card0: 'clockCycle' as GutterMetric },
      },
    });

    await wrapper.get('[data-testid="card-metric-select"] .pr-metric-select__trigger').trigger('click');
    const opt = document.querySelector('[data-testid="card-metric-option-utilization"]') as HTMLElement | null;
    expect(opt).toBeTruthy();
    opt!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(wrapper.emitted('update:gutter-metric')).toEqual([[{ cardId: 'card0', metric: 'utilization' }]]);
    expect(wrapper.emitted('toggle-group')).toBeUndefined();

    // Keyboard on the metric control must not collapse the Card (Enter/Space).
    await wrapper.get('[data-testid="card-metric-select"] .pr-metric-select__trigger').trigger('keydown', {
      key: 'Enter',
    });
    await wrapper.get('[data-testid="card-metric-select"] .pr-metric-select__trigger').trigger('keydown', {
      key: ' ',
    });
    expect(wrapper.emitted('toggle-group')).toBeUndefined();
  });

  it('PR-SWIMVIEW-012: per-Card metric selection is independent', () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          { id: 'card0', name: 'Card0', lanes: [] },
          { id: 'card1', name: 'Card1', lanes: [] },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            { id: 'card0', name: 'Card0', threads: [] },
            { id: 'card1', name: 'Card1', threads: [] },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        gutterMetricOptionsByCard: {
          card0: ['utilization'] as GutterMetric[],
          card1: ['clockCycle', 'utilization'] as GutterMetric[],
        },
        gutterMetricByCard: { card0: 'utilization' as GutterMetric, card1: 'clockCycle' as GutterMetric },
      },
    });

    const selects = wrapper.findAll('[data-testid="card-metric-select"]');
    expect(selects).toHaveLength(2);
    expect(selects[0]!.attributes('data-value')).toBe('utilization');
    expect(selects[1]!.attributes('data-value')).toBe('clockCycle');
  });

  it('localizes Card metric selector labels for en locale', async () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card0',
            name: 'Card0',
            lanes: [{ id: 'l1', name: 'Lane', color: '#f00' }],
          },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [{ id: 'card0', name: 'Card0', threads: [{ id: 'l1', name: 'Lane', events: [] }] }],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        locale: 'en',
        gutterMetricOptionsByCard: {
          card0: ['clockCycle', 'utilization'] as GutterMetric[],
        },
        gutterMetricByCard: { card0: 'clockCycle' as GutterMetric },
      },
    });

    const select = wrapper.get('[data-testid="card-metric-select"]');
    expect(select.text()).toContain('Clock Cycle');
    expect(select.get('.pr-metric-select__trigger').attributes('aria-label')).toBe(
      'Gutter metric for Card0',
    );
    await select.get('.pr-metric-select__trigger').trigger('click');
    expect(document.querySelector('[data-testid="card-metric-option-cacheHit"]')).toBeNull();
    expect(document.querySelector('[data-testid="card-metric-option-task"]')).toBeNull();
    expect(document.querySelector('[data-testid="card-metric-option-utilization"]')?.textContent).toBe(
      'Utilization',
    );
  });

  it('PR-SWIMVIEW-036: scroll-y bakes into card-strip top before view.scrollY catches up', async () => {
    const tallLanes = Array.from({ length: 30 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const tallThreads = tallLanes.map((l) => ({
      id: l.id,
      name: l.name,
      events: [{ id: `${l.id}-e`, name: 'e', startTime: 0, duration: 100 }],
    }));
    const view = createViewState({
      minTime: 0,
      maxTime: 1000,
      processes: [],
    });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          { id: 'card0', name: 'Card0', lanes: tallLanes },
          { id: 'card1', name: 'Card1', lanes: [] },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            { id: 'card0', name: 'Card0', threads: tallThreads },
            { id: 'card1', name: 'Card1', threads: [] },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });

    const gutter = wrapper.get('[data-testid="lane-gutter"]').element as HTMLElement;
    let scrollTop = 0;
    Object.defineProperty(gutter, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(gutter, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(gutter, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v;
      },
    });

    // Parent view.scrollY still 0 — sync must not wait for it.
    expect(view.scrollY).toBe(0);
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 120);

    expect(scrollTop).toBe(120);
    // Card strips bake scrollY into `top` (no container transform): card1 header sits
    // at y = 40 (header) + 30 · 22 (lanes) = 700 → top = 700 − 120 = 580.
    expect(wrapper.get('[data-testid="card-strip-card1"]').attributes('style')).toContain(
      'top: 580px',
    );
    // Body clientHeight is 0 here, so the strip window is not applied and card0 stays mounted.
    expect(wrapper.find('[data-testid="card-strip-card0"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="card-strip-card0"]').attributes('style')).toContain(
      'top: -120px',
    );
    // In-flight ease frames do not clone parent view-state (PR-SWIMVIEW-032).
    expect(wrapper.emitted('update:scrollY')).toBeFalsy();
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 120, true);
    expect(wrapper.emitted('update:scrollY')?.at(-1)?.[0]).toBe(120);
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-049: lane-scroll ease drops gutter hits, then resolves the row under the pointer', async () => {
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: [{ id: 'l0', name: 'L0', color: '#f00' }] }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: [{ id: 'l0', name: 'L0', events: [{ id: 'e', name: 'e', startTime: 0, duration: 10 }] }],
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const stack = wrapper.get('.pr-swim-stack').element;
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 8, clientY: 8 }));
    const lane = wrapper.get('[data-testid="gutter-lane-l0"]').element;
    const fromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(lane);

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40, false);
    expect(stack.classList.contains('pr-swim-stack--lane-scrolling')).toBe(true);
    expect(wrapper.emitted('hover-lane')).toBeFalsy();

    const canvas = wrapper.findComponent(SwimlaneCanvas);
    const exposed = (
      canvas.vm as unknown as { $: { exposed: { handleWheel: (e: WheelEvent) => void } } }
    ).$.exposed;
    const spy = vi.spyOn(exposed, 'handleWheel');
    await wrapper.get('[data-testid="lane-gutter"]').trigger('wheel', { deltaY: 40, deltaX: 0 });
    expect(spy).toHaveBeenCalled();

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 48, true);
    expect(stack.classList.contains('pr-swim-stack--lane-scrolling')).toBe(false);
    expect(wrapper.emitted('hover-lane')?.at(-1)?.[0]).toBe('l0');

    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-swim-stack--lane-scrolling :deep\(\.pr-body-gutter\)::after/);
    expect(src).not.toMatch(/\.pr-body-gutter \*\s*\{[^}]*pointer-events:\s*none/);

    fromPoint.mockRestore();
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-050: card strips outside the viewport unmount unless focused', async () => {
    const tallThreads = Array.from({ length: 30 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      events: [{ id: `${i}-e`, name: 'e', startTime: 0, duration: 100 }],
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          { id: 'card0', name: 'Card0', lanes: tallThreads.map((t) => ({ ...t, color: '#f00' })) },
          { id: 'card1', name: 'Card1', lanes: [] },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            { id: 'card0', name: 'Card0', threads: tallThreads },
            { id: 'card1', name: 'Card1', threads: [] },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 1, false);
    expect(wrapper.find('[data-testid="card-strip-card0"]').exists()).toBe(true);
    // card1 header is at y = 40 + 30*22 = 700, past 200 + 240 overscan.
    expect(wrapper.find('[data-testid="card-strip-card1"]').exists()).toBe(false);

    const card0 = wrapper.get('[data-testid="card-strip-card0"]').element as HTMLElement;
    card0.focus();
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 2000, false);
    expect(wrapper.find('[data-testid="card-strip-card0"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="card-strip-card0"]').attributes('style')).toContain('top: -2000px');
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-050: a body resize re-windows card strips without another scroll', async () => {
    const roHandles: { el: Element | null; fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
        }
        fire() {
          if (!this.el) return;
          this.cb(
            [{ target: this.el } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const tallThreads = Array.from({ length: 30 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      events: [{ id: `${i}-e`, name: 'e', startTime: 0, duration: 100 }],
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          { id: 'card0', name: 'Card0', lanes: tallThreads.map((t) => ({ ...t, color: '#f00' })) },
          { id: 'card1', name: 'Card1', lanes: [] },
        ],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            { id: 'card0', name: 'Card0', threads: tallThreads },
            { id: 'card1', name: 'Card1', threads: [] },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 1, false);
    // card1 header is at y = 40 + 30*22 = 700, past 200 + 240 overscan.
    expect(wrapper.find('[data-testid="card-strip-card1"]').exists()).toBe(false);

    Object.defineProperty(body, 'clientHeight', { value: 800, configurable: true });
    const bodyRO = roHandles.find((h) => h.el === body);
    expect(bodyRO).toBeTruthy();
    bodyRO!.fire();
    await nextTick();
    expect(wrapper.find('[data-testid="card-strip-card1"]').exists()).toBe(true);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-051: gutter window scroll is content Y under the overview pad', async () => {
    const roHandles: { el: Element | null; fire: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        el: Element | null = null;
        constructor(private cb: ResizeObserverCallback) {
          roHandles.push(this);
        }
        observe(el: Element) {
          this.el = el;
        }
        fire() {
          if (!this.el) return;
          this.cb(
            [{ target: this.el } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const nTracks = 11;
    const pad = OVERVIEW_HEADER_H + nTracks * OVERVIEW_LANE_H;
    const bandH = LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT;
    const groups = Array.from({ length: 20 }, (_, i) => ({
      id: `c${i}`,
      name: `Card${i}`,
      lanes: [{ id: `l${i}`, name: `L${i}`, color: '#f00' }],
    }));
    const overviewSeries = Array.from({ length: nTracks }, (_, i) => ({
      id: `ov${i}`,
      label: `OV${i}`,
      points: [{ t: 0, v: 1 }, { t: 1000, v: 2 }],
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups,
        collapsedIds: [],
        overviewSeries,
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: groups.map((g) => ({
            id: g.id,
            name: g.name,
            threads: [{ id: `l${g.id}`, name: g.name, events: [] }],
          })),
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 400, configurable: true });
    roHandles.find((h) => h.el === body)?.fire();
    await nextTick();

    const scrollY = 1000;
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', scrollY, false);
    await nextTick();
    expect(wrapper.findComponent(LaneGutter).props('scrollY')).toBe(scrollY - pad);
    // Card 11 sits in the top pad−overscan of the visible content. Wrap scroll would spacer it.
    const card11Y = 11 * bandH;
    expect(card11Y + bandH).toBeLessThan(scrollY - 240);
    expect(card11Y + bandH).toBeGreaterThan(scrollY - pad);
    expect(wrapper.find('[data-testid="gutter-group-c11"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="gutter-group-c0"]').exists()).toBe(false);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-033: collapse tween clamps liveScrollY to visual content height', async () => {
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued.push(cb);
      return queued.length;
    });
    const children = Array.from({ length: 20 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      events: [{ id: `e${i}`, name: 'e', startTime: 0, duration: 10 }],
    }));
    const model = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'card',
          name: 'Card',
          threads: [{ id: 'core', name: 'Core', events: [] as { id: string; name: string; startTime: number; duration: number }[], children }],
        },
      ],
    };
    const view = createViewState(model);
    view.scrollY = 10_000;
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [
          {
            id: 'card',
            name: 'Card',
            lanes: [{ id: 'core', name: 'Core', color: '#888' }, ...children.map((t) => ({ id: t.id, name: t.name, color: '#888' }))],
          },
        ],
        collapsedIds: [],
        model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas',
      },
    });
    await nextTick();
    const gutter = wrapper.get('[data-testid="lane-gutter"]').element as HTMLElement;
    // liveScrollY starts at the overscrolled parent value.
    expect(gutter.scrollTop).toBe(10_000);

    await wrapper.setProps({
      collapseAnim: { groupId: 'core', visible: 0.5, hiddenHeight: 20 * 22 },
    });
    await nextTick();
    // The collapse shrinks content; liveScrollY / gutter clamp to the visual height.
    const clamped = gutter.scrollTop;
    expect(clamped).toBeLessThan(10_000);
    expect(clamped).toBeLessThan(800);

    for (const cb of queued.splice(0)) cb(0);
    gutter.scrollTop = clamped + 24;
    await wrapper.get('[data-testid="lane-gutter"]').trigger('scroll');
    expect(wrapper.emitted('update:scrollY')?.at(-1)?.[0]).toBe(clamped + 24);
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('PR-SWIMVIEW-033: a shorter model clamps liveScrollY', async () => {
    const processes = Array.from({ length: 20 }, (_, i) => ({
      id: `card${i}`,
      name: `Card${i}`,
      threads: [{ id: `l${i}`, name: 'Lane', events: [] as { id: string; name: string; startTime: number; duration: number }[] }],
    }));
    const model = { minTime: 0, maxTime: 100, processes };
    const view = createViewState(model);
    view.scrollY = 10_000;
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: processes.map((p) => ({ id: p.id, name: p.name, lanes: [{ id: p.threads[0]!.id, name: 'Lane', color: '#888' }] })),
        collapsedIds: [],
        model,
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
        preferRenderer: 'canvas',
      },
    });
    await nextTick();
    const gutter = wrapper.get('[data-testid="lane-gutter"]').element as HTMLElement;
    expect(gutter.scrollTop).toBe(10_000);
    await wrapper.setProps({ model: { ...model, processes: processes.slice(0, 1) } });
    await nextTick();
    expect(gutter.scrollTop).toBeLessThan(10_000);
    expect(wrapper.emitted('update:scrollY')?.at(-1)).toEqual([gutter.scrollTop]);
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-037: overlay scrollbar stays hidden until a body scroll-y starts', async () => {
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    expect(wrapper.find('.pr-body-scrollbar--visible').exists()).toBe(false);

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await nextTick();
    expect(wrapper.get('[data-testid="body-scrollbar"]').classes()).toContain(
      'pr-body-scrollbar--visible',
    );
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-038: after scroll settles, scrollbar fades out', async () => {
    vi.useFakeTimers();
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40, true);
    await nextTick();
    expect(wrapper.get('[data-testid="body-scrollbar"]').classes()).toContain(
      'pr-body-scrollbar--visible',
    );

    await vi.advanceTimersByTimeAsync(1999);
    expect(wrapper.get('[data-testid="body-scrollbar"]').classes()).toContain(
      'pr-body-scrollbar--visible',
    );
    await vi.advanceTimersByTimeAsync(1);
    await nextTick();
    expect(wrapper.get('[data-testid="body-scrollbar"]').classes()).not.toContain(
      'pr-body-scrollbar--visible',
    );

    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-body-scrollbar\s*\{[^}]*transition:\s*opacity\s+500ms/s);

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('PR-SWIMVIEW-039: overlay scrollbar paints above Card strips', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-body-scrollbar\s*\{[^}]*z-index:\s*9/s);
    expect(src).toMatch(/\.pr-body-scrollbar\s*\{[^}]*width:\s*12px/s);
    expect(src).toMatch(/\.pr-card-strips\s*\{[^}]*z-index:\s*8/s);
    expect(src).toMatch(/\.pr-body-scrollbar--visible\s*\{[^}]*pointer-events:\s*auto/s);
  });

  it('PR-SWIMVIEW-045: hovering the visible scrollbar cancels auto-hide', async () => {
    vi.useFakeTimers();
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40, true);
    await nextTick();
    const bar = wrapper.get('[data-testid="body-scrollbar"]');
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');

    await bar.trigger('pointerenter');
    await vi.advanceTimersByTimeAsync(5000);
    await nextTick();
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');

    await bar.trigger('pointerleave');
    await vi.advanceTimersByTimeAsync(1999);
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');
    await vi.advanceTimersByTimeAsync(1);
    await nextTick();
    expect(bar.classes()).not.toContain('pr-body-scrollbar--visible');

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('PR-SWIMVIEW-046: scrollbar appearing under a parked pointer cancels auto-hide', async () => {
    vi.useFakeTimers();
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    // Scroll once so the overlay mounts, then park the pointer on its rect without enter.
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await nextTick();
    const bar = wrapper.get('[data-testid="body-scrollbar"]');
    vi.spyOn(bar.element, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 0,
      width: 12,
      height: 200,
      top: 0,
      left: 100,
      right: 112,
      bottom: 200,
      toJSON: () => ({}),
    } as DOMRect);
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 106, clientY: 80 }));

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 80);
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 80, true);
    await nextTick();
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');

    await vi.advanceTimersByTimeAsync(5000);
    await nextTick();
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');

    // Leave without pointerleave (parked path never entered) — hide must resume.
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 50, clientY: 80 }));
    await vi.advanceTimersByTimeAsync(1999);
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');
    await vi.advanceTimersByTimeAsync(1);
    await nextTick();
    expect(bar.classes()).not.toContain('pr-body-scrollbar--visible');

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('PR-SWIMVIEW-041: no-op settled scroll-y does not reveal the scrollbar', async () => {
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    // Same Y settle — mirrors beginMarquee → endMarquee → settleMarqueeOverscroll.
    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 0, true);
    await nextTick();
    expect(wrapper.find('.pr-body-scrollbar--visible').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-040: visible scrollbar thumb drag drives body scrollY', async () => {
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    const canvas = wrapper.findComponent(SwimlaneCanvas);
    await canvas.vm.$emit('scroll-y', 10);
    await nextTick();
    const bar = wrapper.get('[data-testid="body-scrollbar"]');
    expect(bar.classes()).toContain('pr-body-scrollbar--visible');

    const barEl = bar.element as HTMLElement;
    vi.spyOn(barEl, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: 0,
      bottom: 300,
      right: 8,
      width: 8,
      height: 200,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });

    await bar.trigger('pointerdown', { button: 0, clientY: 110, pointerId: 1 });
    await bar.trigger('pointermove', { button: 0, clientY: 160, pointerId: 1 });
    await bar.trigger('pointerup', { button: 0, clientY: 160, pointerId: 1 });
    await nextTick();

    const settled = wrapper.emitted('update:scrollY');
    expect(settled?.length).toBeGreaterThan(0);
    expect(settled!.at(-1)![0] as number).toBeGreaterThan(10);
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-042: clearing overflow resets scrollbar visibility before remount', async () => {
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await nextTick();
    expect(wrapper.get('[data-testid="body-scrollbar"]').classes()).toContain(
      'pr-body-scrollbar--visible',
    );

    // Collapse removes overflow → thumb null → unmount; visibility must clear.
    await wrapper.setProps({ collapsedIds: ['card0'] });
    await nextTick();
    expect(wrapper.find('[data-testid="body-scrollbar"]').exists()).toBe(false);

    // Remount without a new scroll-y must not flash --visible (PR-SWIMVIEW-037).
    await wrapper.setProps({ collapsedIds: [] });
    await nextTick();
    expect(wrapper.find('[data-testid="body-scrollbar"]').exists()).toBe(true);
    expect(wrapper.find('.pr-body-scrollbar--visible').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SWIMVIEW-043: visible scrollbar strip forwards wheel to the body canvas', async () => {
    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(
      /data-testid="body-scrollbar"[\s\S]*?@wheel\.prevent="onStripWheel"/,
    );
  });

  it('PR-SWIMVIEW-044: overflow end mid-drag settles canvas scroll', async () => {
    const tallLanes = Array.from({ length: 40 }, (_, i) => ({
      id: `l${i}`,
      name: `L${i}`,
      color: '#f00',
      utilization: 0.5,
    }));
    const view = createViewState({ minTime: 0, maxTime: 1000, processes: [] });
    const wrapper = mount(SwimlaneView, {
      props: {
        groups: [{ id: 'card0', name: 'Card0', lanes: tallLanes }],
        collapsedIds: [],
        model: {
          minTime: 0,
          maxTime: 1000,
          processes: [
            {
              id: 'card0',
              name: 'Card0',
              threads: tallLanes.map((l) => ({ id: l.id, name: l.name, events: [] })),
            },
          ],
        },
        view,
        selectedEventId: null,
        hoveredEventId: null,
        searchQuery: '',
      },
      attachTo: document.body,
    });
    const body = wrapper.get('[data-testid="swim-body"]').element as HTMLElement;
    Object.defineProperty(body, 'clientHeight', { value: 200, configurable: true });

    await wrapper.findComponent(SwimlaneCanvas).vm.$emit('scroll-y', 40);
    await nextTick();
    const bar = wrapper.get('[data-testid="body-scrollbar"]');
    const barEl = bar.element as HTMLElement;
    vi.spyOn(barEl, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: 0,
      bottom: 300,
      right: 8,
      width: 8,
      height: 200,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });

    await bar.trigger('pointerdown', { button: 0, clientY: 120, pointerId: 1 });
    await bar.trigger('pointermove', { button: 0, clientY: 150, pointerId: 1 });
    // In-flight drag uses non-settled driveScrollY — parent scrollY not cloned yet.
    expect(wrapper.emitted('update:scrollY')).toBeFalsy();

    // Collapse under an open drag — strip unmounts; settle so overlayScrollActive clears.
    await wrapper.setProps({ collapsedIds: ['card0'] });
    await nextTick();
    expect(wrapper.find('[data-testid="body-scrollbar"]').exists()).toBe(false);
    expect(wrapper.emitted('update:scrollY')?.at(-1)?.[0]).toBe(0);

    const src = (await import('./SwimlaneView.vue?raw')).default as string;
    expect(src).toMatch(
      /wasDragging[\s\S]*?applyScrollbarScrollY\(liveScrollY\.value,\s*true\)/,
    );
    wrapper.unmount();
  });

  describe('PR-SWIMVIEW-048 CounterHoverTip host', () => {
    const roHandles: { fire: () => void }[] = [];
    beforeEach(() => {
      roHandles.length = 0;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          private el: Element | null = null;
          constructor(private cb: ResizeObserverCallback) {
            roHandles.push(this);
          }
          observe(el: Element) {
            this.el = el;
            this.fire();
          }
          fire() {
            if (!this.el) return;
            const wrap = this.el.closest('[data-testid="swimlane"]') as HTMLElement | null;
            const w = wrap?.clientWidth ?? 0;
            const h = wrap?.clientHeight ?? 0;
            if (w <= 0 || h <= 0) return;
            this.cb(
              [
                {
                  target: this.el,
                  devicePixelContentBoxSize: [{ inlineSize: w, blockSize: h }],
                  contentBoxSize: [{ inlineSize: w, blockSize: h }],
                  borderBoxSize: [],
                  contentRect: this.el.getBoundingClientRect(),
                } as unknown as ResizeObserverEntry,
              ],
              this as unknown as ResizeObserver,
            );
          }
          disconnect() {}
          unobserve() {}
        },
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('PR-SWIMVIEW-048: CounterTrack hover mounts teleported tip with arg rows', async () => {
      const model = {
        minTime: 0,
        maxTime: 20_000,
        processes: [
          {
            id: 'p-counter-22',
            name: 'AIV0_UB_UTILIZATION (memory_utilization)',
            threads: [
              {
                id: 'counter-22-Utilization (%)',
                name: 'Utilization (%)',
                events: [],
                counter: {
                  points: [
                    {
                      t: 5_000,
                      v: 2,
                      values: { 'Utilization (%)': 2, 'Using Bytes (KB)': 0.05 },
                    },
                    {
                      t: 10_000,
                      v: 3,
                      values: { 'Utilization (%)': 3, 'Using Bytes (KB)': 0.04 },
                    },
                  ],
                  yMax: 3,
                  colorHex: '#E7434A',
                },
              },
            ],
          },
        ],
      };
      const view = createViewState(model);
      const wrapper = mount(SwimlaneView, {
        props: {
          groups: [],
          collapsedIds: [],
          model,
          view: { ...view, startTime: 0, endTime: 20_000, scrollY: 0 },
          selectedEventId: null,
          hoveredEventId: null,
          searchQuery: '',
          preferRenderer: 'canvas',
        },
        attachTo: document.body,
      });
      await nextTick();
      for (const w of wrapper.findAll('[data-testid="swimlane"]')) {
        const el = w.element as HTMLElement;
        Object.defineProperty(el, 'clientWidth', { value: 400, configurable: true });
        Object.defineProperty(el, 'clientHeight', { value: 200, configurable: true });
        Object.defineProperty(el, 'getBoundingClientRect', {
          value: () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 }),
        });
      }
      for (const ro of roHandles) ro.fire();
      await nextTick();

      const canvas = wrapper.findAll('[data-testid="swimlane-canvas"]').at(-1)!;
      Object.defineProperty(canvas.element, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 }),
      });

      // Header 40px + mid of counter lane.
      const y = 40 + COUNTER_LANE_HEIGHT / 2;
      await canvas.trigger('pointermove', { clientX: 150, clientY: y, pointerId: 1 });
      await nextTick();

      const tip = document.querySelector('[data-testid="counter-hover-tooltip"]') as HTMLElement | null;
      expect(tip).not.toBeNull();
      // No title — series name lives in the value row only.
      expect(tip!.querySelector('[data-testid="counter-hover-name"]')).toBeNull();
      const timeRow = tip!.querySelector('[data-testid="counter-hover-time"]');
      expect(timeRow).not.toBeNull();
      expect(timeRow!.textContent).toMatch(/Sample Time/);
      expect((timeRow!.textContent ?? '').length).toBeGreaterThan(4);
      const rowEls = [...tip!.querySelectorAll('[data-testid="counter-hover-row"]')];
      const rows = rowEls.map((el) => el.textContent ?? '');
      // Single leaf: only the hovered series (sibling args on `values` omitted).
      expect(rowEls).toHaveLength(1);
      expect(rows[0]).toMatch(/Utilization \(%\)/);
      expect(rows[0]).toMatch(/2%/);
      // No bold/swatch — nothing to contrast when the tip has one series row.
      expect(rowEls[0]!.classList.contains('is-active')).toBe(false);
      expect(rowEls[0]!.querySelector('.pr-counter-hover-tip__swatch')).toBeNull();
      // Inline fixed positioning so Teleport→body stays visible without waiting on CSS.
      expect(tip!.style.position).toBe('fixed');
      expect(tip!.style.left).toBe('162px');
      expect(tip!.style.top).toBe(`${y + 12}px`);

      // Clip box is fixed+overflow:hidden; dots/link are absolute inside it so
      // off-track samples can render partially at the track edge.
      const clip = document.querySelector(
        '[data-testid="counter-hover-clip"]',
      ) as HTMLElement | null;
      expect(clip).not.toBeNull();
      expect(clip!.style.position).toBe('fixed');
      expect(clip!.style.overflow).toBe('hidden');
      // Sample (white outline 10px) + hold (opaque series disc = inner hole 6px, no ring)
      // + white link from sample outer edge → hold outer edge (not through centers).
      const sample = document.querySelector(
        '[data-testid="counter-hover-sample"]',
      ) as HTMLElement | null;
      expect(sample).not.toBeNull();
      expect(sample!.style.position).toBe('absolute');
      expect(sample!.style.left).toBe('100px');
      expect(sample!.style.background).toMatch(/transparent/i);
      expect(sample!.style.border).toMatch(/#fff|rgb\(255,\s*255,\s*255\)/i);
      expect(sample!.style.width).toBe('10px');
      const hold = document.querySelector('[data-testid="counter-hover-dot"]') as HTMLElement | null;
      expect(hold).not.toBeNull();
      expect(hold!.style.left).toBe('150px');
      expect(hold!.style.background.toLowerCase()).toMatch(/#e7434a|rgb\(231,\s*67,\s*74\)/i);
      expect(hold!.style.border).toMatch(/^(none|$)/i);
      expect(hold!.style.position).toBe('absolute');
      expect(hold!.style.width).toBe('6px');
      expect(hold!.style.height).toBe('6px');
      const link = document.querySelector(
        '[data-testid="counter-hover-link"]',
      ) as HTMLElement | null;
      expect(link).not.toBeNull();
      // Centers 100→150; sampleR=5, holdR=3 → left=105, width=42.
      expect(link!.style.position).toBe('absolute');
      expect(link!.style.left).toBe('105px');
      expect(link!.style.width).toBe('42px');
      expect(link!.style.borderTop).toMatch(/#fff|rgb\(255,\s*255,\s*255\)/i);

      // Same lane hit, but a short iframe: tip must flip above/left instead of cropping.
      // Horizontal flip anchors via CSS `right`; vertical pin uses `top` (tip taller than
      // room above the pointer in this fixture — placeFixedTip pins to pad).
      Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: y + 30, configurable: true });
      await canvas.trigger('pointermove', { clientX: 380, clientY: y, pointerId: 1 });
      await nextTick();
      const clipped = document.querySelector(
        '[data-testid="counter-hover-tooltip"]',
      ) as HTMLElement | null;
      expect(clipped).not.toBeNull();
      expect(clipped!.style.left).toBe('auto');
      expect(clipped!.style.bottom).toBe('auto');
      expect(Number.parseFloat(clipped!.style.right)).toBe(400 - (380 - 12));
      expect(Number.parseFloat(clipped!.style.top)).toBe(4);

      await canvas.trigger('pointerleave', { clientX: 0, clientY: 0 });
      await nextTick();
      expect(document.querySelector('[data-testid="counter-hover-tooltip"]')).toBeNull();
      expect(document.querySelector('[data-testid="counter-hover-dot"]')).toBeNull();
      expect(document.querySelector('[data-testid="counter-hover-sample"]')).toBeNull();
      expect(document.querySelector('[data-testid="counter-hover-link"]')).toBeNull();
      wrapper.unmount();
    });

    it('PR-SWIMVIEW-048: KB / percent tip values cap at 2 decimal places', () => {
      const tip = mount(CounterHoverTip, {
        props: {
          sampleTimeLabel: '5 µs',
          activeLabel: 'Utilization (%)',
          rows: [
            { label: 'Utilization (%)', value: '12.35%', color: '#3D64AD' },
            { label: 'Using Bytes (KB)', value: '12.35 KB', color: '#5A7EC4' },
          ],
          stylePos: { position: 'fixed', left: '0px', top: '0px' },
        },
      });
      expect(tip.find('[data-testid="counter-hover-name"]').exists()).toBe(false);
      expect(tip.get('[data-testid="counter-hover-time"]').text()).toMatch(/Sample Time\s*5 µs/);
      const rows = tip.findAll('[data-testid="counter-hover-row"]');
      expect(rows[0]!.text()).toMatch(/Utilization \(%\)\s*12\.35%/);
      expect(rows[1]!.text()).toMatch(/Using Bytes \(KB\)\s*12\.35 KB/);
      // Multi-series: swatch on every row; bold only on active.
      expect(rows[0]!.find('.pr-counter-hover-tip__swatch').attributes('style')).toMatch(
        /#3D64AD|rgb\(61,\s*100,\s*173\)/i,
      );
      expect(rows[1]!.find('.pr-counter-hover-tip__swatch').attributes('style')).toMatch(
        /#5A7EC4|rgb\(90,\s*126,\s*196\)/i,
      );
      expect(rows[0]!.classes()).toContain('is-active');
      expect(rows[1]!.classes()).not.toContain('is-active');
      tip.unmount();
    });
  });
});
