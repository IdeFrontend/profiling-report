/**
 * Public report-to-report summary used by the DSH chat comparison card and
 * answer. Pure module: no Vue/DOM imports, safe for a Node host.
 */
import { loadReportSource } from './adapters/loadReportSource';
import { metricDiff, type DiffTone } from './domain/metricDiff';
import type { AdaptedReport, ReportViewModel, SummaryMetrics } from './domain/types';

export interface ReportSideSummary {
  opName?: string;
  taskDurationUs?: number;
}

export interface ReportComparisonSummary {
  current: ReportSideSummary;
  baseline: ReportSideSummary;
  /** delta = baseline − current, unsigned magnitude for display. */
  taskDuration: { delta: number; magnitude: number; tone: DiffTone } | null;
  /** Resolved baseline operator id (the caller may pass an id or a label). */
  operator?: string;
}

export type ComparisonMetricKind = 'summary' | 'pipe' | 'memory' | 'roofline';
export type ComparisonDirection = 'lower-better' | 'higher-better' | 'neutral';

export interface ComparisonMetric {
  key: string;
  label: string;
  unit: string;
  kind: ComparisonMetricKind;
  current: number | null;
  baseline: number | null;
  delta: number | null;
  magnitude: number | null;
  tone: DiffTone | null;
  direction: ComparisonDirection;
}

export interface ComparisonAnomaly {
  key: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
}

export interface ComparisonSuggestion {
  key: string;
  message: string;
}

export interface ReportComparisonDetails {
  current: ReportSideSummary;
  baseline: ReportSideSummary;
  /** Resolved baseline operator id (the caller may pass an id or a label). */
  operator?: string;
  metrics: ComparisonMetric[];
  anomalies: ComparisonAnomaly[];
  suggestions: ComparisonSuggestion[];
  hints: string[];
}

/**
 * Resolve a caller-supplied baseline operator (stable id or display label) to
 * the pack's id. An unknown operator throws: silently comparing the pack root
 * would answer for an operator the caller never asked about.
 */
function resolveOperatorId(adapted: AdaptedReport, operator?: string): string | undefined {
  const requested = operator?.trim();
  if (!requested) return undefined;
  const operators = adapted.operators ?? [];
  const byId = operators.find((entry) => entry.id === requested);
  if (byId) return byId.id;
  const byLabel = operators.find((entry) => entry.label === requested);
  if (byLabel) return byLabel.id;
  const reportIds = Object.keys(adapted.operatorReports ?? {});
  if (reportIds.includes(requested)) return requested;
  const known = operators.length > 0
    ? operators.map((entry) => `${JSON.stringify(entry.id)} (${JSON.stringify(entry.label)})`).join(', ')
    : reportIds.length > 0
      ? reportIds.map((id) => JSON.stringify(id)).join(', ')
      : 'none — the baseline report has a single operator';
  throw new Error(
    `[profiling-report] unknown baseline operator ${JSON.stringify(requested)}; available: ${known}`,
  );
}

function operatorReportOf(adapted: AdaptedReport, operatorId: string): AdaptedReport {
  const selected = adapted.operatorReports?.[operatorId];
  if (!selected) {
    throw new Error(
      `[profiling-report] baseline operator ${JSON.stringify(operatorId)} has no adapted report`,
    );
  }
  return selected;
}

function summaryOf(adapted: AdaptedReport, operatorId?: string): SummaryMetrics {
  return operatorId
    ? operatorReportOf(adapted, operatorId).reportModel.summary
    : adapted.reportModel.summary;
}

function modelOf(adapted: AdaptedReport, operatorId?: string): ReportViewModel {
  return operatorId
    ? operatorReportOf(adapted, operatorId).reportModel
    : adapted.reportModel;
}

/**
 * Compare the two reports' task durations using the same diff contract as the
 * viewer (delta = baseline − current; tone is the current value's direction).
 */
