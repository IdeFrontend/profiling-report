import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import VfTopDownPanel from './VfTopDownPanel.vue';
import type { VfTopDownModel } from '../../../domain/types';

const model: VfTopDownModel = {
  sides: [
    {
      side: 'aiv0',
      label: 'Vector 0',
      l1: [
        { id: 'retired', label: 'retired', ratio: 0.343, colorKey: 'retired' },
        {
          id: 'frontend_bound',
          label: 'frontend_bound',
          ratio: 0.128,
          colorKey: 'frontend_bound',
        },
        {
          id: 'backend_vec_bound',
          label: 'backend_vec_bound',
          ratio: 0.53,
          colorKey: 'backend_vec_bound',
        },
        {
          id: 'backend_asu_bound',
          label: 'backend_asu_bound',
          ratio: 0,
          colorKey: 'backend_asu_bound',
        },
      ],
      nodes: [
        { id: '1', label: 'retired', parentId: null, level: 1, ratio: 0.343 },
        { id: '7', label: 'frontend_bound', parentId: null, level: 1, ratio: 0.128 },
        { id: '25', label: 'backend_vec_bound', parentId: null, level: 1, ratio: 0.53 },
        { id: '28', label: 'phy_vreg_stall', parentId: '25', level: 2, ratio: 0.392 },
        { id: '43', label: 'ex_stall_by_ld', parentId: '28', level: 3, ratio: 0.024 },
      ],
      dominantBound: { id: '25', label: 'backend_vec_bound', ratio: 0.53 },
      dominantResource: { id: '28', label: 'phy_vreg_stall', ratio: 0.392 },
    },
    {
      side: 'aiv1',
      label: 'Vector 1',
      l1: [
        { id: 'retired', label: 'retired', ratio: 0.4, colorKey: 'retired' },
        {
          id: 'frontend_bound',
          label: 'frontend_bound',
          ratio: 0.28,
          colorKey: 'frontend_bound',
        },
        {
          id: 'backend_vec_bound',
          label: 'backend_vec_bound',
          ratio: 0.32,
          colorKey: 'backend_vec_bound',
        },
      ],
      nodes: [
        { id: '1', label: 'retired', parentId: null, level: 1, ratio: 0.4 },
        { id: '7', label: 'frontend_bound', parentId: null, level: 1, ratio: 0.28 },
        { id: '25', label: 'backend_vec_bound', parentId: null, level: 1, ratio: 0.32 },
      ],
      dominantBound: { id: '25', label: 'backend_vec_bound', ratio: 0.32 },
    },
  ],
};

