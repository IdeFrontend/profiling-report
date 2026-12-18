import { describe, expect, it } from 'vitest';
import { generateStressSwimlane } from '../../src/domain/generateStressSwimlane';
import { buildStressReportFixture } from '../../playground/stressReportFixture';

describe('synthetic stress report fixture', () => {
  it('fills every compute surface from the generated small swimlane', () => {
    const model = generateStressSwimlane({}, 'small');
    const { report, capabilities } = buildStressReportFixture(model);

    expect(report.profile).toBe('compute');
    expect(report.speedOfLight?.bars.map((b) => b.id)).toEqual(['cube', 'vector', 'memory']);
    expect(report.speedOfLight?.bars.every((b) => Number.isFinite(b.ratio) && b.ratio > 0)).toBe(true);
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

    expect(report.hardwareDetails?.sections.length).toBeGreaterThan(0);
    expect(report.performanceHints?.length).toBeGreaterThan(0);
  });

  it('changes numeric values with scale and stays deterministic', () => {
    const small = buildStressReportFixture(generateStressSwimlane({}, 'small')).report;
    const medium = buildStressReportFixture(generateStressSwimlane({}, 'medium')).report;
    expect(medium.summary.aicFlops).not.toBe(small.summary.aicFlops);
    expect(medium.summary.gmReadBw).not.toBe(small.summary.gmReadBw);
    expect(medium.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct).not.toBe(
      small.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct,
    );
    expect(medium.speedOfLight).not.toEqual(small.speedOfLight);
    expect(medium.roofline).not.toEqual(small.roofline);
    expect(medium.memoryHeatmap).not.toEqual(small.memoryHeatmap);
    expect(medium.operatorRows?.length).toBeGreaterThan(small.operatorRows?.length ?? 0);
    expect(Number.isFinite(medium.summary.aicFlops)).toBe(true);
  });

  it('covers presets with cube-only lanes', () => {
    const model = generateStressSwimlane({}, 'lanes');
    const first = buildStressReportFixture(model);
    const second = buildStressReportFixture(model);
    expect(first.report.csvTexts).toEqual(second.report.csvTexts);
    expect(first.report.pipeOccupancy).toEqual(second.report.pipeOccupancy);
    expect(first.report.memoryHeatmap).toEqual(second.report.memoryHeatmap);
    expect(first.report.roofline).toEqual(second.report.roofline);
    expect(first.capabilities).not.toContain('dependencies');
    expect(first.report.pipeOccupancy.some((p) => p.side === 'vector')).toBe(true);
    expect(first.report.operatorRows?.length).toBeGreaterThan(0);
  });
});
