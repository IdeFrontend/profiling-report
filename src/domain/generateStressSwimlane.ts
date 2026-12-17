import type { EventDependencies, EventRef, SwimEvent, SwimlaneModel, SwimProcess, SwimThread } from './types';
import {
  collectLeafEventsFromModel,
  countLeafThreads,
  isFolderNode,
} from './swimTree';

/** Sketch pipe children under each Core. */
export const STRESS_PIPE_NAMES = [
  'ALL',
  'SCALAR',
  'FLOWCTRL',
  'MTE1',
  'CUBE',
  'FIXP',
  'MTE2',
  'MTE3',
  'CACHEMISS',
] as const;

/** Thinner Vec0 pipe set for small preset. */
const SMALL_VEC_PIPES = ['ALL', 'SCALAR', 'MTE2', 'MTE3'] as const;

export type StressSwimlanePreset = 'small' | 'medium' | 'large' | 'lanes';

export interface StressSwimlaneOptions {
  /** Override events per pipe leaf. */
  eventsPerThread?: number;
  /** Timeline length in ns. Default 1e9 (1 s). */
  timeSpanNs?: number;
  /** PRNG seed for reproducible layouts. Default 1. */
  seed?: number;
  /** Fraction of timeline covered by busy intervals (0–1). Default 0.65. */
  occupancy?: number;
  /**
   * Same-core nearest pred/succ wiring. Default on for `small`, off for
   * `medium`/`large`/`lanes` (all-pairs refs blow up heap and generate time).
   */
  linkDependencies?: boolean;
}

export interface StressSwimlaneStats {
  processCount: number;
  threadCount: number;
  eventCount: number;
  timeSpanNs: number;
  seed: number;
}

type ShapeSpec = {
  cards: number;
  /** Per card: Core → Unit → pipes (UI-71). */
  cores: { core: string; unit: string; pipes: readonly string[] }[];
  eventsPerPipe: number;
};

const PRESETS: Record<StressSwimlanePreset, ShapeSpec> = {
  /** 1 Card × (9 Cube + 4 Vec0) × 654 = 8_502 */
  small: {
    cards: 1,
    cores: [
      { core: 'Core0', unit: 'Cube', pipes: STRESS_PIPE_NAMES },
      { core: 'Core0', unit: 'Vec0', pipes: SMALL_VEC_PIPES },
    ],
    /** 13 leaves × 654 = 8_502 (CI-friendly ~8.5k). */
    eventsPerPipe: 654,
  },
  /** 2 × 3 × 9 × 6000 = 324_000 */
  medium: {
    cards: 2,
    cores: [
      { core: 'Core0', unit: 'Cube', pipes: STRESS_PIPE_NAMES },
      { core: 'Core0', unit: 'Vec0', pipes: STRESS_PIPE_NAMES },
      { core: 'Core0', unit: 'Vec1', pipes: STRESS_PIPE_NAMES },
    ],
    eventsPerPipe: 6_000,
  },
  /** 2 × 6 × 9 × 6667 = 720_036 */
  large: {
    cards: 2,
    cores: [
      { core: 'Core0', unit: 'Cube', pipes: STRESS_PIPE_NAMES },
      { core: 'Core0', unit: 'Vec0', pipes: STRESS_PIPE_NAMES },
      { core: 'Core1', unit: 'Cube', pipes: STRESS_PIPE_NAMES },
      { core: 'Core1', unit: 'Vec0', pipes: STRESS_PIPE_NAMES },
      { core: 'Core2', unit: 'Cube', pipes: STRESS_PIPE_NAMES },
      { core: 'Core2', unit: 'Vec0', pipes: STRESS_PIPE_NAMES },
    ],
    eventsPerPipe: 6_667,
  },
  /** 50 Cards × 9 Cube pipes × 1 event = 450 (gutter windowing). */
  lanes: {
    cards: 50,
    cores: [{ core: 'Core0', unit: 'Cube', pipes: STRESS_PIPE_NAMES }],
    eventsPerPipe: 1,
  },
};

