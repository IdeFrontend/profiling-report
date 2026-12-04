import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import VfTopDownPanel from './VfTopDownPanel.vue';
import type { VfTopDownModel } from '../../../domain/types';

const TOTAL_ID = '__vftd_total__';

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
        { id: '2', label: 'rvecex', parentId: '1', level: 2, ratio: 0.16 },
        { id: '7', label: 'frontend_bound', parentId: null, level: 1, ratio: 0.128 },
        { id: '25', label: 'backend_vec_bound', parentId: null, level: 1, ratio: 0.53 },
        { id: '28', label: 'phy_vreg_stall', parentId: '25', level: 2, ratio: 0.392 },
        { id: '43', label: 'ex_stall_by_ld', parentId: '28', level: 3, ratio: 0.024 },
        // Off hot path under L1 — visible (L1 expanded) but itself collapsed.
        { id: '99', label: 'tiny_stall', parentId: '25', level: 2, ratio: 0.05 },
        { id: '100', label: 'tinier', parentId: '99', level: 3, ratio: 0.01 },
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
    expect(w.find('[data-testid="vf-topdown-track"]').exists()).toBe(true);
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').attributes('style')).toContain(
      'width: 34.3%',
    );
    expect(w.get('[data-testid="vf-topdown-legend"]').text()).toContain('34.30%');
    expect(w.get('[data-testid="vf-topdown-dominant"]').text()).toMatch(
      /Dominant bottleneck.*backend_vec_bound.*53\.00%.*phy_vreg_stall/i,
    );
  });

  it('PR-VFTD-001b: hides dominant when every L1 ratio is zero', () => {
    const zero: VfTopDownModel = {
      sides: [
        {
          side: 'aiv0',
          label: 'Vector 0',
          l1: [
            { id: 'frontend_bound', label: 'frontend_bound', ratio: 0, colorKey: 'frontend_bound' },
            {
              id: 'backend_vec_bound',
              label: 'backend_vec_bound',
              ratio: 0,
              colorKey: 'backend_vec_bound',
            },
          ],
          nodes: [
            { id: '7', label: 'frontend_bound', parentId: null, level: 1, ratio: 0 },
            { id: '25', label: 'backend_vec_bound', parentId: null, level: 1, ratio: 0 },
          ],
          dominantBound: { id: '7', label: 'frontend_bound', ratio: 0 },
        },
      ],
    };
    const w = mount(VfTopDownPanel, { props: { model: zero, mode: 'summary', locale: 'en' } });
    expect(w.find('[data-testid="vf-topdown-l1-frontend_bound"]').exists()).toBe(false);
    expect(w.find('[data-testid="vf-topdown-dominant"]').exists()).toBe(false);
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

  it('PR-VFTD-003: default-expands all L1 + hot path; keeps off-path deeper collapsed', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    expect(w.find(`[data-testid="vf-topdown-node-${TOTAL_ID}"]`).exists()).toBe(true);
    // All L1 expanded → L2 under retired and backend_vec visible.
    expect(w.find('[data-testid="vf-topdown-node-2"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-node-28"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-node-99"]').exists()).toBe(true);
    // Hot path expands 28 → 43 visible; 99 off-path stays collapsed.
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-node-100"]').exists()).toBe(false);
    await w.get('[data-testid="vf-topdown-toggle-99"]').trigger('click');
    expect(w.find('[data-testid="vf-topdown-node-100"]').exists()).toBe(true);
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
    expect(ids[0]).toBe(TOTAL_ID);
    // Under total: 53% backend_vec (25), 34.3% retired (1), 12.8% frontend (7).
    expect(ids.indexOf('25')).toBeLessThan(ids.indexOf('1'));
    expect(ids.indexOf('1')).toBeLessThan(ids.indexOf('7'));
    // Child of 25 appears after its parent, before next L1.
    expect(ids.indexOf('28')).toBeGreaterThan(ids.indexOf('25'));
    expect(ids.indexOf('28')).toBeLessThan(ids.indexOf('1'));
  });

  it('PR-VFTD-006: percent color heats toward red; AA on unselected hot + selected white', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    // Select a mid row so the hottest L1 stays unselected.
    await w.get('[data-testid="vf-topdown-node-1"]').trigger('click');
    const hot = w.get('[data-testid="vf-topdown-node-25"] .pr-vftd__tree-pct').attributes('style')!;
    const mid = w.get('[data-testid="vf-topdown-node-7"] .pr-vftd__tree-pct').attributes('style')!;
    // Parse rgb(r, g, b) — hotter → lower green, but floor ≥ 0x8a for AA on #262626.
    const green = (s: string) => Number(/rgb\(\s*\d+\s*,\s*(\d+)/.exec(s)?.[1]);
    expect(green(hot)).toBeLessThan(green(mid));
    expect(green(hot)).toBeGreaterThanOrEqual(0x8a);
    expect(
      w.get('[data-testid="vf-topdown-node-1"] .pr-vftd__tree-pct').attributes('style'),
    ).toMatch(/color:\s*(#fff(?:fff)?|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))/i);
  });

  it('PR-VFTD-007: L1 bar and legend share hover highlight; zero-ratio bar omitted', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'summary', locale: 'en' } });
    expect(w.find('[data-testid="vf-topdown-l1-backend_asu_bound"]').exists()).toBe(false);
    expect(w.get('[data-testid="vf-topdown-legend-backend_asu_bound"]').text()).toContain('0.00%');
    const seg = w.get('[data-testid="vf-topdown-l1-backend_vec_bound"]');
    await seg.trigger('pointerenter');
    expect(seg.classes()).toContain('pr-vftd__bar-seg--lit');
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').classes()).toContain(
      'pr-vftd__bar-seg--dim',
    );
    expect(w.get('[data-testid="vf-topdown-legend-backend_vec_bound"]').classes()).toContain(
      'pr-vftd__legend-item--lit',
    );
    expect(w.get('[data-testid="vf-topdown-legend-retired"]').classes()).toContain(
      'pr-vftd__legend-item--dim',
    );
    await seg.trigger('pointerleave');
    expect(seg.classes()).not.toContain('pr-vftd__bar-seg--lit');

    const leg = w.get('[data-testid="vf-topdown-legend-retired"]');
    await leg.trigger('pointerenter');
    expect(w.get('[data-testid="vf-topdown-l1-retired"]').classes()).toContain(
      'pr-vftd__bar-seg--lit',
    );
    expect(leg.classes()).toContain('pr-vftd__legend-item--lit');
    expect(w.get('[data-testid="vf-topdown-legend-backend_vec_bound"]').classes()).toContain(
      'pr-vftd__legend-item--dim',
    );
  });

  it('PR-VFTD-008: tree selection + arrow expand/collapse; side toggle aria-pressed', async () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    await w.vm.$nextTick();
    expect(w.get('[data-testid="vf-topdown-side-aiv0"]').attributes('aria-pressed')).toBe('true');
    expect(w.get('[data-testid="vf-topdown-side-aiv1"]').attributes('aria-pressed')).toBe('false');
    // Default selection is the synthetic total root.
    expect(w.get(`[data-testid="vf-topdown-node-${TOTAL_ID}"]`).classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    await w.get('[data-testid="vf-topdown-node-28"]').trigger('click');
    expect(w.get('[data-testid="vf-topdown-node-28"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    const tree = w.get('[data-testid="vf-topdown-waterfall"]');
    // Alt/Ctrl/Meta+Arrow must not steal browser Back / chord shortcuts.
    await tree.trigger('keydown', { key: 'ArrowLeft', altKey: true });
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(true);
    // 43 is already visible (hot path). Collapse 28, then → re-expands.
    await tree.trigger('keydown', { key: 'ArrowLeft' });
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(false);
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.find('[data-testid="vf-topdown-node-43"]').exists()).toBe(true);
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

    // → on collapsed 28 expands; → enters 43; → on leaf advances to next visible (99).
    await tree.trigger('keydown', { key: 'ArrowRight' });
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.get('[data-testid="vf-topdown-node-43"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    await tree.trigger('keydown', { key: 'ArrowRight' });
    expect(w.get('[data-testid="vf-topdown-node-99"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );

    // From L1 (25): ← goes to synthetic total.
    await w.get('[data-testid="vf-topdown-node-25"]').trigger('click');
    await tree.trigger('keydown', { key: 'ArrowLeft' }); // collapse 25 if open
    // If still selected on 25 after collapse, another ← climbs to total.
    if (w.get('[data-testid="vf-topdown-node-25"]').classes().includes('pr-vftd__tree-row--selected')) {
      await tree.trigger('keydown', { key: 'ArrowLeft' });
    }
    expect(w.get(`[data-testid="vf-topdown-node-${TOTAL_ID}"]`).classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
  });

  it('PR-VFTD-009: synthetic total root is 100%', () => {
    const w = mount(VfTopDownPanel, { props: { model, mode: 'tree', locale: 'en' } });
    const row = w.get(`[data-testid="vf-topdown-node-${TOTAL_ID}"]`);
    expect(row.get('.pr-vftd__tree-pct').text()).toBe('100.00%');
    expect(row.get('.pr-vftd__tree-label').text()).toBe('total');
    expect(row.attributes('data-level')).toBe('0');
  });

  it('PR-VFTD-010: bar segment click emits open-tree; tree focuses L1', async () => {
    const summary = mount(VfTopDownPanel, { props: { model, mode: 'summary', locale: 'en' } });
    await summary.get('[data-testid="vf-topdown-l1-backend_vec_bound"]').trigger('click');
    expect(summary.emitted('open-tree')?.[0]).toEqual([
      { side: 'aiv0', l1Key: 'backend_vec_bound' },
    ]);

    const tree = mount(VfTopDownPanel, {
      props: {
        model,
        mode: 'tree',
        locale: 'en',
        initialSide: 'aiv0',
        focusL1Key: 'backend_vec_bound',
      },
      attachTo: document.body,
    });
    await tree.vm.$nextTick();
    await tree.vm.$nextTick();
    expect(tree.get('[data-testid="vf-topdown-node-25"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    expect(document.activeElement).toBe(
      tree.get('[data-testid="vf-topdown-waterfall"]').element,
    );
    tree.unmount();
  });

  it('PR-VFTD-010b: focusL1Key selects the last duplicate L1 label', async () => {
    const dup: VfTopDownModel = {
      sides: [
        {
          side: 'aiv0',
          label: 'Vector 0',
          l1: [
            {
              id: 'frontend_bound',
              label: 'frontend_bound',
              ratio: 0.4,
              colorKey: 'frontend_bound',
            },
          ],
          nodes: [
            { id: '7', label: 'frontend_bound', parentId: null, level: 1, ratio: 0.7 },
            { id: '70', label: 'frontend_bound', parentId: null, level: 1, ratio: 0.4 },
            // Child of the dropped first root — must re-parent onto 70.
            { id: '71', label: 'stall_child', parentId: '7', level: 2, ratio: 0.35 },
          ],
        },
      ],
    };
    const w = mount(VfTopDownPanel, {
      props: {
        model: dup,
        mode: 'tree',
        locale: 'en',
        focusL1Key: 'frontend_bound',
      },
    });
    await w.vm.$nextTick();
    await w.vm.$nextTick();
    expect(w.find('[data-testid="vf-topdown-node-7"]').exists()).toBe(false);
    expect(w.get('[data-testid="vf-topdown-node-70"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
    expect(w.find('[data-testid="vf-topdown-node-71"]').exists()).toBe(true);
  });

  it('PR-VFTD-010c: side toggle keeps focus when re-applying focusL1Key', async () => {
    const w = mount(VfTopDownPanel, {
      props: {
        model,
        mode: 'tree',
        locale: 'en',
        initialSide: 'aiv0',
        focusL1Key: 'backend_vec_bound',
      },
      attachTo: document.body,
    });
    await w.vm.$nextTick();
    await w.vm.$nextTick();
    const aiv1 = w.get('[data-testid="vf-topdown-side-aiv1"]');
    (aiv1.element as HTMLButtonElement).focus();
    await aiv1.trigger('click');
    await w.vm.$nextTick();
    await w.vm.$nextTick();
    expect(document.activeElement).toBe(aiv1.element);
    w.unmount();
  });
});
