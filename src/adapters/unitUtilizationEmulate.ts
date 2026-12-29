/**
 * Emulate Sub-Core Utilization (#181) — UnitUtilization → per-(CoreId, CoreType) series.
 * Same step-after paint path as Trace util CounterTracks.
 */

import { occupancyBarColor } from '../domain/laneColors';
import type { SwimCounterPoint, SwimCounterSeries } from '../domain/types';
import { DEFAULT_CORE_TYPE_LABELS } from './aicoreUtilizationEmulate';
import { parseCsv } from './parseCsv';
import { idNameMap } from './pipeOccupancyEmulate';

const UNIT_UTIL_NAMES = ['UnitUtilization.csv', 'unitutilization.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];

const CORE_ORDER = ['AIC', 'AIV0', 'AIV1'] as const;

/** Tip key so `formatCounterArgValue` appends `%` (leaf names are AIC/AIV*). */
const UTIL_VALUE_KEY = 'Utilization (%)';

/** Fixed 0–100 domain so step height = util % of the lane. */
export const SUBCORE_UTIL_Y_MAX = 100;

/** Sub-Core chart hue — same v215 AIC / AIV0 / AIV1 fills as the occupancy bars. */
export function subcoreUtilCounterColor(label: string): string {
  return occupancyBarColor(label);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: readonly string[],
): Uint8Array | undefined {
  for (const name of names) {
    if (payloads[name]) return payloads[name];
    const found = Object.keys(payloads).find((k) => k.toLowerCase() === name.toLowerCase());
    if (found) return payloads[found];
  }
  return undefined;
}

/** Normalize 0..1 or 0..100 (%) → fraction 0..1. */
function normalizeUtil(raw: number): number | null {
  if (!Number.isFinite(raw) || raw < 0) return null;
  if (raw > 1 && raw <= 100) return raw / 100;
  if (raw > 100) return null;
  return raw;
}

/** ns per tick from KernelInfo (`frequency_ghz` or exec_time_ns / exec_time_ticks). */
export function nsPerTickFromKernelInfo(payload?: Uint8Array): number | null {
  if (!payload) return null;
  const { rows } = parseCsv(decodeUtf8(payload));
  const attrs = new Map<string, string>();
  for (const row of rows) {
    const k = (row.KernelInfoAttr ?? Object.values(row)[0] ?? '').trim();
    const v = (row.KernelInfoVal ?? Object.values(row)[1] ?? '').trim();
    if (k) attrs.set(k, v);
  }
  const freq = Number(attrs.get('frequency_ghz'));
  if (Number.isFinite(freq) && freq > 0) return 1 / freq;
  const ticks = Number(attrs.get('exec_time_ticks'));
  const ns = Number(attrs.get('exec_time_ns'));
  if (Number.isFinite(ticks) && ticks > 0 && Number.isFinite(ns) && ns > 0) return ns / ticks;
  return null;
}

type Sample = { tick: number; util: number };

/**
 * Collapse same-tick samples (keep last) → CounterTrack step points (v = util %).
 *
 * Includes `Util === 0` so the step drops to idle (Chrome CounterTrack hold). No invented
 * end→0 plateau and no stretch to swimlane `maxTime`.
 */
export function samplesToUtilCounterPoints(
  samples: readonly Sample[],
  nsPerTick: number,
): SwimCounterPoint[] {
  if (samples.length === 0 || !(nsPerTick > 0)) return [];
  const sorted = [...samples].sort((a, b) => a.tick - b.tick);
  const collapsed: Sample[] = [];
  for (const s of sorted) {
    if (collapsed.length > 0 && collapsed[collapsed.length - 1]!.tick === s.tick) {
      collapsed[collapsed.length - 1] = s;
    } else {
      collapsed.push(s);
    }
  }

  const points: SwimCounterPoint[] = [];
  for (const cur of collapsed) {
    const pct = cur.util * 100;
    points.push({
      t: cur.tick * nsPerTick,
      v: pct,
      values: { [UTIL_VALUE_KEY]: pct },
    });
  }
  return points;
}

function integerCoreId(raw: string | undefined): number | null {
  const s = (raw ?? '').trim();
  if (!s || !/^\d+$/.test(s)) return null;
  return Number(s);
}

function sortLabels(labels: string[]): string[] {
  const rank = new Map<string, number>(CORE_ORDER.map((l, i) => [l, i]));
  return [...labels].sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra != null && rb != null) return ra - rb;
    if (ra != null) return -1;
    if (rb != null) return 1;
    return a.localeCompare(b);
  });
}

export type UnitUtilSeries = {
  coreName: string;
  label: string;
  series: SwimCounterSeries;
};

/** One CounterTrack series per `(CoreId, CoreTypeId)` from UnitUtilization.csv. */
export function unitUtilizationSeriesFromPayloads(
  payloads: Record<string, Uint8Array>,
): UnitUtilSeries[] {
  const utilBytes = payloadByName(payloads, UNIT_UTIL_NAMES);
  if (!utilBytes) return [];
  const nsPerTick = nsPerTickFromKernelInfo(payloadByName(payloads, KERNEL_INFO_NAMES));
  if (nsPerTick == null) return [];

  const coreTypesBytes = payloadByName(payloads, CORE_TYPE_NAMES);
  // Same rule as occupancy: CoreTypes when present, else gelu 1/2/3 → AIC/AIV0/AIV1.
  // Unresolved ids are skipped so a numeric CoreTypeId never becomes a unit folder.
  const coreNames =
    coreTypesBytes != null
      ? idNameMap(coreTypesBytes, ['CoreTypeId', 'CoreTypeName'])
      : DEFAULT_CORE_TYPE_LABELS;
  const { rows } = parseCsv(decodeUtf8(utilBytes));
  const byKey = new Map<string, { coreName: string; label: string; samples: Sample[] }>();
  for (const row of rows) {
    if (!(row.Tick ?? '').trim() || !(row.Util ?? '').trim()) continue;
    const tick = Number(row.Tick);
    const util = normalizeUtil(Number(row.Util));
    if (!Number.isFinite(tick) || util == null) continue;
    const coreId = integerCoreId(row.CoreId);
    if (coreId == null) continue;
    const typeId = (row.CoreTypeId ?? '').trim();
    const label = (coreNames.get(typeId) ?? '').trim().toUpperCase();
    if (!label) continue;
    const coreName = `Core${coreId}`;
    const key = `${coreName}\0${label}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = { coreName, label, samples: [] };
      byKey.set(key, entry);
    }
    entry.samples.push({ tick, util });
  }

  const out: UnitUtilSeries[] = [];
  const cores = [...new Set([...byKey.values()].map((e) => e.coreName))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  for (const coreName of cores) {
    const labels = sortLabels(
      [...byKey.values()].filter((e) => e.coreName === coreName).map((e) => e.label),
    );
    for (const label of labels) {
      const entry = byKey.get(`${coreName}\0${label}`)!;
      const points = samplesToUtilCounterPoints(entry.samples, nsPerTick);
      if (points.length === 0) continue;
      out.push({
        coreName,
        label,
        series: {
          points,
          yMax: SUBCORE_UTIL_Y_MAX,
          colorHex: subcoreUtilCounterColor(label),
        },
      });
    }
  }
  return out;
}
