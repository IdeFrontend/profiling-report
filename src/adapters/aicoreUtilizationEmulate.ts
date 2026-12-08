/**
 * Emulate AICore utilization / coverage → swim Card (#180 / DATA-60 / UI-66).
 * Prefer aicore_utilization.json; else AiCoreOccupancy.csv + CoreTypes + frequency_ghz.
 * Source is one span + one % per leaf (not a ph:C series). Bars reuse CounterTrack
 * paint via a synthetic two-point plateau (start→coverage%, end→0, yMax 100).
 */

import { AICORE_UTIL_COUNTER_COLOR } from '../domain/laneColors';
import type { SwimCounterPoint, SwimlaneModel, SwimProcess, SwimThread } from '../domain/types';
import { parseCsv } from './parseCsv';
import { idNameMap } from './pipeOccupancyEmulate';

const US_TO_NS = 1e3;
const LABEL_ORDER = ['AIC', 'AIV0', 'AIV1'] as const;

/** Tip / values key so `formatCounterArgValue` appends `%` (leaf names are AIC/AIV*). */
const COVERAGE_VALUE_KEY = 'coverage (%)';

/** Gelu / guide CoreTypeId → label when CoreTypes.csv is absent. */
const DEFAULT_CORE_TYPE_LABELS: ReadonlyMap<string, string> = new Map([
  ['1', 'AIC'],
  ['2', 'AIV0'],
  ['3', 'AIV1'],
]);

/** Fixed 0–100 domain so bar height = coverage % of the lane (UI-66). */
export const AICORE_UTIL_Y_MAX = 100;

export { AICORE_UTIL_COUNTER_COLOR };

export const AICORE_UTIL_CARD_ID = 'p-aicore-utilization';
export const AICORE_UTIL_CARD_NAME = 'AICore utilization';

const AICORE_JSON_NAMES = ['aicore_utilization.json', 'AiCoreUtilization.json'];
const OCCUPANCY_NAMES = ['AiCoreOccupancy.csv', 'aicoreoccupancy.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];

type Span = { label: string; startUs: number; endUs: number; coveragePct: number };

function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: string[],
): Uint8Array | undefined {
  for (const name of names) {
    if (payloads[name]) return payloads[name];
    const found = Object.keys(payloads).find((k) => k.toLowerCase() === name.toLowerCase());
    if (found) return payloads[found];
  }
  return undefined;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/** Parse `"68.81%"` / `68.81` / `0.6881` → percent in [0, 100], else null. (≤0 dropped at call sites.) */
export function parseCoveragePercent(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    if (raw <= 1) return raw * 100;
    if (raw <= 100) return raw;
    return null;
  }
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const pct = s.endsWith('%');
  const n = Number(pct ? s.slice(0, -1).trim() : s);
  if (!Number.isFinite(n) || n < 0) return null;
  if (pct) return n <= 100 ? n : null;
  if (n <= 1) return n * 100;
  if (n <= 100) return n;
  return null;
}

function readTraceEvents(traceJson: unknown): unknown[] {
  if (Array.isArray(traceJson)) return traceJson;
  if (traceJson && typeof traceJson === 'object') {
    const te = (traceJson as { traceEvents?: unknown }).traceEvents;
    if (Array.isArray(te)) return te;
  }
  return [];
}

function sortLabels(labels: string[]): string[] {
  const rank = new Map<string, number>(LABEL_ORDER.map((l, i) => [l, i]));
  return [...labels].sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra != null && rb != null) return ra - rb;
    if (ra != null) return -1;
    if (rb != null) return 1;
    return a.localeCompare(b);
  });
}

function spansFromUtilizationJson(traceJson: unknown): Span[] {
  const events = readTraceEvents(traceJson);
  // Prefer pid:tid so overlapping tids across pids do not clobber labels;
  // tid-only is a fallback for producers that omit pid.
  const threadName = new Map<string, string>();
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as {
      ph?: string;
      name?: string;
      pid?: unknown;
      tid?: unknown;
      args?: { name?: unknown };
    };
    if (e.ph !== 'M' || e.name !== 'thread_name') continue;
    const label = e.args?.name;
    if (typeof label !== 'string' || !label) continue;
    const tid = String(e.tid ?? 0);
    threadName.set(`${e.pid ?? 0}:${tid}`, label);
    threadName.set(tid, label);
  }

  const byLabel = new Map<string, Span>();
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as {
      ph?: string;
      name?: string;
      pid?: unknown;
      tid?: unknown;
      ts?: unknown;
      dur?: unknown;
      args?: Record<string, unknown>;
    };
    if (e.ph !== 'X') continue;
    const tid = String(e.tid ?? 0);
    const label =
      (typeof e.name === 'string' && e.name ? e.name : null) ??
      threadName.get(`${e.pid ?? 0}:${tid}`) ??
      threadName.get(tid);
    if (!label) continue;
    // Blank / null ts|dur must not become Number('') === 0.
    if (e.ts == null || e.ts === '' || e.dur == null || e.dur === '') continue;
    const ts = Number(e.ts);
    const dur = Number(e.dur);
    if (!Number.isFinite(ts) || !Number.isFinite(dur) || dur <= 0) continue;
    const coveragePct = parseCoveragePercent(e.args?.utilization);
    if (coveragePct == null || coveragePct <= 0) continue;
    byLabel.set(label, { label, startUs: ts, endUs: ts + dur, coveragePct });
  }
  return sortLabels([...byLabel.keys()]).map((l) => byLabel.get(l)!);
}

