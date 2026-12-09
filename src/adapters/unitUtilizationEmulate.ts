/**
 * Emulate Sub-Core Utilization (#181) — UnitUtilization → swim CounterTrack leaves.
 * Same step-after paint path as Trace util CounterTracks / AICore coverage (#180).
 */

import { LANE_COLOR_HEX } from '../domain/laneColors';
import type {
  SwimCounterPoint,
  SwimlaneModel,
  SwimProcess,
  SwimThread,
} from '../domain/types';
import { parseCsv } from './parseCsv';
import { idNameMap } from './pipeOccupancyEmulate';

const UNIT_UTIL_NAMES = ['UnitUtilization.csv', 'unitutilization.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];

const CORE_ORDER = ['AIC', 'AIV0', 'AIV1'] as const;

/** Tip key so `formatCounterArgValue` appends `%` (leaf names are AIC/AIV*). */
const UTIL_VALUE_KEY = 'Utilization (%)';

/** Fixed 0–100 domain so step height = util % of the lane (AICore CounterTrack parity). */
export const SUBCORE_UTIL_Y_MAX = 100;

/** Unit-util scalar green (UI-61 unit util → scalar). */
export const SUBCORE_UTIL_COUNTER_COLOR = LANE_COLOR_HEX.scalar;

export const SUBCORE_UTIL_CARD_ID = 'p-subcore-util';
export const SUBCORE_UTIL_CARD_NAME = 'Sub-Core utilization';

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

/**
 * Parse Trace / JSON util args (`utilization`, `vector_utilization`, `Utilization (%)`).
 * Accepts `"68.81%"`, `68.81`, `0.6881`. A trailing `%` is always a labelled percent
 * (`"0.5%"` → 0.005), never a bare fraction.
 */
export function parseUtilizationArg(raw: unknown): number | null {
  if (typeof raw === 'number') return normalizeUtil(raw);
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const pct = s.endsWith('%');
  const n = Number(pct ? s.slice(0, -1).trim() : s);
  if (!Number.isFinite(n) || n < 0) return null;
  if (pct) {
    if (n > 100) return null;
    return n / 100;
  }
  return normalizeUtil(n);
}

/**
 * `Utilization (%)` is a labelled percent arg (counter tip / overview parity): bare
 * `0.5` means 0.5%, not a 0..1 fraction. Unsuffixed `utilization` / `vector_utilization`
 * keep the fraction-or-percent heuristic via `parseUtilizationArg`.
 */
function parseUtilizationPercentArg(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) return null;
    return raw / 100;
  }
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const pct = s.endsWith('%');
  const n = Number(pct ? s.slice(0, -1).trim() : s);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return n / 100;
}

/**
 * Read utilization from an interval event's args (Trace X path).
 * Still sets `SwimEvent.utilization` for optional variable-height instruction bars.
 */
export function utilizationFromArgs(args: Record<string, unknown> | undefined): number | undefined {
  if (!args) return undefined;
  for (const key of ['utilization', 'vector_utilization', 'Utilization (%)'] as const) {
    if (!(key in args)) continue;
    const u =
      key === 'Utilization (%)' ? parseUtilizationPercentArg(args[key]) : parseUtilizationArg(args[key]);
    if (u != null) return u;
  }
  return undefined;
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

/** Build AIC / AIV0 / AIV1 CounterTrack leaves from UnitUtilization.csv (+ CoreTypes / KernelInfo). */
export function unitUtilizationThreadsFromPayloads(
  payloads: Record<string, Uint8Array>,
): SwimThread[] {
  const utilBytes = payloadByName(payloads, UNIT_UTIL_NAMES);
  if (!utilBytes) return [];
  const nsPerTick = nsPerTickFromKernelInfo(payloadByName(payloads, KERNEL_INFO_NAMES));
  if (nsPerTick == null) return [];

  const coreNames = idNameMap(payloadByName(payloads, CORE_TYPE_NAMES), [
    'CoreTypeId',
    'CoreTypeName',
  ]);
  const { rows } = parseCsv(decodeUtf8(utilBytes));
  const byCore = new Map<string, Sample[]>();
  for (const row of rows) {
    // Blank Tick/Util → Number('') === 0 invents t=0 / false util (AICore skips empties).
    if (!(row.Tick ?? '').trim() || !(row.Util ?? '').trim()) continue;
    const tick = Number(row.Tick);
    const util = normalizeUtil(Number(row.Util));
    if (!Number.isFinite(tick) || util == null) continue;
    const typeId = (row.CoreTypeId ?? '').trim();
    const label = (coreNames.get(typeId) ?? typeId).trim().toUpperCase();
    if (!label) continue;
    let list = byCore.get(label);
    if (!list) {
      list = [];
      byCore.set(label, list);
    }
    list.push({ tick, util });
  }

  const threads: SwimThread[] = [];
  const ordered = [
    ...CORE_ORDER.filter((n) => byCore.has(n)),
    ...[...byCore.keys()].filter((n) => !(CORE_ORDER as readonly string[]).includes(n)).sort(),
  ];
  for (const name of ordered) {
    const points = samplesToUtilCounterPoints(byCore.get(name)!, nsPerTick);
    if (points.length === 0) continue;
    threads.push({
      id: `t-subcore-${name}`,
      name,
      events: [],
      counter: {
        points,
        yMax: SUBCORE_UTIL_Y_MAX,
        colorHex: SUBCORE_UTIL_COUNTER_COLOR,
      },
    });
  }
  return threads;
}

/**
 * Append a **Sub-Core utilization** CounterTrack Card (#181).
 * Hide when UnitUtilization / tick scale is missing (DATA-30).
 */
export function mergeSubCoreUtilization(
  model: SwimlaneModel | null,
  payloads: Record<string, Uint8Array>,
): SwimlaneModel | null {
  const threads = unitUtilizationThreadsFromPayloads(payloads);
  if (threads.length === 0) return model;

  const proc: SwimProcess = {
    id: SUBCORE_UTIL_CARD_ID,
    name: SUBCORE_UTIL_CARD_NAME,
    threads,
  };

  let minTime = Number.POSITIVE_INFINITY;
  let lastSampleT = Number.NEGATIVE_INFINITY;
  for (const t of threads) {
    for (const p of t.counter?.points ?? []) {
      minTime = Math.min(minTime, p.t);
      lastSampleT = Math.max(lastSampleT, p.t);
    }
  }
  // Step-after only holds *after* a sample. Pad past the last tick only when that
  // sample is at/after the current end (otherwise the prior model already gives hold width).
  const span =
    Number.isFinite(lastSampleT) && lastSampleT > minTime ? lastSampleT - minTime : 1;
  const pad = Math.max(span * 0.01, 1);

  if (!model) {
    return { processes: [proc], minTime, maxTime: lastSampleT + pad };
  }

  const baseMax = Math.max(model.maxTime, lastSampleT);
  const maxTime = baseMax > lastSampleT ? baseMax : lastSampleT + pad;

  return {
    ...model,
    minTime: Math.min(model.minTime, minTime),
    maxTime,
    processes: [...model.processes, proc],
  };
}
