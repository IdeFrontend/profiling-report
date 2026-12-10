/**
 * Speed Of Light view-model (DATA-65).
 *
 * Cube / Vector are pipe-active ratios (Nsight Compute analogue): compute packs read
 * `aic_cube_ratio` / `aiv_vec_ratio`, emulate packs read the Cube (`aic`) and both
 * Vector cores (`aiv0` / `aiv1`, max — never average, UI-54).
 *
 * Memory is achieved / peak bandwidth (Nsight Memory analogue), max over memory levels:
 * compute packs use the summary.jsonl `Memory` category (or the picked block's Memory.csv
 * row) `_bw_usage_rate(%)` paths, falling back to GM **read + write** over the theoretical
 * peak; emulate packs duration-weight the joined RooflinePoints / RooflineBandwidthPeaks
 * rows per Unit + MemoryLevel (a level with no positive DurationTicks is skipped).
 *
 * Ratios stay raw fractions and may exceed 1 — display clamps.
 */

import type { PipeOccupancyItem, SpeedOfLightBar, SpeedOfLightModel } from '../domain/types';
import { utilizationPercent } from '../domain/metricDiff';
import { firstPresentColumn, parseCsv } from './parseCsv';
import { emulateRooflineAnalysisPassed, normalizeMemoryLevel } from './rooflineEmulate';
import { ROOFLINE_B_PEAK_GBS } from './roofline';

const USAGE_RATE_SUFFIX = '_bw_usage_rate(%)';
/** Aggregate GM rate — NOT a per-path level (the bar is max over paths). */
const AGGREGATE_USAGE_RATE_KEY = 'aicore_gm_bw_usage_rate(%)';

/** DATA-8: `Memory.csv` main-memory columns; one spelling per side, aic + aiv summed. */
const MAIN_MEM_READ_COLUMNS = [
  ['aic_main_mem_read_bw(GB/s)', 'aic_main_mem_read_bw'],
  ['aiv_main_mem_read_bw(GB/s)', 'aiv_main_mem_read_bw'],
] as const;
const MAIN_MEM_WRITE_COLUMNS = [
  ['aic_main_mem_write_bw(GB/s)', 'aic_main_mem_write_bw'],
  ['aiv_main_mem_write_bw(GB/s)', 'aiv_main_mem_write_bw'],
] as const;

export interface SpeedOfLightMemoryOptions {
  /** GM peak GB/s; defaults to the SOL 1600 (DATA-6). */
  peakGBs?: number;
  /** `OpInfoSummary` GM measured read/write (GB/s) — tried before CSV columns. */
  gmReadBw?: number;
  gmWriteBw?: number;
  /**
   * When false, only a per-path `_bw_usage_rate(%)` row can produce the bar;
   * the GM fallback is skipped so a caller can try another path source first.
   */
  allowGmFallback?: boolean;
  /**
   * Skip the per-path rate scan and compute only the GM read + write fallback.
   * The All-scope cascade uses it so a present summary `Memory` category keeps
   * the CSV path rates out even when every category cell is `NA`.
   */
  gmOnly?: boolean;
}

export interface SpeedOfLightRooflineTexts {
  analysisState?: string;
  pointsCsv?: string;
  bandwidthCsv?: string;
}