export function compareReportSummaries(
  currentBytes: Uint8Array,
  baselineBytes: Uint8Array,
  operator?: string,
): ReportComparisonSummary {
  const current = loadReportSource(currentBytes);
  const baseline = loadReportSource(baselineBytes);
  const baselineOperatorId = resolveOperatorId(baseline, operator);
  const cur = summaryOf(current);
  const base = summaryOf(baseline, baselineOperatorId);
  const diff = metricDiff(cur.taskDurationUs, base.taskDurationUs);
  return {
    current: { opName: cur.opName, taskDurationUs: cur.taskDurationUs },
    baseline: { opName: base.opName, taskDurationUs: base.taskDurationUs },
    taskDuration: diff
      ? { delta: diff.delta, magnitude: diff.magnitude, tone: diff.tone }
      : null,
    operator: baselineOperatorId,
  };
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function percent(value: number | null | undefined): number | null {
  const n = finite(value);
  return n == null ? null : round2(Math.min(100, Math.max(0, n)));
}

function roundDuration(value: number | undefined): number | null {
  const n = finite(value);
  return n == null ? null : round2(n);
}

function fractionPercent(value: number | undefined): number | null {
  return value == null ? null : percent(value * 100);
}

function ratioPercent(value: number | undefined): number | null {
  return value == null ? null : percent(value * 100);
}

function utilization(measured: number | undefined, peak: number | undefined): number | null {
  const m = finite(measured);
  const p = finite(peak);
  if (m == null || p == null || p <= 0) return null;
  return percent((m / p) * 100);
}

function computeUtil(report: ReportViewModel, side: 'aic' | 'aiv'): number | null {
  const row = report.computeCard?.sides.find((entry) => entry.side === side);
  return row ? utilization(row.measuredTflops, row.peakTflops) : null;
}

function bandwidthUtil(report: ReportViewModel, id: 'input' | 'output'): number | null {
  const card = report.bandwidthCards?.find((entry) => entry.id === id);
  if (!card || card.sides.length === 0) return null;
  const measured = card.sides.reduce((sum, side) => sum + (finite(side.measuredGBs) ?? 0), 0);
  return utilization(measured, card.sides[0]?.peakGBs);
}

function pushMetric(
  metrics: ComparisonMetric[],
  key: string,
  label: string,
  unit: string,
  kind: ComparisonMetricKind,
  current: number | null,
  baseline: number | null,
  direction: ComparisonDirection,
): void {
  const diff = metricDiff(current ?? undefined, baseline ?? undefined);
  metrics.push({
    key,
    label,
    unit,
    kind,
    current,
    baseline,
    delta: diff?.delta ?? null,
    magnitude: diff?.magnitude ?? null,
    tone: diff?.tone ?? null,
    direction,
  });
}

function byKey(metrics: ComparisonMetric[], key: string): ComparisonMetric | undefined {
  return metrics.find((metric) => metric.key === key);
}

function buildAnomalies(metrics: ComparisonMetric[], hints: string[]): ComparisonAnomaly[] {
  const anomalies: ComparisonAnomaly[] = [];
  const add = (key: string, severity: ComparisonAnomaly['severity'], message: string): void => {
    if (!anomalies.some((entry) => entry.key === key)) {
      anomalies.push({ key, severity, message });
    }
  };

  const duration = byKey(metrics, 'taskDurationUs');
  if (duration?.current != null && duration.baseline != null && duration.baseline !== 0) {
    const change = Math.abs((duration.current - duration.baseline) / duration.baseline) * 100;
    if (duration.current < duration.baseline) {
      add('duration.improved', 'info', `Task duration decreased by ${change.toFixed(2)}% (improvement).`);
    } else if (duration.current > duration.baseline) {
      add('duration.regressed', 'warning', `Task duration increased by ${change.toFixed(2)}% (regression).`);
    }
  }

  const aicore = byKey(metrics, 'parallelUtilization');
  if (aicore?.current == null && aicore?.baseline != null) {
    add('aicore.missing', 'warning', 'AICore parallel utilization is unavailable in the current report.');
  } else if (aicore?.current != null) {
    if (aicore.current < 50) {
      add('aicore.low', 'warning', `AICore parallel utilization is low at ${aicore.current.toFixed(2)}%.`);
    } else if (aicore.current > 90) {
      add('aicore.high', 'info', `AICore parallel utilization is high at ${aicore.current.toFixed(2)}%.`);
    }
  }

  for (const key of ['computeAic', 'computeAiv'] as const) {
    const metric = byKey(metrics, key);
    if (metric?.current == null && metric?.baseline != null) {
      add(`${key}.missing`, 'warning', `${metric.label} is unavailable in the current report.`);
    } else if (metric?.current != null && metric.current > 90) {
      add(`${key}.high`, 'info', `${metric.label} is high at ${metric.current.toFixed(2)}%.`);
    }
  }

  for (const key of ['bandwidthRead', 'bandwidthWrite'] as const) {
    const metric = byKey(metrics, key);
    if (metric?.current == null && metric?.baseline != null) {
      add(`${key}.missing`, 'warning', `${metric.label} is unavailable in the current report.`);
    } else if (metric?.current != null && metric.current > 80) {
      add(`${key}.high`, 'warning', `${metric.label} is high at ${metric.current.toFixed(2)}% (likely memory-bound).`);
    }
  }

  const pipes = metrics.filter((metric) => metric.kind === 'pipe');
  const activePipes = pipes.filter((metric) => metric.current != null);
  const hottest = [...activePipes].sort((left, right) => (right.current ?? 0) - (left.current ?? 0))[0];
  if (hottest?.current != null && hottest.current >= 80) {
    add(`pipe.hot.${hottest.key}`, 'warning', `${hottest.label} utilization is high at ${hottest.current.toFixed(2)}% (likely bottleneck).`);
  }
  if (activePipes.length > 0 && activePipes.every((metric) => (metric.current ?? 0) < 10)) {
    add('pipe.low', 'warning', 'All PIPE utilizations are below 10%; the kernel may be latency-bound.');
  }
  for (const pipe of pipes) {
    if (pipe.baseline != null && pipe.current == null) {
      add(`pipe.missing.${pipe.key}`, 'warning', `${pipe.label} is unavailable in the current report.`);
    }
  }

  const icache = pipes.find((metric) => metric.label.toLowerCase().includes('icache'));
  if (icache?.current != null && icache.current > 10) {
    add('icache.high', 'warning', `ICache Miss is high at ${icache.current.toFixed(2)}%.`);
  }

  const memoryPlates = metrics.filter((metric) => metric.kind === 'memory' && metric.key !== 'memory.l2Peak');
  const hottestPlate = [...memoryPlates]
    .filter((metric) => metric.current != null)
    .sort((left, right) => (right.current ?? 0) - (left.current ?? 0))[0];
  if (hottestPlate?.current != null && hottestPlate.current > 80) {
    add(`memory.hot.${hottestPlate.key}`, 'warning', `${hottestPlate.label} is high at ${hottestPlate.current.toFixed(2)}%.`);
  }
  for (const plate of memoryPlates) {
    if (plate.baseline != null && plate.current == null) {
      add(`memory.missing.${plate.key}`, 'warning', `${plate.label} is unavailable in the current report.`);
    }
  }

  for (const mix of metrics.filter((metric) => metric.kind === 'roofline')) {
    if (mix.magnitude != null && mix.magnitude >= 10) {
      add(`roofline.mix.${mix.key}`, 'info', `${mix.label} changed by ${mix.magnitude.toFixed(2)} percentage points.`);
    }
  }

  for (const [index, hint] of hints.slice(0, 5).entries()) {
    add(`hint.${index}`, 'warning', `Pack performance hint: ${hint}`);
  }

  return anomalies.slice(0, 12);
}

function buildSuggestions(
  metrics: ComparisonMetric[],
  anomalies: ComparisonAnomaly[],
  hints: string[],
): ComparisonSuggestion[] {
  const suggestions: ComparisonSuggestion[] = [];
  const add = (key: string, message: string): void => {
    if (!suggestions.some((entry) => entry.key === key)) suggestions.push({ key, message });
  };

  const duration = byKey(metrics, 'taskDurationUs');
  if (duration?.current != null && duration.baseline != null && duration.baseline > 0) {
    if (duration.current < duration.baseline) {
      // roundDuration may turn a tiny positive duration into 0; a speedup ratio
      // needs a positive denominator, so say why there is no ratio instead.
      const ratio = duration.current > 0 ? duration.baseline / duration.current : null;
      const speedup = ratio === null
        ? 'the current duration is below rounding precision'
        : `about ${ratio.toFixed(2)}x`;
      add('duration.keep', `Keep the change: the current report is ${((1 - duration.current / duration.baseline) * 100).toFixed(1)}% faster (${speedup}).`);
    } else if (duration.current > duration.baseline) {
      add('duration.investigate', 'Investigate the regression; start with the largest changed metric in the differences list.');
    }
  }

  const hotPipe = anomalies.find((entry) => entry.key.startsWith('pipe.hot.'));
  if (hotPipe) {
    add('pipe.focus', `Focus on the hottest PIPE family; inspect its stalls in Source: ${hotPipe.message}`);
  }
  if (anomalies.some((entry) => entry.key === 'pipe.low')) {
    add('pipe.parallelism', 'Raise parallelism or block size; no PIPE family is meaningfully utilized.');
  }
  if (anomalies.some((entry) => entry.key === 'bandwidthRead.high' || entry.key === 'bandwidthWrite.high')) {
    add('memory.bound', 'The kernel looks memory-bound; improve data locality, coalescing, and reuse.');
  }
  if (anomalies.some((entry) => entry.key === 'computeAic.high' || entry.key === 'computeAiv.high')) {
    add('compute.bound', 'The kernel looks compute-bound; consider dtype, vectorization, or tiling.');
  }
  if (anomalies.some((entry) => entry.key === 'icache.high')) {
    add('icache.reduce', 'Reduce instruction footprint and code size to lower ICache misses.');
  }
  if (anomalies.some((entry) => entry.key === 'aicore.low' || entry.key === 'aicore.missing')) {
    add('aicore.check', 'Check parallelism/block size and the hardware-info fields behind AICore utilization.');
  }
  if (anomalies.some((entry) => entry.key.includes('.missing'))) {
    add('metrics.missing', 'Some comparison metrics are missing; check HardwareInfo/summary fields in both reports.');
  }
  if (hints.length > 0) {
    add('hints.review', 'Review the pack-provided performance hints before the next optimization.');
  }
  if (suggestions.length === 0) {
    add('none', 'No major issues detected; keep monitoring after the next change.');
  }
  return suggestions.slice(0, 6);
}

/**
 * Detailed public comparison: summary cards, PIPE, memory topology badges,
 * roofline mix, anomalies, and rule-based suggestions. All messages are
 * English; the caller translates them for the user.
 */
export function compareReportsDetailed(
  currentBytes: Uint8Array,
  baselineBytes: Uint8Array,
  operator?: string,
): ReportComparisonDetails {
  const currentAdapted = loadReportSource(currentBytes);
  const baselineAdapted = loadReportSource(baselineBytes);
  const current = currentAdapted.reportModel;
  const baselineOperatorId = resolveOperatorId(baselineAdapted, operator);
  const baseline = modelOf(baselineAdapted, baselineOperatorId);
  const metrics: ComparisonMetric[] = [];

  pushMetric(metrics, 'taskDurationUs', 'Task duration', 'µs', 'summary',
    roundDuration(current.summary.taskDurationUs), roundDuration(baseline.summary.taskDurationUs), 'lower-better');
  pushMetric(metrics, 'parallelUtilization', 'AICore parallel utilization', '%', 'summary',
    fractionPercent(current.summary.parallelUtilization), fractionPercent(baseline.summary.parallelUtilization), 'higher-better');
  pushMetric(metrics, 'parallelBalance', 'AICore load balance', '%', 'summary',
    fractionPercent(current.summary.parallelBalance), fractionPercent(baseline.summary.parallelBalance), 'higher-better');
  pushMetric(metrics, 'computeAic', 'Compute AIC utilization', '%', 'summary',
    computeUtil(current, 'aic'), computeUtil(baseline, 'aic'), 'higher-better');
  pushMetric(metrics, 'computeAiv', 'Compute AIV utilization', '%', 'summary',
    computeUtil(current, 'aiv'), computeUtil(baseline, 'aiv'), 'higher-better');
  pushMetric(metrics, 'bandwidthRead', 'Bandwidth read utilization', '%', 'summary',
    bandwidthUtil(current, 'input'), bandwidthUtil(baseline, 'input'), 'higher-better');
  pushMetric(metrics, 'bandwidthWrite', 'Bandwidth write utilization', '%', 'summary',
    bandwidthUtil(current, 'output'), bandwidthUtil(baseline, 'output'), 'higher-better');

  const pipeEntries = new Map<string, { label: string; current: number | null; baseline: number | null }>();
  for (const [report, side] of [[current, 'current'], [baseline, 'baseline']] as const) {
    for (const item of report.pipeOccupancy) {
      const key = item.id || item.label;
      const entry = pipeEntries.get(key) ?? { label: item.label, current: null, baseline: null };
      entry[side] = ratioPercent(item.ratio);
      pipeEntries.set(key, entry);
    }
  }
  for (const [key, entry] of pipeEntries) {
    pushMetric(metrics, `pipe.${key}`, `PIPE ${entry.label}`, '%', 'pipe', entry.current, entry.baseline, 'neutral');
  }

  const plateEntries = new Map<string, { label: string; current: number | null; baseline: number | null }>();
  for (const [report, side] of [[current, 'current'], [baseline, 'baseline']] as const) {
    const labels = new Map((report.memoryTopology?.nodes ?? []).map((node) => [node.id, node.label] as const));
    for (const plate of report.memoryTopology?.plates ?? []) {
      const key = plate.node;
      const entry = plateEntries.get(key) ?? { label: labels.get(key) ?? key, current: null, baseline: null };
      entry[side] = finite(plate.value ?? null);
      plateEntries.set(key, entry);
    }
  }
  for (const [key, entry] of plateEntries) {
    pushMetric(metrics, `memory.${key}`, `Memory ${entry.label}`, '%', 'memory', entry.current, entry.baseline, 'neutral');
  }
  const l2Peak = (report: ReportViewModel): number | null =>
    finite(report.memoryTopology?.nodes.find((node) => node.id === 'l2')?.peakPct ?? null);
  pushMetric(metrics, 'memory.l2Peak', 'L2 Cache peak', '%', 'memory', l2Peak(current), l2Peak(baseline), 'higher-better');

  const mixEntries = new Map<string, { label: string; current: number | null; baseline: number | null }>();
  for (const [report, side] of [[current, 'current'], [baseline, 'baseline']] as const) {
    for (const mix of report.roofline?.mixLabels ?? []) {
      const key = mix.id || mix.label;
      const entry = mixEntries.get(key) ?? { label: mix.label, current: null, baseline: null };
      entry[side] = finite(mix.percent);
      mixEntries.set(key, entry);
    }
  }
  for (const [key, entry] of mixEntries) {
    pushMetric(metrics, `roofline.${key}`, `Roofline ${entry.label}`, '%', 'roofline', entry.current, entry.baseline, 'neutral');
  }

  const hints = (current.performanceHints ?? [])
    .map((hint) => hint.message)
    .filter((message): message is string => typeof message === 'string' && message.trim() !== '');

  const anomalies = buildAnomalies(metrics, hints);
  return {
    current: { opName: current.summary.opName, taskDurationUs: finite(current.summary.taskDurationUs) ?? undefined },
    baseline: { opName: baseline.summary.opName, taskDurationUs: finite(baseline.summary.taskDurationUs) ?? undefined },
    operator: baselineOperatorId,
    metrics,
    anomalies,
    suggestions: buildSuggestions(metrics, anomalies, hints),
    hints,
  };
}