describe('VfTopDownPanel', () => {
  it('PR-VFTD-001: summary shows L1 bar, legend, and dominant line', () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'summary', locale: 'en' } });
    expect(w.find('[data-testid="vf-topdown-l1-bar"]').exists()).toBe(true);
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').attributes('style')).toContain(
      'width: 34.3%',
    );
    expect(w.get('[data-testid="vf-topdown-legend"]').text()).toContain('34.30%');
    expect(w.get('[data-testid="vf-topdown-dominant"]').text()).toMatch(
      /Dominant bottleneck.*backend_vec_bound.*53\.00%.*phy_vreg_stall/i,
    );
  });

  it('PR-VFTD-002: two sides render a Vector toggle', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'summary', locale: 'en' } });
    expect(w.find('[data-testid="vf-topdown-side-toggle"]').exists()).toBe(true);
    // PIPE / Compute-load segmented well (#111 track, #343 active pill).
    const src = (await import('./VfTopDownPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-vftd__toggle\s*\{[^}]*background:\s*#111111/s);
    expect(src).toMatch(/\.pr-vftd__toggle-btn--active\s*\{[^}]*background:\s*#343434/s);
    await w.get('[data-testid="vf-topdown-side-aiv1"]').trigger('click');
    expect(w.get('[data-testid="vf-topdown-side-aiv1"]').classes()).toContain(
      'pr-vftd__toggle-btn--active',
    );
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').attributes('style')).toContain(
      'width: 40%',
    );
    // Same toggle chrome in tree/overlay mode (shared template above the mode split).
    const tree = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    expect(tree.get('[data-testid="vf-topdown-side-toggle"]').classes()).toContain('pr-vftd__toggle');
    expect(tree.get('[data-testid="vf-topdown-side-aiv0"]').classes()).toContain(
      'pr-vftd__toggle-btn--active',
    );
  });

  it('PR-VFTD-003: tree expands L1+L2 by default and toggles deeper nodes', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    expect(w.find('[data-testid="vf-topdown-node-28"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(false);
    await w.get('[data-testid="vf-topdown-toggle-28"]').trigger('click');
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(true);
  });

  it('PR-VFTD-004: tree row shows percent before the Synth name', () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    const row = w.get('[data-testid="vf-topdown-node-25"]');
    const pct = row.get('.pr-vftd__tree-pct');
    const label = row.get('.pr-vftd__tree-label');
    expect(pct.text()).toBe('53.00%');
    expect(label.text()).toBe('backend_vec_bound');
    // DOM order: chevron, then %, then name (dotTrace-style).
    const kids = [...row.element.children] as HTMLElement[];
    const pctIdx = kids.indexOf(pct.element as HTMLElement);
    const labelIdx = kids.indexOf(label.element as HTMLElement);
    expect(pctIdx).toBeGreaterThanOrEqual(0);
    expect(labelIdx).toBeGreaterThan(pctIdx);
  });

  it('PR-VFTD-005: tree siblings sort by percent descending', () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    const ids = w
      .findAll('[data-testid^="vf-topdown-node-"]')
      .map((n) => n.attributes('data-testid')!.replace('vf-topdown-node-', ''));
    // Roots: 53% backend_vec (25), 34.3% retired (1), 12.8% frontend (7) — asu absent from nodes.
    expect(ids.indexOf('25')).toBeLessThan(ids.indexOf('1'));
    expect(ids.indexOf('1')).toBeLessThan(ids.indexOf('7'));
    // Child of 25 appears after its parent, before next root.
    expect(ids.indexOf('28')).toBeGreaterThan(ids.indexOf('25'));
    expect(ids.indexOf('28')).toBeLessThan(ids.indexOf('1'));
  });

  it('PR-VFTD-006: percent color heats toward red as ratio rises', () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    const hot = w.get('[data-testid="vf-topdown-node-25"] .pr-vftd__tree-pct').attributes('style')!;
    const mid = w.get('[data-testid="vf-topdown-node-1"] .pr-vftd__tree-pct').attributes('style')!;
    // Parse rgb(r, g, b) — hotter → lower green channel.
    const green = (s: string) => Number(/rgb\(\s*\d+\s*,\s*(\d+)/.exec(s)?.[1]);
    expect(green(hot)).toBeLessThan(green(mid));
    expect(green(hot)).toBeLessThan(200);
  });

  it('PR-VFTD-007: L1 bar and legend share hover highlight', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'summary', locale: 'en' } });
    const seg = w.get('[data-testid="vf-topdown-l1-backend_vec_bound"]');
    await seg.trigger('pointerenter');
    expect(seg.classes()).toContain('pr-vftd__bar-seg--lit');
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').classes()).toContain(
      'pr-vftd__bar-seg--dim',
    );
    expect(w.get('[data-testid="vf-topdown-legend-backend_vec_bound"]').classes()).toContain(
      'pr-vftd__legend-item--lit',
    );
    await seg.trigger('pointerleave');
    expect(seg.classes()).not.toContain('pr-vftd__bar-seg--lit');

    const leg = w.get('[data-testid="vf-topdown-legend-retired"]');
    await leg.trigger('pointerenter');
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').classes()).toContain(
      'pr-vftd__bar-seg--lit',
    );
    expect(leg.classes()).toContain('pr-vftd__legend-item--lit');
  });

  it('PR-VFTD-008: tree selection + arrow expand/collapse', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    await w.vm.$nextTick();
    // Default selection is the first visible row (highest %).
    expect(w.get('[data-testid="vf-topdown-node-25"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    expect(w.get('[data-testid="vf-topdown-node-25"]').attributes('aria-selected')).toBe('true');

    await w.get('[data-testid="vf-topdown-node-28"]').trigger('click');
    expect(w.get('[data-testid="vf-topdown-node-28"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    const tree = w.get('[data-testid="vf-topdown-waterfall"]');
    // → expands collapsed parent (28 has child 43 collapsed by default).
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(false);
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(true);
    // → again moves into the first child.
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.get('[data-testid="vf-topdown-node-43"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    // ← from leaf moves to parent.
    await tree.trigger('keydown', { key: 'ArrowLeft' });
    expect(w.get('[data-testid="vf-topdown-node-28"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    // ← collapses.
    await tree.trigger('keydown', { key: 'ArrowLeft' });
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(false);

    // Re-expand and enter leaf 43; → on a leaf advances to the next visible row (1).
    await tree.trigger('keydown', { key: 'ArrowRight' });
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.get('[data-testid="vf-topdown-node-43"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.get('[data-testid="vf-topdown-node-1"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    // 1 is a top-level leaf; ← moves to the previous top-level sibling (25).
    await tree.trigger('keydown', { key: 'ArrowLeft' });
    expect(w.get('[data-testid="vf-topdown-node-25"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    await tree.trigger('keydown', { key: 'ArrowDown' });
    expect(w.get('[data-testid="vf-topdown-node-28"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    await tree.trigger('keydown', { key: 'ArrowUp' });
    expect(w.get('[data-testid="vf-topdown-node-25"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
  });
});