/** Producers write `NA` / blank for a missing cell: both are absent, never 0 (DATA-8). */
function finite(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const text = raw.trim();
  if (text === '' || text === 'NA') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function mean(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** `GM_to_UB_bw_usage_rate(%)` → `GM → UB`; other keys just drop the suffix. */
function memoryLevelLabel(key: string): string {
  const stem = key.endsWith(USAGE_RATE_SUFFIX)
    ? key.slice(0, -USAGE_RATE_SUFFIX.length)
    : key;
  return stem.replace(/_to_/g, ' → ').replace(/_/g, ' ');
}

/**
 * DATA-65: Cube / Vector bars from pipe occupancy, in that order. Cube is the
 * compute `cube` item (`aic_cube_ratio`) or the emulate `aic` item; Vector is the
 * compute `vector` item (`aiv_vec_ratio`) or the MAX of emulate `aiv0` / `aiv1`
 * (never an average, UI-54). A missing source omits that bar.
 */
export function speedOfLightFromPipeOccupancy(items: PipeOccupancyItem[]): SpeedOfLightBar[] {
  const bars: SpeedOfLightBar[] = [];

  const cubeItem =
    items.find((item) => item.id === 'cube' && item.side === 'cube') ??
    items.find((item) => item.id === 'cube' && item.side === 'aic');
  if (cubeItem && Number.isFinite(cubeItem.ratio)) {
    bars.push({ id: 'cube', ratio: cubeItem.ratio });
  }

  const computeVector = items.find(
    (item) => item.id === 'vector' && item.side === 'vector',
  );
  if (computeVector && Number.isFinite(computeVector.ratio)) {
    bars.push({ id: 'vector', ratio: computeVector.ratio });
  } else {
    const coreRatios = items
      .filter(
        (item) =>
          item.id === 'vector' && (item.side === 'aiv0' || item.side === 'aiv1'),
      )
      .map((item) => item.ratio)
      .filter((ratio): ratio is number => Number.isFinite(ratio));
    if (coreRatios.length > 0) {
      bars.push({ id: 'vector', ratio: Math.max(...coreRatios) });
    }
  }

  return bars;
}

/**
 * DATA-65: one bandwidth-based GM bar — Nsight-style achieved bandwidth is total
 * bytes moved, so read + write over the peak. Both directions must be present:
 * a half pair returns undefined so the adapter cascade can fall through to a
 * complete `Memory.csv` pair instead of painting the missing direction as a
 * measured 0. A missing/non-positive theoretical peak uses the product 1600
 * (DATA-6); emulate per-level peaks have no default. Raw GB/s are kept.
 */
export function speedOfLightMemoryFromGm(
  readBw: number | undefined,
  writeBw: number | undefined,
  peakGBs?: number,
): SpeedOfLightBar | undefined {
  // A negative measured bandwidth is invalid telemetry: treat it as absent.
  const read =
    readBw != null && Number.isFinite(readBw) && readBw >= 0 ? readBw : undefined;
  const write =
    writeBw != null && Number.isFinite(writeBw) && writeBw >= 0 ? writeBw : undefined;
  if (read == null || write == null) return undefined;
  const achieved = read + write;
  const peak = positiveOr(peakGBs, ROOFLINE_B_PEAK_GBS);
  const pct = utilizationPercent(achieved, peak);
  if (pct == null) return undefined;
  return { id: 'memory', ratio: pct / 100, achieved, peak, level: 'GM' };
}

/**
 * DATA-8: a direction is the per-row aic + aiv side sum; `All` is the mean of
 * those row totals (DATA-19 / DATA-28). Each side picks a single alias spelling
 * so a table carrying both `(GB/s)` and bare columns cannot double-count it —
 * the same rule as `bandwidthCardsFromRows`.
 */
function bandwidthSum(
  rows: Record<string, string>[],
  sides: readonly (readonly string[])[],
): number | undefined {
  const columns = sides
    .map((aliases) => firstPresentColumn(rows, aliases))
    .filter((column): column is string => column != null);
  if (columns.length === 0) return undefined;
  const totals: number[] = [];
  for (const row of rows) {
    let total: number | undefined;
    for (const column of columns) {
      const value = finite(row[column]);
      if (value != null) total = (total ?? 0) + value;
    }
    if (total != null) totals.push(total);
  }
  return mean(totals);
}

/**
 * DATA-65: compute Memory bar — max over non-NA `_bw_usage_rate(%)` paths
 * (ratio = value / 100; the winning key becomes a friendly `level` and the raw
 * id `levelId`). The aggregate `aicore_gm_bw_usage_rate(%)` is deliberately
 * skipped, and a negative cell is invalid telemetry. With no usage-rate path,
 * GM **read + write** over the theoretical peak wins (SummaryMetrics values first,
 * then the rows' main-mem columns), raw GB/s kept.
 */
export function speedOfLightMemoryFromComputeRows(
  rows: Record<string, string>[],
  opts: SpeedOfLightMemoryOptions = {},
): SpeedOfLightBar | undefined {
  if (!opts.gmOnly) {
    const valuesByKey = new Map<string, number[]>();
    for (const row of rows) {
      for (const [key, raw] of Object.entries(row)) {
        if (key === AGGREGATE_USAGE_RATE_KEY || !key.endsWith(USAGE_RATE_SUFFIX)) continue;
        const value = finite(raw);
        // A negative usage-rate cell is invalid telemetry, not a low level: it
        // must not outrank a real path or the guarded GM fallback.
        if (value == null || value < 0) continue;
        const values = valuesByKey.get(key);
        if (values) values.push(value);
        else valuesByKey.set(key, [value]);
      }
    }

    let bestKey: string | undefined;
    let bestValue = Number.NEGATIVE_INFINITY;
    for (const [key, values] of valuesByKey) {
      const value = mean(values)!;
      if (value > bestValue) {
        bestValue = value;
        bestKey = key;
      }
    }
    if (bestKey != null) {
      // Raw fraction: a producer above 100% must not be flattened here.
      return {
        id: 'memory',
        ratio: bestValue / 100,
        level: memoryLevelLabel(bestKey),
        levelId: bestKey,
      };
    }
  }
  if (opts.allowGmFallback === false) return undefined;

  return (
    speedOfLightMemoryFromGm(opts.gmReadBw, opts.gmWriteBw, opts.peakGBs) ??
    speedOfLightMemoryFromGm(
      bandwidthSum(rows, MAIN_MEM_READ_COLUMNS),
      bandwidthSum(rows, MAIN_MEM_WRITE_COLUMNS),
      opts.peakGBs,
    )
  );
}

/**
 * DATA-65: emulate Memory bar from the Roofline CSV pair (DATA-57a gating).
 * Join points and peaks by Unit + normalized MemoryLevel (positive peaks only;
 * duplicate rows keep the maximum positive peak), duration-weight `ThroughputGBs`
 * per level with `DurationTicks`, then take the max ratio. Only rows with finite
 * positive `DurationTicks` contribute — a level with no positive duration is
 * skipped (no unweighted mean). Achieved / peak stay raw GiB/s.
 */
export function speedOfLightMemoryFromRooflineTexts(
  texts: SpeedOfLightRooflineTexts,
): SpeedOfLightBar | undefined {
  if (!texts.pointsCsv || !texts.bandwidthCsv) return undefined;
  // A packed AnalysisState must pass; absent AnalysisState still adapts.
  if (
    texts.analysisState != null &&
    !emulateRooflineAnalysisPassed(texts.analysisState)
  ) {
    return undefined;
  }

  const peaks = new Map<string, number>();
  for (const row of parseCsv(texts.bandwidthCsv).rows) {
    const unit = (row.Unit ?? row.unit ?? '').trim().toUpperCase();
    const level = normalizeMemoryLevel(row.MemoryLevel ?? row.memorylevel ?? '');
    const peak = finite(row.PeakGBs ?? row.peakgbs);
    if (!unit || !level || peak == null || !(peak > 0)) continue;
    const key = `${unit}|${level}`;
    const existing = peaks.get(key);
    // Duplicate producer rows for one level: keep the maximum positive peak.
    if (existing == null || peak > existing) peaks.set(key, peak);
  }
  if (peaks.size === 0) return undefined;

  const groups = new Map<string, { level: string; weighted: number; duration: number }>();
  for (const row of parseCsv(texts.pointsCsv).rows) {
    const unit = (row.Unit ?? row.unit ?? '').trim().toUpperCase();
    const level = normalizeMemoryLevel(row.MemoryLevel ?? row.memorylevel ?? '');
    const throughput = finite(row.ThroughputGBs ?? row.throughputgbs);
    if (!unit || !level || throughput == null || throughput < 0) continue;
    const key = `${unit}|${level}`;
    if (!peaks.has(key)) continue;
    const duration = finite(row.DurationTicks ?? row.durationticks);
    // No unweighted fallback: zero / absent / negative duration never contributes.
    if (duration == null || !(duration > 0)) continue;
    let group = groups.get(key);
    if (!group) {
      group = { level, weighted: 0, duration: 0 };
      groups.set(key, group);
    }
    group.weighted += throughput * duration;
    group.duration += duration;
  }

  let bestRatio = Number.NEGATIVE_INFINITY;
  let best: SpeedOfLightBar | undefined;
  for (const [key, group] of groups) {
    const peak = peaks.get(key)!;
    const achieved = group.weighted / group.duration;
    const pct = utilizationPercent(achieved, peak);
    if (pct == null) continue;
    const ratio = pct / 100;
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = { id: 'memory', ratio, achieved, peak, level: group.level };
    }
  }
  return best;
}

/** Cube / Vector then Memory; omitted when every builder had no usable data. */
export function speedOfLightModelFromBars(
  bars: readonly (SpeedOfLightBar | undefined | null)[],
): SpeedOfLightModel | undefined {
  const usable = bars.filter((bar): bar is SpeedOfLightBar => bar != null);
  return usable.length > 0 ? { bars: usable } : undefined;
}

/**
 * DATA-19 / DATA-29 block scope: pipe occupancy + Memory.csv rows of the picked
 * block (`StatsAside`); `All` is adapted in `adaptRep` from the summary
 * categories. The caller passes the already-built pipe items so this module
 * never imports the rep adapter back (no value-level cycle).
 */
export function speedOfLightFromRows(
  pipeOccupancy: PipeOccupancyItem[],
  memoryRows: Record<string, string>[],
  opts?: SpeedOfLightMemoryOptions,
): SpeedOfLightModel | undefined {
  const bars = speedOfLightFromPipeOccupancy(pipeOccupancy);
  const memory = speedOfLightMemoryFromComputeRows(memoryRows, opts);
  if (memory) bars.push(memory);
  return speedOfLightModelFromBars(bars);
}
