/**
 * SpeedOfLightPanel — standalone SOL card (DATA-65 / issue #384).
 * @covers PR-SOL-001, PR-SOL-002, PR-SOL-003
 */
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import SpeedOfLightPanel from './SpeedOfLightPanel.vue';
import type { SpeedOfLightModel } from '../../../domain/types';

const sample: SpeedOfLightModel = {
  bars: [
    { id: 'cube', ratio: 0.78 },
    { id: 'vector', ratio: 0.525 },
    { id: 'memory', ratio: 0.64 },
  ],
};

function mountPanel(model: SpeedOfLightModel = sample, locale?: string) {
  return mount(SpeedOfLightPanel, { props: { model, locale } });
}

describe('SpeedOfLightPanel (DATA-65 / #384)', () => {
  it('PR-SOL-001: renders Cube / Vector / Memory in canonical order with clamped integer percents', () => {
    const wrapper = mountPanel();
    expect(wrapper.find('[data-testid="sol-card"]').exists()).toBe(true);
    expect(
      wrapper.findAll('[data-testid="sol-row"]').map((row) => row.attributes('data-bar-id')),
    ).toEqual(['cube', 'vector', 'memory']);
    expect(
      wrapper.findAll('.pr-sol__label').map((node) => node.text()),
    ).toEqual(['Cube', 'Vector', '内存']);
    expect(
      wrapper.findAll('[data-testid="sol-pct"]').map((node) => node.text()),
    ).toEqual(['78%', '53%', '64%']);
    expect(
      wrapper.findAll('[data-testid="sol-fill"]').map((node) => (node.element as HTMLElement).style.width),
    ).toEqual(['78%', '52.5%', '64%']);
    // All three rows keep the design's minimum card height.
    expect(wrapper.get('[data-testid="sol-card"]').classes()).toContain('pr-sol--full');

    // The English locale keeps Memory as the row label.
    const en = mountPanel(sample, 'en');
    expect(en.findAll('.pr-sol__label').map((node) => node.text())).toEqual([
      'Cube',
      'Vector',
      'Memory',
    ]);
    en.unmount();
  });

  it('PR-SOL-001: a missing or unknown row is omitted; raw ratios clamp only for paint', () => {
    const sol = {
      bars: [
        { id: 'cube', ratio: Number.NaN },
        { id: 'vector', ratio: 1.5 },
        { id: 'bogus', ratio: 0.4 },
        { id: 'memory', ratio: -0.2 },
      ],
    } as unknown as SpeedOfLightModel;
    const wrapper = mountPanel(sol);
    expect(
      wrapper.findAll('[data-testid="sol-row"]').map((row) => row.attributes('data-bar-id')),
    ).toEqual(['vector', 'memory']);
    const pct = wrapper.findAll('[data-testid="sol-pct"]').map((node) => node.text());
    expect(pct).toEqual(['100%', '0%']);
    expect(
      wrapper.findAll('[data-testid="sol-fill"]').map((node) => (node.element as HTMLElement).style.width),
    ).toEqual(['100%', '0%']);
    // Fewer than three rows shrink the card (no 168px floor).
    expect(wrapper.get('[data-testid="sol-card"]').classes()).not.toContain('pr-sol--full');
  });

  it('PR-SOL-001: axis ticks share the gridline anchors; the grid sits at 20/40/60/80%', () => {
    const wrapper = mountPanel();
    expect(
      wrapper.findAll('.pr-sol__axis span').map((node) => [
        node.text(),
        (node.element as HTMLElement).style.left,
      ]),
    ).toEqual([
      ['0%', '0%'],
      ['20%', '20%'],
      ['40%', '40%'],
      ['60%', '60%'],
      ['80%', '80%'],
      ['100%', '100%'],
    ]);
    expect(
      wrapper.findAll('[data-testid="sol-grid"] span').map((node) => (node.element as HTMLElement).style.left),
    ).toEqual(['20%', '40%', '60%', '80%']);
  });

  it('PR-SOL-002: the tooltip shows the raw unclamped percent and is one box', async () => {
    const wrapper = mountPanel({
      bars: [
        { id: 'cube', ratio: 1.5 },
        { id: 'vector', ratio: 0.3 },
      ],
    });
    const cube = wrapper.get('[data-testid="sol-track"][data-bar-id="cube"]');
    const tip = () => document.querySelector('[data-testid="sol-tooltip"]');

    // The bar paints 100% while the tip keeps the raw 150.00%.
    expect(wrapper.get('[data-testid="sol-pct"]').text()).toBe('100%');
    await cube.trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(tip()?.textContent).toContain('SOL: 150.00%');
    expect(tip()?.textContent).toContain('Cube');
    await cube.trigger('mousemove', { clientX: 50, clientY: 90 });
    expect(document.querySelectorAll('[data-testid="sol-tooltip"]')).toHaveLength(1);

    // Hovering another bar moves the same single tip.
    await wrapper
      .get('[data-testid="sol-track"][data-bar-id="vector"]')
      .trigger('mouseenter', { clientX: 60, clientY: 100 });
    expect(document.querySelectorAll('[data-testid="sol-tooltip"]')).toHaveLength(1);
    expect(tip()?.textContent).toContain('SOL: 30.00%');
    wrapper.unmount();
  });

  it('PR-SOL-002: tooltip dismisses on leave, pointercancel, blur, Escape, scroll, and resize', async () => {
    const host = document.createElement('div');
    host.className = 'pr-aside__body';
    document.body.appendChild(host);
    const wrapper = mount(SpeedOfLightPanel, {
      attachTo: host,
      props: { model: sample },
    });
    const cube = wrapper.get('[data-testid="sol-track"][data-bar-id="cube"]');
    const tip = () => document.querySelector('[data-testid="sol-tooltip"]');

    await cube.trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(tip()).toBeTruthy();
    await cube.trigger('mouseleave');
    expect(tip()).toBeNull();

    await cube.trigger('mouseenter', { clientX: 40, clientY: 80 });
    await cube.trigger('pointercancel');
    expect(tip()).toBeNull();

    await cube.trigger('focus');
    expect(tip()).toBeTruthy();
    await cube.trigger('keydown', { key: 'Escape' });
    expect(tip()).toBeNull();

    await cube.trigger('focus');
    expect(tip()).toBeTruthy();
    await cube.trigger('blur');
    expect(tip()).toBeNull();

    await cube.trigger('focus');
    expect(tip()).toBeTruthy();
    host.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(tip()).toBeNull();

    await cube.trigger('focus');
    expect(tip()).toBeTruthy();
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(tip()).toBeNull();

    // StatsAside requests a close when the drill-in surface covers the stack.
    await cube.trigger('focus');
    expect(tip()).toBeTruthy();
    (wrapper.vm as unknown as { closeTip: () => void }).closeTip();
    await nextTick();
    expect(tip()).toBeNull();

    // Near the bottom-right viewport edge the tip flips to right / bottom.
    await cube.trigger('mouseenter', {
      clientX: window.innerWidth - 1,
      clientY: window.innerHeight - 1,
    });
    const flipped = tip() as HTMLElement | null;
    expect(flipped).toBeTruthy();
    expect(flipped!.style.right).not.toBe('');
    expect(flipped!.style.bottom).not.toBe('');
    wrapper.unmount();
    host.remove();
  });

  it('PR-SOL-002: teleported tooltip chrome is unscoped while the card stays scoped', async () => {
    const src = (await import('./SpeedOfLightPanel.vue?raw')).default as string;
    const blocks = [...src.matchAll(/<style(\s[^>]*)?>([\s\S]*?)<\/style>/g)].map(
      ([, attr = '', css]) => ({ scoped: /\bscoped\b/.test(attr), css }),
    );
    const scoped = blocks.filter((block) => block.scoped).map((block) => block.css).join('\n');
    const unscoped = blocks.filter((block) => !block.scoped).map((block) => block.css).join('\n');

    // Teleported into `.pr-root` when available: tip chrome must not depend on scope id.
    expect(src).toContain('<Teleport :to="portalTarget">');
    expect(src).toContain('resolvePrRootPortal');
    expect(scoped).not.toMatch(/\.pr-sol-tip/);
    expect(unscoped).toMatch(/\.pr-sol-tip\.pr-tooltip\s*\{/);
    expect(unscoped).toMatch(/\.pr-sol-tip__name\s*\{/);
    const tipRule = /\.pr-sol-tip\.pr-tooltip\s*\{([^}]*)\}/s.exec(unscoped)?.[1] ?? '';
    for (const decl of [
      /position:\s*fixed/,
      /padding:\s*8px 10px/,
      /background:\s*var\(--pr-surface-raised, #363636\)/,
      /border:\s*1px solid var\(--pr-tip-border, rgba\(255, 255, 255, 0\.05\)\)/,
      /border-radius:\s*12px/,
      /display:\s*flex/,
      /flex-direction:\s*column/,
      /gap:\s*4px/,
    ]) {
      expect(tipRule).toMatch(decl);
    }
    const nameRule = /\.pr-sol-tip__name\s*\{([^}]*)\}/s.exec(unscoped)?.[1] ?? '';
    expect(nameRule).toMatch(/color:\s*var\(--pr-text, #ffffff\)/);
    expect(nameRule).toMatch(/font-weight:\s*600/);

    // Card styles stay component-scoped and never leak globally.
    expect(scoped).toMatch(/\.pr-sol\s*\{[^}]*padding:\s*16px/s);
    expect(scoped).toMatch(/\.pr-sol__track\s*\{/);
    expect(unscoped).not.toMatch(/\.pr-sol\s*\{/);
    expect(unscoped).not.toMatch(/\.pr-sol__track\s*\{/);

    // The tooltip node really mounts under body, outside the card's DOM.
    const wrapper = mountPanel(sample);
    await wrapper.get('[data-testid="sol-track"][data-bar-id="cube"]').trigger('focus');
    const tip = document.querySelector('[data-testid="sol-tooltip"]') as HTMLElement | null;
    expect(tip).toBeTruthy();
    expect(tip!.parentElement).toBe(document.body);
    expect(wrapper.element.contains(tip)).toBe(false);
    wrapper.unmount();
  });

  it('PR-SOL-002: tracks are focusable images named label + clamped percent; aria-describedby follows the tip', async () => {
    const wrapper = mountPanel(sample);
    expect(wrapper.get('.pr-sol__axis').attributes('aria-hidden')).toBe('true');
    expect(wrapper.get('.pr-sol__label').attributes('aria-hidden')).toBe('true');
    const cube = wrapper.get('[data-testid="sol-track"][data-bar-id="cube"]');
    const vector = wrapper.get('[data-testid="sol-track"][data-bar-id="vector"]');
    expect(cube.attributes('role')).toBe('img');
    expect(cube.attributes('tabindex')).toBe('0');
    expect(cube.attributes('aria-label')).toBe('Cube 78%');
    expect(vector.attributes('aria-label')).toBe('Vector 53%');

    expect(cube.attributes('aria-describedby')).toBeUndefined();
    await cube.trigger('focus');
    const tip = document.querySelector('[data-testid="sol-tooltip"]') as HTMLElement | null;
    expect(tip).toBeTruthy();
    expect(cube.attributes('aria-describedby')).toBe(tip!.id);
    expect(vector.attributes('aria-describedby')).toBeUndefined();
    await cube.trigger('blur');
    expect(cube.attributes('aria-describedby')).toBeUndefined();
  });

  it('PR-SOL-003: card chrome, label column, track, hatch, and grid tokens', async () => {
    const wrapper = mountPanel(sample);
    const src = (await import('./SpeedOfLightPanel.vue?raw')).default as string;
    // 448×168 card with a 16px inset, 8px radius, raised-panel ground.
    expect(src).toMatch(/\.pr-sol\s*\{[^}]*padding:\s*16px/s);
    expect(src).toMatch(/\.pr-sol\s*\{[^}]*border-radius:\s*8px/s);
    expect(src).toMatch(/\.pr-sol\s*\{[^}]*background:\s*var\(--pr-bg-panel/s);
    // 168 only in the full three-row state.
    expect(src).toMatch(/\.pr-sol--full\s*\{[^}]*min-height:\s*168px/s);
    expect(src).toMatch(/\.pr-sol__label\s*\{[^}]*width:\s*64px/s);
    expect(src).toMatch(/\.pr-sol__track\s*\{[^}]*height:\s*16px/s);
    // Hatch: 4px period, 2px dark / 2px light.
    expect(src).toMatch(/repeating-linear-gradient\(/);
    expect(src).toMatch(/var\(--sol-hatch-dark\)\s*0\s*2px/s);
    expect(src).toMatch(/var\(--sol-hatch-light\)\s*2px\s*4px/s);
    expect(src).toMatch(/\.pr-sol__grid\s*\{[^}]*inset:\s*0 0 0 64px/s);
    expect(src).toMatch(
      /border-left:\s*1px dashed var\(--pr-sol-grid, rgba\(255, 255, 255, 0\.122\)\)/,
    );
    expect(src).toMatch(/\.pr-sol__pct\s*\{[^}]*left:\s*3px/s);
    expect(src).toMatch(
      /\.pr-sol__track:focus-visible\s*\{[^}]*outline:\s*1px solid var\(--pr-accent, #3078f0\)/s,
    );
    // The card itself is not a tab stop, so it must not claim a focus ring;
    // the focusable tracks own it.
    expect(wrapper.get('[data-testid="sol-card"]').attributes('tabindex')).toBeUndefined();
    expect(src).not.toMatch(/\.pr-sol:focus-visible\s*\{/);
    // Design fills + hatch pairs (1130/RooflineThroughput bar images).
    for (const token of [
      '#3f64ae',
      '#007566',
      '#7456a7',
      '#4066b314',
      '#8ca5ce1f',
      '#00736614',
      '#63ada51f',
      '#7359a614',
      '#ad9cc51f',
    ]) {
      expect(src.toLowerCase()).toContain(token);
    }
    expect(wrapper.find('.pr-sol [title]').exists()).toBe(false);
  });
});
