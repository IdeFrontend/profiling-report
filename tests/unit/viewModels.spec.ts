import { describe, expect, it } from 'vitest';
import { adaptPayloads, adaptRep, loadReportSource, parseNpuRep160, parseRep } from '../../src/index';
import {
  bandwidthCardsFromRows,
  computeCardFromRows,
  overviewSeriesFromSampling,
  pipeOccupancyFromRows,
  rooflineFromRows,
} from '../../src/adapters';
import {
  buildMemoryTopology,
  buildMemoryTopologyFromCategories,
  firstLabelledMemoryTopology,
  foldCubeL0cCorridorEdges,
  hasDrawableTopology,
} from '../../src/adapters/memoryTopology';
import { memoryHeatmapFromTexts } from '../../src/adapters/emulateMemoryHeatmap';
import { loadOutRepBytes, loadVectorMuladdNpuRepBytes } from '../helpers/fixtures';
import type { CsvTableModel } from '../../src/domain/types';

describe('PR-VM: report view-models (interim)', () => {
  it('PR-VM-001 (interim DATA-33a): OpBasicInfo → thin summary only', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const { summary } = adapted.reportModel;

    expect(summary.opName).toBe('add_custom');
    expect(summary.opType).toBe('vector');
    expect(summary.taskDurationUs).toBeCloseTo(1.800036, 5);
    expect(summary.pid).toBe('3072984');
    expect(summary.currentFreq).toBe(1650);
    expect(summary.ratedFreq).toBe(1650);
    expect(summary.blockDim).toBe(8);
    expect(summary.coreCount).toBeUndefined();

    // Classic `.rep` has no summary.jsonl → no derived compute/BW/utilization fields.
    expect(summary.aicFlops).toBeUndefined();
    expect(summary.aivFlops).toBeUndefined();
    expect(summary.parallelUtilization).toBeUndefined();
  });

  it('PR-VM-013 (DATA-8): bandwidthCards prefer the producer-summed summary.jsonl sides; Memory.csv fallback; peak 1600 GB/s', () => {
    const fixture = adaptRep(parseRep(loadOutRepBytes())).reportModel.bandwidthCards;
    expect(fixture).toBeDefined();
    expect(fixture!.map((c) => c.id)).toEqual(['input', 'output']);
    const fixtureIn = Object.fromEntries(fixture![0]!.sides.map((s) => [s.side, s]));
    expect(fixtureIn.aic).toBeUndefined();
    expect(fixtureIn.aiv).toBeDefined();
    expect(fixtureIn.aiv!.measuredGBs).toBeGreaterThan(1);
    expect(fixtureIn.aiv!.peakGBs).toBe(1600);
    const fixtureOut = Object.fromEntries(fixture![1]!.sides.map((s) => [s.side, s]));
    expect(fixtureOut.aic).toBeUndefined();
    expect(fixtureOut.aiv!.peakGBs).toBe(1600);

    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['Memory.csv'] = new TextEncoder().encode(
      [
        'block_id,aic_main_mem_read_bw(GB/s),aiv_main_mem_read_bw(GB/s),aic_main_mem_write_bw(GB/s),aiv_main_mem_write_bw(GB/s)',
        '0,80,90,NA,70',
        '1,80,NA,NA,90',
      ].join('\n'),
    );
    const cards = adaptRep(parsed).reportModel.bandwidthCards;
    expect(cards?.map((c) => c.id)).toEqual(['input', 'output']);
    const input = Object.fromEntries(cards![0]!.sides.map((s) => [s.side, s]));
    expect(input.aic).toMatchObject({ measuredGBs: 80, peakGBs: 1600 });
    expect(input.aiv?.measuredGBs).toBe(90);
    const output = Object.fromEntries(cards![1]!.sides.map((s) => [s.side, s]));
    expect(output.aic).toBeUndefined();
    expect(output.aiv).toMatchObject({ measuredGBs: 80, peakGBs: 1600 });

    parsed.payloads['Memory.csv'] = new TextEncoder().encode(
      ['block_id,aiv_main_mem_read_bw', '0,50', '1,70'].join('\n'),
    );
    const aliased = adaptRep(parsed).reportModel.bandwidthCards;
    expect(aliased).toEqual([
      { id: 'input', sides: [{ side: 'aiv', measuredGBs: 60, peakGBs: 1600 }] },
    ]);

    // DATA-8: `OpInfoSummary` publishes the aic + aiv sides already summed — prefer them.
    parsed.payloads['summary.jsonl'] = new TextEncoder().encode(
      JSON.stringify({
        category: 'OpInfoSummary',
        'aicore_gm_bw_theoretical(GB/s)': 1600,
        'aicore_gm_read_bw(GB/s)': 1234,
        'aicore_gm_write_bw(GB/s)': 567,
      }),
    );
    expect(adaptRep(parsed).reportModel.bandwidthCards).toEqual([
      { id: 'input', sides: [{ side: 'aicore', measuredGBs: 1234, peakGBs: 1600 }] },
      { id: 'output', sides: [{ side: 'aicore', measuredGBs: 567, peakGBs: 1600 }] },
    ]);

    // Without the summed field, fall back to the `category: Memory` per-side columns.
    parsed.payloads['summary.jsonl'] = new TextEncoder().encode(
      [
        JSON.stringify({ category: 'OpInfoSummary', 'aicore_gm_bw_theoretical(GB/s)': 1600 }),
        JSON.stringify({
          category: 'Memory',
          'aic_main_mem_read_bw(GB/s)': 80,
          'aiv_main_mem_read_bw(GB/s)': 90,
        }),
      ].join('\n'),
    );
    const perSide = adaptRep(parsed).reportModel.bandwidthCards!;
    expect(Object.fromEntries(perSide[0]!.sides.map((s) => [s.side, s.measuredGBs]))).toEqual({
      aic: 80,
      aiv: 90,
    });

    // A `null` summed field means "not collected", not `0` — it must not suppress the fallback
    // (that is the `0.00 GB/s` symptom DATA-8 removed from the topology edges).
    parsed.payloads['summary.jsonl'] = new TextEncoder().encode(
      [
        JSON.stringify({
          category: 'OpInfoSummary',
          'aicore_gm_bw_theoretical(GB/s)': 1600,
          'aicore_gm_read_bw(GB/s)': null,
          'aicore_gm_write_bw(GB/s)': '',
        }),
        JSON.stringify({
          category: 'Memory',
          'aic_main_mem_read_bw(GB/s)': 560,
          'aiv_main_mem_read_bw(GB/s)': 532,
          'aic_main_mem_write_bw(GB/s)': 480,
          'aiv_main_mem_write_bw(GB/s)': 456,
        }),
      ].join('\n'),
    );
    const nullSum = adaptRep(parsed).reportModel.bandwidthCards;
    expect(nullSum).toEqual([
      {
        id: 'input',
        sides: [
          { side: 'aic', measuredGBs: 560, peakGBs: 1600 },
          { side: 'aiv', measuredGBs: 532, peakGBs: 1600 },
        ],
      },
      {
        id: 'output',
        sides: [
          { side: 'aic', measuredGBs: 480, peakGBs: 1600 },
          { side: 'aiv', measuredGBs: 456, peakGBs: 1600 },
        ],
      },
    ]);
    expect(nullSum!.flatMap((c) => c.sides).every((s) => s.measuredGBs > 0)).toBe(true);

    delete parsed.payloads['summary.jsonl'];
    delete parsed.payloads['Memory.csv'];
    expect(adaptRep(parsed).reportModel.bandwidthCards).toBeUndefined();
  });

  it('PR-VM-002 (DATA-28): PipeUtilization → PIPE bars mean of non-NA', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const vectorPipes = adapted.reportModel.pipeOccupancy.filter((p) => p.side === 'vector');
    const byId = Object.fromEntries(vectorPipes.map((p) => [p.id, p]));

    expect(byId.vector).toMatchObject({ label: expect.any(String), colorKey: 'vector', side: 'vector' });
    expect(byId.vector.ratio).toBeCloseTo(0.067157625, 5);
    expect(byId.vector.absoluteValue).toBeCloseTo(0.065455, 5);
    expect(byId.mte2.absoluteValue).toBeCloseTo(0.371969625, 5);

    expect(byId.mte2.ratio).toBeCloseTo(0.3812395, 5);
    expect(byId.mte3.ratio).toBeCloseTo(0.1621495, 5);
    expect(byId.scalar.ratio).toBeCloseTo(0.33244325, 5);

    // AIC cube/mte1/fixp all-NA in fixture → no cube-side occupancy
    expect(adapted.reportModel.pipeOccupancy.filter((p) => p.side === 'cube')).toEqual([]);

    // Gutter util comes from PIPE ratios, not busy-fraction heuristics
    const pipeLane = adapted.swimlaneModel!.processes
      .flatMap((p) => p.threads)
      .find((t) => t.name.includes('PIPE_V'));
    expect(pipeLane?.utilization).toBeCloseTo(byId.vector.ratio, 5);
  });

  it('PR-VM-003 (DATA-39): Sampling.json ph:C → one track per name present; empty without Sampling; not from PipeUtilization', () => {
    const without = adaptRep(parseRep(loadOutRepBytes()));
    expect(without.reportModel.overviewSeries).toEqual([]);

    const withSampling = loadReportSource(loadVectorMuladdNpuRepBytes());
    const series = withSampling.reportModel.overviewSeries;
    expect(series.length).toBeGreaterThan(0);
    // DATA-39: render every distinct ph:C counter name present in Sampling.json
    expect(series.map((s) => s.id).sort()).toEqual(
      ['CUBE', 'FIXP', 'MTE1', 'MTE2', 'SCALAR'].sort(),
    );
    expect(series.every((s) => s.id === s.label)).toBe(true);

    const cube = series.find((s) => s.id === 'CUBE')!;
    expect(cube.points.length).toBeGreaterThan(0);
    for (const p of cube.points) {
      expect(Number.isFinite(p.t)).toBe(true);
      expect(Number.isFinite(p.v)).toBe(true);
    }
    // Sampling ts is µs (same as PipeTrace); overview t is canonical ns.
    expect(cube.points.some((p) => p.t >= 1000)).toBe(true);

    const swim = withSampling.swimlaneModel!;
    const maxT = Math.max(...series.flatMap((s) => s.points.map((p) => p.t)));
    expect(maxT).toBeLessThanOrEqual(swim.maxTime * 1.05 + 1);

    // Stripping Sampling must not invent series from remaining PipeUtilization.
    const payloads = { ...parseNpuRep160(loadVectorMuladdNpuRepBytes()).payloads };
    delete payloads['Sampling.json'];
    delete payloads['sampling.json'];
    expect(adaptPayloads(payloads).reportModel.overviewSeries).toEqual([]);
  });

  it('PR-VM-003 (DATA-39): args.value null / non-number is skipped (not coerced to 0)', () => {
    const json = JSON.stringify({
      traceEvents: [
        { ph: 'C', name: 'CUBE', ts: 1, args: { value: null } },
        { ph: 'C', name: 'CUBE', ts: 2, args: { value: '10' } },
        { ph: 'C', name: 'CUBE', ts: 3, args: { value: 42 } },
        { ph: 'C', name: 'VECTOR', ts: 4, args: {} },
      ],
    });
    const series = overviewSeriesFromSampling(new TextEncoder().encode(json));
    expect(series).toHaveLength(1);
    expect(series[0]!.id).toBe('CUBE');
    expect(series[0]!.points).toEqual([{ t: 3000, v: 42 }]);
  });

  it('PR-VM-005: pipe occupancy items are side-specific (no AIC/AIV blend)', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    for (const pipe of adapted.reportModel.pipeOccupancy) {
      expect(['cube', 'vector']).toContain(pipe.side);
    }
    expect(adapted.reportModel.pipeOccupancy.find((p) => p.id === 'vector')?.side).toBe('vector');
    expect(
      adapted.reportModel.pipeOccupancy.filter((p) => p.id === 'mte2').every((p) => p.side === 'vector'),
    ).toBe(true);
  });

  it('PR-VM-006: computeTables for PipeUtilization / ArithmeticUtilization / ResourceConflictRatio', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const byName = Object.fromEntries(
      adapted.reportModel.computeTables.map((t) => [t.fileName, t]),
    );

    expect(Object.keys(byName).sort()).toEqual([
      'ArithmeticUtilization.csv',
      'PipeUtilization.csv',
      'ResourceConflictRatio.csv',
    ]);

    for (const name of Object.keys(byName)) {
      const table = byName[name]!;
      expect(table.headers.length).toBeGreaterThan(2);
      expect(table.headers).toContain('block_id');
      expect(table.rows.length).toBe(8);
      expect(table.blockIds).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    }
  });

  it('PR-VM-007: memoryTables + csvTexts for 查看全部', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const byName = Object.fromEntries(
      adapted.reportModel.memoryTables.map((t) => [t.fileName, t]),
    );

    expect(Object.keys(byName)).toEqual([
      'MemoryL0.csv',
      'L2Cache.csv',
      'Memory.csv',
      'MemoryUB.csv',
    ]);

    for (const table of adapted.reportModel.memoryTables) {
      expect(table.blockIds).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
      const text = adapted.reportModel.csvTexts[table.fileName];
      expect(text).toBeTruthy();
      expect(text!.startsWith(table.headers[0]!)).toBe(true);
    }

    expect(adapted.reportModel.csvTexts['PipeUtilization.csv']).toMatch(/^block_id,/);
  });

  it('PR-VM-008: ICache Miss included when rate mean present', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const icache = adapted.reportModel.pipeOccupancy.find(
      (p) => p.id === 'icache' && p.side === 'vector',
    );
    expect(icache).toBeDefined();
    expect(icache?.ratio).toBe(0);
    expect(icache?.absoluteValue).toBeUndefined();
  });

  it('PR-VM-009: GM roofline + AIV series + mix labels; capability when points exist', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const roof = adapted.reportModel.roofline;
    expect(roof).toBeDefined();
    expect(adapted.capabilities).toContain('roofline');
    expect(adapted.reportModel.summary.opType).toBe('vector');

    const gm = roof!.points.find((p) => p.id === 'gm');
    expect(gm).toBeDefined();
    expect(gm!.style).toBe('solid');
    expect(gm!.performance).toBeCloseTo(2240 / 0.97962125 / 1e6, 5);
    expect(gm!.intensity).toBeCloseTo(0.09067357512953368, 5);
    expect(roof!.series.map((s) => s.id)).toEqual(['aiv-fp16', 'aiv-bp16', 'aiv-fp32']);
    expect(roof!.series.every((s) => s.group === 'aiv')).toBe(true);
    expect(roof!.points.every((p) => !p.seriesId || p.seriesId.startsWith('aiv-'))).toBe(true);
    expect(roof!.points[0]!.color).toMatch(/^#/);

    const byId = Object.fromEntries(roof!.mixLabels.map((m) => [m.id, m]));
    expect(byId.fp32).toBeDefined();
    expect(byId.misc).toBeDefined();
    expect(byId.fp32.percent + byId.misc.percent).toBeCloseTo(100, 3);
    expect(roof!.points.some((p) => p.id === 'l2')).toBe(false);
  });

  it('PR-VM-009: omit roofline when ArithmeticUtilization missing', () => {
    const parsed = parseRep(loadOutRepBytes());
    delete parsed.payloads['ArithmeticUtilization.csv'];
    const adapted = adaptRep(parsed);
    expect(adapted.reportModel.roofline).toBeUndefined();
    expect(adapted.capabilities ?? []).not.toContain('roofline');
  });

  it('PR-VM-009: zero Vector fops falls back to Cube (DATA-37a)', () => {
    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['ArithmeticUtilization.csv'] = new TextEncoder().encode(
      [
        'block_id,sub_block_id,aic_time(us),aic_cube_fops,aic_cube_fp16_ratio,aiv_time(us),aiv_vec_fops',
        '0,cube0,2.0,4000,1.0,1.0,0',
      ].join('\n'),
    );
    const adapted = adaptRep(parsed);
    // out.rep is Op Type vector, so a cube-only GM point is the unused executor and the chart omits.
    expect(adapted.reportModel.summary.opType).toBe('vector');
    expect(adapted.reportModel.roofline).toBeUndefined();
    expect(adapted.capabilities ?? []).not.toContain('roofline');
    const unfiltered = rooflineFromRows(
      [{ 'aic_time(us)': '2.0', aic_cube_fops: '4000', aic_cube_fp16_ratio: '1.0', 'aiv_time(us)': '1.0', aiv_vec_fops: '0' }],
      [{ 'read_main_memory_datas(KB)': '1', 'write_main_memory_datas(KB)': '1' }],
    );
    expect(unfiltered?.points.find((p) => p.id === 'gm')?.performance).toBeCloseTo(4000 / 2 / 1e6, 5);
    expect(unfiltered?.mixLabels).toEqual([{ id: 'fp16', label: 'Cube_FP16', percent: 100 }]);
  });

  it('PR-VM-010: hardwareDetails prefers HardwareInfo.jsonl; else OpBasicInfo', () => {
    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      [
        '{"category":"AI Core Information","ai_core_count":36,"ai_core_frequency_MHZ":[1650]}',
        '{"category":"Device Info","chip_info":"Ascend 950PR_9599 V100","arch_info":"3510"}',
      ].join('\n'),
    );
    const fromJsonl = adaptRep(parsed);
    const titles = fromJsonl.reportModel.hardwareDetails!.sections.map((s) => s.title);
    expect(titles).toEqual(['AI Core Information', 'Device Info']);
    const cores = Object.fromEntries(
      fromJsonl.reportModel.hardwareDetails!.sections[0]!.fields.map((f) => [f.key, f.value]),
    );
    expect(cores.ai_core_count).toBe('36');
    expect(fromJsonl.reportModel.summary.pid).toBe('3072984');

    const fallback = adaptRep(parseRep(loadOutRepBytes()));
    expect(fallback.reportModel.hardwareDetails).toBeDefined();
    expect(fallback.capabilities).toContain('hardwareDetails');
    const section = fallback.reportModel.hardwareDetails!.sections[0];
    expect(section.title).toBe('OpBasicInfo');
    const byKey = Object.fromEntries(section.fields.map((f) => [f.key, f.value]));
    expect(byKey['Op Name']).toBe('add_custom');
    expect(byKey['Current Freq']).toBe('1650');
  });

  it('PR-VM-010: nested Roofline objects stringify instead of [object Object]', () => {
    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      JSON.stringify({
        category: 'Roofline',
        aiv_simd_b16: { p_peak: 2.7e13, b_peak: 1600 },
      }),
    );
    const section = adaptRep(parsed).reportModel.hardwareDetails!.sections.find(
      (s) => s.title === 'Roofline',
    );
    const field = section!.fields.find((f) => f.key === 'aiv_simd_b16');
    expect(field!.value).toContain('"p_peak"');
    expect(field!.value).not.toContain('[object Object]');
  });

  it('PR-VM-014: summary.coreCount from HardwareInfo.jsonl by op type (DATA-1)', () => {
    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      '{"category":"AI Core Information","ai_core_count":36,"ai_cube_count":36,"ai_vector_count":72}',
    );
    expect(adaptRep(parsed).reportModel.summary.coreCount).toBe(72);

    parsed.payloads['OpBasicInfo.csv'] = new TextEncoder().encode(
      'Op Name,Op Type,Task Duration(us),Block Dim\nx,cube,1,8\n',
    );
    expect(adaptRep(parsed).reportModel.summary.coreCount).toBe(36);

    parsed.payloads['OpBasicInfo.csv'] = new TextEncoder().encode(
      'Op Name,Op Type,Task Duration(us),Block Dim\nx,mix,1,8\n',
    );
    expect(adaptRep(parsed).reportModel.summary.coreCount).toBe(36);

    delete parsed.payloads['HardwareInfo.jsonl'];
    expect(adaptRep(parsed).reportModel.summary.coreCount).toBeUndefined();

    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      '{"category":"AI Core Information","aic_cube_count":24,"aic_vector_count":48,"aic_core_count":24}',
    );
    parsed.payloads['OpBasicInfo.csv'] = new TextEncoder().encode(
      'Op Name,Op Type,Task Duration(us),Block Dim\nx,cube,1,8\n',
    );
    expect(adaptRep(parsed).reportModel.summary.coreCount).toBe(24);
  });

  it('PR-VM-015: computeCard from ArithmeticUtilization + HardwareInfo (HQ 2–4, Q33)', () => {
    const parsed = parseRep(loadOutRepBytes());
    expect(adaptRep(parsed).reportModel.computeCard).toBeUndefined();

    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      '{"category":"AI Core Information","ai_cube_count":36,"ai_vector_count":72,"ai_core_frequency_MHZ":[1650]}',
    );
    const card = adaptRep(parsed).reportModel.computeCard;
    expect(card).toBeDefined();
    expect(card!.sides.map((s) => s.side)).toEqual(['aiv']);
    const aiv = card!.sides[0]!;
    expect(aiv.measuredTflops).toBeCloseTo(2240 / 0.97962125 / 1e6, 5);
    expect(aiv.peakTflops).toBeCloseTo((128 * 72 * 1.65 * 2) / 1000, 3);

    parsed.payloads['HardwareInfo.jsonl'] = new TextEncoder().encode(
      '{"category":"AI Core Information","ai_vector_count":72}',
    );
    const ratedOnly = adaptRep(parsed).reportModel.computeCard!.sides[0]!;
    expect(ratedOnly.peakTflops).toBeCloseTo((128 * 72 * 1.65 * 2) / 1000, 3);
  });

  it('PR-VM-011: out.rep UB/Vec/GM 2:1 and from→to; L2↔L1 from Memory.csv; UB from Memory.csv (DATA-22/23); hide NA, show 0', () => {
    const adapted = adaptRep(parseRep(loadOutRepBytes()));
    const topo = adapted.reportModel.memoryTopology;
    expect(topo).toBeDefined();
    expect(adapted.capabilities).toContain('memoryDiagram');
    expect(topo!.nodes.length).toBeGreaterThan(0);
    const label = (id: string) => topo!.edges.find((e) => e.id === id)?.label;
    const dir = (id: string) => {
      const e = topo!.edges.find((x) => x.id === id)!;
      return `${e.from}->${e.to}`;
    };
    expect(label('l2-ub')).toBe('16.76 GB/s');
    expect(label('ub-l2')).toBe('8.38 GB/s');
    expect(label('ub-vec')).toBe('16.76 GB/s');
    expect(label('vec-ub')).toBe('8.38 GB/s');
    expect(label('gm-l2-read')).toBe('16.89 GB/s');
    expect(label('gm-l2-write')).toBe('8.38 GB/s');
    expect(dir('gm-l2-read')).toBe('gm->l2');
    expect(dir('gm-l2-write')).toBe('l2->gm');
    expect(dir('ub-vec')).toBe('ub->vec');
    expect(dir('vec-ub')).toBe('vec->ub');
    expect(dir('l2-l1-read')).toBe('l2->l1');
    expect(dir('l2-l1-write')).toBe('l1->l2');
    expect(dir('l1-l0a')).toBe('l1->l0a');
    expect(dir('l1-l0b')).toBe('l1->l0b');
    expect(dir('l0a-cube')).toBe('l0a->cube');
    expect(dir('l0b-cube')).toBe('l0b->cube');
    const both: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        // DATA-43: the AIC-row corridor plate (`l2-l1-read`) reads the producer's `GM -> UB` field.
        headers: ['block_id', 'aiv_gm_to_ub_bw(GB/s)', 'aiv_ub_to_gm_bw(GB/s)'],
        rows: [
          {
            block_id: '0',
            'aiv_gm_to_ub_bw(GB/s)': '0',
            'aiv_ub_to_gm_bw(GB/s)': '1.11',
          },
        ],
        blockIds: ['0'],
      },
      {
        fileName: 'MemoryUB.csv',
        headers: ['block_id', 'aiv_ub_read_bw_gm(GB/s)'],
        rows: [{ block_id: '0', 'aiv_ub_read_bw_gm(GB/s)': '9.25' }],
        blockIds: ['0'],
      },
    ];
    const labelled = buildMemoryTopology(both, '0');
    expect(labelled?.edges.find((e) => e.id === 'l2-l1-read')?.label).toBe('0.00 GB/s');
    // DATA-22: Memory.csv wins; the MemoryUB `*_gm` column is not the collected source.
    expect(labelled?.edges.find((e) => e.id === 'ub-l2')?.label).toBe('1.11 GB/s');

    const sampleOnly: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'aiv_ub_to_gm_bw(GB/s)', 'aic_l1_write_bw(GB/s)'],
        rows: [
          {
            block_id: '0',
            'aiv_ub_to_gm_bw(GB/s)': '8.38',
            'aic_l1_write_bw(GB/s)': 'NA',
          },
        ],
        blockIds: ['0'],
      },
    ];
    const sample = buildMemoryTopology(sampleOnly, '0');
    expect(sample?.edges.find((e) => e.id === 'ub-l2')?.label).toBe('8.38 GB/s');
    expect(sample?.edges.find((e) => e.id === 'l2-l1-write')?.label).toBeUndefined();
  });

  it('PR-VM-012: topology labels are block-scoped; snapshot is summary.jsonl, first drawable block is the classic-.rep fallback', () => {
    const tables: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'aiv_main_mem_read_bw(GB/s)'],
        rows: [
          { block_id: '0', 'aiv_main_mem_read_bw(GB/s)': 'NA' },
          { block_id: '1', 'aiv_main_mem_read_bw(GB/s)': '4.25' },
        ],
        blockIds: ['0', '1'],
      },
    ];
    expect(buildMemoryTopology(tables, '0')).toBeUndefined();
    const block1 = buildMemoryTopology(tables, '1');
    expect(block1?.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('4.25 GB/s');
    expect(buildMemoryTopology(tables, '9')).toBeUndefined();
    const first = firstLabelledMemoryTopology(tables);
    expect(first?.blockId).toBe('1');
    expect(first?.model.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('4.25 GB/s');

    // PR-VM-012 / PR-VM-019: a product pack snapshots the summary.jsonl aggregate, not that first drawable block.
    const encoder = new TextEncoder();
    const csv = 'block_id,aiv_main_mem_read_bw(GB/s)\n0,NA\n1,4.25\n';
    const categorySnapshot = adaptPayloads({
      'summary.jsonl': encoder.encode(
        JSON.stringify({ category: 'Memory', 'aiv_main_mem_read_bw(GB/s)': 9.5 }) + '\n',
      ),
      'Memory.csv': encoder.encode(csv),
    }).reportModel.memoryTopology;
    expect(categorySnapshot?.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('9.50 GB/s');
    // Without summary.jsonl there is no aggregate, so the classic `.rep` falls back to block 1.
    const csvSnapshot = adaptPayloads({ 'Memory.csv': encoder.encode(csv) }).reportModel
      .memoryTopology;
    expect(csvSnapshot?.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('4.25 GB/s');
  });

  it('DATA-40: the GM↔L2 plates show the aic + aiv sides summed, like the 带宽利用率 card', () => {
    // The producer's DATA-39 rows 31 / 32 — the plates at the `gm-l2-read` / `gm-l2-write` slots
    // (74.5, 255.9) / (75.3, 277.8) — are "Main Read" and "Main Write", each the sum of the two
    // sides (`aic_main_mem_read_bw + aiv_main_mem_read_bw`, likewise write). First-present would
    // print the AIC half alone and disagree with the card one panel above (DATA-8).
    const tables: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: [
          'block_id',
          'aic_main_mem_read_bw(GB/s)',
          'aiv_main_mem_read_bw(GB/s)',
          'aic_main_mem_write_bw(GB/s)',
          'aiv_main_mem_write_bw(GB/s)',
        ],
        rows: [
          {
            block_id: '0',
            'aic_main_mem_read_bw(GB/s)': '560',
            'aiv_main_mem_read_bw(GB/s)': '532',
            'aic_main_mem_write_bw(GB/s)': '480',
            'aiv_main_mem_write_bw(GB/s)': '456',
          },
        ],
        blockIds: ['0'],
      },
    ];
    const label = (id: string) =>
      buildMemoryTopology(tables, '0')?.edges.find((e) => e.id === id)?.label;
    expect(label('gm-l2-read')).toBe('1092.00 GB/s');
    expect(label('gm-l2-write')).toBe('936.00 GB/s');

    // One side NA → the present side alone (never `0.00`), and not `undefined`.
    tables[0]!.rows[0]!['aic_main_mem_read_bw(GB/s)'] = 'NA';
    expect(label('gm-l2-read')).toBe('532.00 GB/s');

    // Both sides NA → no label, so the plate stays blank.
    tables[0]!.rows[0]!['aiv_main_mem_read_bw(GB/s)'] = 'NA';
    expect(label('gm-l2-read')).toBeUndefined();
  });

  it('PR-VM-023 (UI-49 / DATA-39): in-box unit badges are the block\'s own pipe ratio, NA stays blank', () => {
    // The producer's `PipeUtilization` ratios are fractions of each unit's own busy time, so the
    // badge prints `ratio × 100` at the sketch's two decimals (the pipe rows round to integers).
    const memory: CsvTableModel = {
      fileName: 'Memory.csv',
      headers: ['block_id', 'aiv_ub_to_gm_bw(GB/s)'],
      rows: [
        { block_id: '0', 'aiv_ub_to_gm_bw(GB/s)': '8.38' },
        { block_id: '1', 'aiv_ub_to_gm_bw(GB/s)': '1.00' },
      ],
      blockIds: ['0', '1'],
    };
    const pipe: CsvTableModel = {
      fileName: 'PipeUtilization.csv',
      headers: [
        'block_id',
        'aiv_scalar_ratio',
        'aiv_vec_ratio',
        'aic_cube_ratio',
        'aiv_simt_ratio',
        'aic_scalar_ratio',
      ],
      rows: [
        {
          block_id: '0',
          aiv_scalar_ratio: '0.5790',
          aiv_vec_ratio: '0.5606',
          aic_cube_ratio: '0.0218',
          aiv_simt_ratio: '0.2150',
          aic_scalar_ratio: '0.1042',
        },
        {
          block_id: '1',
          aiv_scalar_ratio: 'NA',
          aiv_vec_ratio: '0.3',
          aic_cube_ratio: '',
          aiv_simt_ratio: 'NA',
          aic_scalar_ratio: 'NA',
        },
      ],
      blockIds: ['0', '1'],
    };
    const plates = (id: string) => buildMemoryTopology([memory, pipe], id)?.plates;
    expect(plates('0')).toEqual([
      { node: 'aiv_scalar', label: '57.90%', value: 57.9 },
      { node: 'vec', label: '56.06%', value: 56.06 },
      { node: 'cube', label: '2.18%', value: 2.18 },
      { node: 'simt', label: '21.50%', value: 21.5 },
      { node: 'aic_scalar', label: '10.42%', value: 10.42 },
      // The AIV row's own Scalar box shows the same ratio as the combined badge.
      { node: 'aiv_scalar_unit', label: '57.90%', value: 57.9 },
    ]);
    // `NA` / empty drop that unit's badge — an absent badge, never `NaN%` or a false `0.00%`.
    expect(plates('1')).toEqual([{ node: 'vec', label: '30.00%', value: 30 }]);

    // No PipeUtilization among the tables → no badges at all (the panel supplies that table).
    expect(buildMemoryTopology([memory], '0')?.plates).toBeUndefined();
  });

  it('PR-VM-029: plates expose the numeric percent their label prints, for baseline diffs', () => {
    // Baseline comparison diffs two models' plates; parsing the formatted label would round first
    // and break on hand-built models. `value` is the same number the label prints, sourced from
    // the same PipeUtilization ratio, so the two can never disagree.
    const memory: CsvTableModel = {
      fileName: 'Memory.csv',
      headers: ['block_id', 'aiv_ub_to_gm_bw(GB/s)'],
      rows: [{ block_id: '0', 'aiv_ub_to_gm_bw(GB/s)': '8.38' }],
      blockIds: ['0'],
    };
    const pipe: CsvTableModel = {
      fileName: 'PipeUtilization.csv',
      headers: [
        'block_id',
        'aiv_scalar_ratio',
        'aiv_vec_ratio',
        'aic_cube_ratio',
        'aiv_simt_ratio',
        'aic_scalar_ratio',
      ],
      rows: [
        {
          block_id: '0',
          aiv_scalar_ratio: '0.579012345', // prints 57.90%; the raw × 100 carries float noise
          aiv_vec_ratio: '0.5606',
          aic_cube_ratio: '0.0218',
          aiv_simt_ratio: '0.2150',
          aic_scalar_ratio: '0.1042',
        },
      ],
      blockIds: ['0'],
    };
    const plates = buildMemoryTopology([memory, pipe], '0')!.plates!;
    expect(plates.map((p) => p.value)).toEqual([57.9, 56.06, 2.18, 21.5, 10.42, 57.9]);
    // Label precision is the contract: every value equals the number its own label prints.
    for (const plate of plates) expect(plate.value).toBe(Number(plate.label.replace('%', '')));

    // The `All` summary-category path goes through the same builder, so it carries `value` too.
    const fromCategories = buildMemoryTopologyFromCategories([
      { id: 'Memory', title: 'Memory', fields: [{ key: 'aiv_ub_to_gm_bw(GB/s)', value: '8.38' }] },
      { id: 'PipeUtilization', title: 'PipeUtilization', fields: [{ key: 'aiv_vec_ratio', value: '0.42' }] },
    ]);
    expect(fromCategories?.plates).toEqual([{ node: 'vec', label: '42.00%', value: 42 }]);
  });

  it('PR-VM-024 (DATA-43): the AIC-row corridor plate carries the producer\'s `GM -> UB` field', () => {
    // The producer's DATA-39 row 24 puts `aiv_gm_to_ub_bw(GB/s)` on the corridor plate our chrome
    // draws as `L2 → MTE2 → L1 (AIC)`; Product ruled (2026-09-15) to use that field, painted on
    // the chrome's own slot. `aic_l1_read_bw` is a decoy here: it must not win the plate even when
    // it is the only populated column.
    const memory: CsvTableModel = {
      fileName: 'Memory.csv',
      headers: ['block_id', 'aiv_gm_to_ub_bw(GB/s)', 'aic_l1_read_bw(GB/s)'],
      rows: [{ block_id: '0', 'aiv_gm_to_ub_bw(GB/s)': '532.00', 'aic_l1_read_bw(GB/s)': '12.00' }],
      blockIds: ['0'],
    };
    const plate = (id: string, tables = [memory]) =>
      buildMemoryTopology(tables, id)?.edges.find((e) => e.id === 'l2-l1-read');
    // Direction still follows the chrome (the slot is L2 → cluster), only the field changed.
    expect(plate('0')?.label).toBe('532.00 GB/s');
    expect(`${plate('0')?.from}->${plate('0')?.to}`).toBe('l2->l1');

    // `aic_l1_read_bw` alone no longer paints any plate — it stays a Memory.csv 详情 column.
    const decoy: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'aic_l1_read_bw(GB/s)'],
        rows: [{ block_id: '0', 'aic_l1_read_bw(GB/s)': '12.00' }],
        blockIds: ['0'],
      },
    ];
    expect(plate('0', decoy)).toBeUndefined();
  });

  it('PR-VM-025 (§11.2.3.2): Layout+Cells paint independent views and capacity (DATA-50/51)', () => {
    const layout = [
      'CoreId,CoreTypeId,MemoryType,MemoryName,Width,Height,CellSize,BaseAddress,DeclaredSize,OutsideDeclared',
      '0,1,2,L0A,4,2,32,0,256,0',
      '0,1,5,L1,4,2,64,0,512,0',
      '0,2,1,UB,4,2,128,0,1024,0',
      '0,3,1,UB,4,2,128,0,1024,0',
    ].join('\n');
    const cells = [
      'CoreId,CoreTypeId,MemoryType,CellRow,CellCol,ReadAddresses,WriteAddresses',
      '0,1,2,0,0,8,8',
      '0,1,2,0,1,8,0',
      '0,1,5,1,3,16,16',
      '0,2,1,0,0,32,32',
      '0,3,1,0,0,32,32',
    ].join('\n');
    const coreTypes = ['CoreTypeId,CoreTypeName', '1,AIC', '2,AIV0', '3,AIV1'].join('\n');

    const model = memoryHeatmapFromTexts({
      'MemoryHeatmapLayout.csv': layout,
      'MemoryHeatmapCells.csv': cells,
      'CoreTypes.csv': coreTypes,
      'UbRwAccesses.csv': 'ExecInstrId,AccessedAddress\n1,0\n',
    })!;
    expect(model.units.map((u) => u.id)).toEqual(['l1', 'ub', 'l0a']);

    const l0a = model.units.find((u) => u.id === 'l0a')!.views[0];
    expect(l0a.columns).toBe(4);
    expect(l0a.rows).toBe(2);
    expect(l0a.blocks).toHaveLength(8);
    expect(l0a.blocks.filter((b) => b.state === 'withData').map((b) => b.index)).toEqual([0, 1]);
    // #200: (8+8)=16 and (8+0)=8 → intensities 1 and 0.5 against view max 16.
    expect(l0a.blocks[0].intensity).toBe(1);
    expect(l0a.blocks[1].intensity).toBe(0.5);
    // SA tip value = Read+Write per cell (#194); address = BaseAddress + index×CellSize.
    expect(l0a.blocks[0].accessCount).toBe(16);
    expect(l0a.blocks[1].accessCount).toBe(8);
    expect(l0a.blocks[2].accessCount).toBe(0);
    expect(l0a.cellSize).toBe(32);
    expect(l0a.baseAddress).toBe(0);
    expect(l0a.totalBytes).toBe(256);
    expect(l0a.usedBytes).toBe(64);
    expect(l0a.freeBytes).toBe(192);
    expect(l0a.ownerName).toBe('AIC');

    const ub = model.units.find((u) => u.id === 'ub')!;
    expect(ub.views).toHaveLength(2);
    expect(ub.views.map((v) => v.ownerName)).toEqual(['AIV0', 'AIV1']);
    expect(ub.views[0].blocks.filter((b) => b.state === 'withData').map((b) => b.index)).toEqual([0]);
    expect(ub.views[0].usedBytes).toBe(128);

    // OutsideDeclared → Total = span, not DeclaredSize (must differ to lock the branch).
    const outside = memoryHeatmapFromTexts({
      'MemoryHeatmapLayout.csv': [
        'CoreId,CoreTypeId,MemoryType,MemoryName,Width,Height,CellSize,BaseAddress,DeclaredSize,OutsideDeclared',
        '0,1,2,L0A,4,2,32,0,100,1',
      ].join('\n'),
      'MemoryHeatmapCells.csv': [
        'CoreId,CoreTypeId,MemoryType,CellRow,CellCol,ReadAddresses,WriteAddresses',
        '0,1,2,0,0,1,0',
      ].join('\n'),
    })!;
    const outView = outside.units[0].views[0];
    expect(outView.outsideDeclared).toBe(true);
    expect(outView.totalBytes).toBe(256); // 4*2*32 span (DeclaredSize was 100)
    expect(outView.usedBytes).toBe(32);

    // Join keys parse as ints — `1.0` / `0.0` still match Layout.
    const dotted = memoryHeatmapFromTexts({
      'MemoryHeatmapLayout.csv': [
        'CoreId,CoreTypeId,MemoryType,MemoryName,Width,Height,CellSize,BaseAddress,DeclaredSize,OutsideDeclared',
        '0,1,2,L0A,2,2,16,0,64,0',
      ].join('\n'),
      'MemoryHeatmapCells.csv': [
        'CoreId,CoreTypeId,MemoryType,CellRow,CellCol,ReadAddresses,WriteAddresses',
        '0.0,1.0,2.0,0,0,4,0',
        '0.0,1.0,2.0,0,1,0,0',
        // Off-lattice traffic must not raise viewMax (legend scale is the in-grid max).
        '0.0,1.0,2.0,9,9,100,0',
        // Missing coords still count toward Used N; no withData paint.
        '0.0,1.0,2.0,,,1,1',
      ].join('\n'),
    })!;
    const dottedView = dotted.units.find((u) => u.id === 'l0a')!.views[0];
    expect(dottedView.blocks.filter((b) => b.state === 'withData').map((b) => b.index)).toEqual([0]);
    // In-grid 4 stays intensity 1 even though the off-lattice row is 100.
    expect(dottedView.blocks[0].accessCount).toBe(4);
    expect(dottedView.blocks[0].intensity).toBe(1);
    // Used = N * CellSize for all four Cells rows (zero-traffic + OOB + no-coords).
    expect(dottedView.usedBytes).toBe(64);
    // Free is unclamped — Used == Total here (4*16).
    expect(dottedView.freeBytes).toBe(0);

    const over = memoryHeatmapFromTexts({
      'MemoryHeatmapLayout.csv': [
        'CoreId,CoreTypeId,MemoryType,MemoryName,Width,Height,CellSize,BaseAddress,DeclaredSize,OutsideDeclared',
        '0,1,2,L0A,1,1,8,0,8,0',
      ].join('\n'),
      'MemoryHeatmapCells.csv': [
        'CoreId,CoreTypeId,MemoryType,CellRow,CellCol,ReadAddresses,WriteAddresses',
        '0,1,2,0,0,1,0',
        '0,1,2,0,0,1,0',
      ].join('\n'),
    })!;
    expect(over.units[0].views[0].usedBytes).toBe(16);
    expect(over.units[0].views[0].freeBytes).toBe(-8);

    expect(memoryHeatmapFromTexts({ 'UbRwAccesses.csv': 'ExecInstrId,AccessedAddress\n1,0\n' })).toBeUndefined();
    expect(memoryHeatmapFromTexts({ 'MemoryHeatmapLayout.csv': layout })).toBeUndefined();
    expect(memoryHeatmapFromTexts({})).toBeUndefined();
  });

  it('PR-VM-018: the default topology block must be one the chrome can actually paint', () => {
    // Block 0 carries only a plated-less label: `L0C_to_L1_datas` (KB) shows up in the 详情 tabs,
    // never on the chrome (PR-MEMTOP-009), so its model is not drawable. Block 1 carries a link
    // value. Selecting by "has any label" would pick block 0 and hide the diagram although
    // block 1 can draw one.
    const tables: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'L0C_to_L1_datas(KB)', 'aiv_main_mem_read_bw(GB/s)'],
        rows: [
          { block_id: '0', 'L0C_to_L1_datas(KB)': '7', 'aiv_main_mem_read_bw(GB/s)': 'NA' },
          { block_id: '1', 'L0C_to_L1_datas(KB)': 'NA', 'aiv_main_mem_read_bw(GB/s)': '4.25' },
        ],
        blockIds: ['0', '1'],
      },
    ];
    const slotlessOnly = buildMemoryTopology(tables, '0');
    expect(slotlessOnly?.edges.find((e) => e.id === 'l0c-l1')?.label).toBe('7.00 KB');
    expect(hasDrawableTopology(slotlessOnly)).toBe(false);
    expect(hasDrawableTopology(buildMemoryTopology(tables, '1'))).toBe(true);

    const first = firstLabelledMemoryTopology(tables);
    expect(first?.blockId).toBe('1');
    expect(first?.model.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('4.25 GB/s');

    // Nothing drawable in any block → no diagram at all (so no `memoryDiagram` capability).
    const slotlessOnlyEverywhere: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'L0C_to_L1_datas(KB)'],
        rows: [{ block_id: '0', 'L0C_to_L1_datas(KB)': '7' }],
        blockIds: ['0'],
      },
    ];
    expect(firstLabelledMemoryTopology(slotlessOnlyEverywhere)).toBeUndefined();
  });

  it('PR-VM-018 / PR-MEMTOP-002c: fold l0c-cube onto cube-l0c; empty-slot alone not drawable', () => {
    // Unfolded reverse-only: chrome has no overlay for l0c-cube → not drawable.
    expect(
      hasDrawableTopology({
        nodes: [{ id: 'l2', label: 'L2' }],
        edges: [{ id: 'l0c-cube', from: 'l0c', to: 'cube', label: '5.00 GB/s' }],
      }),
    ).toBe(false);

    // Prefer forward when both labelled; clear reverse so one plate paints.
    const both = foldCubeL0cCorridorEdges([
      { id: 'cube-l0c', from: 'cube', to: 'l0c', label: '1.00 GB/s' },
      { id: 'l0c-cube', from: 'l0c', to: 'cube', label: '9.00 GB/s' },
    ]);
    expect(both.find((e) => e.id === 'cube-l0c')?.label).toBe('1.00 GB/s');
    expect(both.find((e) => e.id === 'l0c-cube')?.label).toBeUndefined();

    // Reverse-only: copy onto cube-l0c so BW is visible.
    const reverseOnly = foldCubeL0cCorridorEdges([
      { id: 'cube-l0c', from: 'cube', to: 'l0c' },
      { id: 'l0c-cube', from: 'l0c', to: 'cube', label: '5.00 GB/s' },
    ]);
    expect(reverseOnly.find((e) => e.id === 'cube-l0c')?.label).toBe('5.00 GB/s');
    expect(reverseOnly.find((e) => e.id === 'l0c-cube')?.label).toBeUndefined();
    expect(
      hasDrawableTopology({
        nodes: [{ id: 'l2', label: 'L2' }],
        edges: reverseOnly,
      }),
    ).toBe(true);

    // Reverse with no forward edge at all: synthesize cube-l0c (exported helper contract).
    const reverseAlone = foldCubeL0cCorridorEdges([
      { id: 'l0c-cube', from: 'l0c', to: 'cube', label: '3.00 GB/s' },
    ]);
    expect(reverseAlone.find((e) => e.id === 'cube-l0c')).toEqual({
      id: 'cube-l0c',
      from: 'cube',
      to: 'l0c',
      label: '3.00 GB/s',
    });
    expect(reverseAlone.find((e) => e.id === 'l0c-cube')?.label).toBeUndefined();
    expect(
      hasDrawableTopology({
        nodes: [{ id: 'l2', label: 'L2' }],
        edges: reverseAlone,
      }),
    ).toBe(true);

    // Adapter path: MemoryL0 reverse-only → folded model is drawable on cube-l0c.
    const tables: CsvTableModel[] = [
      {
        fileName: 'MemoryL0.csv',
        headers: ['block_id', 'aic_l0c_read_bw_cube(GB/s)'],
        rows: [{ block_id: '0', 'aic_l0c_read_bw_cube(GB/s)': '5.5' }],
        blockIds: ['0'],
      },
    ];
    const model = buildMemoryTopology(tables, '0');
    expect(model?.edges.find((e) => e.id === 'cube-l0c')?.label).toBe('5.50 GB/s');
    expect(model?.edges.find((e) => e.id === 'l0c-cube')?.label).toBeUndefined();
    expect(hasDrawableTopology(model)).toBe(true);
    expect(firstLabelledMemoryTopology(tables)?.blockId).toBe('0');
  });

  it('PR-VM-012b: L2 Peak(%) from first non-NA hit-rate column (DATA-20 / DATA-21)', () => {
    const tables: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'aiv_main_mem_read_bw(GB/s)'],
        rows: [{ block_id: '0', 'aiv_main_mem_read_bw(GB/s)': '1.0' }],
        blockIds: ['0'],
      },
      {
        fileName: 'L2Cache.csv',
        headers: [
          'block_id',
          'aic_total_hit_rate(%)',
          'aiv_total_hit_rate(%)',
          'aic_read_hit_rate(%)',
        ],
        rows: [
          {
            block_id: '0',
            'aic_total_hit_rate(%)': 'NA',
            'aiv_total_hit_rate(%)': '81.25',
            'aic_read_hit_rate(%)': '10',
          },
        ],
        blockIds: ['0'],
      },
    ];
    const model = buildMemoryTopology(tables, '0');
    expect(model?.nodes.find((n) => n.id === 'l2')?.peakPct).toBe(81.25);
    expect(model?.edges.find((e) => e.id === 'l2-hit')?.label).toBe('81.25%');
  });

  it('PR-VM-017: topology nodes carry the chrome MTE blocks (UI-38)', () => {
    const tables: CsvTableModel[] = [
      {
        fileName: 'Memory.csv',
        headers: ['block_id', 'aiv_main_mem_read_bw(GB/s)'],
        rows: [{ block_id: '0', 'aiv_main_mem_read_bw(GB/s)': '1.0' }],
        blockIds: ['0'],
      },
    ];
    const model = buildMemoryTopology(tables, '0');
    // The chrome draws MTE1/2/3 but gives them no value plate, so they stay model-only: no edge
    // and no slot. Utilizations come from PipeUtilization.csv via the memory 详情 CSV field list
    // (CSV-only reports — PR-STATS-035); summary-category reports keep MTE under 计算 详情.
    expect(model?.nodes.filter((n) => n.id.startsWith('mte')).map((n) => n.label)).toEqual([
      'MTE1',
      'MTE2',
      'MTE3',
    ]);
    expect(model?.edges.some((e) => e.id.includes('mte'))).toBe(false);
  });

  it('PR-VM-016: OpBasicInfo identity keeps Summary.jsonl derived FLOPS/util overlay', () => {
    const parsed = parseRep(loadOutRepBytes());
    parsed.payloads['OpBasicInfo.csv'] = new TextEncoder().encode(
      ['Op Name,Op Type,Task Duration(us),Pid,Block Dim', 'hybrid,vector,12.5,99,8'].join('\n'),
    );
    parsed.payloads['Summary.jsonl'] = new TextEncoder().encode(
      JSON.stringify({
        category: 'OpInfoSummary',
        'Op Name': 'from-jsonl',
        aic_flops: 10,
        aic_flops_theoretical: 20,
        aiv_flops: 5,
        aiv_flops_theoretical: 10,
        aicore_parallel_utilization: 0.5,
        aicore_parallel_balance: 0.9,
        'aicore_gm_bw_theoretical(GB/s)': 1600,
      }) + '\n',
    );
    const { summary, computeCard } = adaptRep(parsed).reportModel;
    expect(summary.opName).toBe('hybrid'); // OpBasicInfo wins identity
    expect(summary.taskDurationUs).toBe(12.5);
    expect(summary.aicFlops).toBe(10);
    expect(summary.aivFlops).toBe(5);
    expect(summary.parallelUtilization).toBe(0.5);
    expect(computeCard?.sides.map((s) => s.side).sort()).toEqual(['aic', 'aiv']);
    expect(computeCard!.sides.find((s) => s.side === 'aic')!.measuredTflops).toBe(10);
  });

  it('PR-VM-028: every OpBasicInfo row fills operatorRows; summary is the single-op fallback', () => {
    const encoder = new TextEncoder();
    const multi = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        [
          'Op Name,Op Type,Demangled Name,Task Duration(us),Block Dim,Grid Size,Block Size',
          'gather_2d_custom,vector,gather_2d_custom<float>,0.73,40,85.25,32',
          'demo_bias_gelu,vector,,NA,20,90.01,16',
        ].join('\n'),
      ),
    });
    expect(multi.reportModel.operatorRows).toEqual([
      {
        opName: 'gather_2d_custom',
        opType: 'vector',
        demangledName: 'gather_2d_custom<float>',
        taskDurationUs: 0.73,
        blockDim: 40,
        gridSize: 85.25,
        blockSize: 32,
      },
      {
        opName: 'demo_bias_gelu',
        opType: 'vector',
        demangledName: undefined,
        taskDurationUs: undefined,
        blockDim: 20,
        gridSize: 90.01,
        blockSize: 16,
      },
    ]);

    const aliased = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        [
          'Op Name,Op Type,DemangledName,Task Duration(us),Block Dim,Grid Dim,Block Num,Mix Block Dim',
          'alias_op,vector,alias_op<int>,2.02,8,4,2,4',
          'alias_zero,vector,,0.02,2,2,1,0',
          'alias_na,vector,,NA,1,2,3,NA',
          'void sig_op<float>(float*),vector,,1.00,4,5,6,0',
        ].join('\n'),
      ),
    });
    expect(aliased.reportModel.operatorRows).toEqual([
      {
        opName: 'alias_op',
        opType: 'vector',
        demangledName: 'alias_op<int>',
        taskDurationUs: 2.02,
        blockDim: 8,
        mixBlockDim: 4,
        gridSize: 4,
        blockSize: 2,
      },
      {
        opName: 'alias_zero',
        opType: 'vector',
        demangledName: undefined,
        taskDurationUs: 0.02,
        blockDim: 2,
        mixBlockDim: undefined,
        gridSize: 2,
        blockSize: 1,
      },
      {
        opName: 'alias_na',
        opType: 'vector',
        demangledName: undefined,
        taskDurationUs: undefined,
        blockDim: 1,
        mixBlockDim: undefined,
        gridSize: 2,
        blockSize: 3,
      },
      {
        opName: 'void sig_op<float>(float*)',
        opType: 'vector',
        demangledName: 'void sig_op<float>(float*)',
        taskDurationUs: 1,
        blockDim: 4,
        mixBlockDim: undefined,
        gridSize: 5,
        blockSize: 6,
      },
    ]);

    const absentIdentity = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        ['Op Name,Op Type,Task Duration(us)', 'NA,NA,0.5', ', ,0.6'].join('\n'),
      ),
    });
    // Blank / NA clears the name cells. The rows and the row-0 duration stay.
    const nameless = (taskDurationUs: number, opName?: string, opType?: string) => ({
      opName,
      opType,
      taskDurationUs,
      blockDim: undefined,
      mixBlockDim: undefined,
      demangledName: undefined,
      gridSize: undefined,
      blockSize: undefined,
    });
    expect(absentIdentity.reportModel.operatorRows).toEqual([
      nameless(0.5),
      nameless(0.6),
    ]);
    expect(absentIdentity.reportModel.summary.opName).toBeUndefined();
    expect(absentIdentity.reportModel.summary.opType).toBeUndefined();
    expect(absentIdentity.reportModel.summary.taskDurationUs).toBe(0.5);

    const namedAfterNa = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        ['Op Name,Op Type,Task Duration(us)', 'NA,NA,9.5', 'gather,vector,1.2'].join('\n'),
      ),
    });
    expect(namedAfterNa.reportModel.summary.opName).toBeUndefined();
    expect(namedAfterNa.reportModel.summary.taskDurationUs).toBe(9.5);
    expect(namedAfterNa.reportModel.operatorRows).toEqual([
      nameless(9.5),
      nameless(1.2, 'gather', 'vector'),
    ]);

    const single = adaptPayloads({
      'Summary.jsonl': encoder.encode(
        JSON.stringify({
          category: 'OpInfoSummary',
          'Op Name': 'gather_2d_custom',
          'Op Type': 'vector',
          'Task Duration(us)': 0.73,
          'Block Dim': 40,
        }) + '\n',
      ),
    });
    expect(single.reportModel.operatorRows).toEqual([
      {
        opName: 'gather_2d_custom',
        opType: 'vector',
        taskDurationUs: 0.73,
        blockDim: 40,
      },
    ]);

    const signatureOnly = adaptPayloads({
      'Summary.jsonl': encoder.encode(
        JSON.stringify({
          category: 'OpInfoSummary',
          'Op Name': 'void gather_2d_custom<float>(float*)',
          'Op Type': 'vector',
          'Task Duration(us)': 1,
          'Block Dim': 4,
        }) + '\n',
      ),
    });
    expect(signatureOnly.reportModel.operatorRows).toEqual([
      {
        opName: 'void gather_2d_custom<float>(float*)',
        opType: 'vector',
        demangledName: 'void gather_2d_custom<float>(float*)',
        taskDurationUs: 1,
        blockDim: 4,
      },
    ]);
  });

  it('PR-VM-028b: an NA OpBasicInfo row keeps its duration and takes the OpInfoSummary name', () => {
    const encoder = new TextEncoder();
    const adapted = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode('Op Name,Op Type,Task Duration(us)\nNA,NA,0.5\n'),
      'Summary.jsonl': encoder.encode(
        JSON.stringify({
          category: 'OpInfoSummary',
          'Op Name': 'gather_2d_custom',
          'Op Type': 'vector',
          'Task Duration(us)': 0.73,
          'Block Dim': 40,
          'Mix Block Dim': 4,
        }) + '\n',
      ),
    });
    expect(adapted.reportModel.summary.opName).toBe('gather_2d_custom');
    expect(adapted.reportModel.summary.opType).toBe('vector');
    expect(adapted.reportModel.summary.taskDurationUs).toBe(0.5);
    expect(adapted.reportModel.summary.blockDim).toBe(40);
    expect(adapted.reportModel.summary.mixBlockDim).toBe(4);
    expect(adapted.reportModel.operatorRows).toEqual([
      {
        opName: undefined,
        opType: undefined,
        taskDurationUs: 0.5,
        blockDim: undefined,
        mixBlockDim: undefined,
        demangledName: undefined,
        gridSize: undefined,
        blockSize: undefined,
      },
    ]);

    const naIdentity = adaptPayloads({
      'Summary.jsonl': encoder.encode(
        JSON.stringify({
          category: 'OpInfoSummary',
          'Op Name': 'NA',
          'Op Type': 'NA',
          'Task Duration(us)': 0.5,
          Pid: 'NA',
        }) + '\n',
      ),
    });
    expect(naIdentity.reportModel.summary.opName).toBeUndefined();
    expect(naIdentity.reportModel.summary.opType).toBeUndefined();
    expect(naIdentity.reportModel.summary.pid).toBeUndefined();

    const mixOnly = adaptPayloads({
      'Summary.jsonl': encoder.encode(
        JSON.stringify({ category: 'OpInfoSummary', 'Mix Block Dim': 2 }) + '\n',
      ),
    });
    expect(mixOnly.reportModel.operatorRows).toEqual([
      {
        opName: undefined,
        opType: undefined,
        demangledName: undefined,
        taskDurationUs: undefined,
        blockDim: undefined,
        mixBlockDim: 2,
      },
    ]);
    expect(naIdentity.reportModel.operatorRows).toEqual([{ taskDurationUs: 0.5 }]);
  });

  it('PR-VM-028: NA is absent, so the OpBasicInfo alias cascade falls through', () => {
    const encoder = new TextEncoder();
    const adapted = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        [
          'Op Name,Op Type,Demangled Name,Grid Size,Grid Dim,Block Size,Block Num',
          'void sig_op<float>(float*),vector,NA,NA,4,NA,8',
          'add_custom,vector,add_custom<float>,85.25,4,32,8',
        ].join('\n'),
      ),
    });
    expect(adapted.reportModel.operatorRows).toEqual([
      {
        opName: 'void sig_op<float>(float*)',
        opType: 'vector',
        demangledName: 'void sig_op<float>(float*)',
        gridSize: 4,
        blockSize: 8,
      },
      {
        opName: 'add_custom',
        opType: 'vector',
        demangledName: 'add_custom<float>',
        gridSize: 85.25,
        blockSize: 32,
      },
    ]);
  });

  it('PR-VM-026: OpInfoSummary duration fields fill the 整体耗时 bar; 计算时间 is the remainder', () => {
    const encoder = new TextEncoder();
    const line = (obj: Record<string, unknown>) =>
      encoder.encode(JSON.stringify({ category: 'OpInfoSummary', ...obj }) + '\n');

    const full = adaptPayloads({
      'Summary.jsonl': line({
        'Task Duration(us)': 24600,
        communication_time: 10000,
        compute_overhead_time: 2200,
        compute_communication_overlap_time: 8400,
      }),
    }).reportModel.summary;
    expect(full.taskDurationUs).toBe(24600);
    expect(full.durationBreakdown).toEqual({
      overheadUs: 2200,
      communicationUs: 10000,
      computeUs: 12400,
      overlapUs: 8400,
    });

    // null is not collected — same rule as other OpInfoSummary scalars. No bar.
    const missing = adaptPayloads({
      'Summary.jsonl': line({
        'Task Duration(us)': 24600,
        communication_time: null,
        compute_overhead_time: 2200,
      }),
    }).reportModel.summary;
    expect(missing.durationBreakdown).toBeUndefined();

    // Card total prefers OpBasicInfo; 计算时间 follows that total, not the jsonl one.
    const overCsv = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode(
        'Op Name,Op Type,Task Duration(us)\nadd,vector,20000\n',
      ),
      'Summary.jsonl': line({
        'Task Duration(us)': 24600,
        communication_time: 10000,
        compute_overhead_time: 2200,
        compute_communication_overlap_time: 8400,
      }),
    }).reportModel.summary;
    expect(overCsv.opName).toBe('add');
    expect(overCsv.taskDurationUs).toBe(20000);
    expect(overCsv.durationBreakdown).toEqual({
      overheadUs: 2200,
      communicationUs: 10000,
      computeUs: 7800,
      overlapUs: 8400,
    });

    // Parts larger than the total clamp 计算时间 to 0; overlap may be omitted.
    const clamped = adaptPayloads({
      'Summary.jsonl': line({
        'Task Duration(us)': 1000,
        communication_time: 800,
        compute_overhead_time: 500,
      }),
    }).reportModel.summary.durationBreakdown;
    expect(clamped).toEqual({ overheadUs: 500, communicationUs: 800, computeUs: 0 });
  });

  it('PR-VM-026b: app_communication_summary.jsonl overlays 通信 / 通算重叠; 计算 stays remainder', () => {
    const encoder = new TextEncoder();
    const jsonl = (rows: Record<string, unknown>[]) =>
      encoder.encode(rows.map((obj) => JSON.stringify(obj)).join('\n') + '\n');

    const fromComm = adaptPayloads({
      'OpBasicInfo.csv': encoder.encode('Op Name,Op Type,Task Duration(us)\nadd,vector,24600\n'),
      'app_communication_summary.jsonl': jsonl([
        {
          category: 'DeviceCommunicationSummary',
          Scope: 'Device',
          'Device Id': 0,
          'Compute Duration(us)': 3000,
          'Communication Duration(us)': 10000,
          'Overlap Duration(us)': 8400,
        },
      ]),
    }).reportModel.summary;
    expect(fromComm.taskDurationUs).toBe(24600);
    expect(fromComm.durationBreakdown).toEqual({
      overheadUs: 0,
      communicationUs: 10000,
      computeUs: 14600,
      overlapUs: 8400,
    });

    // jsonl 通信 wins over OpInfoSummary; 头开销 stays OpInfoSummary; 计算 is remainder
    // of the card total, not jsonl Compute Duration.
    const overlay = adaptPayloads({
      'Summary.jsonl': jsonl([
        {
          category: 'OpInfoSummary',
          'Task Duration(us)': 24600,
          communication_time: 1000,
          compute_overhead_time: 2200,
          compute_communication_overlap_time: 100,
        },
      ]),
      'app_communication_summary.jsonl': jsonl([
        {
          category: 'AppCommunicationSummary',
          Scope: 'All Devices',
          'Device Id': 'All',
          'Compute Duration(us)': 99999,
          'Communication Duration(us)': 10000,
          'Overlap Duration(us)': 8400,
        },
      ]),
    }).reportModel.summary.durationBreakdown;
    expect(overlay).toEqual({
      overheadUs: 2200,
      communicationUs: 10000,
      computeUs: 12400,
      overlapUs: 8400,
    });

    // NA communication does not invent a bar; overlap-only jsonl overlays an existing bar.
    const naComm = adaptPayloads({
      'Summary.jsonl': jsonl([
        {
          category: 'OpInfoSummary',
          'Task Duration(us)': 24600,
          communication_time: 10000,
          compute_overhead_time: 2200,
        },
      ]),
      'app_communication_summary.jsonl': jsonl([
        {
          category: 'DeviceCommunicationSummary',
          'Communication Duration(us)': 'NA',
          'Overlap Duration(us)': 8400,
        },
      ]),
    }).reportModel.summary.durationBreakdown;
    expect(naComm).toEqual({
      overheadUs: 2200,
      communicationUs: 10000,
      computeUs: 12400,
      overlapUs: 8400,
    });
  });

  it('PR-VM-027: Summary.jsonl PerformanceHints → performanceHints + capability (#177)', () => {
    const encoder = new TextEncoder();
    const present = adaptPayloads({
      'summary.jsonl': encoder.encode(
        [
          JSON.stringify({ category: 'OpInfoSummary', 'Op Name': 'add' }),
          JSON.stringify({
            category: 'PerformanceHints',
            hints: ['bank conflict on UB', '  ', 'scalar pipe busy', ''],
          }),
          JSON.stringify({ category: 'PipeUtilization', aic_cube_ratio: 0.5 }),
        ].join('\n') + '\n',
      ),
    });
    expect(present.reportModel.performanceHints).toEqual([
      { message: 'bank conflict on UB', origin: 'kernel' },
      { message: 'scalar pipe busy', origin: 'kernel' },
    ]);
    expect(present.capabilities).toContain('performanceHints');
    expect(present.reportModel.summaryCategories?.map((c) => c.id)).not.toContain(
      'PerformanceHints',
    );
    expect(present.reportModel.summaryCategories?.map((c) => c.id)).toContain('PipeUtilization');

    const absent = adaptPayloads({
      'summary.jsonl': encoder.encode(
        JSON.stringify({ category: 'OpInfoSummary', 'Op Name': 'add' }) + '\n',
      ),
    });
    expect(absent.reportModel.performanceHints).toBeUndefined();
    expect(absent.capabilities).not.toContain('performanceHints');

    const emptyHints = adaptPayloads({
      'summary.jsonl': encoder.encode(
        JSON.stringify({ category: 'PerformanceHints', hints: ['  ', ''] }) + '\n',
      ),
    });
    expect(emptyHints.reportModel.performanceHints).toBeUndefined();
    expect(emptyHints.capabilities).not.toContain('performanceHints');

    // Malformed / empty-usable first PerformanceHints lines must not abort before a valid one.
    const afterBad = adaptPayloads({
      'summary.jsonl': encoder.encode(
        [
          JSON.stringify({ category: 'PerformanceHints', hints: null }),
          JSON.stringify({ category: 'PerformanceHints', hints: ['  ', ''] }),
          JSON.stringify({ category: 'PerformanceHints', hints: ['recovered hint'] }),
        ].join('\n') + '\n',
      ),
    });
    expect(afterBad.reportModel.performanceHints).toEqual([
      { message: 'recovered hint', origin: 'kernel' },
    ]);
    expect(afterBad.capabilities).toContain('performanceHints');
  });

  it('PR-VM-019 (DATA-19/28/29): All scope reads summary.jsonl, a picked block reads its CSV row', () => {
    const encoder = new TextEncoder();
    const payloads = {
      // Producer aggregate: deliberately different from the per-block CSVs below.
      'summary.jsonl': encoder.encode(
        [
          JSON.stringify({
            category: 'OpInfoSummary',
            'aicore_gm_bw_theoretical(GB/s)': 1600,
          }),
          JSON.stringify({ category: 'PipeUtilization', aiv_vec_ratio: 0.42 }),
          JSON.stringify({ category: 'Memory', 'aiv_ub_to_gm_bw(GB/s)': 42 }),
        ].join('\n') + '\n',
      ),
      'PipeUtilization.csv': encoder.encode('block_id,aiv_vec_ratio\n0,0.2\n1,0.8\n'),
      // Edge direction carries one row per block; blocks are 0 and 1.
      'Memory.csv': encoder.encode(
        [
          'block_id,aiv_ub_to_gm_bw(GB/s)',
          '0,1.5',
          '1,1.7',
        ].join('\n'),
      ),
    };
    const model = adaptPayloads(payloads).reportModel;

    // All = the summary.jsonl category record …
    expect(model.pipeOccupancy.find((p) => p.id === 'vector')?.ratio).toBeCloseTo(0.42, 6);
    expect(model.memoryTopology?.edges.find((e) => e.id === 'ub-l2')?.label).toBe('42.00 GB/s');
    // UI-49: the in-box badges read the same category (the producer's `NA` units stay absent).
    expect(model.memoryTopology?.plates).toEqual([{ node: 'vec', label: '42.00%', value: 42 }]);
    expect(model.summaryCategories!.find((c) => c.id === 'PipeUtilization')!.fields).toContainEqual({
      key: 'aiv_vec_ratio',
      value: '0.42',
    });

    // … and it is not the CSV mean, which is what a picked block's rows produce.
    const csvRows = model.computeTables.find((t) => t.fileName === 'PipeUtilization.csv')!.rows;
    expect(pipeOccupancyFromRows(csvRows).find((p) => p.id === 'vector')?.ratio).toBeCloseTo(0.5, 6);
    expect(buildMemoryTopology(model.memoryTables, '1')?.edges.find((e) => e.id === 'ub-l2')?.label)
      .toBe('1.70 GB/s');
  });

  it('PR-VM-019b (DATA-19/29): All roofline reads the summary.jsonl categories, not the CSV mean', () => {
    const encoder = new TextEncoder();
    const payloads = {
      // Producer aggregate: deliberately different from the per-block CSVs below.
      'summary.jsonl': encoder.encode(
        [
          JSON.stringify({
            category: 'ArithmeticUtilization',
            'aiv_vec_fops': '2e7',
            'aiv_time(us)': '1',
          }),
          JSON.stringify({ category: 'Memory', 'read_main_memory_datas(KB)': '1024' }),
        ].join('\n') + '\n',
      ),
      'ArithmeticUtilization.csv': encoder.encode(
        'block_id,aiv_vec_fops,aiv_time(us)\n0,4e7,1\n1,8e7,1\n',
      ),
      'Memory.csv': encoder.encode('block_id,read_main_memory_datas(KB)\n0,4096\n1,4096\n'),
    };
    const gm = adaptPayloads(payloads).reportModel.roofline?.points.find((p) => p.id === 'gm');
    // The category record is the All aggregate; the CSV mean would be 6e7 fops.
    expect(gm?.performance).toBeCloseTo(2e7 / 1 / 1e6, 6);
    expect(gm?.intensity).toBeCloseTo(2e7 / 1024 / 1024, 6);
  });

  it('PR-VM-009d: summary.jsonl Roofline yields points without FLOPs; HardwareInfo wins when both exist', () => {
    const encoder = new TextEncoder();
    const summaryRoof = {
      category: 'Roofline',
      aiv_simd_b32: { p_peak: 13516800000000, b_peak: 1600, w: 16384, t: 7.27e-6, q: 98304 },
    };
    const hardware = {
      category: 'AI Core Information',
      'ai cube count': 32,
      'ai vector count': 64,
      'ai cube frequency(MHZ)': 1650,
      'ai vector frequency(MHZ)': 1650,
    };
    const summaryOnly = adaptPayloads({
      'summary.jsonl': encoder.encode(
        [
          JSON.stringify(summaryRoof),
          JSON.stringify({
            category: 'AI Core Information',
            ai_cube_count: 1,
            ai_vector_count: 1,
            'ai cube frequency(MHZ)': 100,
            'ai vector frequency(MHZ)': 100,
          }),
        ].join('\n') + '\n',
      ),
      'HardwareInfo.jsonl': encoder.encode(`${JSON.stringify(hardware)}\n`),
      'ArithmeticUtilization.csv': encoder.encode('block_id,aiv_time(us),aiv_vec_ratio\n0,5.5,0.09\n'),
      'Memory.csv': encoder.encode(
        'block_id,read_main_memory_datas(KB),write_main_memory_datas(KB)\n0,64.5,32\n',
      ),
    });
    expect(summaryOnly.capabilities).toContain('roofline');
    const point = summaryOnly.reportModel.roofline!.points.find((p) => p.id === 'aiv_simd_b32');
    expect(point).toBeDefined();
    expect(summaryOnly.reportModel.roofline!.points.some((p) => p.id === 'gm')).toBe(false);
    expect(point!.intensity).toBeCloseTo(16384 / 98304, 6);
    expect(point!.performance).toBeCloseTo(16384 / 7.27e-6 / 1e12, 6);
    // Summary's AI Core line must not replace HardwareInfo §11.8.1 peaks.
    const fp16 = summaryOnly.reportModel.roofline!.series.find((s) => s.id === 'aiv-fp16')!;
    expect(fp16.peakComputeTops).toBeCloseTo((64 * 128 * 2 * 1650) / 1e6, 6);

    const hwRoof = {
      category: 'Roofline',
      aiv_simt_b32: { p_peak: 2e13, b_peak: 800, w: 100, t: 1e-3, q: 50 },
    };
    const both = adaptPayloads({
      'summary.jsonl': encoder.encode(`${JSON.stringify(summaryRoof)}\n`),
      'HardwareInfo.jsonl': encoder.encode(`${JSON.stringify(hwRoof)}\n`),
    });
    expect(both.capabilities).toContain('roofline');
    expect(both.reportModel.roofline!.points.map((p) => p.id)).toEqual(['aiv_simt_b32']);
  });

  it('PR-VM-020 (DATA-8/19): bandwidthCardsFromRows sums a block’s aic + aiv sides per direction', () => {
    const rows = [
      {
        block_id: '2',
        'aic_main_mem_read_bw(GB/s)': '80',
        'aiv_main_mem_read_bw(GB/s)': '90',
        'aic_main_mem_write_bw(GB/s)': 'NA',
        'aiv_main_mem_write_bw(GB/s)': '70',
      },
    ];
    expect(bandwidthCardsFromRows(rows)).toEqual([
      { id: 'input', sides: [{ side: 'aicore', measuredGBs: 170, peakGBs: 1600 }] },
      { id: 'output', sides: [{ side: 'aicore', measuredGBs: 70, peakGBs: 1600 }] },
    ]);
    // Peak follows the producer's `aicore_gm_bw_theoretical` when the caller resolved one.
    expect(bandwidthCardsFromRows(rows, 800)[0]!.sides[0]!.peakGBs).toBe(800);
    expect(bandwidthCardsFromRows([])).toEqual([]);
  });

  it('PR-VM-020 (DATA-8): bandwidthCardsFromRows averages per-row aic + aiv sums', () => {
    const rows = [
      {
        block_id: '0',
        'aic_main_mem_read_bw(GB/s)': '100',
        'aiv_main_mem_read_bw(GB/s)': 'NA',
      },
      {
        block_id: '1',
        'aic_main_mem_read_bw(GB/s)': 'NA',
        'aiv_main_mem_read_bw(GB/s)': '100',
      },
    ];
    // Per-row totals are 100 and 100 → mean 100, never the 200 sum of side means.
    expect(bandwidthCardsFromRows(rows)).toEqual([
      { id: 'input', sides: [{ side: 'aicore', measuredGBs: 100, peakGBs: 1600 }] },
    ]);
  });

  it('PR-VM-020 (DATA-8): bandwidthCardsFromRows counts one spelling per side', () => {
    const rows = [
      {
        block_id: '0',
        'aic_main_mem_read_bw(GB/s)': '400',
        aic_main_mem_read_bw: '400',
        'aiv_main_mem_read_bw(GB/s)': '0',
        aiv_main_mem_read_bw: '0',
        'aic_main_mem_write_bw(GB/s)': '400',
        aic_main_mem_write_bw: '400',
        'aiv_main_mem_write_bw(GB/s)': '0',
        aiv_main_mem_write_bw: '0',
      },
    ];
    expect(bandwidthCardsFromRows(rows)).toEqual([
      { id: 'input', sides: [{ side: 'aicore', measuredGBs: 400, peakGBs: 1600 }] },
      { id: 'output', sides: [{ side: 'aicore', measuredGBs: 400, peakGBs: 1600 }] },
    ]);
  });

  it('PR-VM-021 (DATA-19): computeCardFromRows measures the block row, peaks stay chip-level', () => {
    const summary = { aicFlopsTheoretical: 20, aivFlopsTheoretical: 10 };
    const rows = [{ 'aic_cube_fops': '3e7', 'aic_time(us)': '1.5' }];
    const card = computeCardFromRows(rows, summary);
    expect(card?.sides).toEqual([{ side: 'aic', measuredTflops: 20, peakTflops: 20 }]);
    // No theoretical peak in the summary → no side, never an invented peak.
    expect(computeCardFromRows(rows, {})).toBeUndefined();
    expect(computeCardFromRows([], summary)).toBeUndefined();
    // Classic `.rep`: no OpInfoSummary peak, so the chip-level peak comes from the All card.
    const fallback = { sides: [{ side: 'aic' as const, measuredTflops: 1, peakTflops: 20 }] };
    expect(computeCardFromRows(rows, {}, fallback)?.sides).toEqual([
      { side: 'aic', measuredTflops: 20, peakTflops: 20 },
    ]);
    // A peak is never borrowed for a side the All card does not have.
    expect(computeCardFromRows(rows, {}, { sides: [] })).toBeUndefined();
  });

  it('PR-VM-022 (DATA-19): rooflineFromRows honours the rows it is given', () => {
    const arith = [{ 'aiv_vec_fops': '2e7', 'aiv_time(us)': '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const model = rooflineFromRows(arith, mem);
    expect(model?.points[0]?.intensity).toBeCloseTo(2e7 / 1024 / 1024, 6);
    expect(rooflineFromRows([], mem)).toBeUndefined();
  });

  it('PR-VM-009b: HardwareInfo Roofline JSON overlays full catalog + measured points', async () => {
    const { ROOFLINE_COMPUTE_SERIES_IDS } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = [
      JSON.stringify({
        category: 'Roofline',
        aiv_simd_b16: { p_peak: 2.7e13, b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
        aic_b8: { p_peak: 8.65e14, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
      }),
    ].join('\n');
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    // JSON measured points win over GM when present. A lone point uses the legend label.
    expect(model!.points.map((p) => p.id).sort()).toEqual(['aic_b8', 'aiv_simd_b16']);
    expect(model!.points.find((p) => p.id === 'aiv_simd_b16')!.label).toBe('AIV fp16');
    expect(model!.points.find((p) => p.id === 'aic_b8')!.label).toBe('AIC int8 fp8');
    // Sparse JSON overlays the full AIV+AIC compute legend (does not replace it).
    expect(model!.series.map((s) => s.id)).toEqual(ROOFLINE_COMPUTE_SERIES_IDS);
    for (const s of model!.series) {
      expect(s.slopeStyle).toBe(s.group === 'aiv' ? 'dashed' : 'solid');
    }
    const aiv = model!.series.find((s) => s.id === 'aiv-fp16')!;
    expect(aiv.peakComputeTops).toBeCloseTo(2.7e13 / 1e12, 6);
    expect(aiv.peakBandwidthGBs).toBe(1600);
    const aic = model!.series.find((s) => s.id === 'aic-int8-fp8')!;
    expect(aic.peakComputeTops).toBeCloseTo(8.65e14 / 1e12, 5);
    // Unmentioned dtypes keep example-catalog ceilings.
    expect(model!.series.find((s) => s.id === 'aiv-fp32')!.peakComputeTops).toBeCloseTo(
      13516800000000 / 1e12,
      6,
    );
    const pt = model!.points.find((p) => p.id === 'aiv_simd_b16')!;
    expect(pt.intensity).toBeCloseTo(1e9 / 1e6, 6);
    expect(pt.performance).toBeCloseTo(1e9 / 1e-3 / 1e12, 6);
  });

  it('PR-VM-009b: colliding JSON keys keep max p_peak and distinct point labels', () => {
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b32: { p_peak: 1e13, b_peak: 800, w: 1e9, t: 1e-3, q: 1e6 },
      aiv_simt_b32: { p_peak: 2e13, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
    });
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const fp32 = model!.series.find((s) => s.id === 'aiv-fp32')!;
    // Max p_peak wins (simt 2e13), with that entry's b_peak.
    expect(fp32.peakComputeTops).toBeCloseTo(2e13 / 1e12, 6);
    expect(fp32.peakBandwidthGBs).toBe(1600);
    expect(model!.points.map((p) => p.label).sort()).toEqual([
      'AIV fp32 (aiv_simd_b32)',
      'AIV fp32 (aiv_simt_b32)',
    ]);
  });

  it('PR-VM-009b: missing or non-positive p_peak does not clobber formula roofs', async () => {
    const { peakComputeTopsFromFormula } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = [
      JSON.stringify({
        category: 'AI Core Information',
        ai_cube_count: 25,
        ai_vector_count: 50,
        ai_core_frequency_MHZ: [1650],
      }),
      JSON.stringify({
        category: 'Roofline',
        aiv_simd_b16: { b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
        aic_b8: { p_peak: 0, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
      }),
    ].join('\n');
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const aivExpected = peakComputeTopsFromFormula('aiv-fp16', 25, 50, 1650);
    const aicExpected = peakComputeTopsFromFormula('aic-int8-fp8', 25, 50, 1650);
    expect(aivExpected).not.toBeCloseTo(27033600000000 / 1e12, 3);
    const series = Object.fromEntries(model!.series.map((s) => [s.id, s]));
    expect(series['aiv-fp16']!.peakComputeTops).toBeCloseTo(aivExpected, 6);
    expect(series['aic-int8-fp8']!.peakComputeTops).toBeCloseTo(aicExpected, 6);
    expect(model!.points.map((p) => p.id).sort()).toEqual(['aic_b8', 'aiv_simd_b16']);
    expect(model!.points.find((p) => p.id === 'aiv_simd_b16')!.label).toBe('AIV fp16');
    expect(model!.points.find((p) => p.id === 'aiv_simd_b16')!.intensity).toBeCloseTo(1e9 / 1e6, 6);
  });

  it('PR-VM-009c: §11.8.1 formula peaks are TOps/s (/ 1e6), not the /1000 print scale', async () => {
    const { peakComputeTopsFromFormula } = await import('../../src/adapters/roofline');
    // cube=25, vector=50, 1650 MHz. /1000 would be ~675840 and blow the TOps/s axis.
    const int8 = peakComputeTopsFromFormula('aic-int8-fp8', 25, 50, 1650);
    expect(int8).toBeCloseTo((25 * 8192 * 2 * 1650) / 1e6, 6);
    expect(int8).toBeLessThan(1e4);
    expect(peakComputeTopsFromFormula('aiv-fp16', 25, 50, 1650)).toBeCloseTo(
      (50 * 128 * 2 * 1650) / 1e6,
      6,
    );

    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'AI Core Information',
      ai_cube_count: 25,
      ai_vector_count: 50,
      ai_core_frequency_MHZ: [1650],
    });
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const series = Object.fromEntries(model!.series.map((s) => [s.id, s]));
    expect(series['aic-int8-fp8']!.peakComputeTops).toBeCloseTo(int8, 6);
    expect(series['aiv-fp16']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aiv-fp16', 25, 50, 1650),
      6,
    );
    const ridge = (series['aic-int8-fp8']!.peakComputeTops * 1000) / series['aic-int8-fp8']!.peakBandwidthGBs;
    expect(ridge).toBeCloseTo((int8 * 1000) / 1600, 6);
  });

  it('PR-VM-009c: cube-only HardwareInfo still formulas AIC (AIV keeps examples)', async () => {
    const { peakComputeTopsFromFormula } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'AI Core Information',
      ai_cube_count: 25,
      ai_core_frequency_MHZ: [1650],
    });
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const series = Object.fromEntries(model!.series.map((s) => [s.id, s]));
    expect(series['aic-int8-fp8']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aic-int8-fp8', 25, 0, 1650),
      6,
    );
    // No vector count → AIV stays on the example catalog.
    expect(series['aiv-fp16']!.peakComputeTops).toBeCloseTo(27033600000000 / 1e12, 6);
  });

  it('PR-VM-009c: spaced product HardwareInfo keys feed the formula', async () => {
    const { peakComputeTopsFromFormula } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'AI Core Information',
      'ai cube count': 25,
      'ai vector count': 50,
      'ai cube frequency(MHZ)': 1650,
      'ai vector frequency(MHZ)': 1650,
    });
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const series = Object.fromEntries(model!.series.map((s) => [s.id, s]));
    expect(series['aiv-fp16']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aiv-fp16', 25, 50, 1650),
      6,
    );
    expect(series['aic-int8-fp8']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aic-int8-fp8', 25, 50, 1650),
      6,
    );
  });

  it('PR-VM-009c: cube and vector clocks stay on their own side', async () => {
    const { peakComputeTopsFromFormula } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'AI Core Information',
      ai_cube_count: 36,
      ai_vector_count: 72,
      'ai cube frequency(MHZ)': 1800,
      'ai vector frequency(MHZ)': 1000,
    });
    const model = rooflineFromRows(arith, mem, hw);
    expect(model).toBeDefined();
    const series = Object.fromEntries(model!.series.map((s) => [s.id, s]));
    expect(series['aic-int8-fp8']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aic-int8-fp8', 36, 72, 1800),
      6,
    );
    expect(series['aiv-fp16']!.peakComputeTops).toBeCloseTo(
      peakComputeTopsFromFormula('aiv-fp16', 36, 72, 1000),
      6,
    );
    expect(series['aiv-fp16']!.peakComputeTops).not.toBeCloseTo(
      peakComputeTopsFromFormula('aiv-fp16', 36, 72, 1800),
      3,
    );
  });

  it('PR-VM-009b: non-positive b_peak keeps the default bandwidth', () => {
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b16: { p_peak: 2.7e13, b_peak: 0, w: 1e9, t: 1e-3, q: 1e6 },
    });
    const model = rooflineFromRows(arith, mem, hw);
    const aiv = model!.series.find((s) => s.id === 'aiv-fp16')!;
    expect(aiv.peakComputeTops).toBeCloseTo(2.7e13 / 1e12, 6);
    expect(aiv.peakBandwidthGBs).toBe(1600);
  });

  it('PR-VM-009b: vector Op Type keeps AIV roofs for aiv_simd_b32-only JSON', () => {
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = [
      JSON.stringify({
        category: 'AI Core Information',
        'ai cube count': 32,
        'ai vector count': 64,
      }),
      JSON.stringify({
        category: 'Roofline',
        aiv_simd_b32: { p_peak: 13516800000000, b_peak: 1600, w: 32768, t: 7.111e-06, q: 196608 },
      }),
    ].join('\n');
    const model = rooflineFromRows(arith, mem, hw, hw, 'vector');
    expect(model).toBeDefined();
    expect(model!.series.map((s) => s.id)).toEqual(['aiv-fp16', 'aiv-bp16', 'aiv-fp32']);
    expect(model!.series.every((s) => s.group === 'aiv')).toBe(true);
    expect(model!.points.map((p) => p.id)).toEqual(['aiv_simd_b32']);
    expect(model!.series.find((s) => s.id === 'aiv-fp32')!.peakComputeTops).toBeCloseTo(
      13516800000000 / 1e12,
      6,
    );
  });

  it('PR-VM-009b: omitted or MIX Op Type keeps both roof groups', async () => {
    const { ROOFLINE_COMPUTE_SERIES_IDS } = await import('../../src/adapters/roofline');
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b16: { p_peak: 2.7e13, b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
      aic_b8: { p_peak: 8.65e14, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
    });
    for (const opType of [undefined, 'MIX', 'unknown']) {
      const model = rooflineFromRows(arith, mem, hw, undefined, opType);
      expect(model!.series.map((s) => s.id)).toEqual(ROOFLINE_COMPUTE_SERIES_IDS);
      expect(model!.points.map((p) => p.id).sort()).toEqual(['aic_b8', 'aiv_simd_b16']);
    }
  });

  it('PR-VM-009b: cube Op Type drops AIV roofs and points', () => {
    const arith = [{
      aic_cube_fops: '1e6',
      'aic_time(us)': '1',
      aic_cube_fp16_ratio: '1',
      aiv_vec_fops: '1e6',
      'aiv_time(us)': '1',
      aiv_vec_fp32_ratio: '1',
    }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b16: { p_peak: 2.7e13, b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
      aic_b8: { p_peak: 8.65e14, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
    });
    const model = rooflineFromRows(arith, mem, hw, undefined, 'cube');
    expect(model).toBeDefined();
    expect(model!.series.map((s) => s.id)).toEqual([
      'aic-int16-fp16',
      'aic-int32-fp32',
      'aic-fp32',
      'aic-int8-fp8',
    ]);
    expect(model!.series.every((s) => s.group === 'aic')).toBe(true);
    expect(model!.points.map((p) => p.id)).toEqual(['aic_b8']);
    expect(model!.mixLabels.map((m) => m.label)).toEqual(['Cube_FP16']);
  });

  it('PR-VM-009b: unused-side Roofline JSON falls back to the visible-side GM point', () => {
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const vectorArith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const cubeArith = [{ aic_cube_fops: '2e6', 'aic_time(us)': '1', aic_cube_fp16_ratio: '1' }];
    const aicJson = JSON.stringify({
      category: 'Roofline',
      aic_b8: { p_peak: 8.65e14, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
    });
    const aivJson = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b32: { p_peak: 1.3e13, b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
    });
    const vector = rooflineFromRows(vectorArith, mem, aicJson, aicJson, 'vector');
    expect(vector?.points.map((p) => p.id)).toEqual(['gm']);
    expect(vector?.series.every((s) => s.group === 'aiv')).toBe(true);
    const cube = rooflineFromRows(cubeArith, mem, aivJson, aivJson, 'cube');
    expect(cube?.points.map((p) => p.id)).toEqual(['gm']);
    expect(cube?.series.every((s) => s.group === 'aic')).toBe(true);
  });

  it('PR-VM-009b: AiCore Op Type keeps both roof groups', () => {
    const arith = [{ aiv_vec_fops: '1e6', 'aiv_time(us)': '1', aiv_vec_fp32_ratio: '1' }];
    const mem = [{ 'read_main_memory_datas(KB)': '1024' }];
    const hw = JSON.stringify({
      category: 'Roofline',
      aiv_simd_b16: { p_peak: 2.7e13, b_peak: 1600, w: 1e9, t: 1e-3, q: 1e6 },
      aic_b8: { p_peak: 8.65e14, b_peak: 1600, w: 2e9, t: 2e-3, q: 2e6 },
    });
    const model = rooflineFromRows(arith, mem, hw, undefined, 'AiCore');
    expect(model!.series.some((s) => s.group === 'aiv')).toBe(true);
    expect(model!.series.some((s) => s.group === 'aic')).toBe(true);
    expect(model!.points.map((p) => p.id).sort()).toEqual(['aic_b8', 'aiv_simd_b16']);
  });
});
