/**
 * Emulate VF Top-down → Vector L1 compositions for the source VFCALL column.
 * The shared mix comes from `VfPMUSynthViewPerSubcore` (else Types +
 * ValuesPerSubcore). When `SourceLineMetrics` carries `VfCall*` columns,
 * only those per-line counts are used (DATA-69).
 */

import type { SourceStallBreakdown } from '../../domain/types';
import { coreNameToPipeSide } from '../pipeOccupancyEmulate';
import { cell, csvRows } from './emulateCsvHelpers';

const L1_ORDER = [
  'retired',
  'frontend_bound',
  'backend_vec_bound',
  'backend_asu_bound',
] as const;

const L1_SET = new Set<string>(L1_ORDER);

/** Producer L1 names are `syn_c_retired` and the other `syn_c_*` labels; gelu uses the short form. */
function l1Label(name: string): string {
  const key = name.toLowerCase();
  return key.startsWith('syn_c_') ? key.slice('syn_c_'.length) : key;
}

/** Per-line counts on `SourceLineMetrics`. Empty cells stay blank when the columns exist (DATA-69). */
const PER_LINE_COLUMNS = [
  ['VfCallRetired', 'retired'],
  ['VfCallFrontendBound', 'frontend_bound'],
  ['VfCallBackendVecBound', 'backend_vec_bound'],
  ['VfCallBackendAsuBound', 'backend_asu_bound'],
] as const;

const EMBED = {
  view: ['VfPMUSynthViewPerSubcore.csv', 'vfpmusynthviewpersubcore.csv'],
  types: ['VfPMUSynthTypes.csv', 'vfpmusynthtypes.csv'],
  values: ['VfPMUSynthValuesPerSubcore.csv', 'vfpmusynthvaluespersubcore.csv'],
  coreTypes: ['CoreTypes.csv', 'coretypes.csv'],
  executed: ['ExecutedInstructions.csv', 'executedinstructions.csv'],
} as const;

type SynthRow = {
  coreTypeId: number;
  synthId: string;
  name: string;
  level: number;
  value: number;
};

export interface VfCallComposition {
  total: number;
  breakdown: SourceStallBreakdown[];
}

function parseNum(raw: string): number | null {
  if (raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseIntId(raw: string): number | null {
  const n = parseNum(raw);
  if (n == null || !Number.isInteger(n) || n < 0) return null;
  return n;
}

function coreTypeMap(payloads: Record<string, Uint8Array>): Map<number, string> {
  const map = new Map<number, string>();
  for (const row of csvRows(payloads, EMBED.coreTypes)) {
    const id = parseIntId(cell(row, 'CoreTypeId'));
    const name = cell(row, 'CoreTypeName');
    if (id != null && name) map.set(id, name);
  }
  return map;
}

/** Vector side from CoreTypes name, else gelu numeric ids (2 = AIV0, 3 = AIV1). */
function isVectorCore(coreTypeId: number, names: Map<number, string>): boolean {
  const label = names.get(coreTypeId) ?? '';
  if (label) {
    const side = coreNameToPipeSide(label);
    if (side === 'aiv0' || side === 'aiv1') return true;
    if (side === 'aic') return false;
  }
  return coreTypeId === 2 || coreTypeId === 3;
}

function rowsFromView(payloads: Record<string, Uint8Array>): SynthRow[] {
  const out: SynthRow[] = [];
  for (const row of csvRows(payloads, EMBED.view)) {
    const coreTypeId = parseIntId(cell(row, 'CoreTypeId'));
    const synthId = cell(row, 'SynthId');
    const name = cell(row, 'SynthName');
    const value = parseNum(cell(row, 'SynthValue'));
    if (coreTypeId == null || !synthId || !name || value == null) continue;
    const parentRaw = cell(row, 'SynthParentId');
    const parentId = parentRaw === '' ? null : parentRaw;
    const level = parseIntId(cell(row, 'SynthLevel')) ?? (parentId == null ? 1 : 2);
    out.push({ coreTypeId, synthId, name, level, value });
  }
  return out;
}

function rowsFromJoin(payloads: Record<string, Uint8Array>): SynthRow[] {
  const typeById = new Map<string, { name: string; level: number }>();
  for (const row of csvRows(payloads, EMBED.types)) {
    const id = cell(row, 'SynthId');
    const name = cell(row, 'SynthName');
    if (!id || !name) continue;
    const parentRaw = cell(row, 'SynthParentId');
    const parentId = parentRaw === '' ? null : parentRaw;
    typeById.set(id, {
      name,
      level: parseIntId(cell(row, 'SynthLevel')) ?? (parentId == null ? 1 : 2),
    });
  }
  const out: SynthRow[] = [];
  for (const row of csvRows(payloads, EMBED.values)) {
    const coreTypeId = parseIntId(cell(row, 'CoreTypeId'));
    const synthId = cell(row, 'SynthId');
    const value = parseNum(cell(row, 'SynthValue'));
    const t = typeById.get(synthId);
    if (coreTypeId == null || !synthId || !t || value == null) continue;
    out.push({
      coreTypeId,
      synthId,
      name: t.name,
      level: t.level,
      value,
    });
  }
  return out;
}

/** Average rows that share SynthId (one row per CoreId / side). First-seen metadata wins. */
function aggregateBySynthId(rows: SynthRow[]): SynthRow[] {
  const acc = new Map<string, { row: SynthRow; sum: number; n: number }>();
  for (const r of rows) {
    const prev = acc.get(r.synthId);
    if (prev) {
      prev.sum += r.value;
      prev.n += 1;
    } else {
      acc.set(r.synthId, { row: { ...r }, sum: r.value, n: 1 });
    }
  }
  return [...acc.values()].map(({ row, sum, n }) => ({ ...row, value: sum / n }));
}

function vectorRows(rows: SynthRow[], names: Map<number, string>): SynthRow[] {
  return rows.filter((r) => isVectorCore(r.coreTypeId, names));
}

function compositionFromLabeled(
  parts: { name: string; value: number }[],
): VfCallComposition | null {
  const positive = parts.filter((p) => p.value > 0);
  if (positive.length === 0) return null;
  positive.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return L1_ORDER.indexOf(a.name.toLowerCase() as (typeof L1_ORDER)[number])
      - L1_ORDER.indexOf(b.name.toLowerCase() as (typeof L1_ORDER)[number]);
  });
  const total = positive.reduce((s, r) => s + r.value, 0);
  if (total <= 0) return null;
  return {
    total,
    breakdown: positive.map((r) => ({
      metric: r.name,
      value: r.value,
      percent: (r.value / total) * 100,
    })),
  };
}

