/**
 * Attach AICore occupancy bars and Sub-Core CounterTracks onto the emulate
 * hardware tree (or a fallback Core → unit tree when nest is a no-op).
 */

import { expandFirstCoreSubtree, isFolderNode } from '../domain/swimTree';
import type { SwimlaneModel, SwimProcess, SwimThread } from '../domain/types';
import {
  occupancyBarsFromSpans,
  occupancySpansFromPayloads,
} from './aicoreUtilizationEmulate';
import { unitUtilizationSeriesFromPayloads, type UnitUtilSeries } from './unitUtilizationEmulate';

const CORE_NAME = /^Core(\d+)$/;
const UNIT_LABEL = /^(AIC|AIV\d+)$/i;

function walkThreads(nodes: SwimThread[], visit: (n: SwimThread) => void): void {
  for (const n of nodes) {
    visit(n);
    if (n.children) walkThreads(n.children, visit);
  }
}

function findCoreFolders(model: SwimlaneModel): SwimThread[] {
  const cores: SwimThread[] = [];
  for (const p of model.processes) {
    walkThreads(p.threads, (n) => {
      if (CORE_NAME.test(n.name) && isFolderNode(n)) cores.push(n);
    });
  }
  return cores;
}

function findCardHoldingCores(model: SwimlaneModel): SwimThread | null {
  for (const p of model.processes) {
    for (const t of p.threads) {
      if (isFolderNode(t) && (t.children ?? []).some((c) => CORE_NAME.test(c.name))) return t;
    }
    if (p.threads.some((t) => CORE_NAME.test(t.name))) return null;
  }
  return null;
}

function seriesFor(
  units: readonly UnitUtilSeries[],
  coreName: string,
  label: string,
): UnitUtilSeries | undefined {
  return units.find((u) => u.coreName === coreName && u.label === label);
}

function attachUnitCounter(unit: SwimThread, series: UnitUtilSeries['series']): SwimThread {
  if (isFolderNode(unit)) {
    return { ...unit, counterSeries: [series], counterOverlayPersistent: true };
  }
  return { ...unit, events: [], counter: series, children: undefined };
}

function ensureUnitChild(
  core: SwimThread,
  label: string,
  series: UnitUtilSeries['series'] | undefined,
): { core: SwimThread; collapseId: string | null } {
  const children = [...(core.children ?? [])];
  const idx = children.findIndex((c) => c.name === label);
  if (idx >= 0) {
    if (!series) return { core, collapseId: null };
    const next = attachUnitCounter(children[idx]!, series);
    children[idx] = next;
    return {
      core: { ...core, children },
      collapseId: isFolderNode(next) ? next.id : null,
    };
  }
  if (!series) return { core, collapseId: null };
  children.push({
    id: `${core.id}/${label}`,
    name: label,
    events: [],
    counter: series,
  });
  children.sort((a, b) => a.name.localeCompare(b.name));
  return { core: { ...core, children }, collapseId: null };
}

function decorateCore(
  core: SwimThread,
  bars: ReturnType<typeof occupancyBarsFromSpans>,
  units: readonly UnitUtilSeries[],
): { core: SwimThread; collapseIds: string[] } {
  const collapseIds: string[] = [];
  let next: SwimThread = { ...core, children: [...(core.children ?? [])] };
  const coreBars = bars.get(core.name);
  if (coreBars && coreBars.length > 0) next = { ...next, occupancyBars: coreBars };

  const labels = new Set<string>();
  for (const child of next.children ?? []) {
    if (UNIT_LABEL.test(child.name)) labels.add(child.name);
  }
  for (const u of units) {
    if (u.coreName === core.name) labels.add(u.label);
  }
  for (const label of [...labels].sort((a, b) => a.localeCompare(b))) {
    const attached = ensureUnitChild(next, label, seriesFor(units, core.name, label)?.series);
    next = attached.core;
    if (attached.collapseId) collapseIds.push(attached.collapseId);
  }
  return { core: next, collapseIds };
}

function mapTree(
  nodes: SwimThread[],
  bars: ReturnType<typeof occupancyBarsFromSpans>,
  units: readonly UnitUtilSeries[],
  collapseIds: string[],
): SwimThread[] {
  return nodes.map((n) => {
    if (CORE_NAME.test(n.name) && isFolderNode(n)) {
      const decorated = decorateCore(n, bars, units);
      collapseIds.push(...decorated.collapseIds);
      return decorated.core;
    }
    if (n.children) {
      return { ...n, children: mapTree(n.children, bars, units, collapseIds) };
    }
    return n;
  });
}

function fallbackCores(
  bars: ReturnType<typeof occupancyBarsFromSpans>,
  units: readonly UnitUtilSeries[],
): SwimThread[] {
  const names = new Set<string>([...bars.keys(), ...units.map((u) => u.coreName)]);
  return [...names]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((coreName) => {
      const children: SwimThread[] = units
        .filter((u) => u.coreName === coreName)
        .map((u) => ({
          id: `util/${coreName}/${u.label}`,
          name: u.label,
          events: [],
          counter: u.series,
        }));
      const core: SwimThread = {
        id: `util/${coreName}`,
        name: coreName,
        events: [],
        children,
      };
      const coreBars = bars.get(coreName);
      if (coreBars && coreBars.length > 0) core.occupancyBars = coreBars;
      return core;
    });
}

