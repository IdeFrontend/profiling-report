import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import StatsAside from './StatsAside.vue';
import { emptyReportViewModel } from '../../adapters/adaptRep';
import type { ReportViewModel } from '../../domain/types';

function reportWithVf(): ReportViewModel {
  return {
    ...emptyReportViewModel(),
    profile: 'emulate',
    pipeOccupancy: [
      { id: 'vector', label: 'Vector', ratio: 0.5, colorKey: 'vector', side: 'aiv0' },
    ],
    vfTopDown: {
      sides: [
        {
          side: 'aiv0',
          label: 'Vector 0',
          l1: [
            { id: 'retired', label: 'retired', ratio: 0.343, colorKey: 'retired' },
            {
              id: 'backend_vec_bound',
              label: 'backend_vec_bound',
              ratio: 0.53,
              colorKey: 'backend_vec_bound',
            },
          ],
          nodes: [
            { id: '1', label: 'retired', parentId: null, level: 1, ratio: 0.343 },
            { id: '25', label: 'backend_vec_bound', parentId: null, level: 1, ratio: 0.53 },
          ],
          dominantBound: { id: '25', label: 'backend_vec_bound', ratio: 0.53 },
        },
      ],
    },
  };
}

describe('StatsAside VF Top-down', () => {
  it('mounts the stacked section when capability + model are present', () => {
    const w = mount(StatsAside, {
      props: {
        report: reportWithVf(),
        capabilities: ['vfTopDown'],
        locale: 'zh-CN',
      },
    });
    expect(w.find('[data-testid="vf-topdown"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-panel"]').exists()).toBe(true);
    expect(w.get('[data-testid="vf-topdown"]').text()).toContain('向量 Top-down');
  });

  it('hides the section without the capability (DATA-30)', () => {
    const w = mount(StatsAside, {
      props: {
        report: reportWithVf(),
        capabilities: [],
        locale: 'en',
      },
    });
    expect(w.find('[data-testid="vf-topdown"]').exists()).toBe(false);
  });

  it('title+chevron opens the overlay waterfall and focuses the back control', async () => {
    const w = mount(StatsAside, {
      props: {
        report: reportWithVf(),
        capabilities: ['vfTopDown'],
        locale: 'en',
      },
      attachTo: document.body,
    });
    const trigger = w.get('[data-testid="vf-topdown-details"]');
    (trigger.element as HTMLButtonElement).focus();
    await trigger.trigger('click');
    expect(w.find('[data-testid="stats-vf-topdown"]').exists()).toBe(true);
    expect(w.find('[data-testid="vf-topdown-tree"]').exists()).toBe(true);
    // Overlay header reuses the stacked section name (vfTopDown), not vfTopDownTree.
    expect(w.get('[data-testid="stats-vf-topdown"] h3').text()).toBe('VF Top-down');
    // Tree mode sits in the same panel island as summary (PIPE-style toggle contrast).
    const tree = w.get('[data-testid="vf-topdown-tree"]');
    expect(tree.element.closest('.pr-panel--vftd')).toBeTruthy();
    await w.vm.$nextTick();
    expect(document.activeElement).toBe(w.get('[data-testid="stats-aside-back"]').element);
    w.unmount();
  });

  it('L1 bar click opens the tree and selects that segment', async () => {
    const w = mount(StatsAside, {
      props: {
        report: reportWithVf(),
        capabilities: ['vfTopDown'],
        locale: 'en',
      },
    });
    await w.get('[data-testid="vf-topdown-l1-backend_vec_bound"]').trigger('click');
    expect(w.find('[data-testid="stats-vf-topdown"]').exists()).toBe(true);
    await w.vm.$nextTick();
    await w.vm.$nextTick();
    expect(w.get('[data-testid="vf-topdown-node-25"]').classes()).toContain(
      'pr-vftd__tree-row--selected',
    );
  });

  it('back restores focus to the trigger that opened the overlay', async () => {
    const w = mount(StatsAside, {
      props: {
        report: reportWithVf(),
        capabilities: ['vfTopDown'],
        locale: 'en',
      },
      attachTo: document.body,
    });
    const trigger = w.get('[data-testid="vf-topdown-details"]');
    (trigger.element as HTMLButtonElement).focus();
    await trigger.trigger('click');
    await w.vm.$nextTick();
    await w.get('[data-testid="stats-aside-back"]').trigger('click');
    await w.vm.$nextTick();
    expect(document.activeElement).toBe(trigger.element);
    w.unmount();
  });
});
