import { describe, expect, it } from 'vitest';
import {
  buildMemoryTopology,
  buildMemoryTopologyFromCategories,
  hasDrawableTopology,
  MEMORY_TOPOLOGY_NODE_DEFS,
  TOPOLOGY_EMULATE_ONLY_EDGE_IDS,
  TOPOLOGY_SLOT_EDGE_IDS,
} from '../../src/adapters/memoryTopology';
import {
  generateStressSwimlane,
  stressSwimlaneStats,
} from '../../src/domain/generateStressSwimlane';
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
    const allTables = [...report.computeTables, ...report.memoryTables];
    for (const category of report.summaryCategories ?? []) {
      const table = allTables.find((candidate) => candidate.fileName === `${category.id}.csv`)!;
      expect(category.fields.length).toBeGreaterThan(0);
      for (const field of category.fields) {
        const values = table.rows.map((row) => Number(row[field.key]));
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        expect(field.value).toBe(mean.toFixed(4));
      }
    }

    expect(report.roofline?.points.length).toBeGreaterThan(0);
    expect(report.roofline?.series.map((s) => s.id)).toEqual(['aic-fp16', 'aiv-fp16']);
    expect(report.roofline?.series.map((s) => ({
      group: s.group,
      peakComputeTops: s.peakComputeTops,
      peakBandwidthGBs: s.peakBandwidthGBs,
    }))).toEqual([
      {
        group: 'aic',
        peakComputeTops: report.summary.aicFlopsTheoretical,
        peakBandwidthGBs: report.summary.gmBwTheoreticalGBs,
      },
      {
        group: 'aiv',
        peakComputeTops: report.summary.aivFlopsTheoretical,
        peakBandwidthGBs: report.summary.gmBwTheoreticalGBs,
      },
    ]);
    for (const point of report.roofline!.points) {
      const series = report.roofline!.series.find((s) => s.id === point.seriesId)!;
      const roof = Math.min(
        series.peakComputeTops,
        (point.intensity * series.peakBandwidthGBs) / 1000,
      );
      expect(point.performance).toBeLessThan(roof);
    }

    const topology = report.memoryTopology!;
    expect(topology).toEqual(buildMemoryTopologyFromCategories(report.summaryCategories!));
    expect(topology.nodes.map((node) => node.id)).toEqual(
      MEMORY_TOPOLOGY_NODE_DEFS.map((node) => node.id),
    );
    expect(hasDrawableTopology(topology)).toBe(true);
    expect(topology.edges.length).toBeGreaterThan(0);
    expect(new Set(topology.edges.map((edge) => edge.id)).size).toBe(topology.edges.length);
    const noComputeLabel = new Set<string>(['l0c-cube', ...TOPOLOGY_EMULATE_ONLY_EDGE_IDS]);
    for (const edgeId of TOPOLOGY_SLOT_EDGE_IDS) {
      const edge = topology.edges.find((candidate) => candidate.id === edgeId);
      if (noComputeLabel.has(edgeId)) {
        expect(edge?.label).toBeUndefined();
      } else {
        expect(edge?.label).toBeTruthy();
      }
    }
    for (const edge of topology.edges) {
      if (edge.label != null) {
        expect(edge.label).toMatch(/^-?\d+\.\d{2}(?: (?:GB\/s|KB)|%)$/);
      }
    }
    const memoryFields = new Map(
      report.summaryCategories!
        .find((category) => category.id === 'Memory')!
        .fields.map((field) => [field.key, Number(field.value)]),
    );
    expect(topology.edges.find((edge) => edge.id === 'gm-l2-read')?.label).toBe(
      `${(memoryFields.get('aic_main_mem_read_bw(GB/s)')! + memoryFields.get('aiv_main_mem_read_bw(GB/s)')!).toFixed(2)} GB/s`,
    );
    expect(topology.edges.find((edge) => edge.id === 'gm-l2-write')?.label).toBe(
      `${(memoryFields.get('aic_main_mem_write_bw(GB/s)')! + memoryFields.get('aiv_main_mem_write_bw(GB/s)')!).toFixed(2)} GB/s`,
    );
    expect(topology.edges.find((edge) => edge.id === 'l2-hit')?.label).toBeTruthy();
    const l2Table = report.memoryTables.find((t) => t.fileName === 'L2Cache.csv')!;
    const l2Mean =
      l2Table.rows.reduce((sum, row) => sum + Number(row['aic_total_hit_rate(%)']), 0) /
      l2Table.rows.length;
    expect(topology.nodes.find((n) => n.id === 'l2')?.peakPct).toBe(
      Number(l2Mean.toFixed(4)),
    );
    expect(report.memoryHeatmap?.units.map((u) => u.id)).toEqual([
      'l1',
      'ub',
      'l0a',
      'l0b',
      'l0c',
    ]);
    const aicViews = [
      { coreId: 0, coreTypeId: 1, ownerName: 'AIC0' },
      { coreId: 1, coreTypeId: 1, ownerName: 'AIC1' },
    ];
    expect(
      report.memoryHeatmap?.units.map((unit) => ({
        id: unit.id,
        views: unit.views.map(({ coreId, coreTypeId, ownerName }) => ({
          coreId,
          coreTypeId,
          ownerName,
        })),
      })),
    ).toEqual([
      { id: 'l1', views: aicViews },
      {
        id: 'ub',
        views: [
          { coreId: 0, coreTypeId: 2, ownerName: 'AIV0' },
          { coreId: 0, coreTypeId: 3, ownerName: 'AIV1' },
        ],
      },
      { id: 'l0a', views: aicViews },
      { id: 'l0b', views: aicViews },
      { id: 'l0c', views: aicViews },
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
    expect(hardwareFields['GM Capacity']).toMatch(/^\d+ GB$/);
    expect(hardwareFields['L2 Cache']).toMatch(/^\d+ MB$/);
    expect(hardwareFields['UB Size']).toMatch(/^\d+ KB$/);
    const ubUnit = report.memoryHeatmap?.units.find((unit) => unit.id === 'ub');
    expect(hardwareFields['UB Size']).toBe(
      `${ubUnit!.views[0]!.totalBytes! / 1024} KB`,
    );
    const ubKB = Number(hardwareFields['UB Size'].replace(' KB', ''));
    expect(
      report.memoryHeatmap?.units.map((unit) => unit.views[0]!.totalBytes),
    ).toEqual([
      ubKB * 4 * 1024,
      ubKB * 1024,
      ubKB * 0.5 * 1024,
      ubKB * 0.75 * 1024,
      ubKB * 1.5 * 1024,
    ]);
    const gmReadEdge = topology.edges.find((edge) => edge.id === 'gm-l2-read');
    expect(gmReadEdge?.label).toBe(`${report.summary.gmReadBw!.toFixed(2)} GB/s`);
    const gmWriteEdge = topology.edges.find((edge) => edge.id === 'gm-l2-write');
    expect(gmWriteEdge?.label).toBe(`${report.summary.gmWriteBw!.toFixed(2)} GB/s`);
    const ratioById = new Map(report.pipeOccupancy.map((item) => [item.id, item.ratio]));
    const platesByNode = new Map(
      report.memoryTopology!.plates!.map((plate) => [plate.node, plate]),
    );
    for (const [node, occupancyId] of [
      ['cube', 'cube:cube'],
      ['vec', 'vector:vector'],
      ['aic_scalar', 'cube:scalar'],
      ['aiv_scalar', 'vector:scalar'],
      ['aiv_scalar_unit', 'vector:scalar'],
    ] as const) {
      const value = Number((ratioById.get(occupancyId)! * 100).toFixed(2));
      expect(platesByNode.get(node)).toEqual({
        node,
        label: `${value.toFixed(2)}%`,
        value,
      });
    }
    const pipeTable = report.computeTables.find((t) => t.fileName === 'PipeUtilization.csv')!;
    const simtMean =
      pipeTable.rows.reduce((sum, row) => sum + Number(row.aiv_simt_ratio), 0) /
      pipeTable.rows.length;
    const simtValue = Number((simtMean * 100).toFixed(2));
    expect(platesByNode.get('simt')).toEqual({
      node: 'simt',
      label: `${simtValue.toFixed(2)}%`,
      value: simtValue,
    });
    expect(platesByNode.size).toBe(6);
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
      expect(Number(row['aic_cube_fops'])).toBe(
        Math.round(report.summary.aicFlops! * report.summary.taskDurationUs! * 1e6),
      );
      expect(Number(row['aiv_vec_fops'])).toBe(
        Math.round(report.summary.aivFlops! * report.summary.taskDurationUs! * 1e6),
      );
    }
  });

  it('derives CSV times and FOPs from a non-default timeSpanNs', () => {
    const timeSpanNs = 2_500_000_000;
    const model = generateStressSwimlane({ timeSpanNs }, 'small');
    const { report } = buildStressReportFixture(model);
    const durationUs = timeSpanNs / 1000;
    expect(durationUs).not.toBe(1_000_000);
    expect(report.summary.taskDurationUs).toBe(durationUs);
    const arithmetic = report.computeTables.find(
      (table) => table.fileName === 'ArithmeticUtilization.csv',
    )!;
    expect(arithmetic.rows.length).toBeGreaterThan(0);
    for (const row of arithmetic.rows) {
      expect(row['aic_time(us)']).toBe(String(durationUs));
      expect(row['aiv_time(us)']).toBe(String(durationUs));
      expect(Number(row['aic_cube_fops'])).toBe(
        Math.round(report.summary.aicFlops! * durationUs * 1e6),
      );
      expect(Number(row['aiv_vec_fops'])).toBe(
        Math.round(report.summary.aivFlops! * durationUs * 1e6),
      );
    }
  });

  it('builds block-scoped memory topology from canonical CSV headers', () => {
    for (const preset of ['small', 'medium', 'large', 'lanes'] as const) {
      const { report } = buildStressReportFixture(generateStressSwimlane({}, preset));
      const blockIds = [...new Set(report.memoryTables.flatMap((table) => table.blockIds))];
      expect(blockIds.length).toBeGreaterThan(0);
      const tables = [
        ...report.memoryTables,
        ...report.computeTables.filter((table) => table.fileName === 'PipeUtilization.csv'),
      ];
      const l2Table = report.memoryTables.find((table) => table.fileName === 'L2Cache.csv')!;
      for (const blockId of blockIds) {
        const topology = buildMemoryTopology(tables, blockId)!;
        expect(topology).toBeDefined();
        expect(hasDrawableTopology(topology)).toBe(true);
        expect(topology.edges.map((edge) => edge.id)).toEqual(
          report.memoryTopology!.edges.map((edge) => edge.id),
        );
        const noComputeLabel = new Set<string>(['l0c-cube', ...TOPOLOGY_EMULATE_ONLY_EDGE_IDS]);
        for (const edgeId of TOPOLOGY_SLOT_EDGE_IDS) {
          const edge = topology.edges.find((candidate) => candidate.id === edgeId);
          if (noComputeLabel.has(edgeId)) {
            expect(edge?.label).toBeUndefined();
          } else {
            expect(edge?.label).toBeTruthy();
          }
        }
        expect(topology.edges.find((edge) => edge.id === 'l2-hit')?.label).toBeTruthy();
        const l2Row = l2Table.rows.find((row) => row.block_id === blockId)!;
        expect(topology.nodes.find((node) => node.id === 'l2')?.peakPct).toBe(
          Number(l2Row['aic_total_hit_rate(%)']),
        );
        expect(topology.plates?.map((plate) => plate.node)).toEqual(
          report.memoryTopology!.plates?.map((plate) => plate.node),
        );
        expect(topology.plates).toHaveLength(6);
      }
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
    expect(uniqueCount(reports.map((r) => r.pipeOccupancy))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.overviewSeries))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.roofline))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.memoryTopology))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.memoryHeatmap))).toBe(4);
    expect(uniqueCount(reports.map((r) => r.hardwareDetails))).toBe(4);
    const hardwareFieldsByReport = reports.map((r) =>
      Object.fromEntries(
        r.hardwareDetails!.sections.flatMap((section) =>
          section.fields.map((field) => [field.key, field.value]),
        ),
      ),
    );
    for (const key of ['GM Capacity', 'L2 Cache', 'UB Size']) {
      expect(new Set(hardwareFieldsByReport.map((fields) => fields[key])).size).toBe(4);
    }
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
    for (const item of small.pipeOccupancy) {
      const ratios = reports.map(
        (report) => report.pipeOccupancy.find((candidate) => candidate.id === item.id)?.ratio,
      );
      expect(ratios.every((ratio): ratio is number => typeof ratio === 'number')).toBe(true);
      expect(new Set(ratios).size).toBe(4);
    }
    // Wall-clock columns stay equal because every preset spans the same duration.
    const fixedHeaders = new Set(['block_id', 'aic_time(us)', 'aiv_time(us)']);
    const tables = new Map(
      reports[0]!.computeTables.concat(reports[0]!.memoryTables).map((table) => [
        table.fileName,
        table.headers.filter((header) => !fixedHeaders.has(header)),
      ]),
    );
    for (const [fileName, headers] of tables) {
      for (const header of headers) {
        const means = reports.map((report) => {
          const table = report.computeTables
            .concat(report.memoryTables)
            .find((candidate) => candidate.fileName === fileName)!;
          const values = table.rows.map((row) => Number(row[header]));
          return values.reduce((sum, value) => sum + value, 0) / values.length;
        });
        expect(
          new Set(means.map((mean) => mean.toFixed(4))).size,
          `${fileName} ${header}`,
        ).toBe(4);
      }
    }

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
      expect(summary.aicFlops!).toBeLessThan(summary.aicFlopsTheoretical!);
      expect(summary.aivFlops!).toBeLessThan(summary.aivFlopsTheoretical!);
      expect(summary.gmReadBw!).toBeLessThan(summary.gmBwTheoreticalGBs!);
      expect(summary.gmWriteBw!).toBeLessThan(summary.gmBwTheoreticalGBs!);
      expect(summary.parallelUtilization!).toBeLessThan(1);
      expect(summary.parallelBalance!).toBeLessThan(1);
      const l2Peak = report.memoryTopology?.nodes.find((n) => n.id === 'l2')?.peakPct;
      expect(Number.isFinite(l2Peak)).toBe(true);
      expect(l2Peak!).toBeGreaterThan(0);
      expect(l2Peak!).toBeLessThan(100);
      const hardwareFields = hardwareFieldsByReport[reports.indexOf(report)]!;
      const ubKB = Number(hardwareFields['UB Size']!.replace(' KB', ''));
      const capacityKB = {
        l1: ubKB * 4,
        ub: ubKB,
        l0a: ubKB * 0.5,
        l0b: ubKB * 0.75,
        l0c: ubKB * 1.5,
      };
      expect(
        new Set(report.memoryHeatmap!.units.map((unit) => unit.views[0]!.totalBytes)).size,
      ).toBe(5);
      for (const unit of report.memoryHeatmap?.units ?? []) {
        for (const view of unit.views) {
          expect(view.totalBytes).toBe(capacityKB[unit.id] * 1024);
          for (const block of view.blocks) {
            expect(Number.isFinite(block.intensity)).toBe(true);
            expect(block.intensity).toBeGreaterThanOrEqual(0);
            expect(block.intensity).toBeLessThanOrEqual(1);
          }
        }
      }
      for (const series of report.roofline?.series ?? []) {
        const expectedPeak =
          series.group === 'aic' ? summary.aicFlopsTheoretical : summary.aivFlopsTheoretical;
        expect(series.peakComputeTops).toBe(expectedPeak);
        expect(series.peakBandwidthGBs).toBe(summary.gmBwTheoreticalGBs);
      }
      for (const series of report.overviewSeries) {
        for (const point of series.points) {
          expect(Number.isFinite(point.v)).toBe(true);
          expect(point.v).toBeGreaterThan(0);
          expect(point.v).toBeLessThan(0.99);
        }
      }
      for (const pipe of report.pipeOccupancy) {
        expect(Number.isFinite(pipe.ratio)).toBe(true);
        expect(pipe.ratio).toBeGreaterThan(0.01);
        expect(pipe.ratio).toBeLessThan(0.99);
        expect(Number.isFinite(pipe.absoluteValue)).toBe(true);
        expect(pipe.absoluteValue!).toBeGreaterThan(0);
        expect(pipe.absoluteValue!).toBeLessThan(summary.taskDurationUs!);
      }
      for (const point of report.roofline?.points ?? []) {
        const series = report.roofline!.series.find((s) => s.id === point.seriesId)!;
        const roof = Math.min(
          series.peakComputeTops,
          (point.intensity * series.peakBandwidthGBs) / 1000,
        );
        expect(Number.isFinite(point.performance)).toBe(true);
        expect(point.performance).toBeGreaterThan(0);
        expect(point.performance).toBeLessThan(roof);
      }
    }
  });

  it('reads vector occupancy from Vec unit utilization when stress has no VECTOR leaf', () => {
    const model = generateStressSwimlane({}, 'small');
    const vecUtils: number[] = [];
    for (const process of model.processes) {
      for (const card of process.threads) {
        for (const core of card.children ?? []) {
          for (const unit of core.children ?? []) {
            const pipes = unit.children ?? [];
            expect(pipes.some((pipe) => pipe.name === 'VECTOR')).toBe(false);
            if (/^vec/i.test(unit.name) && unit.utilization != null) vecUtils.push(unit.utilization);
          }
        }
      }
    }
    expect(vecUtils.length).toBeGreaterThan(0);
    const mean = vecUtils.reduce((sum, value) => sum + value, 0) / vecUtils.length;
    const { report } = buildStressReportFixture(model);
    const blocks = report.computeTables.find((table) => table.fileName === 'PipeUtilization.csv')!.rows.length;
    const scaled = (base: number) => {
      const values = Array.from({ length: blocks }, (_, i) => {
        const pipeFactor = Number((0.94 + (i % 7) * 0.02).toFixed(4));
        const clamped = Math.min(0.99, Math.max(0.01, base * pipeFactor));
        return Number(clamped.toFixed(4));
      });
      const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Number(Math.min(0.99, Math.max(0.01, avg)).toFixed(4));
    };
    const vector = report.pipeOccupancy.find((item) => item.id === 'vector:vector')!.ratio;
    expect(vector).toBe(scaled(Math.min(0.99, Math.max(0.01, mean))));
    expect(vector).not.toBe(scaled(0.61));
  });

  it('covers presets with cube-only lanes', () => {
    const model = generateStressSwimlane({}, 'lanes');
    const { report, capabilities } = buildStressReportFixture(model);
    expect(stressSwimlaneStats(model).eventCount).toBe(300);
    expect(capabilities).not.toContain('dependencies');
    expect(report.operatorRows?.length).toBe(50);
    expect(report.pipeOccupancy.some((p) => p.side === 'vector')).toBe(true);
    const vectorRatios = Object.fromEntries(
      report.pipeOccupancy.filter((p) => p.side === 'vector').map((p) => [p.id, p.ratio]),
    );
    expect(vectorRatios).toMatchObject({
      'vector:vector': 0.6093,
      'vector:mte2': 0.4894,
      'vector:mte3': 0.4395,
      'vector:scalar': 0.3296,
    });
    expect(vectorRatios['vector:icache']).toBeGreaterThan(0.1);
    expect(vectorRatios['vector:icache']).toBeLessThan(0.99);
    for (const ratio of Object.values(vectorRatios)) {
      expect(Number.isFinite(ratio)).toBe(true);
      expect(ratio).toBeGreaterThan(0.01);
      expect(ratio).toBeLessThan(0.99);
    }
  });
});
