/**
 * Emulate AICore occupancy spans (#180 / DATA-60 / UI-66).
 * Prefer aicore_utilization.json; else AiCoreOccupancy.csv + CoreTypes + frequency_ghz.
 * One span per (core, component). Coverage % is tooltip-only.
 */

import { occupancyBarColor } from '../domain/laneColors';
import type { SwimOccupancyBar } from '../domain/types';
import { parseCsv } from './parseCsv';
import { idNameMap } from './pipeOccupancyEmulate';

const US_TO_NS = 1e3;
const LABEL_ORDER = ['AIC', 'AIV0', 'AIV1'] as const;

/** Gelu / guide CoreTypeId → label when CoreTypes.csv is absent. */
export const DEFAULT_CORE_TYPE_LABELS: ReadonlyMap<string, string> = new Map([
  ['1', 'AIC'],
  ['2', 'AIV0'],
  ['3', 'AIV1'],
]);

const AICORE_JSON_NAMES = ['aicore_utilization.json', 'AiCoreUtilization.json'];
const OCCUPANCY_NAMES = ['AiCoreOccupancy.csv', 'aicoreoccupancy.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];

export type OccupancySpan = {
  coreName: string;
  label: string;
  startUs: number;
  endUs: number;
  coveragePct: number | null;
};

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

/** `"Core 0"` / `"Core0"` / numeric pid → `CoreN`. Missing pid → `Core0`. */
export function coreNameFromPid(pid: unknown, processName?: string | null): string | null {
  const fromLabel = (raw: string): string | null => {
    const m = /^Core\s*(\d+)$/i.exec(raw.trim());
    return m ? `Core${m[1]}` : null;
  };
  if (processName) {
    const named = fromLabel(processName);
    if (named) return named;
  }
  if (pid == null || pid === '') return 'Core0';
  if (typeof pid === 'number') {
    if (!Number.isInteger(pid) || pid < 0) return null;
    return `Core${pid}`;
  }
  if (typeof pid === 'string') {
    const named = fromLabel(pid);
    if (named) return named;
    if (/^\d+$/.test(pid.trim())) return `Core${pid.trim()}`;
    return null;
  }
  return null;
}

function integerCoreId(raw: string | undefined): number | null {
  const s = (raw ?? '').trim();
  if (!s || !/^\d+$/.test(s)) return null;
  return Number(s);
}

function spansFromUtilizationJson(traceJson: unknown): OccupancySpan[] {
  const events = readTraceEvents(traceJson);
  const threadName = new Map<string, string>();
  const processName = new Map<string, string>();
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as {
      ph?: string;
      name?: string;
      pid?: unknown;
      tid?: unknown;
      args?: { name?: unknown };
    };
    if (e.ph !== 'M') continue;
    const meta = e.args?.name;
    if (typeof meta !== 'string' || !meta) continue;
    if (e.name === 'process_name') {
      processName.set(String(e.pid ?? 0), meta);
      continue;
    }
    if (e.name !== 'thread_name') continue;
    const tid = String(e.tid ?? 0);
    threadName.set(`${e.pid ?? 0}:${tid}`, meta);
    threadName.set(tid, meta);
  }

  const byKey = new Map<string, OccupancySpan>();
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
    const pidKey = String(e.pid ?? 0);
    const coreName = coreNameFromPid(e.pid, processName.get(pidKey) ?? null);
    if (!coreName) continue;
    const tid = String(e.tid ?? 0);
    const label =
      (typeof e.name === 'string' && e.name ? e.name : null) ??
      threadName.get(`${e.pid ?? 0}:${tid}`) ??
      threadName.get(tid);
    if (!label) continue;
    if (e.ts == null || e.ts === '' || e.dur == null || e.dur === '') continue;
    const ts = Number(e.ts);
    const dur = Number(e.dur);
    if (!Number.isFinite(ts) || !Number.isFinite(dur) || dur <= 0) continue;
    const coveragePct = parseCoveragePercent(e.args?.utilization);
    byKey.set(`${coreName}\0${label}`, {
      coreName,
      label,
      startUs: ts,
      endUs: ts + dur,
      coveragePct: coveragePct != null && coveragePct > 0 ? coveragePct : null,
    });
  }
  return [...byKey.values()];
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
): OccupancySpan[] {
  const freq = frequencyGhzFromKernelInfo(kernelInfoBytes);
  if (freq == null) return [];
  const ticksToUs = (ticks: number) => ticks / (freq * 1000);

  const coreNames =
    coreTypesBytes != null
      ? idNameMap(coreTypesBytes, ['CoreTypeId', 'CoreTypeName'])
      : DEFAULT_CORE_TYPE_LABELS;
  const { rows } = parseCsv(decodeUtf8(occupancyBytes));
  const raw: { coreId: number; label: string; startTick: number; endTick: number }[] = [];
  for (const row of rows) {
    const coreId = integerCoreId(row.CoreId);
    if (coreId == null) continue;
    const typeRaw = (row.CoreTypeId ?? '').trim();
    if (!typeRaw) continue;
    const label = coreNames.get(typeRaw) ?? null;
    if (!label) continue;
    const startRaw = (row.TickStart ?? '').trim();
    const endRaw = (row.TickEnd ?? '').trim();
    if (!startRaw || !endRaw) continue;
    const startTick = Number(startRaw);
    const endTick = Number(endRaw);
    if (!Number.isFinite(startTick) || !Number.isFinite(endTick) || endTick <= startTick) continue;
    raw.push({ coreId, label, startTick, endTick });
  }
  if (raw.length === 0) return [];

  const collapsed = new Map<string, { coreId: number; label: string; startTick: number; endTick: number }>();
  for (const r of raw) {
    const key = `${r.coreId}\0${r.label}`;
    const prev = collapsed.get(key);
    if (!prev) {
      collapsed.set(key, { ...r });
      continue;
    }
    if (r.startTick < prev.startTick) prev.startTick = r.startTick;
    if (r.endTick > prev.endTick) prev.endTick = r.endTick;
  }

  const overallByCore = new Map<number, { minTick: number; maxTick: number }>();
  for (const r of collapsed.values()) {
    const prev = overallByCore.get(r.coreId);
    if (!prev) {
      overallByCore.set(r.coreId, { minTick: r.startTick, maxTick: r.endTick });
      continue;
    }
    if (r.startTick < prev.minTick) prev.minTick = r.startTick;
    if (r.endTick > prev.maxTick) prev.maxTick = r.endTick;
  }

  const out: OccupancySpan[] = [];
  for (const r of collapsed.values()) {
    const overall = overallByCore.get(r.coreId)!;
    const span = overall.maxTick - overall.minTick;
    out.push({
      coreName: `Core${r.coreId}`,
      label: r.label,
      startUs: ticksToUs(r.startTick),
      endUs: ticksToUs(r.endTick),
      coveragePct: span > 0 ? ((r.endTick - r.startTick) / span) * 100 : null,
    });
  }
  return out;
}

