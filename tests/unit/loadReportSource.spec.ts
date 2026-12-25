import { describe, expect, it } from 'vitest';
import { loadReportSource, parseRep } from '../../src/index';
import { operatorsFromNestedNames } from '../../src/adapters/loadReportSource';
import { packNpuRep160, NPU160_TYPE_CSV, NPU160_TYPE_JSON, NPU160_TYPE_NESTED } from '../../playground/packNpuRep160';
import {
  loadNpuRepBytes,
  loadOutRepBytes,
  loadOutTraceBytes,
  loadResultNpuRepBytes,
  loadRooflineMultiNpuRepBytes,
  loadVectorMuladdNpuRepBytes,
} from '../helpers/fixtures';

describe('PR-JSON: standalone Chrome Trace', () => {
  it('PR-JSON-001: loads CTEF JSON without report aside data (PROC-3)', () => {
    const adapted = loadReportSource(loadOutTraceBytes());
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
    expect(adapted.swimlaneModel!.minTime).toBeLessThan(adapted.swimlaneModel!.maxTime);
    expect(adapted.reportModel.summary).toEqual({});
    expect(adapted.reportModel.pipeOccupancy).toEqual([]);
    expect(adapted.reportModel.overviewSeries).toEqual([]);
    expect(adapted.swimlaneModel!.processes[0]?.threads[0]?.utilization).toBeUndefined();
  });

  it('PR-JSON-002: loadReportSource still accepts .rep bytes', () => {
    const adapted = loadReportSource(loadOutRepBytes());
    expect(adapted.reportModel.summary.opName).toBe('add_custom');
    expect(adapted.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
  });

  it('PR-JSON-003: product npu-rep magic (160 and 164) loads and is not treated as CTEF', () => {
    // 164-byte interim sample (multi-op nested archives).
    const sample164 = loadReportSource(loadNpuRepBytes());
    expect(sample164.operators?.length).toBeGreaterThan(1);
    expect(sample164.reportModel.summary).not.toEqual({});
    expect(sample164.swimlaneModel!.processes.length).toBeGreaterThan(0);

    // 160-byte product leaf packed from out.rep payloads.
    const payloads = parseRep(loadOutRepBytes()).payloads;
    const entries = Object.entries(payloads).map(([name, data]) => ({
      name,
      type: name.endsWith('.csv') ? NPU160_TYPE_CSV : NPU160_TYPE_JSON,
      data,
    }));
    const leaf160 = loadReportSource(packNpuRep160(entries));
    expect(leaf160.operators).toBeUndefined();
    expect(leaf160.reportModel.summary.opName).toBe('add_custom');
    expect(leaf160.swimlaneModel!.processes.length).toBeGreaterThan(0);
  });

  it('PR-NPU-004: loadReportSource loads multi-op npu-rep (default first operator)', () => {
    const adapted = loadReportSource(loadNpuRepBytes());
    expect(adapted.operators?.map((o) => o.id)).toEqual(['op1.npu.rep', 'op2.npu.rep']);
    expect(adapted.operators?.map((o) => o.label)).toEqual([
      'add_custom (op1)',
      'add_custom (op2)',
    ]);
    expect(adapted.selectedOperatorId).toBe('op1.npu.rep');
    expect(adapted.reportModel.summary.opName).toBe('add_custom');
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
    expect(adapted.operatorReports?.['op2.npu.rep']?.reportModel.summary.opName).toBe('add_custom');
  });

  it('PR-NPU-005: duplicate operator stems throw', () => {
    expect(() => operatorsFromNestedNames(['op1.npu.rep', 'op1.rep'])).toThrow(
      /duplicate operator stem "op1"/,
    );
    expect(operatorsFromNestedNames(['op1.npu.rep', 'op2.npu.rep'])).toEqual([
      { id: 'op1.npu.rep', label: 'op1' },
      { id: 'op2.npu.rep', label: 'op2' },
    ]);
  });

  it('PR-NPU-008: loadReportSource routes 160-byte leaf to a full single-op report', () => {
    // Build a flat 160-byte leaf from out.rep payloads (adds the trace.json the
    // committed data/result.npu-rep omits).
    const payloads = parseRep(loadOutRepBytes()).payloads;
    const entries = Object.entries(payloads).map(([name, data]) => ({
      name,
      type: name.endsWith('.csv') ? NPU160_TYPE_CSV : NPU160_TYPE_JSON,
      data,
    }));
    const leaf = packNpuRep160(entries);

    const adapted = loadReportSource(leaf);
    expect(adapted.operators).toBeUndefined();
    expect(adapted.reportModel.summary.opName).toBe('add_custom');
    expect(adapted.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
    // Leaf pack: no nested operator id to attribute rows to.
    expect(adapted.reportModel.operatorRows?.length).toBeGreaterThan(0);
    expect(adapted.reportModel.operatorRows?.every((row) => row.sourceOperatorId === undefined)).toBe(
      true,
    );
  });

  it('PR-NPU-009: metrics-only 160-byte sample adapts with a null swimlane (no hard error)', () => {
    // data/result.npu-rep is a partial metric pack (no trace.json / OpBasicInfo):
    // it must adapt to a metrics-only report (null swimlane + populated aside)
    // rather than throwing, so the viewer can render the aside without a timeline.
    const adapted = loadReportSource(loadResultNpuRepBytes());
    expect(adapted.swimlaneModel).toBeNull();
    expect(adapted.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
    expect(adapted.reportModel.memoryTables.length).toBeGreaterThan(0);
    expect(adapted.reportModel.hardwareDetails).toBeDefined();
    expect(adapted.operators).toBeUndefined();
  });

  it('PR-VM-009b: roofline_multi fixture exposes several HardwareInfo Roofline circles', () => {
    // data/roofline_multi.npu-rep = example160 embeds + §11.8.2 Roofline JSON (9 w/t/q keys).
    const adapted = loadReportSource(loadRooflineMultiNpuRepBytes());
    const roof = adapted.reportModel.roofline;
    expect(roof).toBeDefined();
    expect(adapted.capabilities).toContain('roofline');
    // example160 is Op Type vector, so AIC Roofline keys stay off the chart.
    expect(adapted.reportModel.summary.opType).toBe('vector');
    expect(roof!.points.map((p) => p.id).sort()).toEqual([
      'aiv_simd_b16',
      'aiv_simd_b32',
      'aiv_simd_b8',
      'aiv_simt_b16',
      'aiv_simt_b32',
      'aiv_simt_b8',
    ]);
    // Shared seriesIds get producer-key labels; AIV dtypes stay even when JSON is sparse.
    expect(roof!.points.some((p) => p.label.includes('('))).toBe(true);
    expect(roof!.series.map((s) => s.id)).toEqual(['aiv-fp16', 'aiv-bp16', 'aiv-fp32']);
  });

  it('PR-NPU-010: product npu-rep with PipeTrace.json + Summary.jsonl renders timeline and op identity', () => {
    // vector_muladd_plain.npu-rep uses the product timeline/summary names:
    // PipeTrace.json (timeline, µs) and Summary.jsonl (OpInfoSummary).
    const adapted = loadReportSource(loadVectorMuladdNpuRepBytes());

    expect(adapted.operators).toBeUndefined();
    expect(adapted.swimlaneModel).not.toBeNull();
    expect(adapted.swimlaneModel!.processes.length).toBeGreaterThan(0);
    // Timeline is µs → ns: ~12.2 µs span becomes ~12,190 ns.
    expect(adapted.swimlaneModel!.maxTime).toBeGreaterThan(adapted.swimlaneModel!.minTime);
    expect(adapted.swimlaneModel!.maxTime - adapted.swimlaneModel!.minTime).toBeGreaterThan(10_000);

    expect(adapted.reportModel.summary.opName).toBe('vector_muladd_plain');
    expect(adapted.reportModel.summary.opType).toBe('vector');
    expect(adapted.reportModel.summary.taskDurationUs).toBeCloseTo(51.701);
    expect(adapted.reportModel.summary.blockDim).toBe(64);
    expect(adapted.reportModel.summary.pid).toBe('112112');
    expect(adapted.reportModel.pipeOccupancy.length).toBeGreaterThan(0);
    expect(adapted.reportModel.hardwareDetails).toBeDefined();
  });

  it('PR-NPU-011: product npu-rep derives compute/BW/utilization + summary categories', () => {
    const adapted = loadReportSource(loadVectorMuladdNpuRepBytes());
    const { summary, bandwidthCards, summaryCategories, computeCard } = adapted.reportModel;

    // Core count resolves from spaced HardwareInfo keys (`ai vector count`).
    expect(summary.coreCount).toBe(72);

    // Bandwidth cards prefer summary.jsonl (Memory category) with peak from OpInfoSummary.
    expect(summary.gmBwTheoreticalGBs).toBe(1600);
    expect(summary.gmReadBw).toBeCloseTo(20.365732, 4);
    expect(summary.gmWriteBw).toBeCloseTo(6.786368, 4);
    expect(bandwidthCards?.map((c) => c.id)).toEqual(['input', 'output']);

    // Parallel utilization / balance (OpInfoSummary derived).
    expect(summary.parallelUtilization).toBeCloseTo(0.981418, 4);
    expect(summary.parallelBalance).toBeCloseTo(0.933769, 4);

    // This sample has no aic/aiv_flops in OpInfoSummary and no *_fops columns,
    // so computeCard may be absent; parallel util still comes from summary.jsonl.
    expect(summary.aicFlops).toBeUndefined();
    if (computeCard) {
      expect(computeCard.sides.length).toBeGreaterThan(0);
    }

    // Detail surface categories from summary.jsonl (OpInfoSummary excluded).
    const ids = summaryCategories?.map((c) => c.id) ?? [];
    expect(ids).toContain('PipeUtilization');
    expect(ids).toContain('Memory');
    expect(ids).not.toContain('OpInfoSummary');
    const pipeCat = summaryCategories!.find((c) => c.id === 'PipeUtilization')!;
    expect(pipeCat.fields.some((f) => f.key === 'aiv_vec_ratio')).toBe(true);
  });

  it('PR-NPU-008: loadReportSource routes nested 160-byte container to multi-op report', () => {
    const payloads = parseRep(loadOutRepBytes()).payloads;
    const toEntries = () =>
      Object.entries(payloads).map(([name, data]) => ({
        name,
        type: name.endsWith('.csv') ? NPU160_TYPE_CSV : NPU160_TYPE_JSON,
        data,
      }));

    const op1 = packNpuRep160(toEntries());
    const op2 = packNpuRep160(toEntries());
    const outer = packNpuRep160([
      { name: 'op1.npu.rep', type: NPU160_TYPE_NESTED, data: op1 },
      { name: 'op2.npu.rep', type: NPU160_TYPE_NESTED, data: op2 },
    ]);

    const adapted = loadReportSource(outer);
    expect(adapted.operators?.map((o) => o.id)).toEqual(['op1.npu.rep', 'op2.npu.rep']);
    expect(adapted.operators?.map((o) => o.label)).toEqual([
      'add_custom (op1)',
      'add_custom (op2)',
    ]);
    expect(adapted.selectedOperatorId).toBe('op1.npu.rep');
    expect(adapted.reportModel.summary.opName).toBe('add_custom');
    expect(adapted.operatorReports?.['op2.npu.rep']?.reportModel.summary.opName).toBe('add_custom');
    const operatorIds = adapted.operators!.map((o) => o.id);
    const rows = adapted.reportModel.operatorRows!;
    expect(rows.length).toBe(operatorIds.length);
    expect(rows.every((row) => operatorIds.includes(row.sourceOperatorId!))).toBe(true);
  });

  it('PR-NPU-014: distinct pack labels stay plain (no stem suffix)', () => {
    const payloads = parseRep(loadOutRepBytes()).payloads;
    const toEntries = (opName?: string) =>
      Object.entries(payloads).map(([name, data]) => ({
        name,
        type: name.endsWith('.csv') ? NPU160_TYPE_CSV : NPU160_TYPE_JSON,
        data:
          name === 'OpBasicInfo.csv' && opName
            ? new TextEncoder().encode(`Op Name,Op Type,Task Duration(us)\n${opName},Add,1\n`)
            : data,
      }));
    const outer = packNpuRep160([
      { name: 'op1.npu.rep', type: NPU160_TYPE_NESTED, data: packNpuRep160(toEntries()) },
      {
        name: 'op2.npu.rep',
        type: NPU160_TYPE_NESTED,
        data: packNpuRep160(toEntries('beta_op')),
      },
    ]);

    expect(loadReportSource(outer).operators?.map((o) => o.label)).toEqual([
      'add_custom',
      'beta_op',
    ]);
  });
});
