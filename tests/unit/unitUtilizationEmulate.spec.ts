/**
 * Sub-Core Utilization (#181) — UnitUtilization → variable-height bars.
 * @see specs/core/adapt-emulate.spec.md PR-ASIM-022
 */
import { describe, expect, it } from 'vitest';
import { adaptEmulate, chromeTraceToSwimlane } from '../../src/index';
import {
  mergeSubCoreUtilization,
  parseUtilizationArg,
  samplesToUtilEvents,
  unitUtilizationThreadsFromPayloads,
} from '../../src/adapters/unitUtilizationEmulate';
import {
  eventBlockMetrics,
  hitTestLayout,
  LANE_HEIGHT,
  LANE_PAD_Y,
  rebuildLayout,
  snapEventRect,
} from '../../src/swimlane/layout';
import type { SwimlaneModel } from '../../src/domain/types';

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
  it('parseUtilizationArg accepts fraction, percent, and % strings', () => {
    expect(parseUtilizationArg(0.5)).toBe(0.5);
    expect(parseUtilizationArg(50)).toBe(0.5);
    expect(parseUtilizationArg('68.81%')).toBeCloseTo(0.6881, 4);
    expect(parseUtilizationArg('100.0%')).toBe(1);
    // Labelled percent below 1% must not be treated as a 0..1 fraction.
    expect(parseUtilizationArg('0.5%')).toBeCloseTo(0.005, 5);
    expect(parseUtilizationArg('1%')).toBeCloseTo(0.01, 5);
    expect(parseUtilizationArg(-1)).toBeNull();
    expect(parseUtilizationArg('nope')).toBeNull();
  });

  it('samplesToUtilEvents steps until next tick and collapses same-tick last', () => {
    const events = samplesToUtilEvents(
      [
        { tick: 10, util: 0.25 },
        { tick: 10, util: 0.5 },
        { tick: 20, util: 1 },
      ],
      2, // ns/tick
      't',
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ startTime: 20, duration: 20, utilization: 0.5 });
    // Last positive sample: prior gap (10 ticks × 2 ns), not endTimeNs stretch.
    expect(events[1]).toMatchObject({ startTime: 40, duration: 20, utilization: 1 });
  });

  it('samplesToUtilEvents skips util=0 and ends positive bars at the next sample tick', () => {
    const events = samplesToUtilEvents(
      [
        { tick: 0, util: 0.5 },
        { tick: 10, util: 0 },
        { tick: 1000, util: 0.25 },
        { tick: 1001, util: 0 },
      ],
      1,
      't',
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ startTime: 0, duration: 10, utilization: 0.5 });
    expect(events[1]).toMatchObject({ startTime: 1000, duration: 1, utilization: 0.25 });
  });

  it('skips blank Tick/Util cells (Number("") === 0 trap)', () => {
    const payloads = {
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1\nexec_time_ticks,100\nexec_time_ns,100\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'UnitUtilization.csv': enc.encode(
        // blank Tick; blank Util mid-run must not cut prior bar as util=0
        'Tick,Util,CoreId,CoreTypeId\n,0.9,0,1\n0,0.5,0,1\n10,,0,1\n20,0.25,0,1\n30,0,0,1\n',
      ),
    };
    const threads = unitUtilizationThreadsFromPayloads(payloads);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.events).toHaveLength(2);
    expect(threads[0]!.events[0]).toMatchObject({ startTime: 0, duration: 20, utilization: 0.5 });
    expect(threads[0]!.events[1]).toMatchObject({ startTime: 20, duration: 10, utilization: 0.25 });
  });

  it('PR-ASIM-022: UnitUtilization.csv → Sub-Core utilization process with util heights', () => {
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
    expect(threads[0]!.events[0]!.utilization).toBe(0.25);
    expect(threads[0]!.events[1]!.utilization).toBe(0.5);

    const adapted = adaptEmulate(payloads);
    const proc = adapted.swimlaneModel?.processes.find((p) => p.id === 'p-subcore-util');
    expect(proc?.name).toBe('Sub-Core utilization');
    expect(proc?.threads.map((t) => t.name)).toEqual(['AIC', 'AIV0']);
  });

  it('PR-ASIM-023: hide Sub-Core card without UnitUtilization (DATA-30)', () => {
    const model = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    }).swimlaneModel;
    expect(model?.processes.some((p) => p.id === 'p-subcore-util')).toBe(false);
    expect(mergeSubCoreUtilization(model, {})).toBe(model);
  });

  it('chromeTraceToSwimlane maps args.utilization onto SwimEvent.utilization', () => {
    const model = chromeTraceToSwimlane({
      traceEvents: [
        {
          ph: 'X',
          name: 'AIC',
          pid: 0,
          tid: 1,
          ts: 1,
          dur: 2,
          args: { utilization: '68.81%' },
        },
      ],
    });
    expect(model.processes[0]!.threads[0]!.events[0]!.utilization).toBeCloseTo(0.6881, 4);
  });

  it('chromeTraceToSwimlane reads vector_utilization and Utilization (%) args', () => {
    const vec = chromeTraceToSwimlane({
      traceEvents: [
        {
          ph: 'X',
          name: 'AIV0',
          pid: 0,
          tid: 1,
          ts: 1,
          dur: 2,
          args: { vector_utilization: 42 },
        },
      ],
    });
    expect(vec.processes[0]!.threads[0]!.events[0]!.utilization).toBeCloseTo(0.42, 5);

    // `Utilization (%)` is a labelled percent key (not a 0..1 fraction).
    const pct = chromeTraceToSwimlane({
      traceEvents: [
        {
          ph: 'X',
          name: 'AIV1',
          pid: 0,
          tid: 2,
          ts: 1,
          dur: 2,
          args: { 'Utilization (%)': 81 },
        },
      ],
    });
    expect(pct.processes[0]!.threads[0]!.events[0]!.utilization).toBeCloseTo(0.81, 5);
    const pctFrac = chromeTraceToSwimlane({
      traceEvents: [
        {
          ph: 'X',
          name: 'AIV1',
          pid: 0,
          tid: 3,
          ts: 1,
          dur: 2,
          args: { 'Utilization (%)': 0.5 },
        },
      ],
    });
    expect(pctFrac.processes[0]!.threads[0]!.events[0]!.utilization).toBeCloseTo(0.005, 5);
  });

  it('eventBlockMetrics scales height and bottom-aligns; full util matches prior band', () => {
    const full = eventBlockMetrics(100, 0);
    const half = eventBlockMetrics(100, 0, 0.5);
    const expectedFullH = LANE_HEIGHT - LANE_PAD_Y * 2;
    expect(full.h).toBe(expectedFullH);
    expect(half.h).toBe(expectedFullH / 2);
    expect(half.y + half.h).toBeCloseTo(full.y + full.h, 5);
    expect(eventBlockMetrics(100, 0, 1)).toEqual(full);
  });

  it('hitTestLayout matches snapEventRect min height for low-util bars', () => {
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p',
          name: 'Sub-Core utilization',
          threads: [
            {
              id: 't',
              name: 'AIC',
              events: [{ id: 'u-low', name: '', startTime: 0, duration: 100, utilization: 0.01 }],
            },
          ],
        },
      ],
    };
    const layout = rebuildLayout(model);
    const view = { startTime: 0, endTime: 1000, scrollY: 0 };
    const item = layout.eventsById.get('u-low')!;
    const m = eventBlockMetrics(item.y, 0, 0.01);
    expect(m.h).toBeLessThan(1);
    const snapped = snapEventRect(0, m.y, 1, m.h);
    expect(snapped.h).toBe(1);
    expect(hitTestLayout(layout, view, 400, 1, snapped.y + 0.5)).toBe('u-low');
    // Just above the snapped bar (full band top) must miss.
    expect(hitTestLayout(layout, view, 400, 1, snapped.y - 1)).toBeNull();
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
      // Communication sibling so the §11.14 catalog exposes ≥2 switchable models.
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
      expect(model.processes.some((p) => p.id === 'p-subcore-util')).toBe(true);
    }
  });
});
