/**
 * Sub-Core Utilization (#181) — UnitUtilization → per-core CounterTrack.
 * @see specs/core/adapt-emulate.spec.md PR-ASIM-022
 */
import { describe, expect, it } from 'vitest';
import { adaptEmulate } from '../../src/index';
import {
  samplesToUtilCounterPoints,
  SUBCORE_UTIL_Y_MAX,
  unitUtilizationSeriesFromPayloads,
} from '../../src/adapters/unitUtilizationEmulate';
import { occupancyBarColor } from '../../src/domain/laneColors';
import type { SwimlaneModel, SwimThread } from '../../src/domain/types';

const enc = new TextEncoder();

function emulateManifest(): string {
  return JSON.stringify({ profile: 'emulate', schemaVersion: 1, producer: 'npu_emulate' });
}

function minimalTraceUs(): string {
  return JSON.stringify({
    traceEvents: [{ ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 100 }],
  });
}

function findCore(model: SwimlaneModel | null | undefined, name: string): SwimThread | undefined {
  if (!model) return undefined;
  const walk = (nodes: SwimThread[]): SwimThread | undefined => {
    for (const n of nodes) {
      if (n.name === name && n.children) return n;
      if (n.children) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  for (const p of model.processes) {
    const hit = walk(p.threads);
    if (hit) return hit;
  }
  return undefined;
}

function unitSeries(core: SwimThread | undefined, label: string) {
  const unit = core?.children?.find((c) => c.name === label);
  return unit?.counter ?? unit?.counterSeries?.[0];
}

describe('unitUtilizationEmulate', () => {
  it('samplesToUtilCounterPoints collapses same-tick last and keeps util=0 steps', () => {
    const points = samplesToUtilCounterPoints(
      [
        { tick: 10, util: 0.25 },
        { tick: 10, util: 0.5 },
        { tick: 20, util: 1 },
        { tick: 30, util: 0 },
      ],
      2, // ns/tick
    );
    expect(points).toHaveLength(3);
    expect(points[0]).toMatchObject({ t: 20, v: 50 });
    expect(points[1]).toMatchObject({ t: 40, v: 100 });
    expect(points[2]).toMatchObject({ t: 60, v: 0 });
  });

  it('skips blank Tick/Util cells (Number("") === 0 trap)', () => {
    const payloads = {
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n,0.9,0,1\n0,0.5,0,1\n10,,0,1\n20,0.25,0,1\n30,0,0,1\n',
      ),
    };
    const series = unitUtilizationSeriesFromPayloads(payloads);
    expect(series).toHaveLength(1);
    const pts = series[0]!.series.points;
    expect(pts.map((p) => ({ t: p.t, v: p.v }))).toEqual([
      { t: 0, v: 50 },
      { t: 20, v: 25 },
      { t: 30, v: 0 },
    ]);
  });

  it('PR-ASIM-022: UnitUtilization.csv → per-core Sub-Core CounterTrack', () => {
    const payloads = {
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.25,0,1\n10,0.5,0,1\n0,1,0,2\n10,0.75,0,2\n',
      ),
    };
    const series = unitUtilizationSeriesFromPayloads(payloads);
    expect(series.map((s) => s.label)).toEqual(['AIC', 'AIV0']);
    expect(series[0]!.series.yMax).toBe(SUBCORE_UTIL_Y_MAX);
    expect(series[0]!.series.colorHex).toBe(occupancyBarColor('AIC'));
    expect(series[1]!.series.colorHex).toBe(occupancyBarColor('AIV0'));
    expect(series[0]!.series.points.map((p) => p.v)).toEqual([25, 50]);
    expect(series[1]!.series.points.map((p) => p.v)).toEqual([100, 75]);

    const adapted = adaptEmulate(payloads);
    expect(adapted.swimlaneModel?.processes.some((p) => p.id === 'p-subcore-util')).toBe(false);
    const core = findCore(adapted.swimlaneModel, 'Core0');
    expect(unitSeries(core, 'AIC')?.points.map((p) => p.v)).toEqual([25, 50]);
    expect(unitSeries(core, 'AIV0')?.points.map((p) => p.v)).toEqual([100, 75]);
  });

  it('PR-ASIM-022: missing CoreTypes maps 1/2/3 to AIC/AIV0/AIV1 and skips unresolved ids', () => {
    const base = {
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.25,0,1\n0,0.5,0,2\n0,0.75,0,3\n0,1,0,9\n',
      ),
    };
    const absent = unitUtilizationSeriesFromPayloads(base);
    expect(absent.map((s) => s.label)).toEqual(['AIC', 'AIV0', 'AIV1']);

    const partial = unitUtilizationSeriesFromPayloads({
      ...base,
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
    });
    expect(partial.map((s) => s.label)).toEqual(['AIC']);
  });

  it('PR-ASIM-022: two CoreIds of the same CoreType stay independent series', () => {
    const payloads = {
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.25,0,1\n10,0.5,0,1\n0,1,1,1\n10,0.1,1,1\n',
      ),
    };
    const adapted = adaptEmulate(payloads);
    const core0 = findCore(adapted.swimlaneModel, 'Core0');
    const core1 = findCore(adapted.swimlaneModel, 'Core1');
    expect(unitSeries(core0, 'AIC')?.points.map((p) => p.v)).toEqual([25, 50]);
    expect(unitSeries(core1, 'AIC')?.points.map((p) => p.v)).toEqual([100, 10]);
    const collapsed = adapted.swimlaneModel?.metadata?.defaultCollapsedIds ?? [];
    const core0Aic = core0?.children?.find((u) => u.name === 'AIC');
    expect(collapsed).not.toContain(core0!.id);
    expect(collapsed).not.toContain(core0Aic!.id);
    expect(collapsed).toContain(core1!.id);
  });

  it('PR-ASIM-023: hide Sub-Core chrome without UnitUtilization (DATA-30)', () => {
    const model = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    }).swimlaneModel;
    expect(findCore(model, 'Core0')).toBeUndefined();
    expect(model?.processes.some((p) => p.id === 'p-subcore-util')).toBe(false);
  });

  it('pads maxTime past last sample only when it sits at/after model end', () => {
    const payloads = {
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(
        JSON.stringify({
          traceEvents: [{ ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 10 }],
        }),
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.5,0,1\n10,0,0,1\n',
      ),
    };
    const flush = adaptEmulate({
      ...payloads,
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.5,0,1\n20000,0,0,1\n',
      ),
    }).swimlaneModel!;
    expect(flush.maxTime).toBeGreaterThan(20_000);

    const roomy = adaptEmulate({
      ...payloads,
      'PipeTrace.json': enc.encode(
        JSON.stringify({
          traceEvents: [{ ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 1000 }],
        }),
      ),
    }).swimlaneModel!;
    expect(roomy.maxTime).toBe(1_000_000);
  });

  it('PR-ASIM-022: util-only fallback pads maxTime past the last sample', () => {
    const model = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.5,0,1\n10000,0,0,1\n',
      ),
    }).swimlaneModel!;
    expect(findCore(model, 'Core0')).toBeDefined();
    expect(model.maxTime).toBe(10_100);
  });

  it('catalog timelineTraceModels each get Sub-Core utilization attached', () => {
    const payloads: Record<string, Uint8Array> = {
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'UnitUtilization.csv': enc.encode('Tick,Util,CoreId,CoreTypeId\n0,0.5,0,1\n10,0,0,1\n'),
      'Communication.json': enc.encode(
        JSON.stringify({
          traceEvents: [{ ph: 'X', name: 'comm', pid: 1, tid: 1, ts: 0, dur: 50 }],
        }),
      ),
    };
    const adapted = adaptEmulate(payloads);
    expect(unitSeries(findCore(adapted.swimlaneModel, 'Core0'), 'AIC')?.points.length).toBeGreaterThan(0);
    const models = adapted.timelineTraceModels ?? {};
    expect(Object.keys(models).length).toBeGreaterThan(0);
    for (const model of Object.values(models)) {
      expect(unitSeries(findCore(model, 'Core0'), 'AIC')?.points.length).toBeGreaterThan(0);
    }
  });
});
