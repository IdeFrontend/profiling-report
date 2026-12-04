/**
 * Speed Of Light view-model unit tests (DATA-60).
 * @covers PR-VM-030, PR-VM-030b, PR-ASIM-020
 */
import { describe, expect, it } from 'vitest';
import type { PipeOccupancyItem } from '../../src/domain/types';
import { adaptPayloads, pipeOccupancyFromRows } from '../../src/adapters/adaptRep';
import { adaptEmulate } from '../../src/adapters/adaptEmulate';
import {
  speedOfLightFromPipeOccupancy,
  speedOfLightFromRows,
  speedOfLightMemoryFromComputeRows,
  speedOfLightMemoryFromGm,
  speedOfLightMemoryFromRooflineTexts,
  speedOfLightModelFromBars,
} from '../../src/adapters/speedOfLight';

const enc = new TextEncoder();

function jsonl(...records: Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
}

function pipeItem(
  id: string,
  side: PipeOccupancyItem['side'],
  ratio: number,
): PipeOccupancyItem {
  return { id, label: id, ratio, colorKey: id, side };
}

describe('speedOfLight (DATA-60)', () => {
  it('PR-VM-030: compute All pipes read aic_cube_ratio / aiv_vec_ratio in cube, vector order', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl({
          category: 'PipeUtilization',
          aic_cube_ratio: 0.5,
          aiv_vec_ratio: 0.25,
        }),
      ),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.5 },
        { id: 'vector', ratio: 0.25 },
      ],
    });
  });

  it('PR-VM-030: compute SOL pipes read PipeUtilization.csv, not the UI-55 hist projection', () => {
    const adapted = adaptPayloads({
      'PipeUtilization.csv': enc.encode(
        'block_id,aic_cube_ratio,aiv_vec_ratio\n0,0.5,0.4',
      ),
      'PipeUtilizationHist.csv': enc.encode(
        [
          'PipeName,CoreName,Utilization',
          'CUBE,AIC,20.0',
          'VEC,AIV0,30.0',
          'VEC,AIV1,35.0',
        ].join('\n'),
      ),
    });
    // The details panel keeps its hist-preferred UI-55 occupancy…
    expect(adapted.reportModel.pipeOccupancy.find((p) => p.id === 'cube')?.ratio).toBeCloseTo(0.2, 10);
    // …but the compute SOL bars must agree with the same block's PipeUtilization.csv row.
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.5 },
        { id: 'vector', ratio: 0.4 },
      ],
    });
    // The detail tab stays hidden, but the raw CSV text survives for block-scope SOL.
    expect(adapted.reportModel.computeTables.map((t) => t.fileName)).not.toContain('PipeUtilization.csv');
    expect(adapted.reportModel.csvTexts['PipeUtilization.csv']).toContain('0,0.5,0.4');
  });

  it('PR-VM-030: the CSV GM fallback averages per-row aic + aiv sums', () => {
    const bar = speedOfLightMemoryFromComputeRows(
      [
        {
          'aic_main_mem_read_bw(GB/s)': '100',
          'aiv_main_mem_read_bw(GB/s)': 'NA',
          'aic_main_mem_write_bw(GB/s)': '50',
          'aiv_main_mem_write_bw(GB/s)': 'NA',
        },
        {
          'aic_main_mem_read_bw(GB/s)': 'NA',
          'aiv_main_mem_read_bw(GB/s)': '100',
          'aic_main_mem_write_bw(GB/s)': 'NA',
          'aiv_main_mem_write_bw(GB/s)': '50',
        },
      ],
      { peakGBs: 1600 },
    );
    // Each row totals 100 read / 50 write; the All mean must not add the two row means.
    expect(bar).toMatchObject({ achieved: 150, peak: 1600, ratio: 0.09375, level: 'GM' });
  });

  it('PR-VM-030: the CSV GM fallback counts each side once when both alias spellings exist', () => {
    const bar = speedOfLightMemoryFromComputeRows(
      [
        {
          'aic_main_mem_read_bw(GB/s)': '400',
          'aic_main_mem_read_bw': '400',
          'aiv_main_mem_read_bw(GB/s)': '0',
          'aiv_main_mem_read_bw': '0',
          'aic_main_mem_write_bw(GB/s)': '400',
          'aic_main_mem_write_bw': '400',
          'aiv_main_mem_write_bw(GB/s)': '0',
          'aiv_main_mem_write_bw': '0',
        },
      ],
      { peakGBs: 1600 },
    );
    expect(bar).toMatchObject({ ratio: 0.5, achieved: 800, peak: 1600, level: 'GM' });
  });

  it('PR-VM-030: compute All memory takes the max non-NA usage-rate path, not the aggregate', () => {
    const bar = speedOfLightMemoryFromComputeRows([
      {
        'GM_to_L1_bw_usage_rate(%)': '40',
        'L0C_to_GM_bw_usage_rate(%)': 'NA',
        'UB_to_GM_bw_usage_rate(%)': '75.5',
        'aicore_gm_bw_usage_rate(%)': '99',
      },
    ]);
    expect(bar).toMatchObject({
      id: 'memory',
      level: 'UB → GM',
      levelId: 'UB_to_GM_bw_usage_rate(%)',
    });
    expect(bar!.ratio).toBeCloseTo(0.755, 12);
    // A percent path is not bandwidth-based: no raw achieved / peak.
    expect(bar!.achieved).toBeUndefined();
    expect(bar!.peak).toBeUndefined();

    // The aggregate is excluded, so it cannot become the winner by itself.
    expect(
      speedOfLightMemoryFromComputeRows([
        { 'aicore_gm_bw_usage_rate(%)': '99' },
      ]),
    ).toBeUndefined();
  });

  it('PR-VM-030: per-path rows average before the max pick', () => {
    expect(
      speedOfLightMemoryFromComputeRows([
        { 'GM_to_UB_bw_usage_rate(%)': '40' },
        { 'GM_to_UB_bw_usage_rate(%)': '60' },
      ]),
    ).toEqual({
      id: 'memory',
      ratio: 0.5,
      level: 'GM → UB',
      levelId: 'GM_to_UB_bw_usage_rate(%)',
    });
  });

  it('PR-VM-030: a negative usage-rate cell never wins over the GM fallback', () => {
    expect(
      speedOfLightMemoryFromComputeRows(
        [{ 'GM_to_UB_bw_usage_rate(%)': '-40' }],
        { gmReadBw: 600, gmWriteBw: 600, peakGBs: 1600 },
      ),
    ).toEqual({
      id: 'memory',
      ratio: 0.75,
      achieved: 1200,
      peak: 1600,
      level: 'GM',
    });
    // Negative only, no GM data: no bar rather than a negative ratio.
    expect(
      speedOfLightMemoryFromComputeRows([{ 'GM_to_UB_bw_usage_rate(%)': '-40' }]),
    ).toBeUndefined();
  });

  it('PR-VM-030: compute All GM fallback = (read + write) / theoretical peak', () => {
    expect(
      speedOfLightMemoryFromComputeRows([], {
        gmReadBw: 800,
        gmWriteBw: 400,
        peakGBs: 1600,
      }),
    ).toEqual({ id: 'memory', ratio: 0.75, achieved: 1200, peak: 1600, level: 'GM' });

    // Missing / 0 / negative theoretical peak falls back to the product 1600.
    expect(
      speedOfLightMemoryFromComputeRows([], {
        gmReadBw: 1600,
        gmWriteBw: 400,
        peakGBs: 0,
      }),
    ).toEqual({ id: 'memory', ratio: 1.25, achieved: 2000, peak: 1600, level: 'GM' });
    expect(
      speedOfLightMemoryFromComputeRows([], {
        gmReadBw: 800,
        gmWriteBw: 400,
        peakGBs: -100,
      }),
    ).toMatchObject({ ratio: 0.75, peak: 1600 });

    // A half pair is not a measurement: the GM fallback declines so the caller
    // can fall through to a complete source instead of painting a 0 direction.
    expect(speedOfLightMemoryFromComputeRows([], { gmReadBw: 800 })).toBeUndefined();
    expect(speedOfLightMemoryFromGm(400, undefined, 1600)).toBeUndefined();
    expect(speedOfLightMemoryFromGm(undefined, 400, 1600)).toBeUndefined();
    // A reported non-positive compute theoretical peak uses the 1600 default
    // (DATA-6); emulate per-level peaks have no default.
    expect(speedOfLightMemoryFromGm(400, 400, 0)).toMatchObject({
      ratio: 0.5,
      peak: 1600,
    });

    // NA / blank are absent, never 0: no fallback data means no Memory bar.
    expect(
      speedOfLightMemoryFromComputeRows([
        {
          'aic_main_mem_read_bw(GB/s)': 'NA',
          'aic_main_mem_write_bw(GB/s)': '',
        },
      ]),
    ).toBeUndefined();
  });

  it('PR-VM-030: negative GM bandwidth is invalid telemetry', () => {
    // The negative direction is absent, leaving a half pair: no bar.
    expect(speedOfLightMemoryFromGm(-5, 10, 1600)).toBeUndefined();
    expect(speedOfLightMemoryFromGm(-5, -5, 1600)).toBeUndefined();
    // A real 0 stays valid and does not erase the other direction.
    expect(speedOfLightMemoryFromGm(0, 10, 1600)).toMatchObject({
      ratio: 0.00625,
    });
  });

  it('PR-VM-030: a Memory category with only NA still falls back to the summary GM sum', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl(
          {
            category: 'OpInfoSummary',
            'aicore_gm_bw_theoretical(GB/s)': 1600,
            'aicore_gm_read_bw(GB/s)': 800,
            'aicore_gm_write_bw(GB/s)': 400,
          },
          {
            category: 'Memory',
            'GM_to_UB_bw_usage_rate(%)': 'NA',
          },
        ),
      ),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [{ id: 'memory', ratio: 0.75, achieved: 1200, peak: 1600, level: 'GM' }],
    });
  });

  it('PR-VM-030: compute block rebuilds every bar from its own rows (read + write GM)', () => {
    const blockPipe = [{ 'aic_cube_ratio': '0.6', 'aiv_vec_ratio': '0.7' }];
    const blockMemory = [
      {
        'aic_main_mem_read_bw(GB/s)': '100',
        'aiv_main_mem_read_bw(GB/s)': '300',
        'aic_main_mem_write_bw(GB/s)': '200',
        'aiv_main_mem_write_bw(GB/s)': '100',
      },
    ];
    expect(
      speedOfLightFromRows(pipeOccupancyFromRows(blockPipe), blockMemory),
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.6 },
        { id: 'vector', ratio: 0.7 },
        { id: 'memory', ratio: 0.4375, achieved: 700, peak: 1600, level: 'GM' },
      ],
    });

    // A per-path usage rate is preferred over the GM fallback.
    expect(
      speedOfLightFromRows(pipeOccupancyFromRows(blockPipe), [
        { 'GM_to_UB_bw_usage_rate(%)': '55' },
      ]),
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.6 },
        { id: 'vector', ratio: 0.7 },
        {
          id: 'memory',
          ratio: 0.55,
          level: 'GM → UB',
          levelId: 'GM_to_UB_bw_usage_rate(%)',
        },
      ],
    });

    // No row for a bar means that bar is omitted (never the All value).
    expect(speedOfLightFromRows(pipeOccupancyFromRows(blockPipe), [])).toEqual({
      bars: [
        { id: 'cube', ratio: 0.6 },
        { id: 'vector', ratio: 0.7 },
      ],
    });
    expect(speedOfLightFromRows([], blockMemory)).toEqual({
      bars: [{ id: 'memory', ratio: 0.4375, achieved: 700, peak: 1600, level: 'GM' }],
    });

    // A block-scope peak is forwarded into the bars instead of the 1600 default.
    expect(
      speedOfLightFromRows(pipeOccupancyFromRows(blockPipe), blockMemory, {
        peakGBs: 2000,
      }),
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.6 },
        { id: 'vector', ratio: 0.7 },
        { id: 'memory', ratio: 0.35, achieved: 700, peak: 2000, level: 'GM' },
      ],
    });
  });

  it('PR-VM-030: adaptPayloads CSV All reads usage rates without ArithmeticUtilization', () => {
    const adapted = adaptPayloads({
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        {
          id: 'memory',
          ratio: 0.4,
          level: 'GM → UB',
          levelId: 'GM_to_UB_bw_usage_rate(%)',
        },
      ],
    });
  });

  it('PR-VM-030: classic CSV fallback uses the summary theoretical peak, not 1600', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl({
          category: 'OpInfoSummary',
          'aicore_gm_bw_theoretical(GB/s)': 2000,
        }),
      ),
      'Memory.csv': enc.encode(
        [
          'block_id,aic_main_mem_read_bw(GB/s),aiv_main_mem_read_bw(GB/s),aic_main_mem_write_bw(GB/s),aiv_main_mem_write_bw(GB/s)',
          '0,400,300,200,100',
        ].join('\n'),
      ),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [{ id: 'memory', ratio: 0.5, achieved: 1000, peak: 2000, level: 'GM' }],
    });
  });

  it('PR-VM-030: a Memory.csv path rate outranks the summary GM values', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl({
          category: 'OpInfoSummary',
          'aicore_gm_read_bw(GB/s)': 600,
          'aicore_gm_write_bw(GB/s)': 600,
          'aicore_gm_bw_theoretical(GB/s)': 1600,
        }),
      ),
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
    });
    // The old order returned the summary GM bar (0.75) and never read the CSV.
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        {
          id: 'memory',
          ratio: 0.4,
          level: 'GM → UB',
          levelId: 'GM_to_UB_bw_usage_rate(%)',
        },
      ],
    });
  });

  it('PR-VM-030: a summary Memory category keeps All off the CSV path rates', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl(
          { category: 'Memory', 'aic_main_mem_read_bw(GB/s)': 400 },
          {
            category: 'OpInfoSummary',
            'aicore_gm_read_bw(GB/s)': 600,
            'aicore_gm_write_bw(GB/s)': 600,
            'aicore_gm_bw_theoretical(GB/s)': 1600,
          },
        ),
      ),
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
    });
    // All reads the summary category; the CSV path rate is a classic-`.rep` fallback.
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [{ id: 'memory', ratio: 0.75, achieved: 1200, peak: 1600, level: 'GM' }],
    });
  });

  it('PR-VM-030: a present-but-NA summary Memory category suppresses CSV path rates', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl({ category: 'Memory', 'GM_to_UB_bw_usage_rate(%)': 'NA' }),
      ),
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
    });
    // The category exists, so All never falls back to the CSV path rates.
    expect(adapted.reportModel.speedOfLight).toBeUndefined();
  });

  it('PR-VM-030: a summary half pair falls through to a complete Memory.csv pair', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl({
          category: 'OpInfoSummary',
          'aicore_gm_read_bw(GB/s)': 400,
          'aicore_gm_bw_theoretical(GB/s)': 1600,
        }),
      ),
      'Memory.csv': enc.encode(
        'block_id,aic_main_mem_read_bw(GB/s),aiv_main_mem_read_bw(GB/s),aic_main_mem_write_bw(GB/s),aiv_main_mem_write_bw(GB/s)\n0,400,0,0,400',
      ),
    });
    // The summary write direction is absent, so its GM bar declines and the
    // complete CSV pair paints 800 / 1600 instead of a 400 / 1600 half pair.
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [{ id: 'memory', ratio: 0.5, achieved: 800, peak: 1600, level: 'GM' }],
    });
  });

  it('PR-VM-030b: emulate Vector uses the max of AIV0 / AIV1, never the average', () => {
    expect(
      speedOfLightFromPipeOccupancy([
        pipeItem('cube', 'aic', 0.2),
        pipeItem('vector', 'aiv0', 0.3),
        pipeItem('vector', 'aiv1', 0.7),
      ]),
    ).toEqual([
      { id: 'cube', ratio: 0.2 },
      { id: 'vector', ratio: 0.7 },
    ]);
    // One vector core present: use it as-is.
    expect(speedOfLightFromPipeOccupancy([pipeItem('vector', 'aiv1', 0.7)])).toEqual([
      { id: 'vector', ratio: 0.7 },
    ]);
    // No vector core: omit the bar.
    expect(speedOfLightFromPipeOccupancy([pipeItem('cube', 'aic', 0.2)])).toEqual([
      { id: 'cube', ratio: 0.2 },
    ]);
  });

  it('PR-VM-030b: emulate Memory duration-weights per level, takes the max ratio, keeps GiB/s', () => {
    const bar = speedOfLightMemoryFromRooflineTexts({
      pointsCsv: [
        'Unit,MemoryLevel,DurationTicks,ThroughputGBs',
        'AIV,SIMT-UB,10,100',
        'AIV,SIMT-UB,30,300',
        'AIV,SIMT-OUT,4,800',
        'AIV,SIMT-OUT,,1000',
        'AIC,CUBE-L0,10,100',
        'AIV,SIMD-UB,1,100',
      ].join('\n'),
      bandwidthCsv: [
        'Unit,MemoryLevel,PeakGBs',
        'AIV,SIMT-UB,1000',
        'AIV,SIMT-OUT,2000',
        'AIC,CUBE-L0,500',
        // A 0 peak is not a usable peak: SIMD-UB is skipped entirely.
        'AIV,SIMD-UB,0',
      ].join('\n'),
    });
    // SIMT-UB: (100*10 + 300*30) / 40 = 250 -> 0.25.
    // SIMT-OUT: the missing-duration row is ignored while a weighted row exists -> 800 -> 0.4.
    // CUBE-L0: 100 -> 0.2.
    expect(bar).toEqual({
      id: 'memory',
      ratio: 0.4,
      achieved: 800,
      peak: 2000,
      level: 'SIMT-OUT',
    });
  });

  it('PR-VM-030b: emulate skips a level with no positive DurationTicks (no simple mean)', () => {
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv: [
          'Unit,MemoryLevel,DurationTicks,ThroughputGBs',
          'AIV,SIMT-UB,,100',
          'AIV,SIMT-UB,0,300',
          'AIV,SIMT-UB,-5,500',
        ].join('\n'),
        bandwidthCsv: 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,200',
      }),
    ).toBeUndefined();

    // A skipped level must not hide another level that has a positive duration.
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv: [
          'Unit,MemoryLevel,DurationTicks,ThroughputGBs',
          'AIV,SIMT-UB,,100',
          'AIV,SIMT-OUT,4,800',
          'AIV,SIMT-OUT,,1000',
        ].join('\n'),
        bandwidthCsv: [
          'Unit,MemoryLevel,PeakGBs',
          'AIV,SIMT-UB,200',
          'AIV,SIMT-OUT,2000',
        ].join('\n'),
      }),
    ).toEqual({
      id: 'memory',
      ratio: 0.4,
      achieved: 800,
      peak: 2000,
      level: 'SIMT-OUT',
    });
  });

  it('PR-VM-030b: emulate duplicate Unit + MemoryLevel peaks keep the maximum', () => {
    const pointsCsv = 'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,10,100';
    const expected = {
      id: 'memory',
      ratio: 0.05,
      achieved: 100,
      peak: 2000,
      level: 'SIMT-UB',
    };
    // Ascending and descending duplicates must both keep the max, not the last row.
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv,
        bandwidthCsv: [
          'Unit,MemoryLevel,PeakGBs',
          'AIV,SIMT-UB,1000',
          'AIV,SIMT-UB,2000',
        ].join('\n'),
      }),
    ).toEqual(expected);
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv,
        bandwidthCsv: [
          'Unit,MemoryLevel,PeakGBs',
          'AIV,SIMT-UB,2000',
          'AIV,SIMT-UB,1000',
        ].join('\n'),
      }),
    ).toEqual(expected);
  });

  it('PR-VM-030b: emulate Memory respects the roofline gate and positive peaks only', () => {
    const pointsCsv = 'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,1,100';
    const bandwidthCsv = 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,200';
    // Absent AnalysisState still adapts.
    expect(
      speedOfLightMemoryFromRooflineTexts({ pointsCsv, bandwidthCsv }),
    ).toMatchObject({ ratio: 0.5, level: 'SIMT-UB' });
    // Packed AnalysisState: the latest roofline row must pass.
    expect(
      speedOfLightMemoryFromRooflineTexts({
        analysisState: 'AnalysisName,AnalysisPassed\nroofline,1\n',
        pointsCsv,
        bandwidthCsv,
      }),
    ).toMatchObject({ ratio: 0.5 });
    expect(
      speedOfLightMemoryFromRooflineTexts({
        analysisState: 'AnalysisName,AnalysisPassed\nroofline,0\n',
        pointsCsv,
        bandwidthCsv,
      }),
    ).toBeUndefined();
    // NA / missing / 0 peaks are not joined.
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv,
        bandwidthCsv: 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,NA',
      }),
    ).toBeUndefined();
    expect(
      speedOfLightMemoryFromRooflineTexts({ pointsCsv, bandwidthCsv: 'Unit,MemoryLevel,PeakGBs' }),
    ).toBeUndefined();
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv,
        bandwidthCsv: 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,0',
      }),
    ).toBeUndefined();
    // A real zero throughput over a positive peak is a valid 0 ratio.
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv: 'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,1,0',
        bandwidthCsv,
      }),
    ).toEqual({ id: 'memory', ratio: 0, achieved: 0, peak: 200, level: 'SIMT-UB' });
  });

  it('PR-VM-030: ratios stay raw (unclamped)', () => {
    expect(speedOfLightFromPipeOccupancy([pipeItem('cube', 'cube', 1.25)])).toEqual([
      { id: 'cube', ratio: 1.25 },
    ]);
    expect(
      speedOfLightMemoryFromComputeRows([{ 'GM_to_L1_bw_usage_rate(%)': '150' }]),
    ).toMatchObject({ ratio: 1.5 });
    expect(
      speedOfLightMemoryFromComputeRows([], {
        gmReadBw: 1000,
        gmWriteBw: 1000,
        peakGBs: 1600,
      }),
    ).toMatchObject({ ratio: 1.25, achieved: 2000, peak: 1600 });
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv: 'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,1,3000',
        bandwidthCsv: 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,1000',
      }),
    ).toMatchObject({ ratio: 3 });
  });

  it('PR-VM-030b: negative ThroughputGBs is invalid telemetry', () => {
    expect(
      speedOfLightMemoryFromRooflineTexts({
        pointsCsv: 'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,10,-500',
        bandwidthCsv: 'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,1000',
      }),
    ).toBeUndefined();
  });

  it('PR-VM-030: no usable data omits the model and every bar', () => {
    expect(speedOfLightFromRows([], [])).toBeUndefined();
    expect(
      speedOfLightFromRows(pipeOccupancyFromRows([{ aic_mte2_ratio: '0.5' }]), []),
    ).toBeUndefined();
    expect(speedOfLightModelFromBars([])).toBeUndefined();
    expect(speedOfLightModelFromBars([undefined, null])).toBeUndefined();
    expect(adaptPayloads({}).reportModel.speedOfLight).toBeUndefined();
  });

  it('PR-VM-030: adaptPayloads wires the summary.jsonl All model', () => {
    const adapted = adaptPayloads({
      'summary.jsonl': enc.encode(
        jsonl(
          {
            category: 'OpInfoSummary',
            'aicore_gm_bw_theoretical(GB/s)': 1600,
            'aicore_gm_read_bw(GB/s)': 800,
            'aicore_gm_write_bw(GB/s)': 400,
          },
          {
            category: 'PipeUtilization',
            aic_cube_ratio: 0.5,
            aiv_vec_ratio: 0.25,
          },
          {
            category: 'Memory',
            'GM_to_UB_bw_usage_rate(%)': 62.5,
            'aicore_gm_bw_usage_rate(%)': 80,
          },
        ),
      ),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.5 },
        { id: 'vector', ratio: 0.25 },
        {
          id: 'memory',
          ratio: 0.625,
          level: 'GM → UB',
          levelId: 'GM_to_UB_bw_usage_rate(%)',
        },
      ],
    });
  });

  it('PR-VM-030: adaptPayloads falls back to the CSV All model', () => {
    const adapted = adaptPayloads({
      'PipeUtilization.csv': enc.encode(
        'block_id,aic_cube_ratio,aiv_vec_ratio\n0,0.5,0.25',
      ),
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
    });
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.5 },
        { id: 'vector', ratio: 0.25 },
        {
          id: 'memory',
          ratio: 0.4,
          level: 'GM → UB',
          levelId: 'GM_to_UB_bw_usage_rate(%)',
        },
      ],
    });
  });

  it('PR-ASIM-020: adaptEmulate wires AIV0 / AIV1 max and the gated roofline Memory bar', () => {
    const payloads = (analysisState?: string): Record<string, Uint8Array> => {
      const out: Record<string, Uint8Array> = {
        'manifest.json': enc.encode(
          JSON.stringify({ profile: 'emulate', schemaVersion: 1 }),
        ),
        'PipeUtilizationHist.csv': enc.encode(
          [
            'PipeName,CoreName,Utilization',
            'Cube,aic,0.2',
            'Vector,aiv0,0.3',
            'Vector,aiv1,0.7',
          ].join('\n'),
        ),
        'RooflinePoints.csv': enc.encode(
          'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,10,500',
        ),
        'RooflineBandwidthPeaks.csv': enc.encode(
          'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,1000',
        ),
      };
      if (analysisState != null) out['AnalysisState.csv'] = enc.encode(analysisState);
      return out;
    };

    const passed = adaptEmulate(
      payloads('AnalysisName,AnalysisPassed\nroofline,1\n'),
    );
    // GiB/s achieved / peak, All only; the pipe bars do not depend on the gate.
    expect(passed.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.2 },
        { id: 'vector', ratio: 0.7 },
        { id: 'memory', ratio: 0.5, achieved: 500, peak: 1000, level: 'SIMT-UB' },
      ],
    });
    // No SOL capability: the section still mounts on roofline points only.
    expect((passed.capabilities ?? []).map(String)).not.toContain('speedOfLight');

    // The failed roofline gate drops only the Memory bar.
    expect(
      adaptEmulate(payloads('AnalysisName,AnalysisPassed\nroofline,0\n')).reportModel
        .speedOfLight,
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.2 },
        { id: 'vector', ratio: 0.7 },
      ],
    });

    // Absent AnalysisState still adapts the Memory bar.
    expect(adaptEmulate(payloads()).reportModel.speedOfLight).toMatchObject({
      bars: [
        { id: 'cube', ratio: 0.2 },
        { id: 'vector', ratio: 0.7 },
        { id: 'memory', ratio: 0.5, level: 'SIMT-UB' },
      ],
    });
  });

  it('PR-ASIM-020: adaptEmulate without pipe or roofline rows omits speedOfLight', () => {
    const manifest = enc.encode(
      JSON.stringify({ profile: 'emulate', schemaVersion: 1 }),
    );
    expect(
      adaptEmulate({ 'manifest.json': manifest }).reportModel.speedOfLight,
    ).toBeUndefined();

    // roofline.json alone cannot produce Memory SOL (the builder reads the CSV pair).
    expect(
      adaptEmulate({
        'manifest.json': manifest,
        'roofline.json': enc.encode('{}'),
      }).reportModel.speedOfLight,
    ).toBeUndefined();

    // Compute `Memory.csv` is never read for emulate.
    expect(
      adaptEmulate({
        'manifest.json': manifest,
        'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,40'),
      }).reportModel.speedOfLight,
    ).toBeUndefined();
  });
});
