import { describe, expect, it } from 'vitest';
import { generateStressSwimlane } from '../../src/domain/generateStressSwimlane';
import { buildStressReportFixture } from '../../playground/stressReportFixture';

describe('synthetic stress report fixture', () => {
  it('fills every compute surface from the generated small swimlane', () => {
    const model = generateStressSwimlane({}, 'small');
    const { report, capabilities } = buildStressReportFixture(model);

    expect(report.profile).toBe('compute');
    expect(report.speedOfLight).toBeUndefined();
    expect(report.sourceCorrelation).toBeUndefined();
    expect(capabilities).toEqual([
      'roofline',
      'dependencies',
      'memoryDiagram',
      'memoryHeatmap',
      'hardwareDetails',
      'performanceHints',
    ]);
    expect(report.summary.taskDurationUs).toBe(1_000_000);
    const breakdown = report.summary.durationBreakdown!;
    expect(breakdown.overheadUs + breakdown.computeUs + breakdown.communicationUs).toBe(1_000_000);
    expect(report.operatorRows?.length).toBeGreaterThan(0);
    expect(report.operatorRows?.[0]?.taskDurationUs).toBe(1_000_000);

    const sides = new Set(report.pipeOccupancy.map((p) => p.side));
    expect(sides).toEqual(new Set(['cube', 'vector']));
    expect(report.computeCard?.sides.map((s) => s.side)).toEqual(['aic', 'aiv']);
    expect(report.bandwidthCards?.map((c) => c.id)).toEqual(['input', 'output']);
    expect(report.overviewSeries.map((s) => s.id)).toEqual(['cube', 'vector']);
    expect(report.overviewSeries.every((s) => s.points.length > 0)).toBe(true);

    expect(report.computeTables.map((t) => t.fileName)).toEqual([
      'PipeUtilization.csv',
      'ArithmeticUtilization.csv',
      'ResourceConflictRatio.csv',
    ]);
    expect(report.memoryTables.map((t) => t.fileName)).toEqual([
      'Memory.csv',
      'L2Cache.csv',
      'MemoryL0.csv',
      'MemoryUB.csv',
    ]);
    for (const table of [...report.computeTables, ...report.memoryTables]) {
      expect(table.rows.length).toBeGreaterThan(0);
      expect(table.blockIds.length).toBe(table.rows.length);
      expect(report.csvTexts[table.fileName]).toContain(table.headers.join(','));
    }
    expect(report.summaryCategories?.map((c) => c.id)).toEqual([
      'PipeUtilization',
      'ArithmeticUtilization',
      'ResourceConflictRatio',
      'Memory',
      'L2Cache',
      'MemoryL0',
      'MemoryUB',
    ]);

    expect(report.roofline?.points.length).toBeGreaterThan(0);
    expect(report.roofline?.series.map((s) => s.id)).toEqual(['aic-fp16', 'aiv-fp16']);
    for (const point of report.roofline!.points) {
      const series = report.roofline!.series.find((s) => s.id === point.seriesId)!;
      const roof = Math.min(
        series.peakComputeTops,
        (point.intensity * series.peakBandwidthGBs) / 1000,
      );
      expect(point.performance).toBeLessThanOrEqual(roof);
    }

    expect(report.memoryTopology?.edges.some((e) => e.label)).toBe(true);
    expect(report.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct).toBeGreaterThan(0);
    expect(report.memoryHeatmap?.units.map((u) => u.id)).toEqual([
      'l1',
      'ub',
      'l0a',
      'l0b',
      'l0c',
    ]);
    for (const unit of report.memoryHeatmap!.units) {
      expect(unit.views.length).toBe(2);
      for (const view of unit.views) {
        expect(view.blocks.length).toBe(view.columns * view.rows);
        expect(view.usedBytes! + view.freeBytes!).toBe(view.totalBytes);
      }
    }

    const hardwareFields = Object.fromEntries(
      report.hardwareDetails!.sections.flatMap((section) =>
        section.fields.map((field) => [field.key, field.value]),
      ),
    );
    expect(hardwareFields['AIC Cores']).toBe(String(report.summary.coreCount));
    expect(hardwareFields['AIV Cores']).toBe(String(report.summary.mixBlockDim));
    expect(hardwareFields['Current Freq']).toBe(`${report.summary.currentFreq} MHz`);
    expect(hardwareFields['Rated Freq']).toBe(`${report.summary.ratedFreq} MHz`);
    expect(hardwareFields['GM Peak BW']).toBe(
      `${report.summary.gmBwTheoreticalGBs} GB/s`,
    );
    const gmEdge = report.memoryTopology!.edges.find((edge) => edge.id === 'gm-l2');
    expect(gmEdge?.label).toBe(`${report.summary.gmReadBw!.toFixed(2)} GB/s`);
    const ratioById = new Map(report.pipeOccupancy.map((item) => [item.id, item.ratio]));
    const platesByNode = new Map(
      report.memoryTopology!.plates!.map((plate) => [plate.node, plate]),
    );
    for (const [node, occupancyId] of [
      ['cube', 'cube:cube'],
      ['vec', 'vector:vector'],
      ['aic_scalar', 'cube:scalar'],
      ['aiv_scalar', 'vector:scalar'],
    ] as const) {
      const value = Number((ratioById.get(occupancyId)! * 100).toFixed(2));
      expect(platesByNode.get(node)).toEqual({
        node,
        label: `${value.toFixed(2)}%`,
        value,
      });
    }
    expect(report.performanceHints?.length).toBeGreaterThan(0);
    for (const hint of report.performanceHints!) {
      expect(hint.origin).toBe('kernel');
      expect(hint).not.toHaveProperty('sourceLineId');
      expect(hint).not.toHaveProperty('pc');
    }
    const arithmetic = report.computeTables.find((t) => t.fileName === 'ArithmeticUtilization.csv')!;
    for (const row of arithmetic.rows) {
      expect(row['aic_time(us)']).toBe(String(report.summary.taskDurationUs));
      expect(row['aiv_time(us)']).toBe(String(report.summary.taskDurationUs));
    }
  });

  it('changes every metric across all presets and stays deterministic', () => {
    const buildTwice = (preset: 'small' | 'medium' | 'large' | 'lanes') => {
      const first = buildStressReportFixture(generateStressSwimlane({}, preset));
      const second = buildStressReportFixture(generateStressSwimlane({}, preset));
      expect(second.capabilities).toEqual(first.capabilities);
      expect(second.report).toEqual(first.report);
      return first.report;
    };
    const small = buildTwice('small');
    const medium = buildTwice('medium');
    const large = buildTwice('large');
    const lanes = buildTwice('lanes');
    const reports = [small, medium, large, lanes];
    const uniqueCount = (values: unknown[]) =>
      new Set(values.map((value) => JSON.stringify(value))).size;

    expect(uniqueCount(reports.map((r) => r.summary))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.roofline))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.memoryTopology))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.memoryHeatmap))).toBe(4);
    for (const key of [
      'aicFlops',
      'aivFlops',
      'gmReadBw',
      'gmWriteBw',
      'parallelUtilization',
      'parallelBalance',
    ] as const) {
      expect(new Set(reports.map((r) => r.summary[key])).size).toBe(4);
    }
    const l2Peaks = reports.map((r) =>
      r.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct,
    );
    expect(new Set(l2Peaks).size).toBe(4);
    expect(Number.isFinite(medium.summary.aicFlops)).toBe(true);
    expect(medium.operatorRows?.length).toBeGreaterThan(small.operatorRows?.length ?? 0);
    expect(large.summary).not.toEqual(lanes.summary);
    expect(large.roofline).not.toEqual(lanes.roofline);
    expect(large.memoryTopology).not.toEqual(lanes.memoryTopology);
    expect(large.memoryHeatmap).not.toEqual(lanes.memoryHeatmap);

    for (const report of reports) {
      const { summary } = report;
      for (const key of [
        'aicFlops',
        'aivFlops',
        'gmReadBw',
        'gmWriteBw',
        'parallelUtilization',
        'parallelBalance',
      ] as const) {
        expect(Number.isFinite(summary[key])).toBe(true);
        expect(summary[key]!).toBeGreaterThan(0);
      }
      expect(summary.aicFlops!).toBeLessThanOrEqual(summary.aicFlopsTheoretical!);
      expect(summary.aivFlops!).toBeLessThanOrEqual(summary.aivFlopsTheoretical!);
      expect(summary.gmReadBw!).toBeLessThanOrEqual(summary.gmBwTheoreticalGBs!);
      expect(summary.gmWriteBw!).toBeLessThanOrEqual(summary.gmBwTheoreticalGBs!);
      expect(summary.parallelUtilization!).toBeLessThanOrEqual(1);
      expect(summary.parallelBalance!).toBeLessThanOrEqual(1);
      const l2Peak = report.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct;
      expect(Number.isFinite(l2Peak)).toBe(true);
      expect(l2Peak!).toBeGreaterThan(0);
      expect(l2Peak!).toBeLessThanOrEqual(100);
      for (const unit of report.memoryHeatmap?.units ?? []) {
        for (const view of unit.views) {
          for (const block of view.blocks) {
            expect(Number.isFinite(block.intensity)).toBe(true);
            expect(block.intensity).toBeGreaterThanOrEqual(0);
            expect(block.intensity).toBeLessThanOrEqual(1);
          }
        }
      }
      for (const point of report.roofline?.points ?? []) {
        const series = report.roofline!.series.find((s) => s.id === point.seriesId)!;
        const roof = Math.min(
          series.peakComputeTops,
          (point.intensity * series.peakBandwidthGBs) / 1000,
        );
        expect(Number.isFinite(point.performance)).toBe(true);
        expect(point.performance).toBeGreaterThan(0);
        expect(point.performance).toBeLessThanOrEqual(roof);
      }
    }
  });

  it('covers presets with cube-only lanes', () => {
    const { report, capabilities } = buildStressReportFixture(
      generateStressSwimlane({}, 'lanes'),
    );
    expect(capabilities).not.toContain('dependencies');
    expect(report.pipeOccupancy.some((p) => p.side === 'vector')).toBe(true);
    expect(report.operatorRows?.length).toBeGreaterThan(0);
  });
});