function timeBounds(
  bars: ReturnType<typeof occupancyBarsFromSpans>,
  units: readonly UnitUtilSeries[],
): { minTime: number; maxTime: number } | null {
  let minTime = Number.POSITIVE_INFINITY;
  let maxTime = Number.NEGATIVE_INFINITY;
  for (const list of bars.values()) {
    for (const b of list) {
      minTime = Math.min(minTime, b.startTime);
      maxTime = Math.max(maxTime, b.startTime + b.duration);
    }
  }
  for (const u of units) {
    for (const p of u.series.points) {
      minTime = Math.min(minTime, p.t);
      maxTime = Math.max(maxTime, p.t);
    }
  }
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) return null;
  return { minTime, maxTime };
}

function mergeCollapsed(model: SwimlaneModel, extra: string[]): SwimlaneModel {
  if (extra.length === 0) return model;
  const prev = model.metadata?.defaultCollapsedIds;
  const collapsed = [
    ...new Set([
      ...(Array.isArray(prev) ? prev.filter((id): id is string => typeof id === 'string') : []),
      ...extra,
    ]),
  ];
  return { ...model, metadata: { ...model.metadata, defaultCollapsedIds: collapsed } };
}

function extendTime(model: SwimlaneModel, bounds: { minTime: number; maxTime: number } | null): SwimlaneModel {
  if (!bounds) return model;
  const last = bounds.maxTime;
  const span = last > bounds.minTime ? last - bounds.minTime : 1;
  const pad = Math.max(span * 0.01, 1);
  const maxTime = model.maxTime > last ? model.maxTime : last + pad;
  return {
    ...model,
    minTime: Math.min(model.minTime, bounds.minTime),
    maxTime,
  };
}

function missingCoreFolders(
  existing: readonly SwimThread[],
  bars: ReturnType<typeof occupancyBarsFromSpans>,
  units: readonly UnitUtilSeries[],
): SwimThread[] {
  const have = new Set(existing.map((c) => c.name));
  return fallbackCores(bars, units).filter((c) => !have.has(c.name));
}

function sortCoreFolders(nodes: SwimThread[]): SwimThread[] {
  const cores = nodes.filter((n) => CORE_NAME.test(n.name));
  const rest = nodes.filter((n) => !CORE_NAME.test(n.name));
  cores.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return [...cores, ...rest];
}

/** Keep the first sorted Core open; collapse the rest (UI-66). */
function collapseIdsForCores(model: SwimlaneModel): string[] {
  const cores = [...findCoreFolders(model)].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  return cores.slice(1).map((c) => c.id);
}

/**
 * Attach occupancy bars + Sub-Core series. Creates a fallback model when
 * `model` is null but util embeds exist.
 */
export function attachEmulateUtilizationLanes(
  model: SwimlaneModel | null,
  payloads: Record<string, Uint8Array>,
): SwimlaneModel | null {
  const spans = occupancySpansFromPayloads(payloads);
  const units = unitUtilizationSeriesFromPayloads(payloads);
  if (spans.length === 0 && units.length === 0) return model;

  const bars = occupancyBarsFromSpans(spans);
  const bounds = timeBounds(bars, units);

  if (!model) {
    const cores = fallbackCores(bars, units);
    if (cores.length === 0) return null;
    const card: SwimThread = {
      id: 'card-emulate',
      name: 'Card0',
      events: [],
      children: cores,
    };
    const collapsed = cores.filter((c) => c.name !== cores[0]?.name).map((c) => c.id);
    const created: SwimlaneModel = {
      processes: [{ id: 'root-simulator', name: 'Simulator', threads: [card] }],
      minTime: bounds?.minTime ?? 0,
      maxTime: bounds?.maxTime ?? 1,
    };
    return expandFirstCoreSubtree(mergeCollapsed(extendTime(created, bounds), collapsed));
  }

  const cores = findCoreFolders(model);
  const collapseIds: string[] = [];
  let next: SwimlaneModel;

  if (cores.length === 0) {
    const fallback = fallbackCores(bars, units);
    const card: SwimThread = {
      id: 'card-emulate-util',
      name: 'Card0',
      events: [],
      children: fallback,
    };
    collapseIds.push(...fallback.filter((c) => c.name !== fallback[0]?.name).map((c) => c.id));
    if (model.processes.length === 1 && model.processes[0]!.name === 'Simulator') {
      const root = model.processes[0]!;
      next = {
        ...model,
        processes: [{ ...root, threads: [...root.threads, card] }],
      };
    } else {
      const proc: SwimProcess = {
        id: 'root-simulator-util',
        name: 'Simulator',
        threads: [card],
      };
      next = { ...model, processes: [...model.processes, proc] };
    }
  } else {
    next = {
      ...model,
      processes: model.processes.map((p) => ({
        ...p,
        threads: mapTree(p.threads, bars, units, collapseIds),
      })),
    };
    const extra = missingCoreFolders(findCoreFolders(next), bars, units);
    if (extra.length > 0) {
      const card = findCardHoldingCores(next);
      if (card) {
        next = {
          ...next,
          processes: next.processes.map((p) => ({
            ...p,
            threads: p.threads.map((t) =>
              t.id === card.id
                ? { ...t, children: sortCoreFolders([...(t.children ?? []), ...extra]) }
                : t,
            ),
          })),
        };
      } else {
        next = {
          ...next,
          processes: next.processes.map((p, i) =>
            i === 0 ? { ...p, threads: [...p.threads, ...extra] } : p,
          ),
        };
      }
      collapseIds.push(...collapseIdsForCores(next));
    }
  }

  next = extendTime(next, bounds);
  return expandFirstCoreSubtree(mergeCollapsed(next, collapseIds));
}
