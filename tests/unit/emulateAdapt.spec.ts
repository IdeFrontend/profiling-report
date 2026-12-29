/**
 * Emulate format / adaptEmulate acceptance tests.
 * @see specs/core/emulate-format.spec.md
 * @see specs/core/adapt-emulate.spec.md
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptChromeTrace,
  adaptEmulate,
  isEmulateLeaf,
  loadReportSource,
  pipeOccupancyFromHist,
  pipeOccupancyFromPipesUtilization,
} from '../../src/index';
import {
  counterProcessesFromTrace,
  formatCounterArgValue,
  numericCounterArgs,
} from '../../src/adapters/counterTracksEmulate';
import {
  COUNTER_LEGEND_HEX,
  LANE_COLOR_HEX,
  MEMORY_UTIL_BYTES_COLOR,
  MEMORY_UTIL_COUNTER_COLOR,
} from '../../src/domain/laneColors';
import { parseCoveragePercent } from '../../src/adapters/aicoreUtilizationEmulate';
import { occupancyBarColor } from '../../src/domain/laneColors';
import { buildCannbotPayload } from '../../src/domain/cannbot';
import { MISSING_SOURCE_EMBED_PREFIX } from '../../src/adapters/sourceCorrelation/resolveSourceFile';
import {
  NPU160_TYPE_CSV,
  NPU160_TYPE_JSON,
  packNpuRep160,
} from '../../playground/packNpuRep160';
import { findThreadById, isFolderNode } from '../../src/domain/swimTree';
import type { SwimlaneModel, SwimThread } from '../../src/domain/types';

const enc = new TextEncoder();

/** Top-level process or Card folder under Simulator/Onboard (UI-71). */
function walkSwimThreads(
  model: SwimlaneModel | null | undefined,
  visit: (t: SwimThread) => void,
): void {
  if (!model) return;
  const walk = (nodes: SwimThread[]) => {
    for (const n of nodes) {
      visit(n);
      if (n.children) walk(n.children);
    }
  };
  for (const p of model.processes) walk(p.threads);
}

function findCoreFolder(
  model: SwimlaneModel | null | undefined,
  name: string,
): SwimThread | undefined {
  let found: SwimThread | undefined;
  walkSwimThreads(model, (t) => {
    if (!found && t.name === name && t.children) found = t;
  });
  return found;
}

function hasUtilSiblingCard(model: SwimlaneModel | null | undefined): boolean {
  let hit = false;
  if (!model) return false;
  for (const p of model.processes) {
    if (p.name === 'AICore utilization' || p.name === 'Sub-Core utilization') hit = true;
  }
  walkSwimThreads(model, (t) => {
    if (t.name === 'AICore utilization' || t.name === 'Sub-Core utilization') hit = true;
  });
  return hit;
}

function minimalTraceUs(): string {
  return JSON.stringify({
    traceEvents: [
      { ph: 'X', name: 'cube', pid: 1, tid: 1, ts: 0, dur: 100 },
      { ph: 'X', name: 'vector', pid: 1, tid: 2, ts: 10, dur: 80 },
    ],
  });
}

function emulateManifest(): string {
  return JSON.stringify({ profile: 'emulate', schemaVersion: 1, producer: 'npu_emulate' });
}

function exportCatalogManifest(): string {
  return JSON.stringify({
    database: '/tmp/npu_emulate/demo.db',
    exported_at: '2026-09-15T00:00:00+00:00',
    total_objects: 3,
    total_tables: 2,
    total_views: 1,
    total_rows: 10,
    objects: [
      { name: 'AnalysisState', type: 'table', row_count: 1, columns: [], file: 'AnalysisState.csv' },
      {
        name: 'ExecutedInstructions',
        type: 'table',
        row_count: 5,
        columns: [],
        file: 'ExecutedInstructions.csv',
      },
    ],
  });
}

function packEmulateLeaf(
  extra: { name: string; type: number; data: Uint8Array }[] = [],
): Uint8Array {
  return packNpuRep160([
    { name: 'manifest.json', type: NPU160_TYPE_JSON, data: enc.encode(emulateManifest()) },
    { name: 'PipeTrace.json', type: NPU160_TYPE_JSON, data: enc.encode(minimalTraceUs()) },
    ...extra,
  ]);
}

describe('emulate-format (PR-SIM-*)', () => {
  it('PR-SIM-001: manifest.json thin profile or export catalog classifies emulate leaf', () => {
    expect(
      isEmulateLeaf({
        'manifest.json': enc.encode(emulateManifest()),
        'PipeTrace.json': enc.encode(minimalTraceUs()),
      }),
    ).toBe(true);
    expect(isEmulateLeaf({ 'manifest.json': enc.encode(exportCatalogManifest()) })).toBe(true);
    expect(
      isEmulateLeaf({
        'EmulateManifest.json': enc.encode(emulateManifest()),
      }),
    ).toBe(false);
    expect(
      isEmulateLeaf({
        'manifest.json': enc.encode(JSON.stringify({ profile: 'compute', schemaVersion: 1 })),
      }),
    ).toBe(false);
    expect(isEmulateLeaf({ 'PipeTrace.json': enc.encode(minimalTraceUs()) })).toBe(false);
    expect(
      isEmulateLeaf({
        'manifest.json': enc.encode(
          JSON.stringify({ objects: [{ name: 'Unrelated', type: 'table', row_count: 1 }] }),
        ),
      }),
    ).toBe(false);
  });

  it('PR-SIM-002: marker + PipeTrace.json valid without compute metric CSVs', () => {
    const adapted = loadReportSource(packEmulateLeaf());
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.reportModel.pipeOccupancy).toEqual([]);
    expect(adapted.reportModel.memoryTopology).toBeUndefined();
    expect(adapted.reportModel.roofline).toBeUndefined();
  });

  it('PR-SIM-003: PipeTrace.json contracted as µs (tick conversion is producer-side)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    // 100 µs → 100_000 ns
    expect(adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime).toBe(100_000);
  });

  it('PR-SIM-003: displayTimeUnit ns on emulate Trace still treated as µs (DATA-46)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(
        JSON.stringify({
          displayTimeUnit: 'ns',
          traceEvents: [
            { name: 'process_name', ph: 'M', pid: 1, args: { name: 'AIC0' } },
            { name: 'thread_name', ph: 'M', pid: 1, tid: 1, args: { name: 'Cube' } },
            { name: 'op', ph: 'X', pid: 1, tid: 1, ts: 0, dur: 100 },
          ],
        }),
      ),
    });
    // Without the us override, chromeTraceToSwimlane would treat dur as ns → 100 ns span.
    expect(adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime).toBe(100_000);
  });

  it('corrupt manifest.json does not throw in isEmulateLeaf (falls through)', () => {
    expect(isEmulateLeaf({ 'manifest.json': enc.encode('{not-json') })).toBe(false);
  });

  it('PR-SIM-004: missing KernelInfo → timeline-only, not invalid', () => {
    expect(() => loadReportSource(packEmulateLeaf())).not.toThrow();
    const adapted = loadReportSource(packEmulateLeaf());
    expect(adapted.reportModel.summary).toEqual({});
  });

  it('PR-SIM-005: missing PipeTrace → open with null swimlane (no throw)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
    });
    expect(adapted.swimlaneModel).toBeNull();
    expect(adapted.reportModel.pipeOccupancy).toEqual([]);
  });
});