function frequencyGhzFromKernelInfo(bytes: Uint8Array | undefined): number | null {
  if (!bytes) return null;
  const { rows } = parseCsv(decodeUtf8(bytes));
  for (const row of rows) {
    const attr = (row.KernelInfoAttr ?? row.Attr ?? '').trim();
    if (attr !== 'frequency_ghz') continue;
    const v = Number(row.KernelInfoVal ?? row.Val);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

function spansFromOccupancyCsv(
  occupancyBytes: Uint8Array,
  coreTypesBytes: Uint8Array | undefined,
  kernelInfoBytes: Uint8Array | undefined,
): Span[] {
  const freq = frequencyGhzFromKernelInfo(kernelInfoBytes);
  if (freq == null) return [];
  const ticksToUs = (ticks: number) => ticks / (freq * 1000);

  // Default 1/2/3 map only when CoreTypes.csv is absent ([DATA-60] item 5).
  // A partial CoreTypes file must not invent labels for unresolved ids.
  const coreNames =
    coreTypesBytes != null
      ? idNameMap(coreTypesBytes, ['CoreTypeId', 'CoreTypeName'])
      : DEFAULT_CORE_TYPE_LABELS;
  const { rows } = parseCsv(decodeUtf8(occupancyBytes));
  const raw: { label: string; startTick: number; endTick: number }[] = [];
  for (const row of rows) {
    const typeRaw = (row.CoreTypeId ?? '').trim();
    if (!typeRaw) continue;
    const label = coreNames.get(typeRaw) ?? null;
    if (!label) continue;
    // Blank cells → Number('') === 0 would invent a tick-0 start and skew overall %.
    const startRaw = (row.TickStart ?? '').trim();
    const endRaw = (row.TickEnd ?? '').trim();
    if (!startRaw || !endRaw) continue;
    const startTick = Number(startRaw);
    const endTick = Number(endRaw);
    if (!Number.isFinite(startTick) || !Number.isFinite(endTick) || endTick <= startTick) continue;
    raw.push({ label, startTick, endTick });
  }
  if (raw.length === 0) return [];

  // Collapse duplicate CoreType labels to the component envelope
  // (min TickStart / max TickEnd) so multi-core packs cover the whole
  // component, not the last CoreId alone ([DATA-60] one span/leaf).
  const collapsed = new Map<string, { label: string; startTick: number; endTick: number }>();
  for (const r of raw) {
    const prev = collapsed.get(r.label);
    if (!prev) {
      collapsed.set(r.label, { ...r });
      continue;
    }
    if (r.startTick < prev.startTick) prev.startTick = r.startTick;
    if (r.endTick > prev.endTick) prev.endTick = r.endTick;
  }

  let minTick = Infinity;
  let maxTick = -Infinity;
  for (const r of collapsed.values()) {
    if (r.startTick < minTick) minTick = r.startTick;
    if (r.endTick > maxTick) maxTick = r.endTick;
  }
  const overall = maxTick - minTick;
  if (!(overall > 0)) return [];

  const byLabel = new Map<string, Span>();
  for (const r of collapsed.values()) {
    byLabel.set(r.label, {
      label: r.label,
      startUs: ticksToUs(r.startTick),
      endUs: ticksToUs(r.endTick),
      coveragePct: ((r.endTick - r.startTick) / overall) * 100,
    });
  }
  return sortLabels([...byLabel.keys()]).map((l) => byLabel.get(l)!);
}

function threadsFromSpans(spans: Span[]): SwimThread[] {
  const threads: SwimThread[] = [];
  for (const s of spans) {
    const startNs = s.startUs * US_TO_NS;
    const endNs = s.endUs * US_TO_NS;
    if (!(endNs > startNs)) continue;
    const points: SwimCounterPoint[] = [
      { t: startNs, v: s.coveragePct, values: { [COVERAGE_VALUE_KEY]: s.coveragePct } },
      { t: endNs, v: 0, values: { [COVERAGE_VALUE_KEY]: 0 } },
    ];
    threads.push({
      id: `aicore-util-${s.label}`,
      name: s.label,
      events: [],
      counter: {
        points,
        yMax: AICORE_UTIL_Y_MAX,
        colorHex: AICORE_UTIL_COUNTER_COLOR,
      },
    });
  }
  return threads;
}

/** Build AICore utilization CounterTrack leaves from payloads (JSON preferred). */
export function aiCoreUtilizationThreadsFromPayloads(
  payloads: Record<string, Uint8Array>,
): SwimThread[] {
  const jsonBytes = payloadByName(payloads, AICORE_JSON_NAMES);
  if (jsonBytes) {
    try {
      const parsed = JSON.parse(decodeUtf8(jsonBytes));
      const threads = threadsFromSpans(spansFromUtilizationJson(parsed));
      if (threads.length > 0) return threads;
    } catch {
      console.warn(
        '[profiling-report] aicore_utilization.json: invalid JSON, falling back to AiCoreOccupancy.csv',
      );
    }
  }
  const occ = payloadByName(payloads, OCCUPANCY_NAMES);
  if (!occ) return [];
  return threadsFromSpans(
    spansFromOccupancyCsv(
      occ,
      payloadByName(payloads, CORE_TYPE_NAMES),
      payloadByName(payloads, KERNEL_INFO_NAMES),
    ),
  );
}

/** Append AICore utilization Card when embeds yield leaves (#180). */
export function mergeAiCoreUtilizationCard(
  model: SwimlaneModel,
  payloads: Record<string, Uint8Array>,
): SwimlaneModel {
  const threads = aiCoreUtilizationThreadsFromPayloads(payloads);
  if (threads.length === 0) return model;
  const proc: SwimProcess = {
    id: AICORE_UTIL_CARD_ID,
    name: AICORE_UTIL_CARD_NAME,
    threads,
  };
  return { ...model, processes: [...model.processes, proc] };
}