/**
 * One Vector L1 mix. Prefer the view CSV; an empty or non-Vector view falls
 * through to Types + ValuesPerSubcore. Raw `SynthValue` — no percent rescale.
 */
export function readVfCallComposition(
  payloads: Record<string, Uint8Array>,
): VfCallComposition | null {
  const names = coreTypeMap(payloads);
  let rows = rowsFromView(payloads);
  if (vectorRows(rows, names).length === 0) rows = rowsFromJoin(payloads);
  rows = vectorRows(rows, names);
  if (rows.length === 0) return null;

  const aggregated = aggregateBySynthId(rows);

  const l1ByLabel = new Map<string, SynthRow>();
  for (const r of aggregated) {
    const key = l1Label(r.name);
    if (!L1_SET.has(key) || r.level !== 1) continue;
    l1ByLabel.set(key, r);
  }
  return compositionFromLabeled(
    [...l1ByLabel.entries()].map(([name, r]) => ({ name, value: r.value })),
  );
}

/** True when `SourceLineMetrics` exports the four per-line VFCALL columns. */
export function sourceLineMetricsHaveVfCallColumns(rows: Record<string, string>[]): boolean {
  const row = rows[0];
  if (!row) return false;
  const keys = new Set(Object.keys(row).map((key) => key.toLowerCase()));
  return PER_LINE_COLUMNS.every(([column]) => keys.has(column.toLowerCase()));
}

/**
 * Per-line L1 counts. A row with no positive value is omitted.
 */
export function readVfCallBySourceLine(
  rows: Record<string, string>[],
): Map<string, VfCallComposition> {
  const out = new Map<string, VfCallComposition>();
  for (const row of rows) {
    const fileId = cell(row, 'FileId', 'SourceFileId');
    const line = Number(cell(row, 'LineNum'));
    if (!fileId || !Number.isFinite(line) || line <= 0) continue;
    const parts: { name: string; value: number }[] = [];
    for (const [column, name] of PER_LINE_COLUMNS) {
      const raw = cell(row, column);
      if (raw === '') continue;
      const value = parseNum(raw);
      if (value == null) continue;
      parts.push({ name, value });
    }
    if (parts.length === 0) continue;
    const mix = compositionFromLabeled(parts);
    if (mix) out.set(`${fileId}:${line}`, mix);
  }
  return out;
}

/** PCs with a non-zero VF or SIMT VF class on any executed instruction. */
export function readVfClassPcs(payloads: Record<string, Uint8Array>): Set<number> {
  const pcs = new Set<number>();
  for (const row of csvRows(payloads, EMBED.executed)) {
    const vf = parseNum(cell(row, 'ExecInstrVfClass'));
    const simt = parseNum(cell(row, 'ExecInstrVfSimtClass'));
    if ((vf == null || vf === 0) && (simt == null || simt === 0)) continue;
    const pc = parseNum(cell(row, 'SourceInstrAddr', 'PC'));
    if (pc != null && pc >= 0) pcs.add(pc);
  }
  return pcs;
}
