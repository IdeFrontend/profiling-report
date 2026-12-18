import { describe, expect, it } from 'vitest';
import { adaptPayloads } from '../../src/adapters/adaptRep';
import {
  buildTimelineTraceBundle,
  defaultTimelineTraceId,
  discoverTimelineTraces,
} from '../../src/adapters/timelineTraces';

const enc = new TextEncoder();

function minimalCtefUs(name: string): string {
  return JSON.stringify({
    traceEvents: [
      { ph: 'M', name: 'process_name', pid: 1, args: { name: `${name}-proc` } },
      { ph: 'M', name: 'thread_name', pid: 1, tid: 1, args: { name: `${name}-lane` } },
      {
        ph: 'X',
        name: `${name}-op`,
        cat: 'pipe',
        pid: 1,
        tid: 1,
        ts: 0,
        dur: 100,
      },
    ],
  });
}

describe('timelineTraces (§11.14 / DATA-56)', () => {
  it('PR-TLTRACE-001: discovers catalog aliases case-insensitively', () => {
    const traces = discoverTimelineTraces({
      'COMMUNICATION.JSON': enc.encode(minimalCtefUs('comm')),
      'SimtWarpOccpy.json': enc.encode(minimalCtefUs('warp')),
      'pipetrace.json': enc.encode(minimalCtefUs('pipe')),
    });
    expect(traces.map((t) => t.id)).toEqual(['communication', 'warpOccupy', 'pipeTrace']);
    expect(traces.map((t) => t.embedName)).toEqual([
      'COMMUNICATION.JSON',
      'SimtWarpOccpy.json',
      'pipetrace.json',
    ]);

    const warpAlias = discoverTimelineTraces({
      'simt_warp_occupancy.json': enc.encode(minimalCtefUs('warp2')),
    });
    expect(warpAlias.map((t) => t.embedName)).toEqual(['simt_warp_occupancy.json']);
  });

  it('PR-TLTRACE-006: prefers CommunicationTrace / SimtWarpOccupancy / AicoreOccupancy basenames', () => {
    const preferred = discoverTimelineTraces({
      'CommunicationTrace.json': enc.encode(minimalCtefUs('comm')),
      'AicoreOccupancy.json': enc.encode(minimalCtefUs('occ')),
      'SimtWarpOccupancy.json': enc.encode(minimalCtefUs('warp')),
      'PipeTrace.json': enc.encode(minimalCtefUs('pipe')),
    });
    expect(preferred.map((t) => t.id)).toEqual([
      'communication',
      'occupancy',
      'warpOccupy',
      'pipeTrace',
    ]);
    expect(preferred.map((t) => t.embedName)).toEqual([
      'CommunicationTrace.json',
      'AicoreOccupancy.json',
      'SimtWarpOccupancy.json',
      'PipeTrace.json',
    ]);

    // When both preferred and legacy communication names exist, preferred wins,
    // including when only the preferred file's case differs.
    const bothComm = discoverTimelineTraces({
      'CommunicationTrace.json': enc.encode(minimalCtefUs('new')),
      'Communication.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(bothComm).toEqual([
      { id: 'communication', embedName: 'CommunicationTrace.json' },
    ]);
    const mixedComm = discoverTimelineTraces({
      'communicationtrace.json': enc.encode(minimalCtefUs('new')),
      'Communication.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(mixedComm).toEqual([
      { id: 'communication', embedName: 'communicationtrace.json' },
    ]);

    const bothWarp = discoverTimelineTraces({
      'SimtWarpOccupancy.json': enc.encode(minimalCtefUs('new')),
      'SimtWarpOccpy.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(bothWarp).toEqual([
      { id: 'warpOccupy', embedName: 'SimtWarpOccupancy.json' },
    ]);
    const mixedWarp = discoverTimelineTraces({
      'simtwarpoccupancy.json': enc.encode(minimalCtefUs('new')),
      'SimtWarpOccpy.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(mixedWarp).toEqual([
      { id: 'warpOccupy', embedName: 'simtwarpoccupancy.json' },
    ]);

    const bothOcc = discoverTimelineTraces({
      'AicoreOccupancy.json': enc.encode(minimalCtefUs('new')),
      'Occupancy.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(bothOcc).toEqual([
      { id: 'occupancy', embedName: 'AicoreOccupancy.json' },
    ]);
    const mixedOcc = discoverTimelineTraces({
      'aicoreoccupancy.json': enc.encode(minimalCtefUs('new')),
      'Occupancy.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(mixedOcc).toEqual([
      { id: 'occupancy', embedName: 'aicoreoccupancy.json' },
    ]);
    const legacyOcc = discoverTimelineTraces({
      'Occupancy.json': enc.encode(minimalCtefUs('legacy')),
    });
    expect(legacyOcc).toEqual([{ id: 'occupancy', embedName: 'Occupancy.json' }]);
  });

  it('PR-TLTRACE-002: omits unmatched kinds (no stat)', () => {
    const traces = discoverTimelineTraces({
      'PipeTrace.json': enc.encode(minimalCtefUs('pipe')),
      'statistical_utilization.json': enc.encode('{"operator":"x"}'),
    });
    expect(traces.map((t) => t.id)).toEqual(['pipeTrace']);
  });

  it('PR-TLTRACE-003: default prefers pipeTrace when present', () => {
    expect(
      defaultTimelineTraceId([
        { id: 'communication', embedName: 'Communication.json' },
        { id: 'pipeTrace', embedName: 'PipeTrace.json' },
      ]),
    ).toBe('pipeTrace');
    expect(
      defaultTimelineTraceId([{ id: 'communication', embedName: 'Communication.json' }]),
    ).toBe('communication');
  });

  it('nests product groupN.veccoreM pids without nestCardTree (UI-71)', () => {
    const pipeTrace = JSON.stringify({
      displayTimeUnit: 'ns',
      traceEvents: [
        {
          ph: 'X',
          name: 'VECTOR',
          pid: 'group0.veccore0',
          tid: 'VECTOR',
          ts: 0,
          dur: 10,
        },
        {
          ph: 'X',
          name: 'SCALAR',
          pid: 'group0.veccore0',
          tid: 'SCALAR',
          ts: 0,
          dur: 1,
        },
        {
          ph: 'X',
          name: 'VECTOR',
          pid: 'group1.veccore0',
          tid: 'VECTOR',
          ts: 0,
          dur: 9,
        },
      ],
    });
    const bundle = buildTimelineTraceBundle(
      { 'PipeTrace.json': enc.encode(pipeTrace) },
      [],
    );
    expect(bundle).not.toBeNull();
    const root = bundle!.swimlaneModel.processes[0]!;
    expect(root.name).toBe('Onboard');
    expect(root.threads.map((t) => t.name)).toEqual(['Card0']);
    const card0 = root.threads[0]!;
    expect(card0.children!.map((c) => c.name)).toEqual(['Core0_0', 'Core1_0']);
    const pipes = card0.children![0]!.children![0]!.children!.map((p) => p.name).sort();
    expect(pipes).toEqual(['SCALAR', 'VECTOR']);
  });

  it('PR-TLTRACE-004: builds one swimlane per present catalog file', () => {
    const bundle = buildTimelineTraceBundle(
      {
        'Communication.json': enc.encode(minimalCtefUs('comm')),
        'PipeTrace.json': enc.encode(minimalCtefUs('pipe')),
      },
      [],
    );
    expect(bundle).not.toBeNull();
    expect(bundle!.selectedTimelineTraceId).toBe('pipeTrace');
    expect(Object.keys(bundle!.timelineTraceModels).sort()).toEqual([
      'communication',
      'pipeTrace',
    ]);
    expect(bundle!.swimlaneModel.processes[0]?.threads[0]?.name).toContain('pipe');
    expect(bundle!.swimlaneModel.processes[0]?.threads[0]?.events[0]?.duration).toBe(100_000);
  });

  it('PR-TLTRACE-005: adaptPayloads exposes multi-trace fields; legacy trace.json when catalog empty', () => {
    const multi = adaptPayloads({
      'Communication.json': enc.encode(minimalCtefUs('comm')),
      'PipeTrace.json': enc.encode(minimalCtefUs('pipe')),
    });
    expect(multi.timelineTraces?.map((t) => t.id)).toEqual(['communication', 'pipeTrace']);
    expect(multi.selectedTimelineTraceId).toBe('pipeTrace');
    expect(multi.timelineTraceModels?.communication).toBeTruthy();
    expect(multi.swimlaneModel).not.toBeNull();

    const classic = adaptPayloads({
      'trace.json': enc.encode(
        JSON.stringify({
          traceEvents: [
            { ph: 'M', name: 'thread_name', pid: 1, tid: 1, args: { name: 'classic' } },
            { ph: 'X', name: 'op', pid: 1, tid: 1, ts: 0, dur: 1000 },
          ],
        }),
      ),
    });
    expect(classic.timelineTraces).toBeUndefined();
    expect(classic.swimlaneModel).not.toBeNull();
    expect(classic.swimlaneModel?.processes[0]?.threads[0]?.events[0]?.duration).toBe(1000);

    const mixed = adaptPayloads({
      'trace.json': enc.encode(
        JSON.stringify({
          traceEvents: [
            { ph: 'M', name: 'thread_name', pid: 1, tid: 1, args: { name: 'classic' } },
            { ph: 'X', name: 'op', pid: 1, tid: 1, ts: 0, dur: 1000 },
          ],
        }),
      ),
      'PipeTrace.json': enc.encode(minimalCtefUs('pipe')),
    });
    expect(mixed.timelineTraces?.map((t) => t.id)).toEqual(['pipeTrace']);
    expect(mixed.selectedTimelineTraceId).toBe('pipeTrace');
    expect(mixed.swimlaneModel?.processes[0]?.threads[0]?.events[0]?.duration).toBe(100_000);
  });
});
