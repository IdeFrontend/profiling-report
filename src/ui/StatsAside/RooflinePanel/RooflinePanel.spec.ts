import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { FIXED_TIP_OFFSET_PX, FIXED_TIP_PAD_PX } from '../../placeFixedTip';
import RooflinePanel from './RooflinePanel.vue';
import {
  ROOFLINE_CHART_H,
  ROOFLINE_CHART_W,
  ROOFLINE_OPS_GAP_FROM_PLOT,
  ROOFLINE_PAD,
  ROOFLINE_TOPS_GAP_ABOVE_PLOT,
  ROOFLINE_X_TICK_BELOW_PLOT,
} from './rooflineLayout';
import type { RooflineViewModel } from '../../../domain/types';

/** Teleported tip must leave `document.body` with its mount. */
enableAutoUnmount(afterEach);

const sample: RooflineViewModel = {
  points: [
    {
      id: 'gm',
      label: 'GM Read + Write',
      intensity: 0.09,
      performance: 0.0023,
      style: 'solid',
      color: '#32BE8C',
      seriesId: 'aiv-fp32',
    },
  ],
  mixLabels: [
    { id: 'fp32', label: 'Vec_FP32', percent: 84.1 },
    { id: 'misc', label: 'Vec_MISC', percent: 15.9 },
  ],
  series: [
    {
      id: 'aiv-fp32',
      group: 'aiv',
      label: 'AIV fp32',
      color: '#32BE8C',
      peakComputeTops: 13.5,
      peakBandwidthGBs: 1600,
      slopeStyle: 'solid',
    },
  ],
};

