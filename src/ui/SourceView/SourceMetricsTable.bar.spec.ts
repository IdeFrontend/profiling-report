import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { SourceFileModel } from '../../domain/types';
import SourceMetricsTable from './SourceMetricsTable.vue';

function file(partial?: Partial<SourceFileModel>): SourceFileModel {
  return {
    id: 'f',
    path: '/kernel.asc',
    text: 'a\nb\nc\n',
    metricsColumns: [
      { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
      { id: 'samplingStall', label: 'Sampling Stall', kind: 'countBar' },
      { id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' },
    ],
    lines: [
      {
        line: 1,
        values: { instructionsExecuted: 10, samplingStall: 40, warpOccupancy: 0.7 },
        stallBreakdown: [
          { metric: 'IBuf Empty', value: 30, percent: 75 },
          { metric: 'Nop', value: 10, percent: 25 },
        ],
      },
      {
        line: 2,
        values: { instructionsExecuted: 0, samplingStall: 0, warpOccupancy: 0 },
      },
      {
        line: 3,
        values: { instructionsExecuted: 5, samplingStall: 20, warpOccupancy: 0.5 },
      },
    ],
    ...partial,
  };
}

describe('SourceMetricsTable countBar / bar cells', () => {
  it('paints blue bars for non-zero countBar and bar; blanks zeros; keeps stall tip', async () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file(),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const hot = wrapper.find('tr[data-line="1"]');
    expect(hot.findAll('[data-testid="source-metric-bar"]')).toHaveLength(3);
    expect(hot.find('td[data-col="instructionsExecuted"] .pr-src-metrics__bar-label').text()).toBe(
      '10',
    );
    expect(hot.find('td[data-col="samplingStall"] .pr-src-metrics__bar-label').text()).toBe('40');
    expect(hot.find('td[data-col="warpOccupancy"] .pr-src-metrics__bar-label').text()).toBe('70%');
    expect(
      hot.find('td[data-col="instructionsExecuted"] .pr-src-metrics__bar-fill').attributes('style'),
    ).toContain('width: 100%');
    expect(
      hot.find('td[data-col="samplingStall"] .pr-src-metrics__bar-fill').attributes('style'),
    ).toContain('width: 100%');
    expect(
      hot.find('td[data-col="warpOccupancy"] .pr-src-metrics__bar-fill').attributes('style'),
    ).toContain('width: 70%');

    const zero = wrapper.find('tr[data-line="2"]');
    expect(zero.findAll('[data-testid="source-metric-bar"]')).toHaveLength(0);

    const mid = wrapper.find('tr[data-line="3"]');
    expect(
      mid.find('td[data-col="instructionsExecuted"] .pr-src-metrics__bar-fill').attributes('style'),
    ).toContain('width: 50%');
    expect(
      mid.find('td[data-col="samplingStall"] .pr-src-metrics__bar-fill').attributes('style'),
    ).toContain('width: 50%');

    await hot.find('td[data-col="samplingStall"]').trigger('mouseenter', {
      clientX: 100,
      clientY: 100,
    });
    const computeTip = document.querySelector('[data-testid="stall-tooltip"]');
    expect(computeTip).toBeTruthy();
    expect(computeTip!.getAttribute('data-tip-variant')).toBe('compute');
    expect(computeTip!.classList.contains('pr-src-metrics__tip--simd')).toBe(false);
    expect(computeTip!.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim()).toBe(
      '度量',
    );
    expect(computeTip!.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim()).toBe(
      '值',
    );
    expect(computeTip!.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim()).toBe(
      '百分比',
    );
    expect(computeTip!.querySelector('.pr-src-metrics__tip-title')?.textContent).toBe('总样本数：40');
    expect(computeTip!.querySelectorAll('.pr-src-metrics__tip-swatch')).toHaveLength(0);
    await hot.find('td[data-col="samplingStall"]').trigger('mouseleave');
    expect(document.querySelector('[data-testid="stall-tooltip"]')).toBeNull();

    wrapper.unmount();
  });

  it('renders RelTime as a 0..1 bar (%), not a max-relative count', () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [
            { id: 'relTime', label: 'Relative Time', kind: 'bar' },
            { id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' },
          ],
          lines: [
            { line: 1, values: { relTime: 1, warpOccupancy: 0.5 } },
            { line: 2, values: { relTime: 0.5, warpOccupancy: 0.25 } },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: false,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const hot = wrapper.find('tr[data-line="1"]');
    expect(hot.find('td[data-col="relTime"] .pr-src-metrics__bar-label').text()).toBe('100%');
    expect(hot.find('td[data-col="relTime"] .pr-src-metrics__bar-fill').attributes('style')).toContain(
      'width: 100%',
    );
    expect(hot.find('td[data-col="warpOccupancy"] .pr-src-metrics__bar-label').text()).toBe('50%');

    const mid = wrapper.find('tr[data-line="2"]');
    expect(mid.find('td[data-col="relTime"] .pr-src-metrics__bar-fill').attributes('style')).toContain(
      'width: 50%',
    );
    expect(mid.find('td[data-col="relTime"] .pr-src-metrics__bar-label').text()).toBe('50%');

    wrapper.unmount();
  });

  it('PR-SOURCE-035: paints stackBar segments and tip for SIMD Stall Sampling', async () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [
            { id: 'simdStallSampling', label: 'SIMD Stall Sampling', kind: 'stackBar' },
          ],
          lines: [
            {
              line: 1,
              values: { simdStallSampling: 72 },
              stallBreakdown: [
                { metric: 'Execution', value: 24, percent: (24 / 72) * 100 },
                { metric: 'Memory', value: 48, percent: (48 / 72) * 100 },
              ],
            },
            {
              line: 2,
              values: { simdStallSampling: 688 },
              stallBreakdown: [
                { metric: 'Execution', value: 200, percent: (200 / 688) * 100 },
                { metric: 'InstrFetch', value: 88, percent: (88 / 688) * 100 },
                { metric: 'Memory', value: 400, percent: (400 / 688) * 100 },
              ],
            },
            { line: 3, values: { simdStallSampling: 0 } },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const hot = wrapper.find('tr[data-line="1"] td[data-col="simdStallSampling"]');
    expect(hot.find('[data-testid="source-metric-stack-bar"]').exists()).toBe(true);
    expect(hot.find('.pr-src-metrics__bar-label').text()).toBe('72');
    const segs = hot.findAll('.pr-src-metrics__bar-seg');
    expect(segs).toHaveLength(2);
    expect(segs[0]!.attributes('title')).toBeTruthy();
    // Yangqi triad: Memory → #A44B32 (semantic, not sorted-index).
    expect(segs[1]!.attributes('style')).toContain('--seg-color: #A44B32');
    expect(segs[0]!.attributes('style')).toContain('--seg-hover: #EEC060');
    expect(segs[1]!.attributes('style')).toContain('--seg-hover: #FFB5A0');

    const richer = wrapper.find('tr[data-line="2"] td[data-col="simdStallSampling"]');
    const richerSegs = richer.findAll('.pr-src-metrics__bar-seg');
    expect(richerSegs).toHaveLength(3);
    const memorySeg = richerSegs.find((s) =>
      s.attributes('style')?.includes('--seg-color: #A44B32'),
    );
    expect(memorySeg).toBeTruthy();
    // InstrFetch is non-semantic → first fallback (#C4A035); no triad hover lift.
    const fetchSeg = richerSegs.find((s) =>
      s.attributes('style')?.includes('--seg-color: #C4A035'),
    );
    expect(fetchSeg).toBeTruthy();
    expect(fetchSeg!.attributes('style')).toContain('--seg-hover: #C4A035');

    expect(wrapper.find('tr[data-line="3"] [data-testid="source-metric-stack-bar"]').exists()).toBe(
      false,
    );

    await hot.trigger('mouseenter', { clientX: 80, clientY: 80 });
    const tip = document.querySelector('[data-testid="stall-tooltip"]');
    expect(tip).toBeTruthy();
    expect(tip!.getAttribute('data-tip-variant')).toBe('simd');
    expect(tip!.classList.contains('pr-src-metrics__tip--simd')).toBe(true);
    expect(tip!.querySelector('.pr-src-metrics__tip-title')?.textContent).toBe('总样本数: 72');
    expect(tip!.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim()).toBe('类别');
    expect(tip!.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim()).toBe('数量');
    expect(tip!.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim()).toBe('百分比');
    const swatches = tip!.querySelectorAll('.pr-src-metrics__tip-swatch');
    expect(swatches).toHaveLength(2);
    const swatch0 = (swatches[0] as HTMLElement).getAttribute('style') ?? '';
    const swatch1 = (swatches[1] as HTMLElement).getAttribute('style') ?? '';
    expect(swatch0).toMatch(/background:\s*(#7D6300|rgb\(125,\s*99,\s*0\))/i);
    expect(swatch1).toMatch(/background:\s*(#A44B32|rgb\(164,\s*75,\s*50\))/i);
    const tipFills = tip!.querySelectorAll('.pr-src-metrics__bar-fill');
    expect(tipFills.length).toBe(2);
    // 1230: tip % bars stay shared blue — no per-reason background override.
    expect(tipFills[0]!.getAttribute('style') ?? '').not.toMatch(/background:/);
    expect(tipFills[1]!.getAttribute('style') ?? '').not.toMatch(/background:/);
    await hot.trigger('mouseleave');
    expect(document.querySelector('[data-testid="stall-tooltip"]')).toBeNull();

    wrapper.unmount();
  });

  it('PR-SOURCE-051: VFCALL stack uses sketch hues and an instructions-count tip', async () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [{ id: 'vfCall', label: 'VFCALL', kind: 'stackBar' }],
          lines: [
            {
              line: 1,
              values: { vfCall: 100 },
              vfCallBreakdown: [
                { metric: 'retired', value: 40, percent: 40 },
                { metric: 'frontend_bound', value: 30, percent: 30 },
                { metric: 'backend_vec_bound', value: 20, percent: 20 },
                { metric: 'backend_asu_bound', value: 10, percent: 10 },
              ],
            },
            { line: 2, values: { vfCall: 0 } },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    expect(wrapper.text()).toContain('VFCALL');
    const cell = wrapper.find('tr[data-line="1"] td[data-col="vfCall"]');
    expect(cell.find('.pr-src-metrics__bar-label').text()).toBe('100');
    const segs = cell.findAll('.pr-src-metrics__bar-seg');
    expect(segs).toHaveLength(4);
    expect(segs.every((seg) => seg.attributes('title') == null)).toBe(true);
    expect(segs[0]!.attributes('style')).toContain('--seg-color: #7D6300');
    expect(segs[0]!.attributes('style')).toContain('--seg-hover: #EEC060');
    expect(segs[1]!.attributes('style')).toContain('--seg-color: #A44B32');
    expect(segs[1]!.attributes('style')).toContain('--seg-hover: #FFB5A0');
    expect(segs[2]!.attributes('style')).toContain('--seg-color: #6D58AB');
    expect(segs[2]!.attributes('style')).toContain('--seg-hover: #CEBDFF');
    expect(segs[3]!.attributes('style')).toContain('--seg-color: #006CA4');
    expect(segs[3]!.attributes('style')).toContain('--seg-hover: #93CCFF');
    expect(wrapper.find('tr[data-line="2"] [data-testid="source-metric-stack-bar"]').exists()).toBe(
      false,
    );

    await cell.trigger('mouseenter', { clientX: 40, clientY: 40 });
    const tip = document.querySelector('[data-testid="stall-tooltip"]');
    expect(tip?.getAttribute('data-tip-variant')).toBe('vf');
    expect(tip?.querySelector('.pr-src-metrics__tip-title')?.textContent).toBe(
      '总指令数：100',
    );
    expect(tip?.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim()).toBe('类别');
    expect(tip?.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim()).toBe('数量');
    expect(tip?.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim()).toBe('百分比');
    const swatches = tip?.querySelectorAll('.pr-src-metrics__tip-swatch') ?? [];
    expect(swatches).toHaveLength(4);
    expect((swatches[0] as HTMLElement).getAttribute('style') ?? '').toMatch(/#7D6300/i);
    expect((swatches[3] as HTMLElement).getAttribute('style') ?? '').toMatch(/#006CA4/i);
    const tipFills = tip?.querySelectorAll('.pr-src-metrics__bar-fill') ?? [];
    expect(tipFills).toHaveLength(4);
    expect(tipFills[0]!.getAttribute('style') ?? '').not.toMatch(/background:/);
    await cell.trigger('mouseleave');
    expect(document.querySelector('[data-testid="stall-tooltip"]')).toBeNull();

    wrapper.unmount();

    const en = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [{ id: 'vfCall', label: 'VFCALL', kind: 'stackBar' }],
          lines: [
            {
              line: 1,
              values: { vfCall: 100 },
              vfCallBreakdown: [
                { metric: 'retired', value: 40, percent: 40 },
                { metric: 'frontend_bound', value: 30, percent: 30 },
                { metric: 'backend_vec_bound', value: 20, percent: 20 },
                { metric: 'backend_asu_bound', value: 10, percent: 10 },
              ],
            },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
        locale: 'en',
      },
      attachTo: document.body,
    });
    await en.find('tr[data-line="1"] td[data-col="vfCall"]').trigger('mouseenter', {
      clientX: 40,
      clientY: 40,
    });
    const enTip = document.querySelector('[data-testid="stall-tooltip"]');
    expect(enTip?.querySelector('.pr-src-metrics__tip-title')?.textContent).toBe(
      'Total Instructions Count: 100',
    );
    expect(enTip?.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim()).toBe(
      'Category',
    );
    en.unmount();
  });

  it('PR-SOURCE-051: a positive VFCALL total below 0.005 stays visible', async () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [{ id: 'vfCall', label: 'VFCALL', kind: 'stackBar' }],
          lines: [
            {
              line: 1,
              values: { vfCall: 0.0007786645902277594 },
              vfCallBreakdown: [
                { metric: 'retired', value: 0.00030593451656082753, percent: 39.3 },
                { metric: 'backend_vec_bound', value: 0.00024868524600403193, percent: 31.9 },
                { metric: 'frontend_bound', value: 0.00022404482766289992, percent: 28.8 },
              ],
            },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const cell = wrapper.find('tr[data-line="1"] td[data-col="vfCall"]');
    expect(cell.find('.pr-src-metrics__bar-label').text()).toBe('0.00078');
    expect(cell.find('[data-testid="source-metric-stack-bar"]').exists()).toBe(true);

    await cell.trigger('mouseenter', { clientX: 40, clientY: 40 });
    const tip = document.querySelector('[data-testid="stall-tooltip"]');
    expect(tip?.querySelector('.pr-src-metrics__tip-title')?.textContent).toBe(
      '总指令数：0.00078',
    );
    const counts = [...(tip?.querySelectorAll('.pr-src-metrics__tip-value') ?? [])].map(
      (el) => el.textContent?.trim(),
    );
    expect(counts).toEqual(['0.00031', '0.00025', '0.00022']);
    expect(tip?.textContent).not.toContain('0.00030593451656082753');
    await cell.trigger('mouseleave');

    wrapper.unmount();
  });

  it('darkens the count only when the hovered fill covers it', async () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [{ id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' }],
          lines: [{ line: 1, values: { warpOccupancy: 1 } }],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: true,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const cell = wrapper.find('tr[data-line="1"] td[data-col="warpOccupancy"]');
    const label = cell.find('.pr-src-metrics__bar-label').element as HTMLElement;
    const fill = cell.find('.pr-src-metrics__bar-fill').element as HTMLElement;
    const rect = (left: number, right: number): DOMRect =>
      ({
        left,
        right,
        top: 0,
        bottom: 16,
        width: right - left,
        height: 16,
        x: left,
        y: 0,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    label.getBoundingClientRect = () => rect(80, 110);

    fill.getBoundingClientRect = () => rect(0, 120);
    await cell.trigger('mouseenter');
    expect(label.classList.contains('pr-src-metrics__bar-label--ink')).toBe(true);
    expect(label.classList.contains('pr-src-metrics__bar-label--halo')).toBe(false);
    await cell.trigger('mouseleave');
    expect(label.classList.contains('pr-src-metrics__bar-label--ink')).toBe(false);

    fill.getBoundingClientRect = () => rect(0, 40);
    await cell.trigger('mouseenter');
    expect(label.classList.contains('pr-src-metrics__bar-label--ink')).toBe(false);
    expect(label.classList.contains('pr-src-metrics__bar-label--halo')).toBe(false);

    fill.getBoundingClientRect = () => rect(0, 95);
    await cell.trigger('mouseenter');
    expect(label.classList.contains('pr-src-metrics__bar-label--halo')).toBe(true);
    expect(label.classList.contains('pr-src-metrics__bar-label--ink')).toBe(false);

    wrapper.unmount();
  });

  it('clamps out-of-contract bar values so the label cannot exceed 100%', () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [{ id: 'relTime', label: 'Relative Time', kind: 'bar' }],
          lines: [{ line: 1, values: { relTime: 200 } }],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: false,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const hot = wrapper.find('tr[data-line="1"]');
    expect(hot.find('td[data-col="relTime"] .pr-src-metrics__bar-label').text()).toBe('100%');
    expect(hot.find('td[data-col="relTime"] .pr-src-metrics__bar-fill').attributes('style')).toContain(
      'width: 100%',
    );

    wrapper.unmount();
  });

  it('paints Vector Utilization as a 0..1 bar with a percent label', () => {
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file: file({
          metricsColumns: [
            { id: 'vectorUtilization', label: 'Vector Utilization', kind: 'bar' },
          ],
          lines: [
            { line: 1, values: { vectorUtilization: 1 } },
            { line: 2, values: { vectorUtilization: 0 } },
          ],
        }),
        currentLine: null,
        rowHeightCss: 18,
        showHeader: false,
        showLineNumbers: true,
      },
      attachTo: document.body,
    });

    const hot = wrapper.find('tr[data-line="1"] td[data-col="vectorUtilization"]');
    expect(hot.classes()).toContain('pr-src-metrics__bar-cell');
    expect(hot.find('.pr-src-metrics__bar-label').text()).toBe('100%');
    expect(hot.find('.pr-src-metrics__bar-fill').attributes('style')).toContain('width: 100%');
    expect(wrapper.find('tr[data-line="2"] [data-testid="source-metric-bar"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('PR-SOURCE-053: stall tooltip headers follow 1230 v215 design in zh-CN and English in en', async () => {
    const tipLabels = async (locale?: string) => {
      const wrapper = mount(SourceMetricsTable, {
        props: {
          file: file({
            metricsColumns: [{ id: 'vfCall', label: 'VFCALL', kind: 'stackBar' }],
            lines: [
              {
                line: 1,
                values: { vfCall: 100 },
                vfCallBreakdown: [
                  { metric: 'retired', value: 40, percent: 40 },
                  { metric: 'frontend_bound', value: 60, percent: 60 },
                ],
              },
            ],
          }),
          currentLine: null,
          rowHeightCss: 18,
          locale,
        },
        attachTo: document.body,
      });
      const cell = wrapper.find('tr[data-line="1"] td[data-col="vfCall"]');
      await cell.trigger('mouseenter', { clientX: 40, clientY: 40 });
      const tip = document.querySelector('[data-testid="stall-tooltip"]');
      const labels = {
        title: tip?.querySelector('.pr-src-metrics__tip-title')?.textContent,
        metric: tip?.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim(),
        value: tip?.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim(),
        pct: tip?.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim(),
      };
      await cell.trigger('mouseleave');
      wrapper.unmount();
      return labels;
    };

    expect(await tipLabels()).toEqual({
      title: '总指令数：100',
      metric: '类别',
      value: '数量',
      pct: '百分比',
    });
    expect(await tipLabels('en')).toEqual({
      title: 'Total Instructions Count: 100',
      metric: 'Category',
      value: 'Count',
      pct: 'Percentage',
    });
  });

  it('PR-SOURCE-054: compute stall tooltip follows LightTheme_SourceCode v215 in zh-CN and en', async () => {
    // #500 Tooltip section: compute variant keeps 度量 / 值 / 总样本数：; SIMD variant has its own labels (#504).
    const tipLabels = async (locale?: string) => {
      const wrapper = mount(SourceMetricsTable, {
        props: {
          file: file(),
          currentLine: null,
          rowHeightCss: 18,
          locale,
        },
        attachTo: document.body,
      });
      const cell = wrapper.find('tr[data-line="1"] td[data-col="samplingStall"]');
      await cell.trigger('mouseenter', { clientX: 40, clientY: 40 });
      const tip = document.querySelector('[data-testid="stall-tooltip"]');
      const labels = {
        title: tip?.querySelector('.pr-src-metrics__tip-title')?.textContent,
        metric: tip?.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim(),
        value: tip?.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim(),
        pct: tip?.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim(),
      };
      await cell.trigger('mouseleave');
      wrapper.unmount();
      return labels;
    };

    expect(await tipLabels()).toEqual({
      title: '总样本数：40',
      metric: '度量',
      value: '值',
      pct: '百分比',
    });
    expect(await tipLabels('en')).toEqual({
      title: 'Total Sample Count: 40',
      metric: 'Metric',
      value: 'Value',
      pct: 'Percentage',
    });
  });

  it('PR-SOURCE-055: SIMD Stall Sampling header and tooltip follow VFCall_SIMDStallSampling v215', async () => {
    const labels = async (locale?: string) => {
      const wrapper = mount(SourceMetricsTable, {
        props: {
          file: file({
            metricsColumns: [
              { id: 'simdStallSampling', label: 'SIMD Stall Sampling', kind: 'stackBar' },
            ],
            lines: [
              {
                line: 1,
                values: { simdStallSampling: 72 },
                stallBreakdown: [
                  { metric: 'Execution', value: 24, percent: (24 / 72) * 100 },
                  { metric: 'Memory', value: 48, percent: (48 / 72) * 100 },
                ],
              },
            ],
          }),
          currentLine: null,
          rowHeightCss: 18,
          showHeader: true,
          locale,
        },
        attachTo: document.body,
      });
      const header = wrapper.find('[data-testid="source-metrics-head"] th').text();
      const cell = wrapper.find('tr[data-line="1"] td[data-col="simdStallSampling"]');
      await cell.trigger('mouseenter', { clientX: 40, clientY: 40 });
      const tip = document.querySelector('[data-testid="stall-tooltip"]');
      const result = {
        header,
        title: tip?.querySelector('.pr-src-metrics__tip-title')?.textContent,
        metric: tip?.querySelector('.pr-src-metrics__tip-th-metric')?.textContent?.trim(),
        value: tip?.querySelector('.pr-src-metrics__tip-th-value')?.textContent?.trim(),
        pct: tip?.querySelector('.pr-src-metrics__tip-th-pct')?.textContent?.trim(),
      };
      await cell.trigger('mouseleave');
      wrapper.unmount();
      return result;
    };

    expect(await labels()).toEqual({
      header: 'SIMD 停顿采样',
      title: '总样本数: 72',
      metric: '类别',
      value: '数量',
      pct: '百分比',
    });
    expect(await labels('en')).toEqual({
      header: 'SIMD Stall Sampling',
      title: 'Total Sample Count: 72',
      metric: 'Metric',
      value: 'Count',
      pct: 'Percentage',
    });
  });
});
