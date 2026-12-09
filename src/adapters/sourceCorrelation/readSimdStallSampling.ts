/**
 * Emulate SIMD Stall Sampling → per-PC / per-line totals + reason breakdown (DATA-64).
 *
 * Non-empty `StallsJson` wins per PC / source line. An all-zero map blanks that
 * key. `{}` and missing fall through to the stats aggregate
 * (`ExecutedInstructions.SourceInstrAddr`), then `*Metrics.SIMDStallsJson` fills
 * keys still empty. Reason labels from `SIMDStallReasonTypes` when present.
 */
import type { SourceStallBreakdown } from '../../domain/types';
import { cell, csvRows } from './emulateCsvHelpers';

export const SIMD_STALL_EMBED_NAMES = {
  samplingStats: ['SIMDSamplingStats.csv', 'simdsamplingstats.csv'],
  reasonTypes: ['SIMDStallReasonTypes.csv', 'simdstallreasontypes.csv'],
  stallsByAddr: ['SIMDStallsByAddr.csv', 'simdstallsbyaddr.csv'],
  stallsByLine: ['SIMDStallsByLine.csv', 'simdstallsbyline.csv'],
  executedInstructions: ['ExecutedInstructions.csv', 'executedinstructions.csv'],
} as const;

export interface SimdStallSample {
  total: number;
  breakdown: SourceStallBreakdown[];
}

function parsePc(raw: string): number | null {
  if (raw === '') return null;
  const n = raw.startsWith('0x') || raw.startsWith('0X') ? Number.parseInt(raw, 16) : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseJsonMap(raw: string): Record<string, number> | null {
  const t = raw.trim();
  if (!t || t === '{}' || t === 'null') return null;
  try {
    const parsed = JSON.parse(t) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n) || n < 0) continue;
      out[k] = n;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

/**
 * Non-empty JSON claims `key` (DATA-64 §3). A positive breakdown replaces any
 * lower sample; an all-zero map blanks it. `{}` / missing do not claim.
 */
function applyJsonClaim<K>(
  out: Map<K, SimdStallSample>,
  claimed: Set<K>,
  key: K,
  raw: string,
): void {
  const map = parseJsonMap(raw);
  if (!map) return;
  claimed.add(key);
  const sample = toBreakdown(map);
  if (sample) out.set(key, sample);
  else out.delete(key);
}

function toBreakdown(counts: Record<string, number>): SimdStallSample | null {
  const entries = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return null;
  const total = entries.reduce((s, [, n]) => s + n, 0);
  if (total <= 0) return null;
  const breakdown: SourceStallBreakdown[] = entries.map(([metric, value]) => ({
    metric,
    value,
    percent: (value / total) * 100,
  }));
  return { total, breakdown };
}

function reasonNameMap(payloads: Record<string, Uint8Array>): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of csvRows(payloads, SIMD_STALL_EMBED_NAMES.reasonTypes)) {
    const id = cell(row, 'StallReasonId');
    const name = cell(row, 'StallReasonName');
    if (!id) continue;
    map.set(id, name || id);
  }
  return map;
}

/** Aggregate SIMDSamplingStats → SourceInstrAddr via ExecutedInstructions. */
function aggregateByAddr(payloads: Record<string, Uint8Array>): Map<number, Record<string, number>> {
  const reasons = reasonNameMap(payloads);
  const idToAddr = new Map<string, number>();
  for (const row of csvRows(payloads, SIMD_STALL_EMBED_NAMES.executedInstructions)) {
    const id = cell(row, 'ExecInstrId');
    const addr = parsePc(cell(row, 'SourceInstrAddr', 'PC'));
    if (!id || addr == null) continue;
    idToAddr.set(id, addr);
  }

  const byAddr = new Map<number, Record<string, number>>();
  for (const row of csvRows(payloads, SIMD_STALL_EMBED_NAMES.samplingStats)) {
    const execId = cell(row, 'ExecInstrId');
    const reasonId = cell(row, 'StallReasonId');
    const count = Number(cell(row, 'StallCount'));
    if (!execId || !reasonId || !Number.isFinite(count) || count <= 0) continue;
    const addr = idToAddr.get(execId);
    if (addr == null) continue;
    const label = reasons.get(reasonId) ?? reasonId;
    let bag = byAddr.get(addr);
    if (!bag) {
      bag = {};
      byAddr.set(addr, bag);
    }
    bag[label] = (bag[label] ?? 0) + count;
  }
  return byAddr;
}

/**
 * Per-PC stall samples for Assembly. Non-empty `SIMDStallsByAddr.StallsJson`
 * overrides the stats aggregate for that address (all-zero blanks it).
 * `AsmMetrics.SIMDStallsJson` fills remaining PCs when present on the row.
 */
export function readSimdStallsByPc(
  payloads: Record<string, Uint8Array>,
  asmMetricRows: Record<string, string>[],
): Map<number, SimdStallSample> {
  const out = new Map<number, SimdStallSample>();
  const claimed = new Set<number>();
  const aggregated = aggregateByAddr(payloads);

  for (const [pc, counts] of aggregated) {
    const sample = toBreakdown(counts);
    if (sample) out.set(pc, sample);
  }

  for (const row of csvRows(payloads, SIMD_STALL_EMBED_NAMES.stallsByAddr)) {
    const pc = parsePc(cell(row, 'SourceInstrAddr', 'PC'));
    if (pc == null) continue;
    applyJsonClaim(out, claimed, pc, cell(row, 'StallsJson', 'SIMDStallsJson'));
  }

  for (const row of asmMetricRows) {
    const pc = parsePc(cell(row, 'PC', 'SourceInstrAddr'));
    if (pc == null || out.has(pc) || claimed.has(pc)) continue;
    const map = parseJsonMap(cell(row, 'SIMDStallsJson', 'StallsJson'));
    if (!map) continue;
    const sample = toBreakdown(map);
    if (sample) out.set(pc, sample);
  }

  return out;
}

/** Per-(fileId, line) samples from `SIMDStallsByLine` (+ SourceLineMetrics.SIMDStallsJson). */
export function readSimdStallsBySourceLine(
  payloads: Record<string, Uint8Array>,
  sourceMetricRows: Record<string, string>[],
): Map<string, SimdStallSample> {
  const out = new Map<string, SimdStallSample>();
  const claimed = new Set<string>();
  const key = (fileId: string, line: number) => `${fileId}:${line}`;

  for (const row of csvRows(payloads, SIMD_STALL_EMBED_NAMES.stallsByLine)) {
    const fileId = cell(row, 'SourceFileId', 'FileId');
    const line = Number(cell(row, 'DebugInfoLineNum', 'LineNum'));
    if (!fileId || !Number.isFinite(line) || line <= 0) continue;
    applyJsonClaim(out, claimed, key(fileId, line), cell(row, 'StallsJson', 'SIMDStallsJson'));
  }

  for (const row of sourceMetricRows) {
    const fileId = cell(row, 'FileId', 'SourceFileId');
    const line = Number(cell(row, 'LineNum'));
    if (!fileId || !Number.isFinite(line) || line <= 0) continue;
    const k = key(fileId, line);
    if (out.has(k) || claimed.has(k)) continue;
    const map = parseJsonMap(cell(row, 'SIMDStallsJson', 'StallsJson'));
    if (!map) continue;
    const sample = toBreakdown(map);
    if (sample) out.set(k, sample);
  }

  return out;
}