describe('RooflinePanel', () => {
  it('PR-ROOF-001: renders chart with point and roof', () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample } });
    expect(wrapper.find('[data-testid="roofline-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="roofline-chart"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="roofline-roof"]').exists()).toBe(true);
    const points = wrapper.findAll('[data-testid="roofline-point"]');
    expect(points).toHaveLength(1);
    // Measured points off the roofs are circles; ridge knees are filled rounded squares.
    expect(points[0]!.element.tagName.toLowerCase()).toBe('circle');
    expect(points[0]!.attributes('r')).toBe('4');
    expect(points[0]!.attributes('fill')).toBe(sample.points[0]!.color);
    const knees = wrapper.findAll('[data-testid="roofline-knee"]');
    expect(knees).toHaveLength(sample.series.length);
    expect(knees[0]!.element.tagName.toLowerCase()).toBe('rect');
    expect(knees[0]!.attributes('width')).toBe('8');
    expect(knees[0]!.attributes('rx')).toBe('2');
    expect(knees[0]!.attributes('fill')).toBe(sample.series[0]!.color);
    expect(knees[0]!.attributes('stroke')).toBe(sample.series[0]!.color);
    // Paint is pointer-events:none; a larger hit pad owns the hover target.
    expect(knees[0]!.attributes('pointer-events')).toBe('none');
    const hit = wrapper.get('[data-testid="roofline-knee-hit"]');
    expect(hit.attributes('width')).toBe('16');
    expect(wrapper.get('[data-testid="roofline-roof-hit"]').attributes('stroke-width')).toBe(
      '12',
    );
  });

  it('PR-ROOF-001b: raised card has under-roof gradient wash', () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample } });
    expect(wrapper.find('.pr-roofline__card').exists()).toBe(true);
    const area = wrapper.find('[data-testid="roofline-area"]');
    expect(area.exists()).toBe(true);
    expect(area.attributes('d') ?? '').toMatch(/^M /);
    expect(area.attributes('fill')).toContain('pr-roofline-area');
    const grad = wrapper.find('[data-testid="roofline-area-gradient"]');
    expect(grad.exists()).toBe(true);
    // Ridge-anchored: y1 below plot top when peak is below Y_MAX.
    expect(Number(grad.attributes('y1'))).toBeGreaterThan(ROOFLINE_PAD.t);
    const stops = grad.findAll('stop');
    expect(stops.length).toBeGreaterThanOrEqual(3);
    expect(stops[0]!.attributes('stop-color')).toBe('#3078f0');
    expect(stops[0]!.attributes('stop-opacity')).toBe('0.16');
  });

  it('PR-ROOF-002: shows mix labels', () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample } });
    const mix = wrapper.find('[data-testid="roofline-mix"]');
    expect(mix.exists()).toBe(true);
    expect(mix.text()).toContain('Vec_FP32');
    expect(mix.text()).toContain('Vec_MISC');
    expect(mix.text()).toContain('84.10%');
    expect(mix.find('.pr-roofline__mix-name').exists()).toBe(true);
    expect(mix.find('.pr-roofline__mix-pct').exists()).toBe(true);
  });

  it('PR-ROOF-002b: layout — sketch-calibrated label positions and left inset', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample } });
    const svg = wrapper.get('[data-testid="roofline-chart"]');
    expect(Number(svg.attributes('width'))).toBe(ROOFLINE_CHART_W);
    expect(Number(svg.attributes('height'))).toBe(ROOFLINE_CHART_H);
    expect(svg.attributes('style') ?? '').not.toMatch(/width:\s*\d+px/);
    const roofSrc = (await import('./RooflinePanel.vue?raw')).default as string;
    expect(roofSrc).toMatch(/\.pr-roofline__svg\s*\{[^}]*width:\s*100%/s);
    const frame = wrapper.get('.pr-roofline__frame');
    const plotTop = Number(frame.attributes('y'));
    const plotLeft = Number(frame.attributes('x'));
    const plotW = Number(frame.attributes('width'));
    const plotH = Number(frame.attributes('height'));
    const plotBottom = plotTop + plotH;
    const xTickY = plotBottom + ROOFLINE_X_TICK_BELOW_PLOT;

    expect(ROOFLINE_CHART_W).toBe(440);
    expect(ROOFLINE_CHART_H).toBe(303);
    expect(plotTop).toBe(ROOFLINE_PAD.t);
    expect(plotLeft).toBe(ROOFLINE_PAD.l);
    expect(plotW).toBe(ROOFLINE_CHART_W - ROOFLINE_PAD.l - ROOFLINE_PAD.r);

    const mix = wrapper.get('[data-testid="roofline-mix"]');
    const tops = wrapper.get('.pr-roofline__axis--y');
    // Locked (PR-ROOF-002b): mix + TOps/s share one alphabetic baseline above the plot.
    expect(Number(mix.attributes('y'))).toBe(Number(tops.attributes('y')));
    expect(Number(mix.attributes('y'))).toBe(plotTop - ROOFLINE_TOPS_GAP_ABOVE_PLOT);
    expect(mix.attributes('dominant-baseline')).toBe('alphabetic');
    expect(tops.attributes('dominant-baseline')).toBe('alphabetic');

    const xTick = wrapper.get('.pr-roofline__tick');
    expect(Number(xTick.attributes('y'))).toBe(xTickY);

    const ops = wrapper.get('.pr-roofline__axis--x');
    expect(Number(ops.attributes('y'))).toBe(plotBottom);
    expect(Number(ops.attributes('x'))).toBe(plotLeft + plotW + ROOFLINE_OPS_GAP_FROM_PLOT);
    expect(ops.attributes('text-anchor')).toBe('start');
    expect(ops.attributes('dominant-baseline')).toBe('middle');

    expect(Number(tops.attributes('y'))).toBe(plotTop - ROOFLINE_TOPS_GAP_ABOVE_PLOT);
    // Left edge aligns with aside title / AIV / AIC (not end-anchored at the plot).
    expect(Number(tops.attributes('x'))).toBe(0);
    expect(tops.attributes('text-anchor')).toBe('start');

    expect(wrapper.find('.pr-roofline__markers [data-testid="roofline-point"]').exists()).toBe(true);
    expect(wrapper.find('.pr-roofline__plot [data-testid="roofline-point"]').exists()).toBe(false);
  });

  it('PR-ROOF-003: empty points → no chart', () => {
    const wrapper = mount(RooflinePanel, {
      props: {
        model: { ...sample, points: [] },
      },
    });
    expect(wrapper.find('[data-testid="roofline-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="roofline-chart"]').exists()).toBe(false);
  });

  it('PR-ROOF-005: interim host shape (root peaks, no series) still draws a roof', () => {
    const legacy = {
      points: sample.points,
      mixLabels: [],
      peakComputeTops: 13.5,
      peakBandwidthGBs: 1600,
    } as unknown as RooflineViewModel;
    const wrapper = mount(RooflinePanel, { props: { model: legacy } });
    expect(wrapper.find('[data-testid="roofline-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="roofline-roof"]').exists()).toBe(true);
  });

  it('PR-ROOF-006: legend at card top, left-aligned AIV/AIC rows (no in-card title)', async () => {
    const multi: RooflineViewModel = {
      ...sample,
      series: [
        {
          id: 'aiv-fp16',
          group: 'aiv',
          label: 'AIV fp16',
          color: '#8C78F0',
          peakComputeTops: 10,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
        {
          id: 'aiv-fp32',
          group: 'aiv',
          label: 'AIV fp32',
          color: '#32BE8C',
          peakComputeTops: 13.5,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
        {
          id: 'aic-fp32',
          group: 'aic',
          label: 'AIC fp32',
          color: '#B4E04A',
          peakComputeTops: 20,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model: multi } });
    const head = wrapper.get('.pr-roofline__card-head');
    const legend = wrapper.get('[data-testid="roofline-legend"]');
    expect(head.element.contains(legend.element)).toBe(true);
    expect(wrapper.find('.pr-roofline__chart-title').exists()).toBe(false);
    const src = (await import('./RooflinePanel.vue?raw')).default as string;
    expect(src).not.toMatch(/pr-roofline__chart-title/);
    expect(src).toMatch(/\.pr-roofline__legend-scroll\s*\{[^}]*overflow-x:\s*auto/s);
    expect(src).toMatch(/\.pr-roofline__legend-scroll\s*\{[^}]*overflow-y:\s*hidden/s);
    // Chromium drops ::-webkit-scrollbar when scrollbar-width is not auto (tokens.css).
    const scrollBlock =
      src.match(/\.pr-roofline__legend-scroll\s*\{[^}]*overflow-y:\s*hidden[^}]*\}/s)?.[0] ?? '';
    expect(scrollBlock).not.toMatch(/scrollbar-width/);
    expect(src).toMatch(
      /@supports not selector\(::-webkit-scrollbar\)\s*\{[^}]*scrollbar-width:\s*thin/s,
    );
    expect(src).toMatch(/\.pr-roofline__legend-scroll::-webkit-scrollbar\s*\{[^}]*height:\s*8px/s);
    expect(src).toMatch(/\.pr-roofline__legend\s*\{[^}]*display:\s*grid/s);
    expect(src).toMatch(/\.pr-roofline__legend\s*\{[^}]*padding-bottom:\s*8px/s);
    expect(src).not.toMatch(/\.pr-roofline__legend\s*\{[^}]*overflow-x:/s);
    expect(src).toMatch(/\.pr-roofline__leg-head\s*\{[^}]*color:\s*#b3b3b3/s);
    expect(src).toMatch(/\.pr-roofline__leg-head\s*\{[^}]*position:\s*sticky/s);
    expect(src).toMatch(/\.pr-roofline__leg-head\s*\{[^}]*left:\s*0/s);
    expect(src).toMatch(
      /\.pr-roofline__leg-head\s*\{[^}]*background:\s*var\(--pr-bg-panel/s,
    );
    expect(src).toMatch(
      /\.pr-roofline__legend-scroll\s*\{[^}]*scroll-padding-inline-start:\s*42px/s,
    );
    expect(src).toMatch(/\.pr-roofline__leg-head::after\s*\{[^}]*width:\s*10px/s);
    expect(src).toMatch(
      /\.pr-roofline__leg-head:focus-visible\s*\{[^}]*outline-offset:\s*-1px/s,
    );
    expect(src).toMatch(/\.pr-roofline__leg-item\s*\{[^}]*color:\s*#999999/s);
    expect(src).toMatch(/\.pr-roofline__leg-head--off\s*\{[^}]*color:\s*#666666/s);
    expect(src).toMatch(/\.pr-roofline__leg-item--off\s*\{[^}]*color:\s*#666666/s);
    expect(src).not.toMatch(/\.pr-roofline__leg-head--off\s*\{[^}]*text-decoration:\s*line-through/s);
    // max(2 AIV, 1 AIC) → two shared item columns (nth swatches align).
    // Head track is max-content so fullwidth AIV：/AIC： do not overflow into col 1.
    const grid = legend.get('.pr-roofline__legend');
    expect(grid.attributes('style') ?? '').toMatch(
      /max-content\s+repeat\(2,\s*max-content\)/,
    );
    expect(legend.text()).toContain('AIV：');
    expect(legend.text()).toContain('AIV fp16');
    expect(legend.text()).toContain('AIC：');
    expect(legend.text()).toContain('AIC fp32');
    expect(wrapper.findAll('.pr-roofline__leg-item')).toHaveLength(3);
    expect(wrapper.findAll('.pr-roofline__leg-pad')).toHaveLength(1);
  });

  it('PR-ROOF-008: legend ↔ series hover highlight each other', async () => {
    const multi: RooflineViewModel = {
      ...sample,
      series: [
        {
          id: 'aiv-fp16',
          group: 'aiv',
          label: 'AIV fp16',
          color: '#8C78F0',
          peakComputeTops: 10,
          peakBandwidthGBs: 1600,
          slopeStyle: 'dashed',
        },
        {
          id: 'aic-fp32',
          group: 'aic',
          label: 'AIC fp32',
          color: '#B4E04A',
          peakComputeTops: 20,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model: multi }, attachTo: document.body });
    // Dashed series apply dash to both slope and plateau paths.
    const dashedRoof = wrapper.get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]');
    expect(dashedRoof.findAll('.pr-roofline__roof--dashed')).toHaveLength(2);
    // Round caps would eat the 3px gap at the lit 3.5px stroke. Butt keeps 4/3.
    const src = (await import('./RooflinePanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-roofline__roof--dashed\s*\{[^}]*stroke-linecap:\s*butt/s);
    // Dimmed knees stay more opaque than dimmed roof strokes.
    expect(src).toMatch(
      /\.pr-roofline__knee-g\.pr-roofline__roof-g--dim\s*\{[^}]*opacity:\s*0\.7/s,
    );
    // Measured points paint after knees so a 16×16 pad cannot steal point hover.
    expect(src.indexOf('roofline-knee-hit')).toBeLessThan(src.indexOf('data-testid="roofline-point"'));

    const leg = wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aiv-fp16"]');
    await leg.trigger('mouseenter');
    const roofs = wrapper.findAll('[data-testid="roofline-roof"]');
    const lit = roofs.find((r) => r.classes().includes('pr-roofline__roof-g--lit'));
    const dim = roofs.filter((r) => r.classes().includes('pr-roofline__roof-g--dim'));
    expect(lit?.attributes('data-series-id')).toBe('aiv-fp16');
    expect(dim).toHaveLength(1);
    expect(dim[0]!.attributes('data-series-id')).toBe('aic-fp32');
    // Highlighted series is painted last (on top).
    expect(roofs[roofs.length - 1]!.attributes('data-series-id')).toBe('aiv-fp16');
    expect(
      wrapper.get('.pr-roofline__knee-g[data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    // Legend emphasis does not open a tip, so the knee stays at rest size.
    expect(
      wrapper.get('.pr-roofline__knee-g[data-series-id="aiv-fp16"] [data-testid="roofline-knee"]').attributes('width'),
    ).toBe('8');
    await leg.trigger('mouseleave');
    expect(wrapper.find('.pr-roofline__roof-g--lit').exists()).toBe(false);
    expect(wrapper.find('.pr-roofline__roof-g--dim').exists()).toBe(false);

    // Vice versa: hovering the knee lights the matching legend item.
    const knee = wrapper.get('.pr-roofline__knee-g[data-series-id="aic-fp32"]');
    const kneePaint = wrapper.get(
      '.pr-roofline__knee-g[data-series-id="aic-fp32"] [data-testid="roofline-knee"]',
    );
    expect(kneePaint.attributes('width')).toBe('8');
    await knee.trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeTruthy();
    // The knee that owns the tip grows 8→10.
    expect(kneePaint.attributes('width')).toBe('10');
    expect(kneePaint.attributes('height')).toBe('10');
    expect(
      wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__leg-item--lit');
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    await knee.trigger('mouseleave');
    expect(kneePaint.attributes('width')).toBe('8');
    expect(wrapper.find('.pr-roofline__leg-item--lit').exists()).toBe(false);
    // Knee leave dismisses the tip (PR-ROOF-009). A roof hover only emphasizes.
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    const roof = wrapper.get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]');
    await roof.trigger('mouseenter');
    expect(
      wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aiv-fp16"]').classes(),
    ).toContain('pr-roofline__leg-item--lit');
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    expect(
      wrapper.get('.pr-roofline__knee-g[data-series-id="aiv-fp16"] [data-testid="roofline-knee"]').attributes('width'),
    ).toBe('8');
    await roof.trigger('mouseleave');
    expect(wrapper.find('.pr-roofline__leg-item--lit').exists()).toBe(false);

    // A selected square keeps the hover dim after the pointer leaves.
    await knee.trigger('click', { clientX: 40, clientY: 80 });
    await knee.trigger('mouseleave');
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__roof-g--lit');
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    expect(
      wrapper.get('.pr-roofline__knee-g[data-series-id="aiv-fp16"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    expect(
      wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__leg-item--lit');
    await roof.trigger('mouseenter');
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    await roof.trigger('mouseleave');
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    await knee.trigger('click', { clientX: 40, clientY: 80 });
    expect(wrapper.find('.pr-roofline__roof-g--dim').exists()).toBe(false);
    expect(wrapper.find('.pr-roofline__leg-item--lit').exists()).toBe(false);
  });

  it('PR-ROOF-009: knee hover opens tip with ridge intensity and peaks', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const knee = wrapper.get('[data-testid="roofline-knee"]');
    const restX = Number(knee.attributes('x'));
    expect(knee.attributes('width')).toBe('8');
    await wrapper.get('.pr-roofline__knee-g').trigger('mouseenter', {
      clientX: 40,
      clientY: 80,
    });
    expect(knee.attributes('width')).toBe('10');
    expect(Number(knee.attributes('x'))).toBeCloseTo(restX - 1);
    const tip = document.querySelector('[data-testid="roofline-tooltip"]');
    expect(tip).toBeTruthy();
    expect(tip!.getAttribute('data-tip-kind')).toBe('knee');
    expect(tip!.textContent).toContain('AIV fp32');
    // Ridge = 13.5 * 1000 / 1600 = 8.4375 → fmtVal ≥1 → toFixed(3)
    expect(tip!.textContent).toContain('8.438 Ops/Byte');
    expect(tip!.textContent).toContain('13.500 TOps/s');
    expect(tip!.textContent).toContain('1600.000 GB/s');
  });

  it('PR-ROOF-010: per-series titles + group heads toggle roofs and points', async () => {
    const multi: RooflineViewModel = {
      ...sample,
      points: [
        {
          id: 'aiv-pt',
          label: 'AIV fn',
          intensity: 0.09,
          performance: 0.0023,
          style: 'solid',
          color: '#8C78F0',
          seriesId: 'aiv-fp16',
        },
        {
          id: 'aiv-pt-bp16',
          label: 'AIV bp16 fn',
          intensity: 0.11,
          performance: 0.003,
          style: 'solid',
          color: '#6C9EF8',
          seriesId: 'aiv-bp16',
        },
        {
          id: 'aic-pt',
          label: 'AIC fn',
          intensity: 0.2,
          performance: 0.01,
          style: 'solid',
          color: '#B4E04A',
          seriesId: 'aic-fp32',
        },
        {
          id: 'orphan-pt',
          label: 'orphan',
          intensity: 0.15,
          performance: 0.005,
          style: 'solid',
          color: '#999999',
          // No seriesId → stays drawn when either group is hidden.
        },
      ],
      series: [
        {
          id: 'aiv-fp16',
          group: 'aiv',
          label: 'AIV fp16',
          color: '#8C78F0',
          peakComputeTops: 10,
          peakBandwidthGBs: 1600,
          slopeStyle: 'dashed',
        },
        {
          id: 'aiv-bp16',
          group: 'aiv',
          label: 'AIV bp16',
          color: '#6C9EF8',
          peakComputeTops: 12,
          peakBandwidthGBs: 1600,
          slopeStyle: 'dashed',
        },
        {
          id: 'aic-fp32',
          group: 'aic',
          label: 'AIC fp32',
          color: '#B4E04A',
          peakComputeTops: 20,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model: multi }, attachTo: document.body });
    const aivHead = wrapper.get('[data-testid="roofline-leg-head"][data-group="aiv"]');
    const aicHead = wrapper.get('[data-testid="roofline-leg-head"][data-group="aic"]');
    const aivFp16 = wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aiv-fp16"]');
    const aivBp16 = wrapper.get('[data-testid="roofline-leg-item"][data-series-id="aiv-bp16"]');
    expect(aivHead.element.tagName.toLowerCase()).toBe('button');
    expect(aivFp16.element.tagName.toLowerCase()).toBe('button');
    expect(aivHead.attributes('aria-pressed')).toBe('true');
    expect(aicHead.attributes('aria-pressed')).toBe('true');
    expect(aivFp16.attributes('aria-pressed')).toBe('true');
    expect(wrapper.findAll('[data-testid="roofline-roof"]')).toHaveLength(3);
    expect(wrapper.findAll('[data-testid="roofline-knee"]')).toHaveLength(3);
    expect(wrapper.findAll('[data-testid="roofline-point"]')).toHaveLength(4);
    const ticksBefore = wrapper.findAll('.pr-roofline__tick').map((n) => n.text());

    // Hide one AIV series — sibling stays; head stays on (any child on).
    // Off swatch uses disabled gray (#666666), not the series color (1230 frame).
    expect(aivFp16.get('.pr-roofline__leg-swatch').attributes('style') ?? '').toContain(
      'background: #8C78F0',
    );
    await aivFp16.trigger('click');
    expect(aivFp16.attributes('aria-pressed')).toBe('false');
    expect(aivFp16.classes()).toContain('pr-roofline__leg-item--off');
    expect(aivFp16.get('.pr-roofline__leg-swatch').attributes('style') ?? '').toMatch(
      /background:\s*#666666/i,
    );
    expect(aivBp16.attributes('aria-pressed')).toBe('true');
    expect(aivBp16.get('.pr-roofline__leg-swatch').attributes('style') ?? '').toContain(
      'background: #6C9EF8',
    );
    expect(aivHead.attributes('aria-pressed')).toBe('true');
    expect(aivHead.classes()).not.toContain('pr-roofline__leg-head--off');
    expect(wrapper.findAll('[data-testid="roofline-roof"]')).toHaveLength(2);
    expect(
      wrapper.find('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="roofline-point"][data-point-id="aiv-pt"]').exists()).toBe(
      false,
    );
    expect(
      wrapper.find('[data-testid="roofline-point"][data-point-id="aiv-pt-bp16"]').exists(),
    ).toBe(true);
    expect(wrapper.findAll('.pr-roofline__tick').map((n) => n.text())).toEqual(ticksBefore);

    // Hover on a hidden series does not light roofs.
    await aivFp16.trigger('mouseenter');
    expect(wrapper.find('.pr-roofline__roof-g--lit').exists()).toBe(false);

    // Head with a mixed/partial group turns every child off.
    await aivHead.trigger('click');
    expect(aivHead.attributes('aria-pressed')).toBe('false');
    expect(aivHead.classes()).toContain('pr-roofline__leg-head--off');
    expect(aivFp16.attributes('aria-pressed')).toBe('false');
    expect(aivBp16.attributes('aria-pressed')).toBe('false');
    expect(aicHead.attributes('aria-pressed')).toBe('true');
    expect(wrapper.findAll('[data-testid="roofline-roof"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="roofline-roof"]').attributes('data-series-id')).toBe(
      'aic-fp32',
    );
    expect(wrapper.findAll('[data-testid="roofline-knee"]')).toHaveLength(1);
    // Both AIV points hide; AIC + unmatched seriesId stay; axes do not rescale.
    expect(wrapper.findAll('[data-testid="roofline-point"]')).toHaveLength(2);
    expect(wrapper.findAll('.pr-roofline__tick').map((n) => n.text())).toEqual(ticksBefore);

    // Open AIC knee tip, then hide AIC → tip dismisses with the roofs/points.
    await wrapper
      .get('.pr-roofline__knee-g[data-series-id="aic-fp32"]')
      .trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeTruthy();
    await aicHead.trigger('click');
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    expect(wrapper.findAll('[data-testid="roofline-roof"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="roofline-knee"]')).toHaveLength(0);
    expect(wrapper.get('[data-testid="roofline-area"]').attributes('d') ?? '').toBe('');
    // Only the unmatched-seriesId point remains.
    expect(wrapper.findAll('[data-testid="roofline-point"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="roofline-point"]').attributes('data-point-id')).toBe(
      'orphan-pt',
    );

    // Orphan point tip still works with both groups off.
    await wrapper.get('[data-testid="roofline-point"]').trigger('mouseenter', {
      clientX: 50,
      clientY: 90,
    });
    const pointTip = document.querySelector('[data-testid="roofline-tooltip"]');
    expect(pointTip).toBeTruthy();
    expect(pointTip!.getAttribute('data-tip-kind')).toBe('point');

    // Head with all children off turns every child on.
    await aivHead.trigger('click');
    expect(aivHead.attributes('aria-pressed')).toBe('true');
    expect(aivHead.classes()).not.toContain('pr-roofline__leg-head--off');
    expect(aivFp16.attributes('aria-pressed')).toBe('true');
    expect(aivBp16.attributes('aria-pressed')).toBe('true');
    expect(wrapper.findAll('[data-testid="roofline-roof"]')).toHaveLength(2);
    expect(wrapper.findAll('[data-testid="roofline-point"]')).toHaveLength(3);
    wrapper.unmount();
  });

  it('PR-ROOF-006: legend wheel maps vertical delta to horizontal scroll when overflowing', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const legend = wrapper.get('[data-testid="roofline-legend"]');
    const el = legend.element as HTMLElement;
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: 40 });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 200 });
    el.scrollLeft = 0;
    const prevented: boolean[] = [];
    await legend.trigger('wheel', {
      deltaY: 30,
      deltaX: 0,
      preventDefault: () => {
        prevented.push(true);
      },
    });
    expect(el.scrollLeft).toBe(30);
    expect(prevented).toEqual([true]);
  });

  it('PR-ROOF-004: hover point opens a teleported floating tooltip without layout jump', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const card = wrapper.get('.pr-roofline__card');
    expect(wrapper.find('[data-testid="roofline-tooltip"]').exists()).toBe(false);
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    // Tip is teleported / fixed — not an in-card reserved band under the SVG.
    const src = (await import('./RooflinePanel.vue?raw')).default as string;
    expect(src).toContain('<Teleport :to="portalTarget">');
    expect(src).toContain('resolvePrRootPortal');
    expect(src).toMatch(/\.pr-roofline-tip\.pr-tooltip\s*\{[^}]*position:\s*fixed/s);
    expect(src).toMatch(/\.pr-roofline-tip\.pr-tooltip\s*\{[^}]*max-width:\s*280px/s);
    expect(src).toMatch(
      /\.pr-roofline-tip--pinned\.pr-tooltip\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--pr-surface-raised/s,
    );
    expect(src).not.toMatch(/\.pr-roofline__tip\s*\{/);

    const heightBefore = card.element.getBoundingClientRect().height;
    const tipW = Number(src.match(/const TIP_EST_W = (\d+)/)?.[1]);
    const tipH = Number(src.match(/const TIP_EST_H = (\d+)/)?.[1]);
    // Up to ~4 wrapped name lines + 3 knee value lines + name margin + pad + border.
    const minTipH = 12 * 1.45 * 7 + 4 + 8 * 2 + 1 * 2;
    expect(tipW).toBe(280);
    expect(tipH).toBeGreaterThanOrEqual(minTipH);
    expect(src).toContain('clampTipToViewport');

    const point = wrapper.get('[data-testid="roofline-point"]');
    expect(point.attributes('r')).toBe('4');
    // Flip uses the max box. A left/above flip anchors `right` / `bottom` so the
    // near edge stays one offset from the pointer — not `left = x - offset - maxWidth`.
    const expectBeside = (clientX: number, clientY: number) => {
      const node = document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const toTheRight = clientX + FIXED_TIP_OFFSET_PX + tipW <= vw - FIXED_TIP_PAD_PX;
      const below = clientY + FIXED_TIP_OFFSET_PX + tipH <= vh - FIXED_TIP_PAD_PX;
      if (toTheRight) {
        expect(node.style.left).toBe(`${clientX + FIXED_TIP_OFFSET_PX}px`);
        expect(node.style.right).toBe('auto');
      } else {
        expect(node.style.left).toBe('auto');
        expect(node.style.right).toBe(`${vw - clientX + FIXED_TIP_OFFSET_PX}px`);
      }
      if (below) {
        expect(node.style.top).toBe(`${clientY + FIXED_TIP_OFFSET_PX}px`);
        expect(node.style.bottom).toBe('auto');
      } else {
        expect(node.style.top).toBe('auto');
        expect(node.style.bottom).toBe(`${vh - clientY + FIXED_TIP_OFFSET_PX}px`);
      }
    };

    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    const tip = document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement;
    expect(tip).toBeTruthy();
    expect(tip.parentElement).toBe(document.body);
    expect(card.element.contains(tip)).toBe(false);
    expect(tip.textContent).toContain('GM Read + Write');
    expect(tip.textContent).toContain('Ops/Byte');
    expect(tip.textContent).toContain('TOps/s');
    expect(card.element.getBoundingClientRect().height).toBe(heightBefore);
    expect(point.attributes('r')).toBe('5');
    expectBeside(40, 80);

    const nearRight = window.innerWidth - 40;
    await point.trigger('mousemove', { clientX: nearRight, clientY: 80 });
    expectBeside(nearRight, 80);
    // Gap from the pointer to the tip's right edge is the offset, not the 280px estimate.
    expect(parseFloat(tip.style.right)).toBe(window.innerWidth - nearRight + FIXED_TIP_OFFSET_PX);

    const nearBottom = window.innerHeight - 10;
    await point.trigger('mousemove', { clientX: 40, clientY: nearBottom });
    expectBeside(40, nearBottom);
    expect(parseFloat(tip.style.bottom)).toBe(window.innerHeight - nearBottom + FIXED_TIP_OFFSET_PX);
  });

  it('PR-ROOF-004: layout clamps a tip that would crop past the viewport', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    const tip = document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement;
    expect(tip).toBeTruthy();

    const vh = window.innerHeight;
    const tipH = 140;
    const tipW = 200;
    // Estimate placed below-right; real box still overflows the bottom (and later the left).
    tip.getBoundingClientRect = () =>
      ({
        x: 52,
        y: vh - 40,
        width: tipW,
        height: tipH,
        top: vh - 40,
        left: 52,
        right: 52 + tipW,
        bottom: vh - 40 + tipH,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    await point.trigger('mousemove', { clientX: 40, clientY: 80 });
    await nextTick();
    await nextTick();
    expect(tip.style.bottom).toBe('auto');
    expect(parseFloat(tip.style.top)).toBe(
      Math.max(FIXED_TIP_PAD_PX, vh - tipH - FIXED_TIP_PAD_PX),
    );

    const nearRight = window.innerWidth - 40;
    tip.getBoundingClientRect = () =>
      ({
        x: -30,
        y: 100,
        width: tipW,
        height: tipH,
        top: 100,
        left: -30,
        right: -30 + tipW,
        bottom: 100 + tipH,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    await point.trigger('mousemove', { clientX: nearRight, clientY: 80 });
    await nextTick();
    await nextTick();
    expect(tip.style.right).toBe('auto');
    expect(parseFloat(tip.style.left)).toBe(FIXED_TIP_PAD_PX);
  });

  it('PR-ROOF-016: pinned tip follows the marker when a model replace keeps the id', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    const tip = document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement;
    expect(tip.getAttribute('data-pinned')).toBe('true');
    const placedLeft = tip.style.left;
    point.element.getBoundingClientRect = () =>
      ({
        x: 200,
        y: 300,
        width: 10,
        height: 10,
        left: 200,
        top: 300,
        right: 210,
        bottom: 310,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    await wrapper.setProps({
      model: {
        ...sample,
        points: [{ ...sample.points[0]!, intensity: 12, performance: 4 }],
      },
    });
    await nextTick();
    await nextTick();
    expect(tip.textContent).toContain('12.000');
    expect(tip.style.left).not.toBe(placedLeft);
    expect(tip.style.left).toBe(`${205 + FIXED_TIP_OFFSET_PX}px`);
    expect(tip.style.top).toBe(`${305 + FIXED_TIP_OFFSET_PX}px`);
  });

  it('PR-ROOF-016: clicking the hovered marker keeps that tip in place', async () => {
    const model: RooflineViewModel = {
      ...sample,
      points: [
        sample.points[0]!,
        {
          id: 'l2',
          label: 'L2',
          intensity: 2,
          performance: 4,
          style: 'solid',
          color: '#4C8DFF',
          seriesId: 'aiv-fp32',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model }, attachTo: document.body });
    const gm = wrapper.get('[data-testid="roofline-point"][data-point-id="gm"]');
    const l2 = wrapper.get('[data-testid="roofline-point"][data-point-id="l2"]');
    const tips = () =>
      [...document.querySelectorAll('[data-testid="roofline-tooltip"]')] as HTMLElement[];

    await gm.trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    const pin = tips().find((node) => node.getAttribute('data-pinned') === 'true')!;
    const pinRect = vi.spyOn(pin, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 280,
      bottom: 174,
      width: 180,
      height: 74,
      toJSON() {
        return {};
      },
    } as DOMRect);
    await l2.trigger('mouseenter', { clientX: 90, clientY: 90 });
    const floated = tips().find((node) => node.getAttribute('data-pinned') === 'false')!;
    const hoverLeft = floated.style.left;
    const hoverTop = floated.style.top;
    expect(hoverLeft).toBe(`${90 + FIXED_TIP_OFFSET_PX}px`);
    expect(parseFloat(hoverTop)).toBeGreaterThanOrEqual(FIXED_TIP_PAD_PX);
    expect(parseFloat(hoverTop)).toBeLessThan(90);

    // A real marker box would re-anchor the pin onto the marker center.
    l2.element.getBoundingClientRect = () =>
      ({
        x: 400,
        y: 400,
        width: 10,
        height: 10,
        left: 400,
        top: 400,
        right: 410,
        bottom: 410,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    await l2.trigger('click', { clientX: 90, clientY: 90 });
    await nextTick();
    await nextTick();
    pinRect.mockRestore();

    expect(tips()).toHaveLength(1);
    const pinned = tips()[0]!;
    expect(pinned.getAttribute('data-pinned')).toBe('true');
    expect(pinned.textContent).toContain('L2');
    expect(pinned.style.left).toBe(hoverLeft);
    expect(pinned.style.top).toBe(hoverTop);
    expect(pinned.style.left).not.toBe(`${405 + FIXED_TIP_OFFSET_PX}px`);
  });

  it('PR-ROOF-016: a keyboard pin moves focus to the copy button', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    const copy = () =>
      document.querySelector<HTMLButtonElement>('[data-testid="roofline-tip-copy"]');
    const escape = () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    (point.element as SVGElement).focus();
    await point.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(document.activeElement).toBe(copy());
    escape();
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    expect(document.activeElement).toBe(point.element);

    await point.trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    expect(copy()).toBeTruthy();
    expect(document.activeElement).not.toBe(copy());

    escape();
    await nextTick();
    (point.element as SVGElement).focus();
    await point.trigger('keydown', { key: 'Enter' });
    await nextTick();
    document.body.focus();
    escape();
    await nextTick();
    expect(document.activeElement).toBe(document.body);

    const knee = wrapper.get('.pr-roofline__knee-g');
    (knee.element as SVGGElement).focus();
    await knee.trigger('keydown', { key: ' ' });
    await nextTick();
    expect(document.activeElement).toBe(copy());
    escape();
    await nextTick();
    expect(document.activeElement).toBe(knee.element);
  });

  it('PR-ROOF-016: a repeated Enter or Space does not toggle the pin', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(point.attributes('data-selected')).toBe('true');
    await point.trigger('keydown', { key: 'Enter', repeat: true });
    await nextTick();
    expect(point.attributes('data-selected')).toBe('true');

    const knee = wrapper.get('.pr-roofline__knee-g');
    await knee.trigger('keydown', { key: ' ', repeat: true });
    await nextTick();
    expect(knee.attributes('data-selected')).toBeUndefined();
    await knee.trigger('keydown', { key: ' ' });
    await nextTick();
    expect(knee.attributes('data-selected')).toBe('true');
    const held = new KeyboardEvent('keydown', {
      key: ' ',
      repeat: true,
      cancelable: true,
      bubbles: true,
    });
    knee.element.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    expect(knee.attributes('data-selected')).toBe('true');
  });

  it('PR-ROOF-016: copy falls back when the clipboard API is missing or rejects', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    const copyBtn = () =>
      document.querySelector<HTMLButtonElement>('[data-testid="roofline-tip-copy"]')!;
    const prevClipboard = navigator.clipboard;
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: exec,
    });
    try {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      await point.trigger('click', { clientX: 40, clientY: 80 });
      await nextTick();
      await copyBtn().click();
      await nextTick();
      expect(exec).toHaveBeenCalledWith('copy');
      expect(copyBtn().getAttribute('aria-label')).toBe('已复制');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      exec.mockClear().mockReturnValue(true);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: vi.fn(async () => {
            throw new Error('denied');
          }),
        },
      });
      await point.trigger('click', { clientX: 40, clientY: 80 });
      await nextTick();
      await copyBtn().click();
      await nextTick();
      expect(exec).toHaveBeenCalledWith('copy');
      expect(copyBtn().getAttribute('aria-label')).toBe('已复制');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      exec.mockClear().mockReturnValue(false);
      await point.trigger('click', { clientX: 40, clientY: 80 });
      await nextTick();
      await copyBtn().click();
      await nextTick();
      expect(copyBtn().getAttribute('aria-label')).toBe('复制');
    } finally {
      delete (document as { execCommand?: unknown }).execCommand;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });
    }
  });

  it('PR-ROOF-016: a copy that finishes after the pin moves does not mark the new pin', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    await wrapper.get('[data-testid="roofline-point"]').trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    let release: () => void = () => {};
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const prevClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      document.querySelector<HTMLButtonElement>('[data-testid="roofline-tip-copy"]')!.click();
      await wrapper.get('.pr-roofline__knee-g').trigger('click', { clientX: 60, clientY: 60 });
      await nextTick();
      release();
      await nextTick();
      expect(
        document.querySelector('[data-testid="roofline-tip-copy"]')!.getAttribute('aria-label'),
      ).toBe('复制');
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });
    }
  });

  it('PR-ROOF-016: a copy that finishes after the tip values change does not mark it copied', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    await wrapper.get('[data-testid="roofline-point"]').trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    let release: () => void = () => {};
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const prevClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      document.querySelector<HTMLButtonElement>('[data-testid="roofline-tip-copy"]')!.click();
      await wrapper.setProps({
        model: {
          ...sample,
          points: [{ ...sample.points[0]!, intensity: 12, performance: 4 }],
        },
      });
      await nextTick();
      release();
      await nextTick();
      const tip = document.querySelector('[data-testid="roofline-tooltip"][data-pinned="true"]')!;
      expect(tip.textContent).toContain('12.000');
      expect(tip.querySelector('[data-testid="roofline-tip-copy"]')!.getAttribute('aria-label')).toBe(
        '复制',
      );
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });
    }
  });

  it('PR-ROOF-016: a hovered knee that disappears drops its emphasis', async () => {
    const aiv = {
      id: 'aiv-fp16',
      group: 'aiv' as const,
      label: 'AIV fp16',
      color: '#8C78F0',
      peakComputeTops: 10,
      peakBandwidthGBs: 1600,
      slopeStyle: 'dashed' as const,
    };
    const aic = {
      id: 'aic-fp32',
      group: 'aic' as const,
      label: 'AIC fp32',
      color: '#B4E04A',
      peakComputeTops: 20,
      peakBandwidthGBs: 1600,
      slopeStyle: 'solid' as const,
    };
    const int8 = {
      id: 'aic-int8',
      group: 'aic' as const,
      label: 'AIC int8',
      color: '#F0A020',
      peakComputeTops: 30,
      peakBandwidthGBs: 1600,
      slopeStyle: 'solid' as const,
    };
    const model: RooflineViewModel = {
      ...sample,
      points: [{ ...sample.points[0]!, seriesId: 'aic-fp32' }],
      series: [aiv, aic, int8],
    };
    const wrapper = mount(RooflinePanel, { props: { model }, attachTo: document.body });
    await wrapper.get('[data-testid="roofline-point"]').trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    await wrapper
      .get('.pr-roofline__knee-g[data-series-id="aiv-fp16"]')
      .trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(
      wrapper.get('[data-testid="roofline-roof"][data-series-id="aic-fp32"]').classes(),
    ).toContain('pr-roofline__roof-g--dim');
    await wrapper.setProps({ model: { ...model, series: [aic, int8] } });
    await nextTick();
    expect(wrapper.find('.pr-roofline__roof-g--dim').exists()).toBe(false);
    expect(wrapper.find('.pr-roofline__roof-g--lit').exists()).toBe(false);
    expect(wrapper.get('[data-testid="roofline-point"]').attributes('data-selected')).toBe('true');
    expect(document.querySelector('[data-testid="roofline-tooltip"][data-pinned="true"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="roofline-tooltip"][data-pinned="false"]')).toBeNull();
  });

  it('PR-ROOF-016: a hovered roof that disappears restores the selected knee', async () => {
    const aiv = {
      id: 'aiv-fp16',
      group: 'aiv' as const,
      label: 'AIV fp16',
      color: '#8C78F0',
      peakComputeTops: 10,
      peakBandwidthGBs: 1600,
      slopeStyle: 'dashed' as const,
    };
    const aic = {
      id: 'aic-fp32',
      group: 'aic' as const,
      label: 'AIC fp32',
      color: '#B4E04A',
      peakComputeTops: 20,
      peakBandwidthGBs: 1600,
      slopeStyle: 'solid' as const,
    };
    const model: RooflineViewModel = { ...sample, series: [aiv, aic] };
    const wrapper = mount(RooflinePanel, { props: { model }, attachTo: document.body });
    const knee = wrapper.get('.pr-roofline__knee-g[data-series-id="aic-fp32"]');
    await knee.trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    await wrapper
      .get('[data-testid="roofline-roof"][data-series-id="aiv-fp16"]')
      .trigger('mouseenter');
    expect(wrapper.get('[data-testid="roofline-roof"][data-series-id="aic-fp32"]').classes()).toContain(
      'pr-roofline__roof-g--dim',
    );
    await wrapper.setProps({ model: { ...model, series: [aic] } });
    await nextTick();
    expect(wrapper.get('[data-testid="roofline-roof"][data-series-id="aic-fp32"]').classes()).toContain(
      'pr-roofline__roof-g--lit',
    );
    expect(wrapper.find('.pr-roofline__roof-g--dim').exists()).toBe(false);
    expect(
      wrapper.get('.pr-roofline__knee-g[data-series-id="aic-fp32"]').attributes('data-selected'),
    ).toBe('true');
  });

  it('PR-ROOF-016: a display:none ancestor clears the pinned tip without a resize event', async () => {
    let observed: Element | null = null;
    let notify: ResizeObserverCallback = () => {};
    class BoxObserver {
      constructor(cb: ResizeObserverCallback) {
        notify = cb;
      }
      observe(el: Element) {
        observed = el;
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', BoxObserver);
    const host = document.createElement('div');
    document.body.appendChild(host);
    try {
      const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: host });
      await wrapper.get('[data-testid="roofline-point"]').trigger('click', { clientX: 40, clientY: 80 });
      await nextTick();
      const tip = () => document.querySelector('[data-testid="roofline-tooltip"]');
      expect(tip()?.getAttribute('data-pinned')).toBe('true');
      expect(observed).toBe(wrapper.get('.pr-roofline__card').element);
      const box = (width: number, height: number) =>
        [
          {
            contentRect: {
              width,
              height,
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              right: width,
              bottom: height,
              toJSON() {
                return {};
              },
            },
          },
        ] as unknown as ResizeObserverEntry[];
      notify(box(10, 10), {} as ResizeObserver);
      await nextTick();
      expect(tip()).toBeTruthy();
      host.style.display = 'none';
      notify(box(0, 0), {} as ResizeObserver);
      await nextTick();
      expect(tip()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      host.remove();
    }
  });

  it('PR-ROOF-016: a display:none ancestor clears the pinned tip', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: host });
    await wrapper.get('[data-testid="roofline-point"]').trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"][data-pinned="true"]')).toBeTruthy();
    host.style.display = 'none';
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    host.remove();
  });

  it('PR-ROOF-016: hiding the selected group keeps a hover tip from another group', async () => {
    const model: RooflineViewModel = {
      ...sample,
      points: [
        sample.points[0]!,
        {
          id: 'cube',
          label: 'Cube',
          intensity: 1.2,
          performance: 4,
          style: 'solid',
          color: '#B4E04A',
          seriesId: 'aic-fp32',
        },
      ],
      series: [
        sample.series[0]!,
        {
          id: 'aic-fp32',
          group: 'aic',
          label: 'AIC fp32',
          color: '#B4E04A',
          peakComputeTops: 20,
          peakBandwidthGBs: 1600,
          slopeStyle: 'solid',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model }, attachTo: document.body });
    const tips = () => [...document.querySelectorAll('[data-testid="roofline-tooltip"]')];
    const pinAiv = async () => {
      await wrapper.get('[data-point-id="gm"]').trigger('click', { clientX: 40, clientY: 80 });
      await nextTick();
    };
    await pinAiv();
    await wrapper.get('[data-point-id="cube"]').trigger('mouseenter', { clientX: 90, clientY: 40 });
    expect(tips()).toHaveLength(2);
    const head = wrapper.get('[data-testid="roofline-leg-head"][data-group="aiv"]');
    await head.trigger('click');
    await nextTick();
    expect(tips()).toHaveLength(1);
    expect(tips()[0]!.getAttribute('data-pinned')).toBe('false');
    expect(tips()[0]!.textContent).toContain('Cube');

    await head.trigger('click');
    await nextTick();
    await pinAiv();
    expect(tips().some((node) => node.getAttribute('data-pinned') === 'true')).toBe(true);
    await wrapper.get('[data-point-id="gm"]').trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(tips()).toHaveLength(1);
    expect(tips()[0]!.getAttribute('data-pinned')).toBe('false');
    expect(tips()[0]!.textContent).toContain('Cube');
  });

  it('PR-ROOF-016: a pinned tip is a dialog and the hover tip stays a tooltip', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    const pinned = document.querySelector('[data-testid="roofline-tooltip"][data-pinned="true"]')!;
    expect(pinned.getAttribute('role')).toBe('dialog');
    expect(pinned.getAttribute('aria-modal')).toBe('false');
    expect(pinned.getAttribute('aria-label')).toBe('GM Read + Write');
    const described = document.getElementById(point.attributes('aria-describedby')!)!;
    expect(described.textContent).toContain('GM Read + Write');
    expect(described.contains(pinned.querySelector('[data-testid="roofline-tip-copy"]'))).toBe(false);
    await wrapper.get('.pr-roofline__knee-g').trigger('mouseenter', { clientX: 70, clientY: 70 });
    const floated = document.querySelector('[data-testid="roofline-tooltip"][data-pinned="false"]')!;
    expect(floated.getAttribute('role')).toBe('tooltip');
    expect(floated.querySelector('button')).toBeNull();
  });

  it('PR-ROOF-004: tooltip follows the current point when the model is replaced', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    await wrapper.get('[data-testid="roofline-point"]').trigger('mouseenter', {
      clientX: 40,
      clientY: 80,
    });
    const next: RooflineViewModel = {
      ...sample,
      points: [{ ...sample.points[0]!, intensity: 12, performance: 4 }],
    };
    await wrapper.setProps({ model: next });
    const tip = document.querySelector('[data-testid="roofline-tooltip"]')?.textContent ?? '';
    expect(tip).toContain('12.000');
    expect(tip).toContain('4.000');
    expect(tip).not.toContain('0.090');
  });

  it('PR-ROOF-004: re-clamps when tipBody grows without pointer move', async () => {
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: document.body });
    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    const tip = document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement;
    expect(tip).toBeTruthy();

    const vh = window.innerHeight;
    const tipH = 160;
    tip.getBoundingClientRect = () =>
      ({
        x: 52,
        y: vh - 50,
        width: 220,
        height: tipH,
        top: vh - 50,
        left: 52,
        right: 272,
        bottom: vh - 50 + tipH,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    const longLabel = `${'VeryLongEmulateKernelName'.repeat(6)} - SIMD`;
    await wrapper.setProps({
      model: {
        ...sample,
        points: [{ ...sample.points[0]!, label: longLabel }],
      },
    });
    await nextTick();
    await nextTick();
    expect(tip.textContent).toContain(longLabel);
    expect(tip.style.bottom).toBe('auto');
    expect(parseFloat(tip.style.top)).toBe(
      Math.max(FIXED_TIP_PAD_PX, vh - tipH - FIXED_TIP_PAD_PX),
    );
  });

  it('PR-ROOF-004: leave / aside scroll / resize / dropped id dismiss the tip', async () => {
    const aside = document.createElement('div');
    aside.className = 'pr-aside__body';
    document.body.appendChild(aside);
    const wrapper = mount(RooflinePanel, { props: { model: sample }, attachTo: aside });
    await nextTick();

    const point = wrapper.get('[data-testid="roofline-point"]');
    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeTruthy();

    await point.trigger('mouseleave');
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    aside.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    await point.trigger('pointercancel');
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    await point.trigger('mouseenter', { clientX: 40, clientY: 80 });
    await wrapper.setProps({
      model: { ...sample, points: [{ ...sample.points[0]!, id: 'other' }] },
    });
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();
    // Same id coming back must not resurrect a tip that was only unmounted by v-if.
    await wrapper.setProps({ model: sample });
    await nextTick();
    expect(document.querySelector('[data-testid="roofline-tooltip"]')).toBeNull();

    // Aside scroll dismisses tip only — legend emphasis must survive (PR-ROOF-008).
    const leg = wrapper.get('[data-testid="roofline-leg-item"]');
    await leg.trigger('mouseenter');
    expect(leg.classes()).toContain('pr-roofline__leg-item--lit');
    aside.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(leg.classes()).toContain('pr-roofline__leg-item--lit');

    aside.remove();
  });

  it('PR-ROOF-016: click pins the point tip and copies its lines', async () => {
    const model: RooflineViewModel = {
      ...sample,
      points: [
        sample.points[0]!,
        {
          id: 'l2',
          label: 'L2',
          intensity: 2,
          performance: 4,
          style: 'solid',
          color: '#4C8DFF',
          seriesId: 'aiv-fp32',
        },
      ],
    };
    const aside = document.createElement('div');
    aside.className = 'pr-aside__body';
    document.body.appendChild(aside);
    const wrapper = mount(RooflinePanel, { props: { model }, attachTo: aside });
    await nextTick();

    const gm = () => wrapper.get('[data-testid="roofline-point"][data-point-id="gm"]');
    const l2 = () => wrapper.get('[data-testid="roofline-point"][data-point-id="l2"]');
    const tip = () => document.querySelector('[data-testid="roofline-tooltip"]') as HTMLElement | null;
    const copyBtn = () =>
      document.querySelector('[data-testid="roofline-tip-copy"]') as HTMLButtonElement | null;

    await gm().trigger('mouseenter', { clientX: 40, clientY: 80 });
    expect(tip()).toBeTruthy();
    expect(copyBtn()).toBeNull();
    await gm().trigger('mouseleave');
    expect(tip()).toBeNull();

    await gm().trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(tip()?.textContent).toContain('GM Read + Write');
    expect(gm().attributes('r')).toBe('5');
    expect(gm().attributes('data-selected')).toBe('true');
    expect(gm().attributes('aria-pressed')).toBe('true');
    expect(copyBtn()).toBeTruthy();

    const pinnedLeft = tip()!.style.left;
    await gm().trigger('mousemove', { clientX: 120, clientY: 140 });
    expect(tip()!.style.left).toBe(pinnedLeft);

    await gm().trigger('mouseleave');
    await gm().trigger('pointercancel');
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(gm().attributes('r')).toBe('5');

    const tips = () =>
      [...document.querySelectorAll('[data-testid="roofline-tooltip"]')] as HTMLElement[];
    await l2().trigger('mouseenter', { clientX: 90, clientY: 90 });
    expect(tips()).toHaveLength(2);
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(tip()?.textContent).toContain('GM Read + Write');
    const l2Tip = tips().find((node) => node.getAttribute('data-pinned') === 'false');
    expect(l2Tip?.textContent).toContain('L2');
    expect(copyBtn()).toBeTruthy();
    expect(gm().attributes('r')).toBe('5');
    expect(l2().attributes('r')).toBe('5');

    const floated = tips().find((node) => node.getAttribute('data-pinned') === 'false')!;
    const pinnedTip = tips().find((node) => node.getAttribute('data-pinned') === 'true')!;
    const pinRect = vi.spyOn(pinnedTip, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 100,
      left: 100,
      top: 100,
      right: 280,
      bottom: 174,
      width: 180,
      height: 74,
      toJSON() {
        return {};
      },
    } as DOMRect);
    await l2().trigger('mousemove', { clientX: 90, clientY: 90 });
    // The pin covers below-right of the pointer, so the hover tip flips above
    // that point instead of dropping under the pinned card.
    expect(floated.style.left).toBe(`${90 + FIXED_TIP_OFFSET_PX}px`);
    const hoverTop = parseFloat(floated.style.top);
    expect(hoverTop).toBeGreaterThanOrEqual(FIXED_TIP_PAD_PX);
    expect(hoverTop).toBeLessThan(90);
    pinRect.mockRestore();

    await l2().trigger('mouseleave');
    expect(tips()).toHaveLength(1);
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(l2().attributes('r')).toBe('4');

    const knee = wrapper.get('.pr-roofline__knee-g');
    const kneePaint = wrapper.get('[data-testid="roofline-knee"]');
    await knee.trigger('mouseenter', { clientX: 70, clientY: 70 });
    expect(tips()).toHaveLength(2);
    expect(tip()?.getAttribute('data-tip-kind')).toBe('point');
    expect(tip()?.textContent).toContain('GM Read + Write');
    expect(tips().some((node) => node.getAttribute('data-tip-kind') === 'knee')).toBe(true);
    expect(kneePaint.attributes('width')).toBe('10');
    await knee.trigger('mouseleave');
    expect(tips()).toHaveLength(1);
    expect(tip()?.textContent).toContain('GM Read + Write');
    expect(kneePaint.attributes('width')).toBe('8');

    aside.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(tip()?.getAttribute('data-pinned')).toBe('true');

    const writeText = vi.fn(async () => {});
    const prevClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    await copyBtn()!.click();
    await nextTick();
    expect(writeText).toHaveBeenCalledWith(
      `GM Read + Write\n${(0.09).toPrecision(3)} Ops/Byte\n${(0.0023).toPrecision(3)} TOps/s`,
    );
    expect(copyBtn()!.getAttribute('aria-label')).toBe('已复制');
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(tip()).toBeNull();
    expect(gm().attributes('data-selected')).toBeUndefined();

    await gm().trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(tip()).toBeNull();

    await gm().trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    expect(tip()).toBeTruthy();
    expect(gm().attributes('data-selected')).toBe('true');
    expect(gm().attributes('stroke')).toBe('var(--pr-text, #ffffff)');
    await gm().trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    expect(tip()).toBeNull();
    expect(gm().attributes('data-selected')).toBeUndefined();
    expect(gm().attributes('stroke')).toBe('#32BE8C');
    await gm().trigger('pointerdown', { pointerType: 'mouse' });
    expect(gm().attributes('data-pointer-focus')).toBe('true');
    await gm().trigger('blur');
    expect(gm().attributes('data-pointer-focus')).toBeUndefined();

    const kneeG = wrapper.get('.pr-roofline__knee-g');
    const kneeMark = wrapper.get('[data-testid="roofline-knee"]');
    await kneeG.trigger('click', { clientX: 60, clientY: 60 });
    await nextTick();
    expect(tip()?.getAttribute('data-tip-kind')).toBe('knee');
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(tip()?.textContent).toContain('AIV fp32');
    expect(tip()?.textContent).toContain('8.438 Ops/Byte');
    expect(kneeMark.attributes('width')).toBe('10');
    expect(kneeG.attributes('data-selected')).toBe('true');
    expect(kneeG.attributes('aria-pressed')).toBe('true');
    expect(kneeMark.attributes('stroke')).toBe('var(--pr-text, #ffffff)');
    await l2().trigger('mouseenter', { clientX: 90, clientY: 90 });
    expect(document.querySelectorAll('[data-testid="roofline-tooltip"]')).toHaveLength(2);
    expect(tip()?.getAttribute('data-tip-kind')).toBe('knee');
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    expect(
      [...document.querySelectorAll('[data-testid="roofline-tooltip"]')].some((node) =>
        node.textContent?.includes('L2'),
      ),
    ).toBe(true);
    await l2().trigger('mouseleave');
    await kneeG.trigger('mouseleave');
    expect(tip()?.getAttribute('data-pinned')).toBe('true');
    const kneeCopy = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: kneeCopy },
    });
    await document.querySelector<HTMLButtonElement>('[data-testid="roofline-tip-copy"]')!.click();
    await nextTick();
    expect(kneeCopy).toHaveBeenCalledWith(
      'AIV fp32\n8.438 Ops/Byte\n13.500 TOps/s\n1600.000 GB/s',
    );
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });
    await kneeG.trigger('click', { clientX: 60, clientY: 60 });
    await nextTick();
    expect(tip()).toBeNull();
    expect(kneeMark.attributes('width')).toBe('8');
    expect(kneeG.attributes('data-selected')).toBeUndefined();
    expect(kneeMark.attributes('stroke')).toBe('#32BE8C');

    await gm().trigger('click', { clientX: 40, clientY: 80 });
    await nextTick();
    await wrapper.get('[data-testid="roofline-leg-head"][data-group="aiv"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="roofline-point"]').exists()).toBe(false);
    expect(tip()).toBeNull();

    aside.remove();
  });

  it('PR-ROOF-007: log domains have no hard X/Y cap for chip-scale roofs', () => {
    // Ridge = peakCompute * 1000 / BW = 5e5 * 1000 / 1600 ≈ 3.125e5 → decade ceil 1e6.
    const huge: RooflineViewModel = {
      ...sample,
      series: [
        {
          id: 'aic-int8-fp8',
          group: 'aic',
          label: 'AIC int8 fp8',
          color: '#F0A020',
          peakComputeTops: 500_000,
          peakBandwidthGBs: 1600,
          slopeStyle: 'dashed',
        },
      ],
    };
    const wrapper = mount(RooflinePanel, { props: { model: huge } });
    const tickTexts = wrapper.findAll('.pr-roofline__tick').map((n) => n.text());
    // Old caps (X 1e3 / Y 1e5) would stop at 1K / 100K and omit these.
    expect(tickTexts).toContain('100K');
    expect(tickTexts).toContain('1000K');
  });

  it('PR-ROOF-007: intensities below 1e-3 stay on their own decade', () => {
    const low: RooflineViewModel = {
      points: [
        { id: 'lo', label: 'lo', intensity: 1e-4, performance: 1, style: 'solid', color: '#32BE8C' },
        { id: 'hi', label: 'hi', intensity: 1e-3, performance: 1, style: 'solid', color: '#8C78F0' },
      ],
      mixLabels: [],
      series: [],
    };
    const wrapper = mount(RooflinePanel, { props: { model: low } });
    const cxs = wrapper.findAll('[data-testid="roofline-point"]').map((n) => Number(n.attributes('cx')));
    expect(Math.max(...cxs) - Math.min(...cxs)).toBeGreaterThan(10);
    expect(wrapper.findAll('.pr-roofline__tick').map((n) => n.text())).toEqual(
      expect.arrayContaining(['0.0001', '0.001']),
    );
  });

  it('PR-ROOF-007b: lone power-of-ten point still yields finite coordinates', () => {
    // niceFloor(1)=niceCeil(1)=1 → without a decade guard, log map divides by zero.
    const lone: RooflineViewModel = {
      points: [
        {
          id: 'gm',
          label: 'GM',
          intensity: 1,
          performance: 1,
          style: 'solid',
          color: '#32BE8C',
        },
      ],
      mixLabels: [],
      series: [],
    };
    const wrapper = mount(RooflinePanel, { props: { model: lone } });
    const pt = wrapper.get('[data-testid="roofline-point"]');
    expect(Number.isFinite(Number(pt.attributes('cx')))).toBe(true);
    expect(Number.isFinite(Number(pt.attributes('cy')))).toBe(true);
    expect(wrapper.findAll('.pr-roofline__tick').map((n) => n.text())).toEqual(
      expect.arrayContaining(['1', '10']),
    );
  });
});
