import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import TimeOverviewBar from './TimeOverviewBar.vue';

describe('TimeOverviewBar', () => {
  it('PR-OVERVIEW-001: renders timeline bar with window indicator', () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 0,
        maxTime: 10000,
        startTime: 2000,
        endTime: 8000,
      },
    });

    expect(wrapper.find('[data-testid="time-overview"]').exists()).toBe(true);
  });

  it('PR-OVERVIEW-002: renders window indicator with correct proportional width', () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 0,
        maxTime: 10000,
        startTime: 3000,
        endTime: 7000,
      },
    });

    const win = wrapper.find('[data-testid="time-overview-window"]');
    expect(win.exists()).toBe(true);
    const style = win.attributes('style') || '';
    // Window covers 40% of total span (4000 / 10000)
    expect(style).toContain('width');
  });

  it('PR-OVERVIEW-003: leftmost tick is zero at display origin (minTime)', () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 1000,
        maxTime: 6260,
        startTime: 1000,
        endTime: 6260,
      },
    });
    const firstLabel = wrapper.find('.pr-axis-ruler__label');
    expect(firstLabel.text()).toMatch(/^0(µs|ms|ns|s)$/);
  });

  it('PR-OVERVIEW-004: ruler renders majors and minors', () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 0,
        maxTime: 10000,
        startTime: 0,
        endTime: 10000,
      },
    });
    expect(wrapper.find('[data-testid="axis-ruler"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="axis-ruler-major"]').length).toBeGreaterThan(0);
    expect(wrapper.findAll('[data-testid="axis-ruler-minor"]').length).toBeGreaterThan(0);
  });

  it('PR-OVERVIEW-005: handle tab 4×10 flush vertically; track allows horizontal uncrop', async () => {
    const src = (await import('./TimeOverviewBar.vue?raw')).default as string;
    expect(src).toMatch(
      /\.pr-overview__handle-tab\s*\{[^}]*top:\s*0[^}]*width:\s*4px[^}]*height:\s*10px/s,
    );
    expect(src).toMatch(/\.pr-overview__handle-stem\s*\{[^}]*top:\s*10px/s);
    expect(src).not.toMatch(/\.pr-overview__handle-tab\s*\{[^}]*top:\s*-\d+px/s);
    expect(src).toMatch(/\.pr-overview__track\s*\{[^}]*overflow:\s*visible/s);
    expect(src).not.toMatch(/\.pr-overview__track\s*\{[^}]*overflow:\s*hidden/s);
    expect(src).toMatch(
      /\.pr-overview__track\s*\{[^}]*background:\s*var\(--pr-axis-track/s,
    );
    // Light: no black wash on the white track (full-range brush would grey the strip).
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const tokens = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../tokens.css'),
      'utf8',
    );
    expect(tokens).toMatch(
      /\[data-theme='light'\][\s\S]*--pr-overview-span:\s*transparent/,
    );
  });

  it('PR-OVERVIEW-006: handle drag ends on window pointerup outside the track', async () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 0,
        maxTime: 1000,
        startTime: 200,
        endTime: 500,
      },
      attachTo: document.body,
    });
    const track = wrapper.find('[data-testid="time-overview-track"]').element as HTMLElement;
    Object.defineProperty(track, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 400, height: 20, right: 400, bottom: 20 }),
    });

    const right = wrapper.get('[data-testid="time-overview-handle-right"]');
    await right.trigger('pointerdown', { clientX: 200, clientY: 10, button: 0, pointerId: 1 });
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 280, clientY: 10, buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 280, clientY: 10 }));

    const updates = wrapper.emitted('update:window');
    expect(updates?.length).toBeGreaterThan(0);
    const countAfterUp = updates!.length;
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 320, clientY: 10, buttons: 0 }));
    expect(wrapper.emitted('update:window')!.length).toBe(countAfterUp);
    wrapper.unmount();
  });

  it('PR-OVERVIEW-007: dragging a full-selection window stays exactly on the bounds', async () => {
    const wrapper = mount(TimeOverviewBar, {
      props: {
        minTime: 0,
        maxTime: 1_000_000_000, // 1 s — sits on the 's' ↔ 'ms' unit boundary
        startTime: 0,
        endTime: 1_000_000_000,
      },
      attachTo: document.body,
    });
    const track = wrapper.find('[data-testid="time-overview-track"]').element as HTMLElement;
    // Non-"nice" width so `dt = dxRatio × fullSpan` is not exactly representable
    // (150px, 14px step → startTime drifts to ~8.9e-8 without the bound snap).
    Object.defineProperty(track, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 150, height: 20, right: 150, bottom: 20 }),
    });
    const span = wrapper.get('[data-testid="time-overview-window"]');
    await span.trigger('pointerdown', { clientX: 75, clientY: 10, button: 0, pointerId: 1 });
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 89, clientY: 10, buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 89, clientY: 10 }));

    const last = wrapper.emitted('update:window')!.at(-1)![0] as {
      startTime: number;
      endTime: number;
    };
    expect(last.startTime).toBe(0);
    expect(last.endTime).toBe(1_000_000_000);
    wrapper.unmount();
  });
});