/** Mulberry32 — fast deterministic PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildThreadEvents(
  threadId: string,
  count: number,
  timeSpanNs: number,
  occupancy: number,
  rand: () => number,
): SwimEvent[] {
  const events: SwimEvent[] = [];
  if (count <= 0 || timeSpanNs <= 0) return events;

  const occ = Math.min(1, Math.max(0, occupancy));
  const busyBudget = timeSpanNs * occ;
  const avgBusy = Math.max(1, busyBudget / count);
  const gapBudget = Math.max(0, timeSpanNs - busyBudget);
  const avgGap = gapBudget / count;

  let t = 0;
  for (let i = 0; i < count; i++) {
    const gap = avgGap * (0.2 + 1.6 * rand());
    t += gap;
    const scale = rand() * rand();
    let duration = Math.max(1, Math.floor(avgBusy * (0.15 + 1.7 * scale)));
    if (t >= timeSpanNs) {
      t = Math.floor(rand() * Math.max(1, timeSpanNs - 2));
      duration = Math.max(1, Math.floor(1 + rand() * Math.min(avgBusy, timeSpanNs - t)));
    } else if (t + duration > timeSpanNs) {
      duration = Math.max(1, timeSpanNs - t);
    }

    events.push({
      id: `${threadId}-e${i}`,
      name: duration < avgBusy * 0.35 ? `marker_${i}` : `busy_${i}`,
      startTime: t,
      duration,
    });
    t += duration;
  }

  return events;
}

function utilFromEvents(events: SwimEvent[], timeSpanNs: number): number {
  if (timeSpanNs <= 0) return 0;
  const busy = events.reduce((s, e) => s + e.duration, 0);
  return Math.min(1, busy / timeSpanNs);
}

function synthUtil(rand: () => number, bias = 0.55): number {
  return Math.min(1, Math.max(0.05, bias + (rand() - 0.5) * 0.7));
}

function makePipeLeaves(
  cardId: string,
  core: string,
  unit: string,
  pipes: readonly string[],
  eventsPerPipe: number,
  timeSpanNs: number,
  occupancy: number,
  rand: () => number,
): SwimThread[] {
  return pipes.map((pipe) => {
    const id = `${cardId}/${core}/${unit}/${pipe}`;
    const events = buildThreadEvents(id, eventsPerPipe, timeSpanNs, occupancy, rand);
    return {
      id,
      name: pipe,
      utilization: utilFromEvents(events, timeSpanNs),
      events,
    };
  });
}

/** Card folder under Onboard: Core → Unit → Pipe (UI-71). */
function buildCardFolder(
  cardIndex: number,
  shape: ShapeSpec,
  eventsPerPipe: number,
  timeSpanNs: number,
  occupancy: number,
  rand: () => number,
): SwimThread {
  const cardId = `card${cardIndex}`;
  const byCore = new Map<string, Map<string, SwimThread[]>>();
  for (const spec of shape.cores) {
    let units = byCore.get(spec.core);
    if (!units) {
      units = new Map();
      byCore.set(spec.core, units);
    }
    units.set(
      spec.unit,
      makePipeLeaves(cardId, spec.core, spec.unit, spec.pipes, eventsPerPipe, timeSpanNs, occupancy, rand),
    );
  }

  const coreFolders: SwimThread[] = [...byCore.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([core, units]) => {
      const unitFolders: SwimThread[] = [...units.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([unit, pipes]) => ({
          id: `${cardId}/${core}/${unit}`,
          name: unit,
          utilization: synthUtil(rand, 0.75),
          events: [] as SwimEvent[],
          children: pipes,
        }));
      return {
        id: `${cardId}/${core}`,
        name: core,
        utilization: synthUtil(rand, 0.8),
        events: [] as SwimEvent[],
        children: unitFolders,
      };
    });

  return {
    id: cardId,
    name: `Card${cardIndex}`,
    utilization: synthUtil(rand, 0.9),
    events: [],
    children: coreFolders,
  };
}

function endNs(event: SwimEvent): number {
  return event.startTime + event.duration;
}

function ensureDeps(event: SwimEvent): EventDependencies {
  let deps = event.dependencies;
  if (!deps) {
    deps = { predecessors: [], successors: [] };
    event.dependencies = deps;
  }
  return deps;
}

