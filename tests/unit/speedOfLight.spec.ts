/**
 * Speed Of Light view-model unit tests (DATA-65 / issue #384).
 * The three metrics come from the producer's `SpeedOfLightData.csv` and are
 * never derived from Roofline, pipe-utilization, or memory rows. Only the
 * emulate profile produces SOL; npu-compute reports never carry it.
 * @covers PR-VM-030, PR-VM-030b, PR-VM-030c, PR-ASIM-024
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { adaptPayloads } from '../../src/adapters/adaptRep';
import { adaptEmulate } from '../../src/adapters/adaptEmulate';
import {
  speedOfLightAnalysisPassed,
  speedOfLightFromSources,
} from '../../src/adapters/speedOfLight';
import { loadReportSource } from '../../src/index';

const enc = new TextEncoder();

function solCsv(...rows: string[]): string {
  return ['SolType,SolThroughput', ...rows].join('\n');
}

const manifest = (): Uint8Array =>
  enc.encode(JSON.stringify({ profile: 'emulate', schemaVersion: 1 }));

describe('speedOfLight (DATA-65 / #384)', () => {
  it('PR-VM-030: parses Cube / Vector / Memory from SpeedOfLightData.csv in canonical order', () => {
    const model = speedOfLightFromSources({
      dataCsv: solCsv('MEMORY,64.0', 'CUBE,78.0', 'VECTOR,52.5'),
    });
    // CSV row order never drives the card order; SolThroughput is a percent.
    expect(model).toEqual({
      bars: [
        { id: 'cube', ratio: 0.78 },
        { id: 'vector', ratio: 0.525 },
        { id: 'memory', ratio: 0.64 },
      ],
    });
  });

  it('PR-VM-030: a missing metric has no row and is omitted (never a 0 sentinel)', () => {
    expect(
      speedOfLightFromSources({ dataCsv: solCsv('CUBE,50.0') }),
    ).toEqual({ bars: [{ id: 'cube', ratio: 0.5 }] });
    // A real 0 is valid data and stays on the card.
    expect(
      speedOfLightFromSources({ dataCsv: solCsv('CUBE,0', 'VECTOR,0.0') }),
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0 },
        { id: 'vector', ratio: 0 },
      ],
    });
  });

  it('PR-VM-030b: NA / blank / non-numeric / negative cells are omitted; no row → no model', () => {
    expect(
      speedOfLightFromSources({
        dataCsv: solCsv('CUBE,NA', 'VECTOR,', 'MEMORY,not-a-number'),
      }),
    ).toBeUndefined();
    expect(
      speedOfLightFromSources({ dataCsv: solCsv('CUBE,-5') }),
    ).toBeUndefined();
    expect(speedOfLightFromSources({ dataCsv: solCsv('BOGUS,50') })).toBeUndefined();
    expect(speedOfLightFromSources({ dataCsv: 'SolType,SolThroughput' })).toBeUndefined();
    expect(speedOfLightFromSources({})).toBeUndefined();
    expect(speedOfLightFromSources({ dataCsv: '' })).toBeUndefined();
  });

  it('PR-VM-030: header spelling is tolerant; the last finite row per metric wins', () => {
    expect(
      speedOfLightFromSources({
        dataCsv: 'soltype,solthroughput\ncube,10\nvector,20\nmemory,30',
      }),
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.1 },
        { id: 'vector', ratio: 0.2 },
        { id: 'memory', ratio: 0.3 },
      ],
    });
    // The producer contract is one row per SolType; a duplicate keeps the last
    // finite value instead of blending snapshots.
    expect(
      speedOfLightFromSources({ dataCsv: solCsv('CUBE,10', 'CUBE,90') }),
    ).toEqual({ bars: [{ id: 'cube', ratio: 0.9 }] });
  });

  it('PR-VM-030: the raw ratio stays unclamped (a producer above 100% is kept)', () => {
    expect(
      speedOfLightFromSources({ dataCsv: solCsv('CUBE,150.0') }),
    ).toEqual({ bars: [{ id: 'cube', ratio: 1.5 }] });
  });

  it('PR-VM-030b: a packed AnalysisState gates the snapshot; absent still adapts', () => {
    expect(speedOfLightAnalysisPassed(undefined)).toBe(false);
    expect(
      speedOfLightAnalysisPassed('AnalysisName,AnalysisPassed\nspeed_of_light,1\n'),
    ).toBe(true);
    expect(
      speedOfLightAnalysisPassed('AnalysisName,AnalysisPassed\nspeed_of_light,0\n'),
    ).toBe(false);
    // The latest row for the analyzer is the one that counts.
    expect(
      speedOfLightAnalysisPassed(
        [
          'AnalysisName,AnalysisPassed',
          'speed_of_light,1',
          'speed_of_light,0',
        ].join('\n'),
      ),
    ).toBe(false);
    // An AnalysisState without a speed_of_light row cannot prove the run passed.
    expect(
      speedOfLightAnalysisPassed('AnalysisName,AnalysisPassed\nroofline,1\n'),
    ).toBe(false);

    const dataCsv = solCsv('CUBE,50');
    // Absent AnalysisState: row presence is the producer's success signal.
    expect(speedOfLightFromSources({ dataCsv })).toEqual({
      bars: [{ id: 'cube', ratio: 0.5 }],
    });
    expect(
      speedOfLightFromSources({
        dataCsv,
        analysisState: 'AnalysisName,AnalysisPassed\nspeed_of_light,1\n',
      }),
    ).toEqual({ bars: [{ id: 'cube', ratio: 0.5 }] });
    expect(
      speedOfLightFromSources({
        dataCsv,
        analysisState: 'AnalysisName,AnalysisPassed\nspeed_of_light,0\n',
      }),
    ).toBeUndefined();
  });

  it('PR-VM-030c: npu-compute never emits SOL — even a packed SpeedOfLightData.csv is ignored', () => {
    const adapted = adaptPayloads({
      // npu_emulate is the only producer of this table (issue #384). A compute
      // pack that happened to carry it must still render no SOL section, and a
      // passing AnalysisState must not change that.
      'SpeedOfLightData.csv': enc.encode(solCsv('CUBE,78', 'VECTOR,52.5', 'MEMORY,64')),
      'AnalysisState.csv': enc.encode('AnalysisName,AnalysisPassed\nspeed_of_light,1\n'),
      // Old derivation sources: none may create bars either.
      'summary.jsonl': enc.encode(
        [
          JSON.stringify({
            category: 'PipeUtilization',
            aic_cube_ratio: 0.1,
            aiv_vec_ratio: 0.2,
          }),
          JSON.stringify({
            category: 'Memory',
            'GM_to_UB_bw_usage_rate(%)': 99,
          }),
          JSON.stringify({
            category: 'OpInfoSummary',
            'aicore_gm_read_bw(GB/s)': 999,
            'aicore_gm_write_bw(GB/s)': 999,
          }),
        ].join('\n'),
      ),
      'Memory.csv': enc.encode('block_id,GM_to_UB_bw_usage_rate(%)\n0,88'),
      'PipeUtilization.csv': enc.encode('block_id,aic_cube_ratio,aiv_vec_ratio\n0,0.7,0.8'),
    });
    expect(adapted.reportModel.speedOfLight).toBeUndefined();
  });

  it('PR-ASIM-024: adaptEmulate reads SpeedOfLightData.csv and ignores PIPE / Roofline inputs', () => {
    const base: Record<string, Uint8Array> = {
      'manifest.json': manifest(),
      'SpeedOfLightData.csv': enc.encode(solCsv('CUBE,20', 'VECTOR,70', 'MEMORY,50')),
      // Old derivation sources: none may influence the bars.
      'PipeUtilizationHist.csv': enc.encode(
        [
          'PipeName,CoreName,Utilization',
          'Cube,aic,0.9',
          'Vector,aiv0,0.95',
          'Vector,aiv1,0.99',
        ].join('\n'),
      ),
      'RooflinePoints.csv': enc.encode(
        'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,10,900',
      ),
      'RooflineBandwidthPeaks.csv': enc.encode(
        'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,1000',
      ),
    };
    expect(adaptEmulate(base).reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.2 },
        { id: 'vector', ratio: 0.7 },
        { id: 'memory', ratio: 0.5 },
      ],
    });
    // No SOL capability: the section is carrier-gated, not capability-gated.
    expect((adaptEmulate(base).capabilities ?? []).map(String)).not.toContain('speedOfLight');
  });

  it('PR-ASIM-024: adaptEmulate without SpeedOfLightData.csv omits the model', () => {
    expect(
      adaptEmulate({ 'manifest.json': manifest() }).reportModel.speedOfLight,
    ).toBeUndefined();
    // Pipe occupancy and Roofline rows alone cannot produce SOL anymore.
    expect(
      adaptEmulate({
        'manifest.json': manifest(),
        'PipeUtilizationHist.csv': enc.encode(
          'PipeName,CoreName,Utilization\nCube,aic,0.9\nVector,aiv0,0.95',
        ),
        'RooflinePoints.csv': enc.encode(
          'Unit,MemoryLevel,DurationTicks,ThroughputGBs\nAIV,SIMT-UB,10,900',
        ),
        'RooflineBandwidthPeaks.csv': enc.encode(
          'Unit,MemoryLevel,PeakGBs\nAIV,SIMT-UB,1000',
        ),
        'roofline.json': enc.encode('{}'),
      }).reportModel.speedOfLight,
    ).toBeUndefined();
  });

  it('PR-ASIM-024: adaptEmulate gates the CSV on the packed AnalysisState', () => {
    const payloads = (analysisState: string): Record<string, Uint8Array> => ({
      'manifest.json': manifest(),
      'SpeedOfLightData.csv': enc.encode(solCsv('CUBE,20', 'VECTOR,70')),
      'AnalysisState.csv': enc.encode(analysisState),
    });
    expect(
      adaptEmulate(payloads('AnalysisName,AnalysisPassed\nspeed_of_light,1\n'))
        .reportModel.speedOfLight,
    ).toEqual({
      bars: [
        { id: 'cube', ratio: 0.2 },
        { id: 'vector', ratio: 0.7 },
      ],
    });
    expect(
      adaptEmulate(payloads('AnalysisName,AnalysisPassed\nspeed_of_light,0\n'))
        .reportModel.speedOfLight,
    ).toBeUndefined();
  });

  it('PR-ASIM-024: committed emulate demo fixture ships SpeedOfLightData.csv rows', () => {
    const bytes = new Uint8Array(
      readFileSync(resolve(__dirname, '../../data/simt_gather_1d_roofline.npu-rep')),
    );
    const adapted = loadReportSource(bytes);
    expect(adapted.reportModel.profile).toBe('emulate');
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.185 },
        { id: 'vector', ratio: 0.61 },
        { id: 'memory', ratio: 0.4725 },
      ],
    });
    // Carrier-gated: the SOL section needs no capability flag.
    expect((adapted.capabilities ?? []).map(String)).not.toContain('speedOfLight');
  });
});