function sortSpans(spans: OccupancySpan[]): OccupancySpan[] {
  return [...spans].sort((a, b) => {
    const c = a.coreName.localeCompare(b.coreName, undefined, { numeric: true });
    if (c !== 0) return c;
    const ordered = sortLabels([a.label, b.label]);
    if (a.label === b.label) return 0;
    return ordered[0] === a.label ? -1 : 1;
  });
}

/** Occupancy spans keyed for Core-lane bars (JSON preferred). */
export function occupancySpansFromPayloads(
  payloads: Record<string, Uint8Array>,
): OccupancySpan[] {
  const jsonBytes = payloadByName(payloads, AICORE_JSON_NAMES);
  if (jsonBytes) {
    try {
      const parsed = JSON.parse(decodeUtf8(jsonBytes));
      const spans = spansFromUtilizationJson(parsed);
      if (spans.length > 0) return sortSpans(spans);
    } catch {
      console.warn(
        '[profiling-report] aicore_utilization.json: invalid JSON, falling back to AiCoreOccupancy.csv',
      );
    }
  }
  const occ = payloadByName(payloads, OCCUPANCY_NAMES);
  if (!occ) return [];
  return sortSpans(
    spansFromOccupancyCsv(
      occ,
      payloadByName(payloads, CORE_TYPE_NAMES),
      payloadByName(payloads, KERNEL_INFO_NAMES),
    ),
  );
}

export function occupancyBarsFromSpans(spans: readonly OccupancySpan[]): Map<string, SwimOccupancyBar[]> {
  const byCore = new Map<string, SwimOccupancyBar[]>();
  for (const s of spans) {
    const startNs = s.startUs * US_TO_NS;
    const endNs = s.endUs * US_TO_NS;
    if (!(endNs > startNs)) continue;
    const bar: SwimOccupancyBar = {
      name: s.label,
      startTime: startNs,
      duration: endNs - startNs,
      colorHex: occupancyBarColor(s.label),
    };
    if (s.coveragePct != null) bar.utilization = s.coveragePct;
    const list = byCore.get(s.coreName);
    if (list) list.push(bar);
    else byCore.set(s.coreName, [bar]);
  }
  for (const [core, bars] of byCore) {
    byCore.set(
      core,
      [...bars].sort((a, b) => {
        const ordered = sortLabels([a.name, b.name]);
        if (a.name === b.name) return 0;
        return ordered[0] === a.name ? -1 : 1;
      }),
    );
  }
  return byCore;
}