function pushRef(list: EventRef[], seen: Set<string>, ref: EventRef): void {
  const key = `${ref.tid}:${ref.index}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push(ref);
}

function seenSet(map: Map<SwimEvent, Set<string>>, event: SwimEvent): Set<string> {
  let keys = map.get(event);
  if (!keys) {
    keys = new Set();
    map.set(event, keys);
  }
  return keys;
}

function linkPair(
  pred: SwimEvent,
  predTid: string,
  predIndex: number,
  succ: SwimEvent,
  succTid: string,
  succIndex: number,
  seenSucc: Map<SwimEvent, Set<string>>,
  seenPred: Map<SwimEvent, Set<string>>,
): void {
  if (pred === succ) return;
  if (endNs(pred) > succ.startTime) return;
  pushRef(ensureDeps(pred).successors, seenSet(seenSucc, pred), { tid: succTid, index: succIndex });
  pushRef(ensureDeps(succ).predecessors, seenSet(seenPred, succ), { tid: predTid, index: predIndex });
}

function orderByStart(events: SwimEvent[]): number[] {
  return events
    .map((_, index) => index)
    .sort((i, j) => {
      const a = events[i]!;
      const b = events[j]!;
      return a.startTime - b.startTime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}

function orderByEnd(events: SwimEvent[]): number[] {
  return events
    .map((_, index) => index)
    .sort((i, j) => endNs(events[i]!) - endNs(events[j]!) || i - j);
}

/**
 * Same-unit pipe leaves only. Each event links to the nearest valid predecessor
 * and successor on every pipe in the unit (including its own thread).
 */
function wireUnitPipeDependencies(unit: SwimThread): void {
  const pipes = (unit.children ?? []).filter((t) => !isFolderNode(t) && t.events.length > 0);
  if (pipes.length === 0) return;
  const byStart = pipes.map((p) => orderByStart(p.events));
  const byEnd = pipes.map((p) => orderByEnd(p.events));
  const seenSucc = new Map<SwimEvent, Set<string>>();
  const seenPred = new Map<SwimEvent, Set<string>>();
  for (let a = 0; a < pipes.length; a++) {
    const eventsA = pipes[a]!.events;
    const tidA = pipes[a]!.id;
    const startA = byStart[a]!;
    const endA = byEnd[a]!;
    for (const event of eventsA) ensureDeps(event);
    for (let b = 0; b < pipes.length; b++) {
      const eventsB = pipes[b]!.events;
      const tidB = pipes[b]!.id;
      const startB = byStart[b]!;
      const endB = byEnd[b]!;
      let succPtr = 0;
      for (let k = 0; k < endA.length; k++) {
        const i = endA[k]!;
        const event = eventsA[i]!;
        const end = endNs(event);
        while (succPtr < startB.length && eventsB[startB[succPtr]!]!.startTime < end) succPtr += 1;
        if (succPtr >= startB.length) break;
        const succAt = startB[succPtr]!;
        linkPair(event, tidA, i, eventsB[succAt]!, tidB, succAt, seenSucc, seenPred);
      }
      let endPtr = 0;
      for (let k = 0; k < startA.length; k++) {
        const i = startA[k]!;
        const event = eventsA[i]!;
        while (endPtr < endB.length && endNs(eventsB[endB[endPtr]!]!) <= event.startTime) endPtr += 1;
        if (endPtr === 0) continue;
        const predAt = endB[endPtr - 1]!;
        linkPair(eventsB[predAt]!, tidB, predAt, event, tidA, i, seenSucc, seenPred);
      }
    }
  }
}

function wireCardCoreDependencies(card: SwimThread): void {
  for (const core of card.children ?? []) {
    if (!isFolderNode(core)) continue;
    for (const unit of core.children ?? []) {
      if (isFolderNode(unit)) wireUnitPipeDependencies(unit);
    }
  }
}

/**
 * Ids to collapse so first paint matches sketches:
 * Onboard + Card + first sorted core open; other Cores collapsed when a Card has 2+ cores.
 */
export function stressDefaultCollapsedIds(model: SwimlaneModel): string[] {
  const collapsed: string[] = [];
  const walk = (nodes: readonly SwimThread[]) => {
    const cores = nodes.filter((n) => /^Core\d+$/.test(n.name) && isFolderNode(n));
    if (cores.length >= 2) {
      const keep = cores[0]?.name;
      for (const n of cores) {
        if (n.name !== keep) collapsed.push(n.id);
      }
    }
    for (const n of nodes) {
      if (n.children) walk(n.children);
    }
  };
  for (const root of model.processes) walk(root.threads);
  return collapsed;
}

/**
 * Synthetic Onboard → Card → Core → Unit → Pipe swimlane for playground stress / A/B.
 */
export function generateStressSwimlane(
  options: StressSwimlaneOptions = {},
  preset: StressSwimlanePreset = 'medium',
): SwimlaneModel {
  const shape = PRESETS[preset];
  const timeSpanNs = options.timeSpanNs ?? 1_000_000_000;
  const seed = options.seed ?? 1;
  const occupancy = options.occupancy ?? 0.65;
  const eventsPerPipe = options.eventsPerThread ?? shape.eventsPerPipe;
  const rand = mulberry32(seed);
  const linkDependencies = options.linkDependencies ?? preset === 'small';

  const cards: SwimThread[] = [];
  for (let c = 0; c < shape.cards; c++) {
    cards.push(buildCardFolder(c, shape, eventsPerPipe, timeSpanNs, occupancy, rand));
  }
  if (linkDependencies) {
    for (const card of cards) wireCardCoreDependencies(card);
  }

  const root: SwimProcess = {
    id: 'root-onboard',
    name: 'Onboard',
    threads: cards,
  };

  const model: SwimlaneModel = {
    processes: [root],
    minTime: 0,
    maxTime: timeSpanNs,
    metadata: {
      synthetic: true,
      stress: true,
      preset,
      seed,
      cardCount: shape.cards,
    },
  };
  model.metadata!.defaultCollapsedIds = stressDefaultCollapsedIds(model);
  return model;
}

export function stressSwimlaneStats(model: SwimlaneModel): StressSwimlaneStats {
  const events = collectLeafEventsFromModel(model);
  let threadCount = 0;
  for (const p of model.processes) threadCount += countLeafThreads(p.threads);
  return {
    processCount: model.processes.length,
    threadCount,
    eventCount: events.length,
    timeSpanNs: model.maxTime - model.minTime,
    seed: Number(model.metadata?.seed ?? 0),
  };
}

export function stressPresetFromQuery(value: string | null): StressSwimlanePreset {
  if (value === 'small' || value === 'medium' || value === 'large' || value === 'lanes') {
    return value;
  }
  return 'medium';
}