describe('adapt-emulate (PR-ASIM-*)', () => {
  it('PR-ASIM-001: adaptEmulate builds swimlane from PipeTrace.json (µs)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
  });

  it('PR-ASIM-002: no pipeOccupancy without util embeds; PipesUtilization fills bars', () => {
    const empty = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(empty.reportModel.pipeOccupancy).toEqual([]);

    const withPipes = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'PipesUtilization.csv': enc.encode(
        'CoreId,CoreTypeId,InstrQueueTypeId,PipeUtilization\n0,AIC,Cube,0.5\n0,AIC,MTE2,0.25\n',
      ),
    });
    expect(withPipes.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
    expect(withPipes.reportModel.computeTables.some((t) => t.fileName === 'PipesUtilization.csv')).toBe(
      true,
    );
    // No invented compute PipeUtilization.csv
    expect(
      Object.keys(withPipes.reportModel.csvTexts).some(
        (k) => /PipeUtilization\.csv$/i.test(k) && !/Pipes|Hist/i.test(k),
      ),
    ).toBe(false);
  });

  it('PR-ASIM-003: missing KernelInfo does not throw', () => {
    expect(() =>
      adaptEmulate({
        'manifest.json': enc.encode(emulateManifest()),
        'PipeTrace.json': enc.encode(minimalTraceUs()),
      }),
    ).not.toThrow();
  });

  it('PR-ASIM-004: does not invent compute-shaped metric CSVs', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(adapted.reportModel.memoryTopology).toBeUndefined();
    expect(adapted.reportModel.roofline).toBeUndefined();
    expect(adapted.reportModel.hardwareDetails).toBeUndefined();
    expect(adapted.reportModel.overviewSeries).toEqual([]);
  });

  it('PR-ASIM-015: Trace ph:C → generic CounterTracks (multi-arg + same-ts keep last)', () => {
    expect(formatCounterArgValue('Utilization (%)', 0.02)).toBe('0.02%');
    expect(formatCounterArgValue('Using Bytes (KB)', 0.05)).toBe('0.05 KB');
    expect(formatCounterArgValue('Issue Queue Utilization', 10)).toBe('10');
    expect(
      numericCounterArgs({ a: null, b: '', c: ' ', d: '0.5', e: 1, f: 'nope', g: true }),
    ).toEqual({ d: 0.5, e: 1 });

    const trace = {
      traceEvents: [
        {
          ph: 'M',
          name: 'process_name',
          pid: 22,
          args: { name: 'AIV0_UB_UTILIZATION (memory_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 23,
          args: { name: 'AIV1_UB_UTILIZATION (memory_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 1,
          args: { name: 'AIV0_SCALAR (scalar_instr)' },
        },
        {
          ph: 'C',
          name: 'memory_utilization',
          pid: 22,
          tid: 0,
          ts: 5.0,
          args: { 'Utilization (%)': 0.02, 'Using Bytes (KB)': 0.05 },
        },
        {
          ph: 'C',
          name: 'memory_utilization',
          pid: 22,
          tid: 0,
          ts: 10.0,
          args: { 'Utilization (%)': 0.01, 'Using Bytes (KB)': 0.02 },
        },
        // Same ts: keep last (DATA-57).
        {
          ph: 'C',
          name: 'memory_utilization',
          pid: 22,
          tid: 0,
          ts: 10.0,
          args: { 'Utilization (%)': 0.03, 'Using Bytes (KB)': 0.04 },
        },
        // Empty AIV1_UB shell: process_name only — must not create a track.
        { ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 20 },
      ],
    };

    const procs = counterProcessesFromTrace(trace);
    expect(procs).toHaveLength(1);
    expect(procs[0]!.id).toBe('p-counter-22');
    expect(procs[0]!.name).toBe('AIV0_UB_UTILIZATION (memory_utilization)');
    // Chrome hierarchy: lane = ph:C name; args = child series (folder when N>1).
    expect(procs[0]!.threads.map((t) => t.name)).toEqual(['memory_utilization']);
    const track = procs[0]!.threads[0]!;
    expect(track.children?.map((c) => c.name)).toEqual([
      'Utilization (%)',
      'Using Bytes (KB)',
    ]);
    expect(track.counterSeries).toHaveLength(2);
    expect(track.counterSeries![0]!.points).toEqual([
      {
        t: 5_000,
        v: 0.02,
        values: { 'Utilization (%)': 0.02, 'Using Bytes (KB)': 0.05 },
      },
      {
        t: 10_000,
        v: 0.03,
        values: { 'Utilization (%)': 0.03, 'Using Bytes (KB)': 0.04 },
      },
    ]);
    expect(track.counterSeries![1]!.points.map((p) => p.v)).toEqual([0.05, 0.04]);
    expect(track.counterSeries![0]!.colorHex).toBe(MEMORY_UTIL_COUNTER_COLOR);
    expect(track.counterSeries![1]!.colorHex).toBe(MEMORY_UTIL_BYTES_COLOR);

    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(JSON.stringify(trace)),
      // Second catalog embed so the trace selector can leave pipe trace and come back.
      'Communication.json': enc.encode(
        JSON.stringify({
          traceEvents: [{ ph: 'X', name: 'comm', pid: 1, tid: 1, ts: 0, dur: 1 }],
        }),
      ),
    });
    expect(adapted.reportModel.overviewSeries).toEqual([]);
    expect(adapted.selectedTimelineTraceId).toBe('pipeTrace');
    // Selector installs timelineTraceModels[id]; it must be the merged model.
    expect(adapted.timelineTraceModels?.pipeTrace).toBe(adapted.swimlaneModel);
    expect(
      adapted.timelineTraceModels?.communication?.processes.some((p) => p.id === 'p-counter-22'),
    ).toBe(false);
    expect(findThreadById(adapted.swimlaneModel!, 'counter-22-memory_utilization')).toBeNull();
    const ub = findThreadById(adapted.swimlaneModel!, 'card-emulate/Core0/AIV0/UB');
    expect(ub?.name).toBe('UB');
    expect(ub?.counterSeries).toHaveLength(2);
    expect(ub?.children?.map((c) => c.name)).toEqual(['Utilization (%)', 'Using Bytes (KB)']);
    expect(adapted.swimlaneModel?.processes[0]?.name).toBe('Simulator');
    expect(adapted.swimlaneModel?.metadata?.defaultCollapsedIds ?? []).not.toContain(ub!.id);
    expect(adapted.swimlaneModel?.metadata?.defaultCollapsedIds ?? []).not.toContain(
      'counter-22-memory_utilization',
    );
  });

  it('PR-ASIM-016: unit-util ph:C → CounterTrack leaf under process (no fraction×100)', () => {
    const trace = {
      traceEvents: [
        {
          ph: 'M',
          name: 'process_name',
          pid: 10,
          args: { name: 'AIV0_UNIT_UTILIZATION (unit_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 11,
          args: { name: 'AIV1_UNIT_UTILIZATION (unit_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 1,
          args: { name: 'AIV0_SCALAR (scalar_instr)' },
        },
        {
          ph: 'C',
          name: 'unit_utilization',
          pid: 10,
          tid: 0,
          ts: 1.0,
          args: { 'Utilization (%)': 40 },
        },
        {
          ph: 'C',
          name: 'unit_utilization',
          pid: 10,
          tid: 0,
          ts: 2.0,
          args: { 'Utilization (%)': 80 },
        },
        // Empty AIV1_UNIT shell — no track.
        { ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 20 },
      ],
    };

    const procs = counterProcessesFromTrace(trace);
    expect(procs).toHaveLength(1);
    expect(procs[0]!.id).toBe('p-counter-10');
    expect(procs[0]!.threads.map((t) => t.name)).toEqual(['unit_utilization']);
    expect(procs[0]!.threads[0]!.counter?.points).toEqual([
      { t: 1_000, v: 40, values: { 'Utilization (%)': 40 } },
      { t: 2_000, v: 80, values: { 'Utilization (%)': 80 } },
    ]);
    expect(procs[0]!.threads[0]!.counter?.yMax).toBe(80);
    expect(procs[0]!.threads[0]!.counter?.colorHex).toBe(COUNTER_LEGEND_HEX.unitUtilization);

    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(JSON.stringify(trace)),
    });
    expect(findThreadById(adapted.swimlaneModel!, 'counter-10-unit_utilization')).toBeTruthy();
    expect(findThreadById(adapted.swimlaneModel!, 'counter-11-unit_utilization')).toBeNull();
    expect(adapted.swimlaneModel?.processes[0]?.name).toBe('Simulator');
  });

  it('PR-ASIM-017: queue-util ph:C → CounterTracks with depth Y (incl. non-PUSHQ)', () => {
    const trace = {
      traceEvents: [
        {
          ph: 'M',
          name: 'process_name',
          pid: 30,
          args: { name: 'AIV0_PUSHQ_ISSUE_QUEUE_UTILIZATION (issue_queue_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 31,
          args: { name: 'AIV0_PUSHQ_EXEC_QUEUE_UTILIZATION (exec_queue_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 40,
          args: { name: 'AIC_MTE2_EXEC_QUEUE_UTILIZATION (mte2_post)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 32,
          args: { name: 'AIV1_PUSHQ_ISSUE_QUEUE_UTILIZATION (issue_queue_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 1,
          args: { name: 'AIV0_SCALAR (scalar_instr)' },
        },
        {
          ph: 'C',
          name: 'issue_queue_utilization',
          pid: 30,
          tid: 0,
          ts: 1.0,
          args: { 'Issue Queue Utilization': 3 },
        },
        {
          ph: 'C',
          name: 'issue_queue_utilization',
          pid: 30,
          tid: 0,
          ts: 2.0,
          args: { 'Issue Queue Utilization': 10 },
        },
        {
          ph: 'C',
          name: 'exec_queue_utilization',
          pid: 31,
          tid: 0,
          ts: 1.5,
          args: { 'Exec Queue Utilization': 2 },
        },
        {
          ph: 'C',
          name: 'exec_queue_utilization',
          pid: 40,
          tid: 0,
          ts: 1.0,
          args: { 'Exec Queue Utilization': 4 },
        },
        // Empty AIV1 shell — no track.
        { ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 20 },
      ],
    };

    const procs = counterProcessesFromTrace(trace);
    expect(procs.map((p) => p.id)).toEqual(['p-counter-30', 'p-counter-31', 'p-counter-40']);
    expect(procs.map((p) => p.threads[0]!.name)).toEqual([
      'issue_queue_utilization',
      'exec_queue_utilization',
      'exec_queue_utilization',
    ]);
    expect(procs[0]!.threads[0]!.counter?.yMax).toBe(10);
    expect(procs[1]!.threads[0]!.counter?.yMax).toBe(2);
    expect(procs[2]!.threads[0]!.counter?.yMax).toBe(4);
    expect(procs[0]!.threads[0]!.counter?.colorHex).toBe(COUNTER_LEGEND_HEX.issueQueue); // PUSHQ issue
    expect(procs[1]!.threads[0]!.counter?.colorHex).toBe(COUNTER_LEGEND_HEX.execQueue); // PUSHQ exec
    expect(procs[2]!.threads[0]!.counter?.colorHex).toBe(LANE_COLOR_HEX.mte2);

    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(JSON.stringify(trace)),
    });
    expect(findThreadById(adapted.swimlaneModel!, 'counter-30-issue_queue_utilization')).toBeTruthy();
    expect(findThreadById(adapted.swimlaneModel!, 'counter-31-exec_queue_utilization')).toBeTruthy();
    expect(findThreadById(adapted.swimlaneModel!, 'counter-40-exec_queue_utilization')).toBeTruthy();
    expect(adapted.swimlaneModel?.processes[0]?.name).toBe('Simulator');
  });

  it('PR-ASIM-018: adaptChromeTrace standalone JSON also merges ph:C CounterTracks', () => {
    const trace = {
      traceEvents: [
        {
          ph: 'M',
          name: 'process_name',
          pid: 22,
          args: { name: 'AIV0_UB_UTILIZATION (memory_utilization)' },
        },
        {
          ph: 'M',
          name: 'process_name',
          pid: 1,
          args: { name: 'AIV0_SCALAR (scalar_instr)' },
        },
        {
          ph: 'C',
          name: 'memory_utilization',
          pid: 22,
          tid: 0,
          ts: 5.0,
          args: { 'Utilization (%)': 0.5, 'Using Bytes (KB)': 1.25 },
        },
        { ph: 'X', name: 'work', pid: 1, tid: 1, ts: 0, dur: 20 },
      ],
    };
    const adapted = adaptChromeTrace(trace);
    expect(adapted.reportModel.overviewSeries).toEqual([]);
    expect(adapted.swimlaneModel).not.toBeNull();
    const counterProc = adapted.swimlaneModel!.processes.find((p) => p.id === 'p-counter-22');
    expect(counterProc?.threads.map((t) => t.name)).toEqual(['memory_utilization']);
    const track = counterProc!.threads[0]!;
    expect(track.children?.map((c) => c.name)).toEqual([
      'Utilization (%)',
      'Using Bytes (KB)',
    ]);
    expect(track.counterSeries![1]!.points[0]?.v).toBe(1.25);
    expect(track.counterSeries![0]!.points[0]?.values).toEqual({
      'Utilization (%)': 0.5,
      'Using Bytes (KB)': 1.25,
    });
  });

  it('PR-ASIM-005: emulate maps KernelInfo name → summary.opName only (DATA-47 brand; no cards)', () => {
    const csv = 'KernelInfoAttr,KernelInfoVal\nOp Name,my_kernel\nTask Duration(us),12.5\n';
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'KernelInfo.csv': enc.encode(csv),
    });
    expect(adapted.reportModel.profile).toBe('emulate');
    expect(adapted.reportModel.summary).toEqual({ opName: 'my_kernel' });
    expect(adapted.reportModel.summary).not.toHaveProperty('taskDurationUs');
  });

  it('PR-ASIM-006: corrupt PipeTrace throws; absent PipeTrace does not', () => {
    expect(() =>
      adaptEmulate({
        'manifest.json': enc.encode(emulateManifest()),
        'PipeTrace.json': enc.encode('{not-json'),
      }),
    ).toThrow(/PipeTrace\.json is not valid JSON/);
    expect(() =>
      adaptEmulate({
        'manifest.json': enc.encode(emulateManifest()),
      }),
    ).not.toThrow();
  });

  it('PR-ASIM-008: ArchDiagramMetrics → memoryTopology + archDiagram capability', () => {
    const archCsv = [
      'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue',
      '1,l2_cached_ratio,50.0',
      '2,hbm_to_l2_syn_gbs,12.5',
      '3,l2_to_hbm_syn_gbs,8.0',
      '4,aic_out_to_l1_gbs,3.25',
    ].join('\n');
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'ArchDiagramMetrics.csv': enc.encode(archCsv),
    });
    expect(adapted.reportModel.memoryTopology).toBeDefined();
    expect(adapted.reportModel.memoryTopology!.nodes.find((n) => n.id === 'l2')?.peakPct).toBe(50);
    expect(
      adapted.reportModel.memoryTopology!.edges.find((e) => e.id === 'gm-l2-read')?.label,
    ).toBe('12.50 GB/s');
    expect(adapted.capabilities).toContain('archDiagram');
    expect(adapted.capabilities).not.toContain('memoryDiagram');
    expect(adapted.reportModel.memoryTables.some((t) => /ArchDiagramMetrics/i.test(t.fileName))).toBe(
      true,
    );

    const empty = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'ArchDiagramMetrics.csv': enc.encode(
        'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue\n1,active_cores,1.0\n',
      ),
    });
    expect(empty.reportModel.memoryTopology).toBeUndefined();
    expect(empty.capabilities).not.toContain('archDiagram');
  });

  it('PR-ASIM-008b: ARCH_DIAGRAM_EDGE_MAP locks to plated slots + HTML inventory gaps', async () => {
    const {
      ARCH_DIAGRAM_EDGE_MAP,
      ARCH_DIAGRAM_L2_PEAK_PARAM,
      ARCH_DIAGRAM_UNPLATED_HTML_BASES,
      topologyFromArchDiagramMetrics,
    } = await import('../../src/adapters/emulateMemoryTopology');
    const { TOPOLOGY_SLOT_EDGE_IDS } = await import('../../src/adapters/memoryTopology');

    // Test-local HTML util inventory (not exported from the adapter — only L2 peak is plated).
    const ARCH_DIAGRAM_HTML_UTIL_RATIOS = [
      'aic_cube_ratio',
      'aic_fixp_ratio',
      'aic_scalar_ratio',
      'aiv0_simd_ratio',
      'aiv0_simt_ratio',
      'aiv0_scalar_ratio',
      'aiv1_simd_ratio',
      'aiv1_simt_ratio',
      'aiv1_scalar_ratio',
      'l2_cached_ratio',
    ] as const;

    // Every emulate plated edge id is a chrome slot (shared vocabulary with compute).
    const slotIds = new Set<string>(TOPOLOGY_SLOT_EDGE_IDS);
    expect(ARCH_DIAGRAM_EDGE_MAP.map((e) => e.id).sort()).toEqual([...slotIds].sort());
    for (const spec of ARCH_DIAGRAM_EDGE_MAP) {
      expect(slotIds.has(spec.id), spec.id).toBe(true);
    }

    // Mapped corridor bases must not be listed as intentionally unplated HTML bases.
    const unplated = new Set(ARCH_DIAGRAM_UNPLATED_HTML_BASES);
    for (const spec of ARCH_DIAGRAM_EDGE_MAP) {
      for (const p of spec.params) {
        expect(p.includes('_gbs') || p.includes('_ratio') || p.includes('_cnt'), p).toBe(false);
        expect(unplated.has(p as (typeof ARCH_DIAGRAM_UNPLATED_HTML_BASES)[number]), p).toBe(false);
      }
    }
    expect(ARCH_DIAGRAM_L2_PEAK_PARAM).toBe('l2_cached_ratio');
    expect(ARCH_DIAGRAM_HTML_UTIL_RATIOS).toContain(ARCH_DIAGRAM_L2_PEAK_PARAM);

    // Full Bandwidth-per-operator fixture: every plated edge + L2 peak; AIV pairs **sum**.
    const expected = new Map<string, string>();
    const rows = [
      'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue',
      `0,${ARCH_DIAGRAM_L2_PEAK_PARAM},50`,
    ];
    let id = 1;
    let solo = 1;
    for (const spec of ARCH_DIAGRAM_EDGE_MAP) {
      if (spec.params.length === 1) {
        const n = 10 + solo++;
        rows.push(`${id++},${spec.params[0]}_gbs,${n}`);
        expected.set(spec.id, `${n.toFixed(2)} GB/s`);
      } else {
        rows.push(`${id++},${spec.params[0]}_gbs,4`);
        rows.push(`${id++},${spec.params[1]}_gbs,6`);
        expected.set(spec.id, '10.00 GB/s');
      }
    }
    // Unplated HTML edge present in CSV must not create an extra edge id / steal a label.
    rows.push(`${id++},aic_l0c_to_out_gbs,99`);
    rows.push(`${id++},aic_cube_ratio,0.5`);

    const model = topologyFromArchDiagramMetrics(rows.join('\n'));
    expect(model).toBeDefined();
    expect(model!.nodes.find((n) => n.id === 'l2')?.peakPct).toBe(50);
    expect(model!.plates).toBeUndefined();
    expect(model!.edges.map((e) => e.id).sort()).toEqual(
      ARCH_DIAGRAM_EDGE_MAP.map((e) => e.id).sort(),
    );
    for (const [edgeId, label] of expected) {
      // PR-MEMTOP-002c: reverse Cube↔L0C folds onto cube-l0c (prefer forward); l0c-cube cleared.
      if (edgeId === 'l0c-cube') {
        expect(model!.edges.find((e) => e.id === edgeId)?.label, edgeId).toBeUndefined();
        continue;
      }
      expect(model!.edges.find((e) => e.id === edgeId)?.label, edgeId).toBe(label);
    }
    expect(model!.edges.some((e) => e.label === '99.00 GB/s')).toBe(false);

    // Metric modes: ratio averages AIV pair; count sums.
    const modeCsv = [
      'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue',
      '1,l2_cached_ratio,50',
      '2,aiv0_out_to_ub_gbs,0.5',
      '3,aiv1_out_to_ub_gbs,1.5',
      '4,aiv0_out_to_ub_ratio,0.2',
      '5,aiv1_out_to_ub_ratio,0.4',
      '6,aiv0_out_to_ub_cnt,3',
      '7,aiv1_out_to_ub_cnt,5',
    ].join('\n');
    expect(
      topologyFromArchDiagramMetrics(modeCsv, 'bandwidth_per_operator')!.edges.find(
        (e) => e.id === 'l2-ub',
      )?.label,
    ).toBe('2.00 GB/s');
    expect(
      topologyFromArchDiagramMetrics(modeCsv, 'bandwidth_per_request')!.edges.find(
        (e) => e.id === 'l2-ub',
      )?.label,
    ).toBe('0.30 GB/s');
    expect(
      topologyFromArchDiagramMetrics(modeCsv, 'number_of_requests')!.edges.find(
        (e) => e.id === 'l2-ub',
      )?.label,
    ).toBe('8');

    // EAV headers are case-insensitive (same regime as CsvFieldListPanel / csvTexts filename).
    const upperCsv = [
      'ArchDiagramId,ARCHDIAGRAMPARAMETERNAME,ARCHDIAGRAMPARAMETERVALUE',
      '1,l2_cached_ratio,50',
      '2,hbm_to_l2_syn_gbs,1.25',
    ].join('\n');
    const upperModel = topologyFromArchDiagramMetrics(upperCsv);
    expect(upperModel).toBeDefined();
    expect(upperModel!.nodes.find((n) => n.id === 'l2')?.peakPct).toBe(50);
    expect(upperModel!.edges.find((e) => e.id === 'gm-l2-read')?.label).toBe('1.25 GB/s');
  });

  it('PR-ASIM-008c: reverse-only Cube↔L0C folds onto cube-l0c plate', async () => {
    const { topologyFromArchDiagramMetrics } = await import(
      '../../src/adapters/emulateMemoryTopology'
    );
    const model = topologyFromArchDiagramMetrics(
      [
        'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue',
        '1,aic_l0c_to_cube_gbs,7.25',
      ].join('\n'),
    );
    expect(model).toBeDefined();
    expect(model!.edges.find((e) => e.id === 'cube-l0c')?.label).toBe('7.25 GB/s');
    expect(model!.edges.find((e) => e.id === 'l0c-cube')?.label).toBeUndefined();
  });

  it('PR-ASIM-008d (#391): L0C→UB and UB→L1 dual-target params are plated', async () => {
    const { topologyFromArchDiagramMetrics } = await import(
      '../../src/adapters/emulateMemoryTopology'
    );
    const model = topologyFromArchDiagramMetrics(
      [
        'ArchDiagramId,ArchDiagramParameterName,ArchDiagramParameterValue',
        '1,aic_l0c_to_ub0_gbs,1.5',
        '2,aic_l0c_to_ub1_gbs,2.5',
        '3,aiv0_ub_to_l1_gbs,3',
        '4,aiv1_ub_to_l1_gbs,4',
      ].join('\n'),
    );
    expect(model).toBeDefined();
    expect(model!.edges.find((e) => e.id === 'l0c-ub')).toMatchObject({
      from: 'l0c',
      to: 'ub',
      label: '4.00 GB/s',
    });
    expect(model!.edges.find((e) => e.id === 'ub-l1')).toMatchObject({
      from: 'ub',
      to: 'l1',
      label: '7.00 GB/s',
    });
  });

  it('PR-ASIM-010: no hint embeds → performanceHints omitted and no capability (DATA-30)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(adapted.reportModel.performanceHints).toBeUndefined();
    expect(adapted.capabilities).not.toContain('performanceHints');

    // Unresolvable HintMsgId alone must not light the surface either.
    const dangling = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'InstructionHints.csv': enc.encode('HintId,HintTypeId,HintMsgId,PC\n1,2,99,1\n'),
    });
    expect(dangling.reportModel.performanceHints).toBeUndefined();
    expect(dangling.capabilities).not.toContain('performanceHints');
  });

  it('PR-ASIM-012: sourceLineId raw / kernel message-only / PC exact decimal string', () => {
    const hintMessages = [
      'HintMsgId,HintMsgText',
      '1,"UB bank conflicts detected. Try to optimize local memory accesses, prefer sequential patterns instead of strided."',
      '2,Low warp occupancy detected',
    ].join('\n');
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'HintMessages.csv': enc.encode(hintMessages),
      'HintTypes.csv': enc.encode(
        'HintTypeId,HintTypeName,HintPassed\n1,shared_bank_conflicts,1\n2,warp_occupancy_hint,1\n',
      ),
      'InstructionHints.csv': enc.encode(
        'HintId,HintTypeId,HintMsgId,PC\n1,2,2,624191680372\n2,2,99,1\n',
      ),
      'KernelHints.csv': enc.encode('HintId,HintTypeId,HintMsgId\n1,1,1\n'),
      'SourceLineHints.csv': enc.encode(
        'HintId,HintTypeId,HintMsgId,SourceLineId\n1,1,1,39\n',
      ),
    });

    const rows = adapted.reportModel.performanceHints!;
    // Unresolvable HintMsgId 99 is skipped; join order: instruction → sourceLine → kernel.
    expect(rows).toHaveLength(3);

    const instruction = rows.find((r) => r.origin === 'instruction')!;
    expect(instruction.message).toBe('Low warp occupancy detected');
    expect(instruction.typeName).toBe('warp_occupancy_hint');
    expect(instruction.pc).toBe('624191680372');
    expect(typeof instruction.pc).toBe('string');
    expect(instruction.sourceLineId).toBeUndefined();

    const sourceLine = rows.find((r) => r.origin === 'sourceLine')!;
    expect(sourceLine.sourceLineId).toBe('39');
    expect(typeof sourceLine.sourceLineId).toBe('string');
    // No SourceLines on gelu → raw id, no invented line number.
    expect(sourceLine).not.toHaveProperty('lineNumber');
    expect(sourceLine.pc).toBeUndefined();
    expect(sourceLine.typeName).toBe('shared_bank_conflicts');

    const kernel = rows.find((r) => r.origin === 'kernel')!;
    // Exact full-text equality for quoted HintMessages row 1 (embedded commas intact).
    expect(kernel.message).toBe(
      'UB bank conflicts detected. Try to optimize local memory accesses, prefer sequential patterns instead of strided.',
    );
    expect(kernel.pc).toBeUndefined();
    expect(kernel.sourceLineId).toBeUndefined();
    expect(kernel.typeName).toBe('shared_bank_conflicts');
  });
});

