/**
 * Emulate Sub-Core Utilization (#181) — UnitUtilization → variable-height swim bars.
 * Distinct from CounterTracks (#209 / UI-61).
 */

import type { SwimEvent, SwimlaneModel, SwimProcess, SwimThread } from '../domain/types';
import { parseCsv } from './parseCsv';
import { idNameMap } from './pipeOccupancyEmulate';

const UNIT_UTIL_NAMES = ['UnitUtilization.csv', 'unitutilization.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];

const CORE_ORDER = ['AIC', 'AIV0', 'AIV1'] as const;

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

/** Read utilization from an interval event's args (product #181 Trace X path). */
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
 * Collapse same-tick samples (keep last) and emit step intervals until the next tick.
 *
 * `Util === 0` samples are boundaries only (no bar) so idle holds stay empty and do not
 * inflate gutter coverage. The last *positive* sample lasts one prior gap / 1 tick — never
 * stretched to the swimlane `maxTime` (that invented a tall AIC phantom on gelu).
 */
export function samplesToUtilEvents(
  samples: readonly Sample[],
  nsPerTick: number,
  idPrefix: string,
  /** Tip title only — empty so bars do not paint a % (or other) in-lane label. */
  eventName = '',
): SwimEvent[] {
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

  const events: SwimEvent[] = [];
  for (let i = 0; i < collapsed.length; i++) {
    const cur = collapsed[i]!;
    if (!(cur.util > 0)) continue;
    const startTime = cur.tick * nsPerTick;
    let end: number;
    if (i + 1 < collapsed.length) {
      end = collapsed[i + 1]!.tick * nsPerTick;
    } else if (i > 0) {
      const prevStart = collapsed[i - 1]!.tick * nsPerTick;
      const gap = startTime - prevStart;
      end = startTime + (gap > 0 ? gap : nsPerTick);
    } else {
      end = startTime + nsPerTick;
    }
    const duration = end - startTime;
    if (!(duration > 0)) continue;
    events.push({
      id: `${idPrefix}-${i}`,
      name: eventName,
      startTime,
      duration,
      utilization: cur.util,
      args: { utilization: `${(cur.util * 100).toFixed(2)}%` },
    });
  }
  return events;
}

/** Build AIC / AIV0 / AIV1 leaves from UnitUtilization.csv (+ CoreTypes / KernelInfo). */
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
    // Blank Tick/Util → Number('') === 0 invents t=0 bars / false idle cuts (AICore skips empties).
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
    // Empty event name: height shows util; no in-bar "33.3%" text (gutter has the core id).
    const events = samplesToUtilEvents(byCore.get(name)!, nsPerTick, `uu-${name}`, '');
    if (events.length === 0) continue;
    threads.push({
      id: `t-subcore-${name}`,
      name,
      events,
    });
  }
  return threads;
}

/**
 * Append (or create) a **Sub-Core utilization** process of variable-height bars (#181).
 * Hide when UnitUtilization / tick scale is missing (DATA-30).
 */
export function mergeSubCoreUtilization(
  model: SwimlaneModel | null,
  payloads: Record<string, Uint8Array>,
): SwimlaneModel | null {
  const threads = unitUtilizationThreadsFromPayloads(payloads);
  if (threads.length === 0) return model;

  const proc: SwimProcess = {
    id: 'p-subcore-util',
    name: 'Sub-Core utilization',
    threads,
  };

  let minTime = Number.POSITIVE_INFINITY;
  let maxTime = Number.NEGATIVE_INFINITY;
  for (const t of threads) {
    for (const e of t.events) {
      minTime = Math.min(minTime, e.startTime);
      maxTime = Math.max(maxTime, e.startTime + e.duration);
    }
  }

  if (!model) {
    return { processes: [proc], minTime, maxTime };
  }

  return {
    ...model,
    minTime: Math.min(model.minTime, minTime),
    maxTime: Math.max(model.maxTime, maxTime),
    processes: [...model.processes, proc],
  };
}
