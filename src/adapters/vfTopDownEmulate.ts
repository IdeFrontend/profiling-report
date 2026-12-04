/**
 * Emulate VF Top-down mapper — VfPMUSynth* → VfTopDownModel.
 * @see docs/views/vf-topdown.md
 */

import type {
  VfTopDownL1Key,
  VfTopDownL1Segment,
  VfTopDownModel,
  VfTopDownNode,
  VfTopDownSide,
} from '../domain/types';
import { parseCsv } from './parseCsv';
import { coreNameToPipeSide } from './pipeOccupancyEmulate';

const L1_ORDER: VfTopDownL1Key[] = [
  'retired',
  'frontend_bound',
  'backend_vec_bound',
  'backend_asu_bound',
];

const L1_SET = new Set<string>(L1_ORDER);

const BOUND_IDS = new Set<string>([
  'frontend_bound',
  'backend_vec_bound',
  'backend_asu_bound',
]);

type SynthRow = {
  coreTypeId: number;
  synthId: string;
  name: string;
  parentId: string | null;
  parentName: string;
  level: number;
  value: number;
};

function parseNum(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseIntId(raw: string | undefined): number | null {
  const n = parseNum(raw);
  if (n == null || !Number.isInteger(n) || n < 0) return null;
  return n;
}

/** Clamp to the 0..1 contract (domain VfTopDownNode.ratio). */
function clampRatio(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * Accept 0..1 or 0..100 (%). Decide percent scale from L1 roots only: a
 * partition whose L1 values sum above 1.5 is percent (e.g. 96.5/1.2/1.2/1.1
 * → 100), while a unit fraction partition (~1.0, sometimes 1.001 noise)
 * stays 0..1. Threshold is 1.5 — not 1 — so gelu-style sums just over 1
 * are not rescaled.
 */
function normalizeRatios(rows: SynthRow[]): number[] {
  if (rows.length === 0) return [];
  // Last-wins per L1 label — same map the bar / dominantBound use — so
  // duplicate frontend_bound rows cannot inflate the sum past 1.5.
  const l1ByLabel = new Map<string, number>();
  for (const r of rows) {
    if (!(r.parentId == null || r.level === 1)) continue;
    const key = r.name.toLowerCase();
    if (!L1_SET.has(key)) continue;
    l1ByLabel.set(key, r.value);
  }
  const voters =
    l1ByLabel.size > 0 ? [...l1ByLabel.values()] : rows.map((r) => r.value);
  const sum = voters.reduce((a, b) => a + b, 0);
  const asPercent = sum > 1.5;
  return rows.map((r) => clampRatio(asPercent ? r.value / 100 : r.value));
}

function coreTypeMap(coreTypesText: string | undefined): Map<number, string> {
  const map = new Map<number, string>();
  if (!coreTypesText) return map;
  const { rows } = parseCsv(coreTypesText);
  for (const row of rows) {
    const id = parseIntId(row.CoreTypeId);
    const name = (row.CoreTypeName ?? '').trim();
    if (id != null && name) map.set(id, name);
  }
  return map;
}

/**
 * Resolve Vector side from CoreTypes name (preferred) or gelu-style numeric
 * ids when CoreTypes is missing. Numeric string labels never go through
 * `coreNameToPipeSide` — that helper only matches name tokens.
 */
function sideFromCoreType(
  coreTypeId: number,
  names: Map<number, string>,
): 'aiv0' | 'aiv1' | null {
  const label = names.get(coreTypeId) ?? '';
  if (label) {
    const side = coreNameToPipeSide(label);
    if (side === 'aiv0' || side === 'aiv1') return side;
    // AIC / Cube labels never map to VF Top-down.
    if (side === 'aic') return null;
    // Unmapped label (e.g. "Vector"): fall through to gelu numeric ids.
  }
  // Numeric FK: gelu uses 2=AIV0, 3=AIV1 (also when the name map is incomplete).
  if (coreTypeId === 2) return 'aiv0';
  if (coreTypeId === 3) return 'aiv1';
  return null;
}

function sideLabel(side: 'aiv0' | 'aiv1'): string {
  return side === 'aiv0' ? 'Vector 0' : 'Vector 1';
}

function rowsFromView(text: string): SynthRow[] {
  const { rows } = parseCsv(text);
  const out: SynthRow[] = [];
  for (const row of rows) {
    const coreTypeId = parseIntId(row.CoreTypeId);
    const synthId = (row.SynthId ?? '').trim();
    const name = (row.SynthName ?? '').trim();
    const value = parseNum(row.SynthValue);
    if (coreTypeId == null || !synthId || !name || value == null) continue;
    const parentRaw = (row.SynthParentId ?? '').trim();
    const parentId = parentRaw === '' ? null : parentRaw;
    const level = parseIntId(row.SynthLevel) ?? (parentId == null ? 1 : 2);
    out.push({
      coreTypeId,
      synthId,
      name,
      parentId,
      parentName: (row.SynthParentName ?? '').trim(),
      level,
      value,
    });
  }
  return out;
}

function rowsFromJoin(typesText: string, valuesText: string): SynthRow[] {
  const types = parseCsv(typesText).rows;
  const typeById = new Map<
    string,
    { name: string; parentId: string | null; level: number }
  >();
  for (const row of types) {
    const id = (row.SynthId ?? '').trim();
    const name = (row.SynthName ?? '').trim();
    if (!id || !name) continue;
    const parentRaw = (row.SynthParentId ?? '').trim();
    typeById.set(id, {
      name,
      parentId: parentRaw === '' ? null : parentRaw,
      level: parseIntId(row.SynthLevel) ?? (parentRaw === '' ? 1 : 2),
    });
  }
  const out: SynthRow[] = [];
  for (const row of parseCsv(valuesText).rows) {
    const coreTypeId = parseIntId(row.CoreTypeId);
    const synthId = (row.SynthId ?? '').trim();
    const value = parseNum(row.SynthValue);
    const t = typeById.get(synthId);
    if (coreTypeId == null || !synthId || !t || value == null) continue;
    const parentName =
      t.parentId != null ? (typeById.get(t.parentId)?.name ?? '') : '';
    out.push({
      coreTypeId,
      synthId,
      name: t.name,
      parentId: t.parentId,
      parentName,
      level: t.level,
      value,
    });
  }
  return out;
}

/**
 * Collapse multi-subcore rows that share SynthId on one Vector side
 * (ValuesPerSubcore / View can emit one row per CoreId). Conflicting
 * parentId/name/level keep the first-seen metadata (row order).
 */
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
  return [...acc.values()].map(({ row, sum, n }) => ({
    ...row,
    value: sum / n,
  }));
}

/**
 * Null the back-edge into a parent cycle (the predecessor's parentId), so a
 * child is not promoted to a top-level root ahead of its ancestor. Runs on
 * SynthRows before the percent vote so cycle-promoted L1 roots share the
 * same scale as the bar.
 */
function breakParentCycles(rows: SynthRow[]): void {
  const byId = new Map(rows.map((r) => [r.synthId, r]));
  for (const start of rows) {
    if (start.parentId == null) continue;
    const seen = new Set<string>();
    let prev: string | null = null;
    let cur: string | null = start.synthId;
    while (cur != null) {
      if (seen.has(cur)) {
        if (prev != null) {
          const edge = byId.get(prev);
          if (edge) edge.parentId = null;
        }
        break;
      }
      seen.add(cur);
      prev = cur;
      cur = byId.get(cur)?.parentId ?? null;
    }
  }
}

/** Drop self / unknown parents before the L1 percent vote sees the roots. */
function clearDanglingParents(rows: SynthRow[]): void {
  const ids = new Set(rows.map((r) => r.synthId));
  for (const r of rows) {
    if (r.parentId != null && (r.parentId === r.synthId || !ids.has(r.parentId))) {
      r.parentId = null;
    }
  }
}

function buildSide(side: 'aiv0' | 'aiv1', rows: SynthRow[]): VfTopDownSide | null {
  const aggregated = aggregateBySynthId(rows);
  if (aggregated.length === 0) return null;
  // Resolve L1 membership before normalizeRatios so vote and bar share roots.
  clearDanglingParents(aggregated);
  breakParentCycles(aggregated);
  const ratios = normalizeRatios(aggregated);
  const nodes: VfTopDownNode[] = aggregated.map((r, i) => ({
    id: r.synthId,
    label: r.name,
    parentId: r.parentId,
    level: r.level,
    ratio: ratios[i],
  }));

  const children = new Map<string, VfTopDownNode[]>();
  for (const n of nodes) {
    if (n.parentId == null) continue;
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }

  const l1Nodes = nodes.filter(
    (n) =>
      (n.parentId == null || n.level === 1) &&
      L1_SET.has(n.label.toLowerCase()),
  );
  if (l1Nodes.length === 0) return null;

  // Last-wins by label — bar, dominant, and drill-in all share this map.
  const l1ByKey = new Map<string, VfTopDownNode>();
  for (const n of l1Nodes) l1ByKey.set(n.label.toLowerCase(), n);

  const l1: VfTopDownL1Segment[] = [];
  for (const key of L1_ORDER) {
    const n = l1ByKey.get(key);
    if (!n) continue;
    l1.push({
      id: key,
      label: n.label,
      ratio: n.ratio,
      colorKey: key,
    });
  }
  if (l1.length === 0) return null;

  let dominantBound: VfTopDownSide['dominantBound'];
  for (const key of L1_ORDER) {
    if (!BOUND_IDS.has(key)) continue;
    const n = l1ByKey.get(key);
    // Skip zero bounds so a 0% stall does not win over a positive sibling.
    if (!n || n.ratio <= 0) continue;
    if (!dominantBound || n.ratio > dominantBound.ratio) {
      dominantBound = { id: n.id, label: n.label, ratio: n.ratio };
    }
  }

  let dominantResource: VfTopDownSide['dominantResource'];
  if (dominantBound) {
    const under: VfTopDownNode[] = [];
    const stack = [...(children.get(dominantBound.id) ?? [])];
    const visited = new Set<string>();
    while (stack.length) {
      const n = stack.pop()!;
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      under.push(n);
      for (const c of children.get(n.id) ?? []) stack.push(c);
    }
    // Max leaf under the bound; omitted when the bound itself is a leaf.
    const leaves = under.filter(
      (n) => !children.has(n.id) || (children.get(n.id)?.length ?? 0) === 0,
    );
    for (const n of leaves) {
      if (!dominantResource || n.ratio > dominantResource.ratio) {
        dominantResource = { id: n.id, label: n.label, ratio: n.ratio };
      }
    }
  }

  return {
    side,
    label: sideLabel(side),
    nodes,
    l1,
    ...(dominantBound ? { dominantBound } : {}),
    ...(dominantResource ? { dominantResource } : {}),
  };
}

/**
 * Build VF Top-down from emulate Synth embeds. Prefer the denormalized view CSV;
 * else join Types + ValuesPerSubcore. Vector sides only.
 */
export function vfTopDownFromEmulateTexts(input: {
  viewPerSubcore?: string;
  types?: string;
  valuesPerSubcore?: string;
  coreTypes?: string;
}): VfTopDownModel | undefined {
  const names = coreTypeMap(input.coreTypes);
  let rows: SynthRow[] = [];
  if (input.viewPerSubcore?.trim()) {
    rows = rowsFromView(input.viewPerSubcore);
  }
  // Empty or non-Vector view must not block the Types+Values join.
  const viewHasVector = rows.some(
    (r) => sideFromCoreType(r.coreTypeId, names) != null,
  );
  if (
    !viewHasVector &&
    input.types?.trim() &&
    input.valuesPerSubcore?.trim()
  ) {
    rows = rowsFromJoin(input.types, input.valuesPerSubcore);
  }
  if (rows.length === 0) return undefined;

  const bySide = new Map<'aiv0' | 'aiv1', SynthRow[]>();
  for (const row of rows) {
    const side = sideFromCoreType(row.coreTypeId, names);
    if (!side) continue;
    const list = bySide.get(side) ?? [];
    list.push(row);
    bySide.set(side, list);
  }

  const sides: VfTopDownSide[] = [];
  for (const side of ['aiv0', 'aiv1'] as const) {
    const built = buildSide(side, bySide.get(side) ?? []);
    if (built) sides.push(built);
  }
  if (sides.length === 0) return undefined;
  return { sides };
}