describe('npu-rep / loadReportSource profile routing', () => {
  it('PR-NPU-012: manifest.json leaf classified as emulate; compute CSVs not required', () => {
    const adapted = loadReportSource(packEmulateLeaf());
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.reportModel.summary).toEqual({});
  });

  it('PR-JSON-004: loadReportSource routes emulate leaf to adaptEmulate path', () => {
    const adapted = loadReportSource(
      packEmulateLeaf([
        {
          name: 'KernelInfo.csv',
          type: NPU160_TYPE_CSV,
          data: enc.encode('KernelInfoAttr,KernelInfoVal\nOp Name,routed\n'),
        },
      ]),
    );
    expect(adapted.reportModel.profile).toBe('emulate');
    // DATA-47: KernelInfo → opName for brand only (no duration/meta cards)
    expect(adapted.reportModel.summary).toEqual({ opName: 'routed' });
    // Would not come from compute OpBasicInfo path
    expect(adapted.reportModel.pipeOccupancy).toEqual([]);
  });

  it('PR-ASIM-019: Roofline*.csv → roofline + capability; AnalysisState gate; JSON fallback (DATA-57a)', () => {
    const analysisOk = 'AnalysisName,AnalysisPassed\nroofline,1\n';
    const analysisFail = 'AnalysisName,AnalysisPassed\nroofline,0\n';
    const points = [
      'FunctionPC,FunctionSize,FunctionName,ExecutionMode,Unit,MemoryLevel,ExecutionCount,DurationTicks,FpOperations,IntegerOperations,TotalOperations,ProcessedBytes,ArithmeticIntensity,ThroughputGBs,PerformanceGFlops',
      '6344,504,OnlineSoftmax.vector.thread,SIMD,AIV,SIMD-UB,2,1844,82944,0,82944,132096,0.627906976744186,110.0811161860468,69.12070086100613',
      '0,2604,flash_attn_lite,CUBE,AIC,CUBE-L0,1,6968,8388608,0,8388608,229376,36.57142857142857,50.58525076689868,1849.9748851894374',
    ].join('\n');
    const compute = [
      'Unit,DataType,PeakGFlops',
      'AIV,fp16,54000.0',
      'AIV,bf16,27000.0',
      'AIV,fp32,13500.0',
      'AIC,fp16_bf16,432000.0',
      'AIC,tf32_hf32,216000.0',
      'AIC,fp32,26000.0',
      'AIC,int8_fp8,864000.0',
    ].join('\n');
    const bandwidth = [
      'Unit,MemoryLevel,PeakGBs',
      'AIV,SIMD-UB,50353.92',
      'AIV,SIMT-UB,12588.8',
      'AIV,SIMT-OUT,1638.4',
      'AIC,CUBE-L0,50353.92',
      'AIC,CUBE-OUT,1638.4',
    ].join('\n');

    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AnalysisState.csv': enc.encode(analysisOk),
      'RooflinePoints.csv': enc.encode(points),
      'RooflineComputePeaks.csv': enc.encode(compute),
      'RooflineBandwidthPeaks.csv': enc.encode(bandwidth),
    });
    expect(adapted.capabilities).toContain('roofline');
    const roof = adapted.reportModel.roofline!;
    expect(roof.points).toHaveLength(2);
    const simd = roof.points.find((p) => p.id.includes('SIMD-UB'))!;
    expect(simd.intensity).toBeCloseTo(0.627906976744186, 10);
    expect(simd.performance).toBeCloseTo(69.12070086100613 / 1000, 12);
    expect(simd.seriesId).toBe('aiv-fp16-simd');
    expect(simd.label).toBe('OnlineSoftmax.vector.thread - SIMD');
    const cube = roof.points.find((p) => p.id.includes('CUBE-L0'))!;
    expect(cube.performance).toBeCloseTo(1849.9748851894374 / 1000, 12);
    expect(cube.seriesId).toBe('aic-int16-fp16-l0');
    expect(roof.series.some((s) => s.id === simd.seriesId)).toBe(true);
    expect(roof.series.some((s) => s.id === cube.seriesId)).toBe(true);
    // 3 AIV dtypes × 3 bw + 4 AIC × 2 bw = 17
    expect(roof.series).toHaveLength(17);
    expect(roof.series.some((s) => s.id.startsWith('aic-tf32-hf32'))).toBe(true);
    expect(roof.series.some((s) => s.id.startsWith('aic-int32-fp32'))).toBe(false);
    expect(roof.series.find((s) => s.id === 'aic-fp32-l0')!.label).toBe('AIC fp32 · L0');
    const aicIds = roof.series.filter((s) => s.group === 'aic').map((s) => s.id);
    expect(aicIds.indexOf('aic-tf32-hf32-l0')).toBeLessThan(aicIds.indexOf('aic-fp32-l0'));
    expect(aicIds.indexOf('aic-fp32-l0')).toBeLessThan(aicIds.indexOf('aic-int8-fp8-l0'));
    const aivFp16Simd = roof.series.find((s) => s.id === 'aiv-fp16-simd')!;
    expect(aivFp16Simd.peakComputeTops).toBeCloseTo(54, 10);
    expect(aivFp16Simd.slopeStyle).toBe('solid');
    const aivFp16Simt = roof.series.find((s) => s.id === 'aiv-fp16-simt')!;
    expect(aivFp16Simt.slopeStyle).toBe('dashed');

    const jsonKernels = JSON.stringify({
      architecture: {
        AIV: {
          vector_fp16: {
            peakFlops: 54000,
            peakBandwidthSIMD: 50353.92,
            peakBandwidthSIMT: 12588.8,
            peakBandwidthSIMT_OUT: 1638.4,
          },
        },
        AIC: {
          // Insertion order is not the legend order. Sort must use AIC:fp32
          // (stripped cube_ prefix), not AIC:cube_fp32.
          cube_fp32: {
            peakFlops: 26000,
            peakBandwidthL0: 50353.92,
            peakBandwidthCUBE_OUT: 1638.4,
          },
          cube_int8_fp8: {
            peakFlops: 864000,
            peakBandwidthL0: 50353.92,
            peakBandwidthCUBE_OUT: 1638.4,
          },
          cube_fp16_bf16: {
            peakFlops: 432000,
            peakBandwidthL0: 50353.92,
            peakBandwidthCUBE_OUT: 1638.4,
          },
          cube_tf32_hf32: {
            peakFlops: 216000,
            peakBandwidthL0: 50353.92,
            peakBandwidthCUBE_OUT: 1638.4,
          },
        },
      },
      kernels: {
        'gather - SIMT': {
          pc: 584,
          unit: 'AIV',
          label: 'SIMT',
          arithmetic_intensity: 1.375,
          // Deliberately different from CSV Softmax Y so precedence is observable.
          performance: 999.0,
        },
      },
    });

    const failed = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'AnalysisState.csv': enc.encode(analysisFail),
      'RooflinePoints.csv': enc.encode(points),
      'RooflineComputePeaks.csv': enc.encode(compute),
      'RooflineBandwidthPeaks.csv': enc.encode(bandwidth),
      'roofline.json': enc.encode(jsonKernels),
    });
    expect(failed.reportModel.roofline).toBeUndefined();
    expect(failed.capabilities).not.toContain('roofline');

    const csvWins = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'AnalysisState.csv': enc.encode(analysisOk),
      'RooflinePoints.csv': enc.encode(points),
      'RooflineComputePeaks.csv': enc.encode(compute),
      'RooflineBandwidthPeaks.csv': enc.encode(bandwidth),
      'roofline.json': enc.encode(jsonKernels),
    });
    expect(csvWins.capabilities).toContain('roofline');
    expect(csvWins.reportModel.roofline!.points).toHaveLength(2);
    expect(
      csvWins.reportModel.roofline!.points.find((p) => p.id.includes('SIMD-UB'))!.performance,
    ).toBeCloseTo(69.12070086100613 / 1000, 12);

    const jsonOnly = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'roofline.json': enc.encode(jsonKernels),
    });
    expect(jsonOnly.capabilities).toContain('roofline');
    const jsonRoof = jsonOnly.reportModel.roofline!;
    expect(jsonRoof.points[0]!.performance).toBeCloseTo(999 / 1000, 12);
    expect(jsonRoof.series.filter((s) => s.group === 'aic').map((s) => s.id)).toEqual([
      'aic-int16-fp16-l0',
      'aic-int16-fp16-cube-out',
      'aic-tf32-hf32-l0',
      'aic-tf32-hf32-cube-out',
      'aic-fp32-l0',
      'aic-fp32-cube-out',
      'aic-int8-fp8-l0',
      'aic-int8-fp8-cube-out',
    ]);
    expect(jsonRoof.series.find((s) => s.id === 'aic-fp32-l0')!.label).toBe('AIC fp32 · L0');
  });

  it('PR-ASIM-020: aicore_utilization.json → Core occupancy bars (#180)', () => {
    expect(parseCoveragePercent('68.81%')).toBeCloseTo(68.81);
    expect(parseCoveragePercent(0.9702)).toBeCloseTo(97.02);
    expect(parseCoveragePercent(1)).toBe(100);
    expect(parseCoveragePercent(100)).toBe(100);
    expect(parseCoveragePercent(-1)).toBeNull();

    const utilJson = JSON.stringify({
      displayTimeUnit: 'ns',
      traceEvents: [
        { name: 'process_name', ph: 'M', pid: 0, args: { name: 'Core 0' } },
        { name: 'thread_name', ph: 'M', pid: 0, tid: 1, args: { name: 'AIC' } },
        {
          name: 'AIC',
          ph: 'X',
          pid: 0,
          tid: 1,
          ts: 2.226,
          dur: 3.395,
          args: { utilization: '68.81%' },
        },
        { name: 'thread_name', ph: 'M', pid: 0, tid: 2, args: { name: 'AIV0' } },
        {
          name: 'AIV0',
          ph: 'X',
          pid: 0,
          tid: 2,
          ts: 2.217,
          dur: 4.787,
          args: { utilization: '97.02%' },
        },
        { name: 'thread_name', ph: 'M', pid: 0, tid: 3, args: { name: 'AIV1' } },
        {
          name: 'AIV1',
          ph: 'X',
          pid: 0,
          tid: 3,
          ts: 2.195,
          dur: 4.934,
          args: { utilization: '100.0%' },
        },
      ],
    });
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'aicore_utilization.json': enc.encode(utilJson),
    });
    expect(hasUtilSiblingCard(adapted.swimlaneModel)).toBe(false);
    const core = findCoreFolder(adapted.swimlaneModel, 'Core0');
    expect(core).toBeDefined();
    expect(core!.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    const aic = core!.occupancyBars![0]!;
    expect(aic.startTime).toBeCloseTo(2.226 * 1e3, 6);
    expect(aic.duration).toBeCloseTo(3.395 * 1e3, 6);
    expect(aic.utilization).toBeCloseTo(68.81);
    expect(aic.colorHex).toBe(occupancyBarColor('AIC'));
    expect(core!.occupancyBars![1]!.colorHex).toBe(occupancyBarColor('AIV0'));
    expect(core!.occupancyBars![2]!.colorHex).toBe(occupancyBarColor('AIV1'));
    expect(core!.occupancyBars![2]!.colorHex).not.toBe(core!.occupancyBars![1]!.colorHex);
    expect(core!.occupancyBars![0]!.colorHex).not.toBe(core!.occupancyBars![1]!.colorHex);
  });

  it('PR-ASIM-020: duplicate JSON ph:X for same label keeps last; CoreTypes-absent CSV uses 1/2/3 map', () => {
    const utilJson = JSON.stringify({
      traceEvents: [
        {
          name: 'AIC',
          ph: 'X',
          pid: 0,
          tid: 1,
          ts: 1,
          dur: 2,
          args: { utilization: '10%' },
        },
        {
          name: 'AIC',
          ph: 'X',
          pid: 0,
          tid: 1,
          ts: 5,
          dur: 3,
          args: { utilization: '77%' },
        },
      ],
    });
    const jsonDup = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'aicore_utilization.json': enc.encode(utilJson),
    });
    const jsonCore = findCoreFolder(jsonDup.swimlaneModel, 'Core0');
    expect(jsonCore!.occupancyBars).toHaveLength(1);
    expect(jsonCore!.occupancyBars![0]!.utilization).toBeCloseTo(77);
    expect(jsonCore!.occupancyBars![0]!.startTime).toBeCloseTo(5 * 1e3, 6);

    const noCoreTypes = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,0,100\n0,2,0,50\n0,3,0,25\n',
      ),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.0\nname,smoke\n',
      ),
    });
    const csvCore = findCoreFolder(noCoreTypes.swimlaneModel, 'Core0');
    expect(csvCore!.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    expect(csvCore!.occupancyBars![0]!.utilization).toBeCloseTo(100);

    const partialTypes = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,0,100\n0,2,0,50\n0,9,0,25\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.0\nname,smoke\n',
      ),
    });
    const partialCore = findCoreFolder(partialTypes.swimlaneModel, 'Core0');
    expect(partialCore!.occupancyBars?.map((b) => b.name)).toEqual(['AIC']);
    expect(partialCore!.occupancyBars![0]!.utilization).toBeCloseTo(100);
  });

  it('PR-ASIM-020: AiCoreOccupancy.csv fallback when JSON absent; hide when both absent', () => {
    const csvOnly = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,3673,9275\n0,2,3658,11556\n0,3,3621,11762\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n3,AIV1\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.65\nname,smoke\n',
      ),
    });
    const core = findCoreFolder(csvOnly.swimlaneModel, 'Core0');
    expect(core).toBeDefined();
    expect(core!.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    expect(core!.occupancyBars![0]!.utilization).toBeCloseTo(68.81, 1);
    expect(core!.occupancyBars![0]!.startTime).toBeCloseTo((3673 / (1.65 * 1000)) * 1e3, 4);

    const none = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(findCoreFolder(none.swimlaneModel, 'Core0')).toBeUndefined();
    expect(hasUtilSiblingCard(none.swimlaneModel)).toBe(false);
  });

  it('PR-ASIM-020: JSON preferred when both embeds present; Occupancy without frequency_ghz → no bars', () => {
    const utilJson = JSON.stringify({
      traceEvents: [
        {
          name: 'AIC',
          ph: 'X',
          pid: 0,
          tid: 1,
          ts: 10,
          dur: 5,
          args: { utilization: '42%' },
        },
      ],
    });
    const occupancy =
      'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,0,10000\n0,2,0,8000\n0,3,0,5000\n';
    const coreTypes = 'CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n3,AIV1\n';

    const both = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'aicore_utilization.json': enc.encode(utilJson),
      'AiCoreOccupancy.csv': enc.encode(occupancy),
      'CoreTypes.csv': enc.encode(coreTypes),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.65\nname,smoke\n',
      ),
    });
    const core = findCoreFolder(both.swimlaneModel, 'Core0');
    expect(core!.occupancyBars?.map((b) => b.name)).toEqual(['AIC']);
    expect(core!.occupancyBars![0]!.utilization).toBeCloseTo(42);
    expect(core!.occupancyBars![0]!.startTime).toBeCloseTo(10 * 1e3, 6);

    const noFreq = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(occupancy),
      'CoreTypes.csv': enc.encode(coreTypes),
      'KernelInfo.csv': enc.encode('KernelInfoAttr,KernelInfoVal\nname,smoke\n'),
    });
    expect(findCoreFolder(noFreq.swimlaneModel, 'Core0')?.occupancyBars).toBeUndefined();
  });

  it('PR-ASIM-020: blank TickStart/TickEnd cells are skipped (no Number empty→0 skew)', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,,5000\n0,2,1000,2000\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.0\nname,smoke\n',
      ),
    });
    const core = findCoreFolder(adapted.swimlaneModel, 'Core0');
    expect(core!.occupancyBars?.map((b) => b.name)).toEqual(['AIV0']);
    expect(core!.occupancyBars![0]!.utilization).toBeCloseTo(100);

    const badJson = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'aicore_utilization.json': enc.encode(
        JSON.stringify({
          traceEvents: [
            { name: 'AIC', ph: 'X', pid: 0, tid: 1, ts: '', dur: 5, args: { utilization: '50%' } },
            {
              name: 'AIV0',
              ph: 'X',
              pid: 0,
              tid: 2,
              ts: 1,
              dur: 2,
              args: { utilization: '80%' },
            },
          ],
        }),
      ),
    });
    const jsonCore = findCoreFolder(badJson.swimlaneModel, 'Core0');
    expect(jsonCore!.occupancyBars?.map((b) => b.name)).toEqual(['AIV0']);
    expect(jsonCore!.occupancyBars![0]!.utilization).toBeCloseTo(80);
  });

  it('PR-ASIM-020: multi-core Occupancy stays per CoreId; same-pair rows still min/max', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,0,1000\n1,1,100,200\n0,2,0,50\n1,1,150,180\n,1,0,10\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.0\nname,smoke\n',
      ),
    });
    const core0 = findCoreFolder(adapted.swimlaneModel, 'Core0');
    const core1 = findCoreFolder(adapted.swimlaneModel, 'Core1');
    expect(core0!.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0']);
    expect(core1!.occupancyBars?.map((b) => b.name)).toEqual(['AIC']);
    expect(core0!.occupancyBars![0]!.duration).toBeCloseTo(1000, 4);
    expect(core1!.occupancyBars![0]!.startTime).toBeCloseTo(100, 4);
    expect(core1!.occupancyBars![0]!.duration).toBeCloseTo(100, 4);
    expect(core0!.occupancyBars![0]!.utilization).toBeCloseTo(100);
    expect(core0!.occupancyBars![1]!.utilization).toBeCloseTo(5);
    expect(core1!.occupancyBars![0]!.utilization).toBeCloseTo(100);
  });

  it('PR-ASIM-020: overlapping tid across pids keeps distinct cores and labels', () => {
    const utilJson = JSON.stringify({
      traceEvents: [
        { name: 'process_name', ph: 'M', pid: 0, args: { name: 'Core 0' } },
        { name: 'process_name', ph: 'M', pid: 1, args: { name: 'Core 1' } },
        { name: 'thread_name', ph: 'M', pid: 0, tid: 1, args: { name: 'AIC' } },
        { name: 'thread_name', ph: 'M', pid: 1, tid: 1, args: { name: 'AIV0' } },
        {
          ph: 'X',
          pid: 0,
          tid: 1,
          ts: 1,
          dur: 2,
          args: { utilization: '40%' },
        },
        {
          ph: 'X',
          pid: 1,
          tid: 1,
          ts: 3,
          dur: 4,
          args: { utilization: '80%' },
        },
      ],
    });
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(emulateManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
      'aicore_utilization.json': enc.encode(utilJson),
    });
    const core0 = findCoreFolder(adapted.swimlaneModel, 'Core0');
    const core1 = findCoreFolder(adapted.swimlaneModel, 'Core1');
    expect(core0!.occupancyBars?.map((b) => b.name)).toEqual(['AIC']);
    expect(core1!.occupancyBars?.map((b) => b.name)).toEqual(['AIV0']);
    expect(core0!.occupancyBars![0]!.utilization).toBeCloseTo(40);
    expect(core1!.occupancyBars![0]!.utilization).toBeCloseTo(80);
  });

  it('PR-ASIM-020: occupancy Core0 added beside a Core1-only trace stays first-open', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_1_tracing_report_0.json': enc.encode(
        JSON.stringify({
          traceEvents: [
            { ph: 'M', name: 'process_name', pid: 0, args: { name: 'AIV0_SCALAR (scalar_instr)' } },
            { ph: 'M', name: 'thread_name', pid: 0, tid: 1, args: { name: 'SCALAR_SLOT00' } },
            { ph: 'X', name: 'op', pid: 0, tid: 1, ts: 0, dur: 10 },
          ],
        }),
      ),
      'AiCoreOccupancy.csv': enc.encode(
        'CoreId,CoreTypeId,TickStart,TickEnd\n0,1,0,1000\n1,1,0,800\n',
      ),
      'CoreTypes.csv': enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n'),
      'KernelInfo.csv': enc.encode(
        'KernelInfoAttr,KernelInfoVal\nfrequency_ghz,1.0\nname,smoke\n',
      ),
    });
    const card = adapted.swimlaneModel!.processes[0]!.threads.find((t) => t.name === 'Card0');
    expect(card?.children?.map((c) => c.name)).toEqual(['Core0', 'Core1']);
    const core0 = findCoreFolder(adapted.swimlaneModel, 'Core0');
    const core1 = findCoreFolder(adapted.swimlaneModel, 'Core1');
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds).toEqual(
      expect.arrayContaining([core1!.id]),
    );
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(core0!.id);
  });

  it('PR-ASIM-009: gelu.npu-rep opens as emulate with swimlane + PIPE + ArchDiagram + 53 performance hints (opName brand only)', () => {
    const bytes = new Uint8Array(
      readFileSync(resolve(__dirname, '../../data/gelu.npu-rep')),
    );
    const adapted = loadReportSource(bytes);
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
    expect(adapted.swimlaneModel!.maxTime).toBeGreaterThan(adapted.swimlaneModel!.minTime);
    // #335 / #336: gelu carries no §11.14 catalog, only the native producer trace;
    // that trace is the one pipe-trace row that keeps 流水视图显示 visible.
    expect(adapted.timelineTraces).toEqual([
      { id: 'pipeTrace', embedName: 'core_0_tracing_report_0.json' },
    ]);
    expect(adapted.selectedTimelineTraceId).toBe('pipeTrace');
    // DATA-57 / UI-71: gelu Trace ph:C util pipes fold under Simulator → Card0 → Core → Unit → Pipe.
    expect(adapted.swimlaneModel!.processes[0]?.name).toBe('Simulator');
    expect(adapted.swimlaneModel!.processes[0]!.threads.some((t) => t.name === 'Card0')).toBe(true);
    const geluRoot = adapted.swimlaneModel!.processes[0]!;
    expect(geluRoot.threads.some((t) => /SIMT_INSTR|BUBBLES/.test(t.name))).toBe(false);
    const geluCard = geluRoot.threads.find((t) => t.name === 'Card0')!;
    const geluCore0 = geluCard.children!.find((c) => c.name === 'Core0')!;
    const geluAiv0 = geluCore0.children!.find((u) => u.name === 'AIV0')!;
    const geluSimt = geluAiv0.children!.find((p) => p.name === 'SIMT')!;
    expect(geluSimt.children!.map((w) => w.name)).toEqual(['WARP00', 'WARP01']);
    expect(geluSimt.children![0]!.children!.some((s) => s.name === 'WARP00_SLOT00')).toBe(true);
    const geluAic = geluCore0.children!.find((u) => u.name === 'AIC')!;
    expect(geluAic.children!.some((p) => p.name === 'BUBBLES' && p.events.some((e) => e.name === 'BUBBLE'))).toBe(
      true,
    );
    const hasCounterPoints = (nodes: import('../../src/domain/types').SwimThread[]): boolean => {
      for (const t of nodes) {
        if ((t.counter?.points.length ?? 0) > 0) return true;
        if ((t.counterSeries?.length ?? 0) > 0) return true;
        if (t.children && hasCounterPoints(t.children)) return true;
      }
      return false;
    };
    expect(hasCounterPoints(adapted.swimlaneModel!.processes[0]!.threads)).toBe(true);
    // #180 / DATA-60: gelu occupancy bars on Core0; no sibling util Cards.
    expect(hasUtilSiblingCard(adapted.swimlaneModel)).toBe(false);
    const geluCore = findCoreFolder(adapted.swimlaneModel, 'Core0');
    expect(geluCore?.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    expect(geluCore?.occupancyBars?.[0]?.utilization).toBeCloseTo(68.81, 1);
    expect(geluAic.counterSeries?.[0]?.yMax).toBe(100);
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(geluAic!.id);
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(geluCore!.id);
    // Demo fixture aicore_util.npu-rep must stay wired to the same Core bars.
    const aicoreUtilPack = loadReportSource(
      new Uint8Array(readFileSync(resolve(__dirname, '../../data/aicore_util.npu-rep'))),
    );
    expect(hasUtilSiblingCard(aicoreUtilPack.swimlaneModel)).toBe(false);
    const aicoreDemo = findCoreFolder(aicoreUtilPack.swimlaneModel, 'Core0');
    expect(aicoreDemo?.occupancyBars?.map((b) => b.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    expect(aicoreDemo?.occupancyBars?.[0]?.utilization).toBeCloseTo(68.81, 1);
    // #181 / DATA-63: UnitUtilization → Sub-Core CounterTrack on unit folders.
    expect(geluAic?.counterSeries?.[0]?.points.length).toBeGreaterThan(0);
    expect(geluCore?.children?.map((u) => u.name).filter((n) => ['AIC', 'AIV0', 'AIV1'].includes(n))).toEqual(
      expect.arrayContaining(['AIC', 'AIV0', 'AIV1']),
    );
    expect(adapted.reportModel.profile).toBe('emulate');
    expect(adapted.reportModel.summary).toEqual({ opName: 'gelu_kernel' });
    expect(adapted.reportModel.summary).not.toHaveProperty('taskDurationUs');
    expect(adapted.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
    const sides = new Set(adapted.reportModel.pipeOccupancy.map((p) => p.side));
    expect([...sides].sort()).toEqual(['aic', 'aiv0', 'aiv1']);
    expect(adapted.reportModel.memoryTopology).toBeDefined();
    expect(adapted.capabilities).toContain('archDiagram');
    expect(adapted.capabilities).not.toContain('memoryDiagram');
    expect(adapted.reportModel.roofline).toBeUndefined();
    // DATA-65: demo SpeedOfLightData.csv + passing speed_of_light AnalysisState.
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.22 },
        { id: 'vector', ratio: 0.745 },
        { id: 'memory', ratio: 0.3825 },
      ],
    });
    expect((adapted.capabilities ?? []).map(String)).not.toContain('speedOfLight');
    // Layout+Cells demo embeds → multi-unit heat with independent UB views.
    expect(adapted.capabilities).toContain('memoryHeatmap');
    expect(adapted.reportModel.memoryHeatmap?.units.map((u) => u.id)).toEqual([
      'l1',
      'ub',
      'l0a',
      'l0b',
      'l0c',
    ]);
    const ub = adapted.reportModel.memoryHeatmap!.units.find((u) => u.id === 'ub')!;
    expect(ub.views.length).toBeGreaterThanOrEqual(1);
    expect(ub.views[0].totalBytes).toBeGreaterThan(0);

    // #184 / DATA-61: demo AsmMetrics + SourceFiles/Lines light Source | SASS with cross-conflict column.
    expect(adapted.capabilities).toContain('sourceTab');
    expect(adapted.reportModel.sourceCorrelation?.mock).toBe(false);
    expect(adapted.reportModel.sourceCorrelation?.files.length).toBe(1);
    expect(adapted.reportModel.sourceCorrelation?.files[0]?.sparse).toBe(false);
    expect(
      adapted.reportModel.sourceCorrelation?.files[0]?.metricsColumns.some(
        (c) => c.id === 'ubCrossInstructionBankConflicts',
      ),
    ).toBe(true);
    expect(adapted.reportModel.sourceCorrelation?.assembly.lines.length).toBe(924);
    expect(
      adapted.reportModel.sourceCorrelation?.assembly.metricsColumns.some(
        (c) => c.id === 'ubCrossInstructionBankConflicts',
      ),
    ).toBe(true);
    // #183 / DATA-64: SIMD Stall Sampling stackBar on Assembly from StallsJson.
    expect(
      adapted.reportModel.sourceCorrelation?.assembly.metricsColumns.some(
        (c) => c.id === 'simdStallSampling' && c.kind === 'stackBar',
      ),
    ).toBe(true);
    const stallHot = adapted.reportModel.sourceCorrelation?.assembly.lines.find(
      (l) => (l.values.simdStallSampling as number) > 0,
    );
    expect(stallHot?.stallBreakdown?.length).toBeGreaterThan(1);
    // UI-73: each VF-class source line carries its own L1 counts. Line 22 stays empty.
    const sourceFile = adapted.reportModel.sourceCorrelation?.files[0];
    expect(sourceFile?.metricsColumns.at(-1)).toMatchObject({
      id: 'vfCall',
      label: 'VFCALL',
      kind: 'stackBar',
    });
    expect(
      adapted.reportModel.sourceCorrelation?.assembly.metricsColumns.some((c) => c.id === 'vfCall'),
    ).toBe(false);
    expect(adapted.reportModel.sourceCorrelation?.navigateBy).toContain('vfCall');
    const vfRows = sourceFile?.lines.filter((l) => typeof l.values.vfCall === 'number') ?? [];
    expect(vfRows.length).toBe(35);
    const shapes = vfRows.map((l) =>
      (l.vfCallBreakdown ?? []).map((r) => `${r.metric}:${r.percent.toFixed(1)}`).join(','),
    );
    expect(new Set(shapes).size).toBe(vfRows.length);
    const line20 = sourceFile?.lines.find((l) => l.line === 20);
    expect(line20?.values.vfCall).toBe(66);
    expect(line20?.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([
      ['retired', 45],
      ['frontend_bound', 11],
      ['backend_vec_bound', 7],
      ['backend_asu_bound', 3],
    ]);
    const line21 = sourceFile?.lines.find((l) => l.line === 21);
    expect(line21?.values.vfCall).toBe(125);
    expect(line21?.vfCallBreakdown?.[0]?.metric).toBe('frontend_bound');
    expect(sourceFile?.lines.find((l) => l.line === 22)?.values.vfCall).toBeUndefined();

    // M4 performance-hints join: 25 instruction + 20 source-line + 8 kernel.
    expect(adapted.reportModel.performanceHints).toBeDefined();
    expect(adapted.reportModel.performanceHints!.length).toBe(53);
    expect(adapted.capabilities).toContain('performanceHints');
    const origins = adapted.reportModel.performanceHints!.reduce(
      (acc, h) => {
        acc[h.origin] = (acc[h.origin] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );
    expect(origins).toEqual({ instruction: 25, sourceLine: 20, kernel: 8 });
    const firstInstruction = adapted.reportModel.performanceHints!.find(
      (h) => h.origin === 'instruction',
    );
    expect(firstInstruction?.pc).toBe('624191680372');

    const summaryPayload = buildCannbotPayload('summary', adapted.reportModel, {
      name: 'gelu.npu-rep',
    });
    expect(summaryPayload.op_name).toBe('gelu_kernel');
    expect((summaryPayload.data as { pipeOccupancy: unknown[] }).pipeOccupancy.length).toBeGreaterThan(
      0,
    );
    expect((summaryPayload.data as { memoryTopology: unknown }).memoryTopology).toBeDefined();

    const computePayload = buildCannbotPayload('compute', adapted.reportModel);
    expect((computePayload.data as { pipeOccupancy: unknown[] }).pipeOccupancy.length).toBeGreaterThan(
      0,
    );

    const memoryPayload = buildCannbotPayload('memory', adapted.reportModel);
    expect((memoryPayload.data as { memoryTopology: unknown }).memoryTopology).toBeDefined();
  });

  it('PR-ASIM-009b: gelu_workspace.npu-rep lights sourceTab with missing-embed Source (UI-64 pick path)', () => {
    const bytes = new Uint8Array(
      readFileSync(resolve(__dirname, '../../data/gelu_workspace.npu-rep')),
    );
    const adapted = loadReportSource(bytes);
    expect(adapted.capabilities).toContain('sourceTab');
    const corr = adapted.reportModel.sourceCorrelation;
    expect(corr?.mock).toBe(false);
    expect(corr?.files.length).toBe(1);
    expect(corr?.files[0]?.path).toContain('gelu_custom.cpp');
    expect(corr?.files[0]?.text.startsWith(MISSING_SOURCE_EMBED_PREFIX)).toBe(true);
    expect(corr?.files[0]?.sparse).toBe(true);
    expect(
      corr?.files[0]?.metricsColumns.some((c) => c.id === 'ubCrossInstructionBankConflicts'),
    ).toBe(true);
    expect(corr?.assembly.lines.length).toBe(924);
    expect(
      corr?.assembly.metricsColumns.some((c) => c.id === 'ubCrossInstructionBankConflicts'),
    ).toBe(true);
    expect(adapted.reportModel.speedOfLight).toEqual({
      bars: [
        { id: 'cube', ratio: 0.22 },
        { id: 'vector', ratio: 0.745 },
        { id: 'memory', ratio: 0.3825 },
      ],
    });
  });

  it('PR-ASIM-021: simd_bank_conflicts.npu-rep ships conflict_count / conflict_instructions args (#182 / DATA-62)', () => {
    const adapted = loadReportSource(
      new Uint8Array(readFileSync(resolve(__dirname, '../../data/simd_bank_conflicts.npu-rep'))),
    );
    const model = adapted.swimlaneModel!;
    type Lane = (typeof model.processes)[number]['threads'][number];
    const walk = (threads: Lane[]): Lane['events'] =>
      threads.flatMap((t) => [...t.events, ...(t.children ? walk(t.children) : [])]);
    const conflictEvents = model.processes
      .flatMap((p) => walk(p.threads))
      .filter((e) => e.args?.conflict_count != null);
    expect(conflictEvents).toHaveLength(5);
    expect(conflictEvents.every((e) => Array.isArray(e.args?.conflict_instructions))).toBe(true);
    expect(conflictEvents.map((e) => e.args?.instr_id).sort((a, b) => Number(a) - Number(b))).toEqual([
      434, 769, 774, 903, 1017,
    ]);
  });

  it('PR-ASIM-025: native cores nest Simulator → Card → Core → Unit → Pipe → Slot', () => {
    const core = () =>
      JSON.stringify({
        traceEvents: [
          { ph: 'M', name: 'process_name', pid: 0, args: { name: 'AIV0_SCALAR (scalar_instr)' } },
          { ph: 'M', name: 'thread_name', pid: 0, tid: 1, args: { name: 'SCALAR_SLOT00' } },
          { ph: 'X', name: 'op', pid: 0, tid: 1, ts: 0, dur: 10 },
          {
            ph: 'M',
            name: 'process_name',
            pid: 1,
            args: { name: 'AIV0_UB_UTILIZATION (memory_utilization)' },
          },
          { ph: 'M', name: 'thread_name', pid: 1, tid: 0, args: { name: 'memory_utilization' } },
          {
            ph: 'C',
            name: 'memory_utilization',
            pid: 1,
            tid: 0,
            ts: 1,
            args: { 'Utilization (%)': 10 },
          },
        ],
      });
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'KernelInfo.csv': enc.encode('KernelInfoAttr,KernelInfoVal\nname,rms_norm_quant\n'),
      'core_7_tracing_report_0.json': enc.encode(core()),
      'core_0_tracing_report_0.json': enc.encode(core()),
    });
    const root = adapted.swimlaneModel!.processes[0]!;
    expect(adapted.swimlaneModel!.processes).toHaveLength(1);
    expect(root.name).toBe('Simulator');
    expect(root.threads.map((t) => t.name)).toEqual(['Card0']);
    expect(adapted.reportModel.summary).toEqual({ opName: 'rms_norm_quant' });
    const card = root.threads[0]!;
    expect(card.children!.map((c) => c.name)).toEqual(['Core0', 'Core7']);
    const aiv = card.children![0]!.children!.find((u) => u.name === 'AIV0')!;
    const scalar = aiv.children!.find((p) => p.name === 'SCALAR')!;
    expect(scalar.children!.map((s) => ({ id: s.id, name: s.name }))).toEqual([
      { id: 't-0-1', name: 'SCALAR_SLOT00' },
    ]);
    expect(findThreadById(adapted.swimlaneModel!, 'counter-1-memory_utilization')).toBeNull();
    const ub0 = findThreadById(adapted.swimlaneModel!, 'card-emulate/Core0/AIV0/UB');
    expect(ub0?.name).toBe('UB');
    expect(ub0?.counter?.points[0]?.v).toBe(10);
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds).toEqual(
      expect.arrayContaining(['card-emulate/Core7']),
    );
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(ub0!.id);
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(
      'card-emulate/Core0',
    );
    expect(adapted.swimlaneModel!.metadata?.defaultCollapsedIds ?? []).not.toContain(
      'card-emulate/Core0/AIV0',
    );
  });

  it('PR-ASIM-007: native core_*_tracing_report_*.json used when PipeTrace.json absent', () => {
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_0_tracing_report_0.json': enc.encode(minimalTraceUs()),
    });
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime).toBe(100_000);
  });

  it('PR-ASIM-007: native-only trace stays visible as the single pipe-trace menu row (#336)', () => {
    const native = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_0_tracing_report_0.json': enc.encode(minimalTraceUs()),
    });
    expect(native.timelineTraces).toEqual([
      { id: 'pipeTrace', embedName: 'core_0_tracing_report_0.json' },
    ]);
    expect(native.selectedTimelineTraceId).toBe('pipeTrace');
    expect(native.timelineTraceModels?.pipeTrace).toBe(native.swimlaneModel);

    // A §11.14 catalog still wins and keeps its own rows.
    const catalogOnly = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'PipeTrace.json': enc.encode(minimalTraceUs()),
    });
    expect(catalogOnly.timelineTraces).toEqual([
      { id: 'pipeTrace', embedName: 'PipeTrace.json' },
    ]);

    // Metrics-only packs have no timeline, so they expose no selector row.
    const metricsOnly = adaptEmulate({ 'manifest.json': enc.encode(exportCatalogManifest()) });
    expect(metricsOnly.swimlaneModel).toBeNull();
    expect(metricsOnly.timelineTraces).toBeUndefined();
    expect(metricsOnly.selectedTimelineTraceId).toBeUndefined();
    expect(metricsOnly.timelineTraceModels).toBeUndefined();
  });

  it('PR-ASIM-007: merges multiple native core_*_tracing_report_*.json (remapped pids; numeric core order)', () => {
    const core = (pid: number, name: string) =>
      JSON.stringify({
        displayTimeUnit: 'ns',
        traceEvents: [
          { name: 'process_name', ph: 'M', pid, args: { name } },
          { name: 'thread_name', ph: 'M', pid, tid: 1, args: { name: 'Cube' } },
          { name: 'op', ph: 'X', pid, tid: 1, ts: 0, dur: 50 },
        ],
      });
    // Insert core_10 before core_2 so localeCompare would reverse them; numeric sort must keep core_2 first.
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_10_tracing_report_0.json': enc.encode(core(0, 'AIC10')),
      'core_2_tracing_report_0.json': enc.encode(core(0, 'AIC2')),
    });
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.swimlaneModel!.processes.length).toBe(2);
    expect(adapted.swimlaneModel!.processes.map((p) => p.name)).toEqual(['AIC2', 'AIC10']);
    // Merged cores stay one timeline, named in numeric core order.
    expect(adapted.timelineTraces).toEqual([
      {
        id: 'pipeTrace',
        embedName: 'core_2_tracing_report_0.json+core_10_tracing_report_0.json',
      },
    ]);
  });

  it('PR-ASIM-007: remaps numeric-string pids across native cores', () => {
    const core = (pid: string, name: string) =>
      JSON.stringify({
        displayTimeUnit: 'ns',
        traceEvents: [
          { name: 'process_name', ph: 'M', pid, args: { name } },
          { name: 'thread_name', ph: 'M', pid, tid: 1, args: { name: 'Cube' } },
          { name: 'op', ph: 'X', pid, tid: 1, ts: 0, dur: 50 },
        ],
      });
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_0_tracing_report_0.json': enc.encode(core('0', 'AIC0')),
      'core_1_tracing_report_0.json': enc.encode(core('0', 'AIC1')),
    });
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.swimlaneModel!.processes.length).toBe(2);
    expect(adapted.swimlaneModel!.processes.map((p) => p.name)).toEqual(['AIC0', 'AIC1']);
  });

  it('PR-ASIM-026: SIMT warps and BUBBLES nest under the stamped core and unit', () => {
    const core = (slotEvent: string) =>
      JSON.stringify({
        traceEvents: [
          { ph: 'M', name: 'process_name', pid: 0, args: { name: 'AIV0_SCALAR (scalar_instr)' } },
          { ph: 'M', name: 'thread_name', pid: 0, tid: 1, args: { name: 'SCALAR_SLOT00' } },
          { ph: 'X', name: 'op', pid: 0, tid: 1, ts: 0, dur: 10 },
          { ph: 'M', name: 'process_name', pid: 1, args: { name: 'AIV0_SIMT_INSTR_WARP00' } },
          { ph: 'M', name: 'thread_name', pid: 1, tid: 0, args: { name: 'WARP00_SLOT00' } },
          { ph: 'X', name: 'SIMT_S2R', pid: 1, tid: 0, ts: 1, dur: 2 },
          { ph: 'M', name: 'process_name', pid: 2, args: { name: 'AIV1_SIMT_INSTR_WARP01' } },
          { ph: 'M', name: 'thread_name', pid: 2, tid: 0, args: { name: 'WARP01_SLOT00' } },
          { ph: 'X', name: slotEvent, pid: 2, tid: 0, ts: 2, dur: 2 },
          { ph: 'M', name: 'process_name', pid: 3, args: { name: 'AIC_BUBBLES' } },
          { ph: 'M', name: 'thread_name', pid: 3, tid: 0, args: { name: 'AIC_BUBBLES' } },
          {
            ph: 'X',
            name: 'BUBBLE',
            pid: 3,
            tid: 0,
            ts: 0,
            dur: 4,
            args: { main_pipeline: 'CUBE', category: 'data_stall' },
          },
          { ph: 'M', name: 'process_name', pid: 4, args: { name: 'AIV0_BUBBLES' } },
          { ph: 'M', name: 'thread_name', pid: 4, tid: 0, args: { name: 'AIV0_BUBBLES' } },
          { ph: 'X', name: 'BUBBLE', pid: 4, tid: 0, ts: 1, dur: 3 },
          { ph: 'M', name: 'process_name', pid: 5, args: { name: 'AIV1_BUBBLES' } },
          { ph: 'M', name: 'thread_name', pid: 5, tid: 0, args: { name: 'AIV1_BUBBLES' } },
          { ph: 'X', name: 'BUBBLE', pid: 5, tid: 0, ts: 2, dur: 2 },
        ],
      });
    const adapted = adaptEmulate({
      'manifest.json': enc.encode(exportCatalogManifest()),
      'core_16_tracing_report_0.json': enc.encode(core('SIMT_CORE16')),
      'core_0_tracing_report_0.json': enc.encode(core('SIMT_CORE0')),
    });
    const root = adapted.swimlaneModel!.processes[0]!;
    expect(root.name).toBe('Simulator');
    expect(root.threads.map((t) => t.name)).toEqual(['Card0']);
    const card = root.threads[0]!;
    expect(card.children!.map((c) => c.name)).toEqual(['Core0', 'Core16']);
    const lane = (coreName: string, unit: string, pipe: string) => {
      const coreNode = card.children!.find((c) => c.name === coreName)!;
      const unitNode = coreNode.children!.find((u) => u.name === unit)!;
      return unitNode.children!.find((p) => p.name === pipe)!;
    };
    const simt0 = lane('Core0', 'AIV0', 'SIMT');
    expect(simt0.children!.map((w) => w.name)).toEqual(['WARP00']);
    expect(simt0.children![0]!.children!.map((s) => s.name)).toEqual(['WARP00_SLOT00']);
    const warp1 = lane('Core0', 'AIV1', 'SIMT').children![0]!;
    expect(warp1.name).toBe('WARP01');
    expect(warp1.children![0]!.events[0]!.name).toBe('SIMT_CORE0');
    expect(lane('Core16', 'AIV1', 'SIMT').children![0]!.children![0]!.events[0]!.name).toBe(
      'SIMT_CORE16',
    );
    for (const coreName of ['Core0', 'Core16']) {
      for (const unit of ['AIC', 'AIV0', 'AIV1']) {
        const bubble = lane(coreName, unit, 'BUBBLES');
        expect(isFolderNode(bubble)).toBe(false);
        expect(bubble.events.some((e) => e.name === 'BUBBLE')).toBe(true);
      }
    }
    expect(lane('Core0', 'AIC', 'BUBBLES').id).not.toBe(lane('Core16', 'AIC', 'BUBBLES').id);
  });
});
describe('emulate pipe mappers', () => {
  it('maps PipeUtilizationHist PipeName → occupancy', () => {
    const items = pipeOccupancyFromHist(
      enc.encode('PipeName,CoreName,Utilization\nCube,AIC0,0.4\nVector,AIV0,0.6\n'),
    );
    expect(items.find((i) => i.id === 'cube')?.ratio).toBe(0.4);
    expect(items.find((i) => i.id === 'vector')?.ratio).toBe(0.6);
  });

  it('maps PipesUtilization ratios', () => {
    const items = pipeOccupancyFromPipesUtilization(
      enc.encode('CoreId,CoreTypeId,InstrQueueTypeId,PipeUtilization\n0,AIC,Scalar,25\n'),
    );
    expect(items.find((i) => i.id === 'scalar')?.ratio).toBe(0.25);
  });

  it('joins InstrQueueTypes/CoreTypes integer FKs; skips unmapped ids', () => {
    const queueTypes = enc.encode('InstrQueueTypeId,InstrQueueTypeName\n1,SCALAR\n5,MTE2\n');
    const coreTypes = enc.encode('CoreTypeId,CoreTypeName\n1,AIC\n2,AIV0\n');
    const items = pipeOccupancyFromPipesUtilization(
      enc.encode(
        'CoreId,CoreTypeId,InstrQueueTypeId,PipeUtilization\n0,1,1,50\n0,2,5,40\n0,1,99,10\n',
      ),
      { queueTypes, coreTypes },
    );
    expect(items.find((i) => i.id === 'scalar')?.ratio).toBe(0.5);
    expect(items.find((i) => i.id === 'mte2')?.ratio).toBe(0.4);
    expect(items.find((i) => i.id === 'scalar')?.side).toBe('aic'); // CoreTypes AIC
    expect(items.find((i) => i.id === 'mte2')?.side).toBe('aiv0'); // CoreTypes AIV0 (UI-54)
    expect(items.some((i) => /q99|Queue/.test(i.id) || /q99|Queue/.test(i.label))).toBe(false);
  });
});
