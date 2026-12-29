import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import CsvFieldListPanel from './CsvFieldListPanel.vue';
import type { CsvTableModel } from '../../../domain/types';

const tables: CsvTableModel[] = [
  {
    fileName: 'PipeUtilization.csv',
    headers: ['block_id', 'aiv_vec_ratio', 'aiv_mte2_ratio'],
    rows: [
      { block_id: '0', aiv_vec_ratio: '0.1', aiv_mte2_ratio: '0.2' },
      { block_id: '1', aiv_vec_ratio: '0.3', aiv_mte2_ratio: 'NA' },
    ],
    blockIds: ['0', '1'],
  },
  {
    fileName: 'ArithmeticUtilization.csv',
    headers: ['block_id', 'aic_cube_ratio'],
    rows: [{ block_id: '0', aic_cube_ratio: 'NA' }],
    blockIds: ['0'],
  },
];

const csvTexts = {
  'PipeUtilization.csv': 'block_id,aiv_vec_ratio\n0,0.1\n',
  'ArithmeticUtilization.csv': 'block_id,aic_cube_ratio\n0,NA\n',
};

describe('CsvFieldListPanel', () => {
  it('PR-CSV-001: renders tabs and switches field list', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts },
    });

    expect(wrapper.find('[data-testid="csv-field-list"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="csv-tab-PipeUtilization.csv"]').text()).toBe('管道利用率');
    expect(wrapper.get('[data-testid="csv-tab-ArithmeticUtilization.csv"]').text()).toBe('算术利用率');
    const en = mount(CsvFieldListPanel, {
      props: { tables, csvTexts, locale: 'en' },
    });
    expect(en.get('[data-testid="csv-tab-PipeUtilization.csv"]').text()).toBe('PipeUtilization');
    expect(en.get('[data-testid="csv-tab-ArithmeticUtilization.csv"]').text()).toBe(
      'ArithmeticUtilization',
    );
    en.unmount();
    const ratioTables = [
      ...tables,
      {
        fileName: 'ResourceConflictRatio.csv',
        headers: ['aiv_vec_ratio'],
        rows: [{ aiv_vec_ratio: '0.2' }],
        blockIds: [],
      },
    ];
    const ratioZh = mount(CsvFieldListPanel, { props: { tables: ratioTables, csvTexts } });
    expect(ratioZh.get('[data-testid="csv-tab-ResourceConflictRatio.csv"]').text()).toBe(
      '资源冲突比率',
    );
    ratioZh.unmount();
    const ratioEn = mount(CsvFieldListPanel, {
      props: { tables: ratioTables, csvTexts, locale: 'en' },
    });
    expect(ratioEn.get('[data-testid="csv-tab-ResourceConflictRatio.csv"]').text()).toBe(
      'ResourceConflictRatio',
    );
    ratioEn.unmount();
    expect(wrapper.text()).toContain('aiv_vec_ratio');
    expect(wrapper.text()).toContain('0.1');

    await wrapper.get('[data-testid="csv-tab-ArithmeticUtilization.csv"]').trigger('click');
    expect(wrapper.text()).toContain('aic_cube_ratio');
    expect(wrapper.text()).toContain('NA');
  });

  it('PR-CSV-002: block switcher filters by block_id', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts },
    });

    expect(wrapper.get('[data-testid="csv-block"]').element).toHaveProperty('value', '0');
    // Overlay block switcher still uses shared `.pr-block-pill` chrome (tokens.css).
    expect(wrapper.get('[data-testid="csv-block"]').classes()).toContain('pr-block-pill');
    await wrapper.get('[data-testid="csv-block"]').setValue('1');
    expect(wrapper.text()).toContain('0.3');
    expect(wrapper.text()).toContain('NA');
  });

  it('PR-CSV-003: search filters and highlights matching labels', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts },
    });

    await wrapper.get('[data-testid="csv-search"]').setValue('mte2');
    expect(wrapper.text()).toContain('aiv_mte2_ratio');
    expect(wrapper.text()).not.toContain('aiv_vec_ratio');
    const marks = wrapper.findAll('[data-testid="csv-field-match"]');
    expect(marks).toHaveLength(1);
    expect(marks[0].text()).toBe('mte2');
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(__dirname, '../../tokens.css'), 'utf8');
    const rule = src.match(/\.pr-field-match\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/background:\s*var\(--pr-field-match-fill,\s*#1d283c\)/);
    // One source of truth: the rule reads the token, the value is pinned once.
    expect(rule).toMatch(/color:\s*var\(--pr-field-match-ink\);/);
    // The value has to live on the sheet the chip inherits (`:root, .pr-root`),
    // not anywhere in the file.
    const root = src.match(/:root,\s*\.pr-root\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(root).toMatch(/--pr-field-match-ink:\s*#688aec;/);
    const light = src.match(/\.pr-root\[data-theme=['"]light['"]\]\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(light).toMatch(/--pr-field-match-ink:\s*#005fdb;/);
    expect(rule).toMatch(/font-weight:\s*600/);
    expect(rule).toMatch(/padding:\s*0;/);
    expect(rule).not.toMatch(/display:\s*inline-block/);
    expect(wrapper.find('[data-testid="csv-search-clear"]').exists()).toBe(true);

    await wrapper.get('[data-testid="csv-search-clear"]').trigger('click');
    expect(wrapper.findAll('[data-testid="csv-field-match"]')).toHaveLength(0);
    expect(wrapper.text()).toContain('aiv_vec_ratio');
  });

  it('PR-CSV-003: zero matches leave an empty list; query survives tab switch', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts },
    });

    await wrapper.get('[data-testid="csv-search"]').setValue('zzzz');
    expect(wrapper.find('[data-testid="csv-fields"]').findAll('li')).toHaveLength(0);

    await wrapper.get('[data-testid="csv-search"]').setValue('mte2');
    await wrapper.get('[data-testid="csv-tab-ArithmeticUtilization.csv"]').trigger('click');
    expect(wrapper.get('[data-testid="csv-search"]').element).toHaveProperty('value', 'mte2');
    expect(wrapper.find('[data-testid="csv-fields"]').findAll('li')).toHaveLength(0);
  });

  it('PR-CSV-004: 查看全部 emits view-full-csv', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts },
    });

    await wrapper.get('[data-testid="csv-view-all"]').trigger('click');
    expect(wrapper.emitted('view-full-csv')?.[0]?.[0]).toEqual({
      fileName: 'PipeUtilization.csv',
      text: csvTexts['PipeUtilization.csv'],
    });
  });

  it('PR-CSV-006: flags hide block and 查看全部', () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts, showBlockSwitcher: false, showViewAll: false },
    });

    expect(wrapper.find('[data-testid="csv-search"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="csv-block"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="csv-view-all"]').exists()).toBe(false);
  });

  it('PR-CSV-005: tab switch does not emit bound block; field list falls back', async () => {
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables, csvTexts, selectedBlockId: '1' },
    });

    expect(wrapper.text()).toContain('0.3');
    await wrapper.get('[data-testid="csv-tab-ArithmeticUtilization.csv"]').trigger('click');
    expect(wrapper.emitted('update:selectedBlockId')).toBeUndefined();
    expect(wrapper.text()).toContain('aic_cube_ratio');
    expect(wrapper.text()).toContain('NA');
    expect(wrapper.get('[data-testid="csv-block"]').element).toHaveProperty('value', '0');
  });

  it('PR-CSV-007: ArchDiagramMetrics EAV pivots to parameterName → value (deduped)', () => {
    const archTables: CsvTableModel[] = [
      {
        fileName: 'ArchDiagramMetrics.csv',
        headers: ['ArchDiagramId', 'ArchDiagramParameterName', 'ArchDiagramParameterValue'],
        rows: [
          {
            ArchDiagramId: '1',
            ArchDiagramParameterName: 'active_cores',
            ArchDiagramParameterValue: '1.0',
          },
          {
            ArchDiagramId: '2',
            ArchDiagramParameterName: 'hbm_to_l2_syn_gbs',
            ArchDiagramParameterValue: '0.77',
          },
          {
            ArchDiagramId: '3',
            ArchDiagramParameterName: 'active_cores',
            ArchDiagramParameterValue: '2.0',
          },
        ],
        blockIds: [],
      },
    ];
    const wrapper = mount(CsvFieldListPanel, {
      props: { tables: archTables, csvTexts: {}, showBlockSwitcher: false },
    });
    expect(wrapper.text()).toContain('hbm_to_l2_syn_gbs');
    expect(wrapper.text()).toContain('0.77');
    expect(wrapper.text()).toContain('active_cores');
    expect(wrapper.text()).toContain('2.0');
    expect(wrapper.text()).not.toContain('ArchDiagramId');
    expect(wrapper.text()).not.toContain('ArchDiagramParameterName');
  });

  it('PR-CSV-008: View all only for wide-row projection, not ArchDiagram EAV', () => {
    const archTables: CsvTableModel[] = [
      {
        fileName: 'ArchDiagramMetrics.csv',
        headers: ['ArchDiagramId', 'ArchDiagramParameterName', 'ArchDiagramParameterValue'],
        rows: [
          {
            ArchDiagramId: '1',
            ArchDiagramParameterName: 'active_cores',
            ArchDiagramParameterValue: '1.0',
          },
        ],
        blockIds: [],
      },
    ];
    const arch = mount(CsvFieldListPanel, {
      props: {
        tables: archTables,
        csvTexts: { 'ArchDiagramMetrics.csv': 'ArchDiagramId,ArchDiagramParameterName\n1,x\n' },
        showBlockSwitcher: false,
        showViewAll: true,
      },
    });
    expect(arch.find('[data-testid="csv-view-all"]').exists()).toBe(false);

    const wide = mount(CsvFieldListPanel, {
      props: { tables, csvTexts, showViewAll: true },
    });
    expect(wide.find('[data-testid="csv-view-all"]').exists()).toBe(true);
  });

  it('PR-CSV-010: field values display at most four decimals, residue trimmed', () => {
    const tables: CsvTableModel[] = [
      {
        fileName: 'PipeUtilizationHist.csv',
        headers: ['aic_scalar_ratio'],
        rows: [{ aic_scalar_ratio: '0.5052200000000001' }],
        blockIds: [],
      },
    ];
    const wrapper = mount(CsvFieldListPanel, {
      props: {
        tables,
        csvTexts: { 'PipeUtilizationHist.csv': 'PipeName,CoreName,Utilization\n' },
        showBlockSwitcher: false,
        showViewAll: false,
      },
    });
    expect(wrapper.text()).toContain('0.5052');
    wrapper.unmount();
  });

  it('PR-CSV-009: Pipe Utilization tab label and aic_/aiv0_ ratio fields (UI-55)', () => {
    const histTables: CsvTableModel[] = [
      {
        fileName: 'PipeUtilizationHist.csv',
        headers: ['aic_scalar_ratio', 'aiv0_scalar_ratio'],
        rows: [{ aic_scalar_ratio: '0.50522', aiv0_scalar_ratio: '0.48385' }],
        blockIds: [],
      },
    ];
    const wrapper = mount(CsvFieldListPanel, {
      props: {
        tables: histTables,
        csvTexts: { 'PipeUtilizationHist.csv': 'PipeName,CoreName,Utilization\n' },
        showBlockSwitcher: false,
        showViewAll: false,
      },
    });

    expect(wrapper.get('[data-testid="csv-tab-PipeUtilizationHist.csv"]').text()).toBe(
      'Pipe Utilization',
    );
    expect(wrapper.text()).toContain('aic_scalar_ratio');
    expect(wrapper.text()).toContain('0.5052');
    expect(wrapper.text()).toContain('aiv0_scalar_ratio');
  });

  it('PR-CSV-011: field values align to the left edge', async () => {
    // Layout is a style contract (1130 diff-detail mockup); happy-dom paints no scoped
    // CSS, so assert the SFC's own rule (source-assertion pattern used elsewhere).
    const src = (await import('./CsvFieldListPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-csv__field-value\s*\{[^}]*text-align:\s*left/);
  });
});
