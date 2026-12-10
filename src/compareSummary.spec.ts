import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRep } from './adapters/parseRep';
import { compareReportSummaries, compareReportsDetailed } from './compareSummary';
import {
  NPU160_TYPE_CSV,
  NPU160_TYPE_JSON,
  NPU160_TYPE_NESTED,
  packNpuRep160,
} from '../playground/packNpuRep160';

/** Payload entries for one operator whose `OpBasicInfo.csv` reports `durationUs`. */
function operatorEntries(opName: string, durationUs: number) {
  const payloads = parseRep(new Uint8Array(readFileSync('data/out.rep'))).payloads;
  return Object.entries(payloads).map(([name, data]) => ({
    name,
    type: name.endsWith('.csv') ? NPU160_TYPE_CSV : NPU160_TYPE_JSON,
    data: name === 'OpBasicInfo.csv'
      ? new TextEncoder().encode(
          `Op Name,Op Type,Task Duration(us)\n${opName},Add,${durationUs}\n`,
        )
      : data,
  }));
}

/** Single-operator 160-byte pack reporting `durationUs`. */
function singleOperatorPack(opName: string, durationUs: number): Uint8Array {
  return packNpuRep160(operatorEntries(opName, durationUs));
}

/** Two-operator 160-byte pack: op1 runs 10 µs, op2 runs 20 µs. */
function multiOperatorPack(): Uint8Array {
  return packNpuRep160([
    { name: 'op1.npu.rep', type: NPU160_TYPE_NESTED, data: singleOperatorPack('alpha_op', 10) },
    { name: 'op2.npu.rep', type: NPU160_TYPE_NESTED, data: singleOperatorPack('beta_op', 20) },
  ]);
}

describe('compareReportSummaries', () => {
  it('diffs the exp fixtures through the public summary contract', () => {
    const current = new Uint8Array(readFileSync('data/exp-optimized.rep'));
    const baseline = new Uint8Array(readFileSync('data/exp-baseline.rep'));

    const summary = compareReportSummaries(current, baseline);

    expect(summary.current.taskDurationUs).toBeCloseTo(4.79, 2);
    expect(summary.baseline.taskDurationUs).toBeCloseTo(50.94, 2);
    expect(summary.taskDuration).not.toBeNull();
    expect(summary.taskDuration!.magnitude).toBeCloseTo(46.15, 2);
    expect(summary.taskDuration!.tone).toBe('decrease');
  });

  it('returns metrics, anomalies, and suggestions for the chat summary', () => {
    const current = new Uint8Array(readFileSync('data/exp-optimized.rep'));
    const baseline = new Uint8Array(readFileSync('data/exp-baseline.rep'));

    const details = compareReportsDetailed(current, baseline);
    const duration = details.metrics.find((metric) => metric.key === 'taskDurationUs');

    expect(duration).toMatchObject({ current: 4.79, baseline: 50.94, unit: 'µs' });
    expect(details.metrics.some((metric) => metric.kind === 'pipe')).toBe(true);
    expect(details.anomalies.some((anomaly) => anomaly.key === 'duration.improved')).toBe(true);
    expect(details.suggestions.length).toBeGreaterThan(0);
  });
});

describe('duration suggestions', () => {
  const baseline = singleOperatorPack('add_custom', 10);

  it('skips the speedup ratio when the rounded current duration is zero', () => {
    // 0.001 µs is real but roundDuration rounds it to 0; exact 0 exists too.
    for (const currentUs of [0, 0.001]) {
      const details = compareReportsDetailed(singleOperatorPack('add_custom', currentUs), baseline);
      const duration = details.metrics.find((metric) => metric.key === 'taskDurationUs');
      expect(duration).toMatchObject({ current: 0, baseline: 10 });

      const suggestion = details.suggestions.find((entry) => entry.key === 'duration.keep');
      expect(suggestion?.message).toBe(
        'Keep the change: the current report is 100.0% faster (the current duration is below rounding precision).',
      );
    }
  });

  it('keeps the measured ratio when the current duration is positive', () => {
    const details = compareReportsDetailed(singleOperatorPack('add_custom', 2), baseline);
    const suggestion = details.suggestions.find((entry) => entry.key === 'duration.keep');
    expect(suggestion?.message).toBe('Keep the change: the current report is 80.0% faster (about 5.00x).');
  });
});

describe('baseline operator selection', () => {
  const current = new Uint8Array(readFileSync('data/exp-optimized.rep'));

  it('resolves a display label to the baseline operator id', () => {
    const baseline = multiOperatorPack();

    const details = compareReportsDetailed(current, baseline, 'beta_op');
    expect(details.operator).toBe('op2.npu.rep');
    expect(details.baseline.opName).toBe('beta_op');
    expect(details.baseline.taskDurationUs).toBe(20);

    const summary = compareReportSummaries(current, baseline, 'beta_op');
    expect(summary.operator).toBe('op2.npu.rep');
    expect(summary.baseline.taskDurationUs).toBe(20);
  });

  it('accepts the stable operator id unchanged', () => {
    const baseline = multiOperatorPack();

    const summary = compareReportSummaries(current, baseline, 'op2.npu.rep');
    expect(summary.operator).toBe('op2.npu.rep');
    expect(summary.baseline.taskDurationUs).toBe(20);
  });

  it('rejects an unknown operator instead of comparing the pack root', () => {
    const baseline = multiOperatorPack();

    expect(() => compareReportSummaries(current, baseline, 'gamma_op')).toThrow(
      /unknown baseline operator "gamma_op"/,
    );
    expect(() => compareReportsDetailed(current, baseline, 'gamma_op')).toThrow(
      /unknown baseline operator "gamma_op"/,
    );
  });

  it('rejects an operator on a single-operator baseline', () => {
    const baseline = new Uint8Array(readFileSync('data/exp-baseline.rep'));

    expect(() => compareReportsDetailed(current, baseline, 'add_custom')).toThrow(
      /the baseline report has a single operator/,
    );
  });
});
