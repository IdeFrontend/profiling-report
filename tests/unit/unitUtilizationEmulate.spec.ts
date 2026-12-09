/**
 * Sub-Core Utilization (#181) — UnitUtilization → CounterTrack step-after.
 * @see specs/core/adapt-emulate.spec.md PR-ASIM-022
 */
import { describe, expect, it } from 'vitest';
import { adaptEmulate } from '../../src/index';
import {
  mergeSubCoreUtilization,
  samplesToUtilCounterPoints,
  SUBCORE_UTIL_COUNTER_COLOR,
  SUBCORE_UTIL_Y_MAX,
  unitUtilizationThreadsFromPayloads,
} from '../../src/adapters/unitUtilizationEmulate';
const enc = new TextEncoder();

function emulateManifest(): string {
  return JSON.stringify({ profile: 'emulate', schemaVersion: 1, producer: 'npu_emulate' });
}

function minimalTraceUs(): string {
  return JSON.stringify({
    traceEvents: [{ ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 100 }],
  });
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
        // blank Tick; blank Util mid-run must not invent a util=0 step
        'Tick,Util,CoreId,CoreTypeId\n,0.9,0,1\n0,0.5,0,1\n10,,0,1\n20,0.25,0,1\n30,0,0,1\n',
      ),
    };
    const threads = unitUtilizationThreadsFromPayloads(payloads);
    expect(threads).toHaveLength(1);
    const pts = threads[0]!.counter!.points;
    expect(pts.map((p) => ({ t: p.t, v: p.v }))).toEqual([
      { t: 0, v: 50 },
      { t: 20, v: 25 },
      { t: 30, v: 0 },
    ]);
  });

  it('PR-ASIM-022: UnitUtilization.csv → Sub-Core CounterTrack Card', () => {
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
    const threads = unitUtilizationThreadsFromPayloads(payloads);
    expect(threads.map((t) => t.name)).toEqual(['AIC', 'AIV0']);
    expect(threads[0]!.events).toEqual([]);
    expect(threads[0]!.counter?.yMax).toBe(SUBCORE_UTIL_Y_MAX);
    expect(threads[0]!.counter?.colorHex).toBe(SUBCORE_UTIL_COUNTER_COLOR);
    expect(threads[0]!.counter?.points.map((p) => p.v)).toEqual([25, 50]);
    expect(threads[1]!.counter?.points.map((p) => p.v)).toEqual([100, 75]);

    const adapted = adaptEmulate(payloads);
    const proc = adapted.swimlaneModel?.processes.find((p) => p.id === 'p-subcore-util');
    expect(proc?.name).toBe('Sub-Core utilization');
    expect(proc?.threads.map((t) => t.name)).toEqual(['AIC', 'AIV0']);
    expect(proc?.threads.every((t) => t.counter != null && t.events.length === 0)).toBe(true);
  });

  it('PR-ASIM-023: hide Sub-Core card without UnitUtilization (DATA-30)', () => {
    const model = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    }).swimlaneModel;
    expect(model?.processes.some((p) => p.id === 'p-subcore-util')).toBe(false);
    expect(mergeSubCoreUtilization(model, {})).toBe(model);
  });

  it('pads maxTime past last sample only when it sits at/after model end', () => {
    const payloads = {
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'UnitUtilization.csv': enc.encode(
        'Tick,Util,CoreId,CoreTypeId\n0,0.5,0,1\n10,0,0,1\n',
      ),
    };
    const flush = mergeSubCoreUtilization(
      { minTime: 0, maxTime: 10, processes: [] },
      payloads,
    )!;
    expect(flush.maxTime).toBeGreaterThan(10);
    const roomy = mergeSubCoreUtilization(
      { minTime: 0, maxTime: 1000, processes: [] },
      payloads,
    )!;
    expect(roomy.maxTime).toBe(1000);
    const alone = mergeSubCoreUtilization(null, payloads)!;
    expect(alone.maxTime).toBeGreaterThan(10);
  });

  it('catalog timelineTraceModels each get Sub-Core utilization merged', () => {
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
    expect(adapted.swimlaneModel?.processes.some((p) => p.id === 'p-subcore-util')).toBe(true);
    const models = adapted.timelineTraceModels ?? {};
    expect(Object.keys(models).length).toBeGreaterThan(0);
    for (const model of Object.values(models)) {
      const card = model.processes.find((p) => p.id === 'p-subcore-util');
      expect(card?.threads[0]?.counter?.points.length).toBeGreaterThan(0);
    }
  });
});
