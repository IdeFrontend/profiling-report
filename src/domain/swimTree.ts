import type { SwimEvent, SwimlaneModel, SwimProcess, SwimThread } from './types';

/**
 * Folder = `children` property present (may be [] when collapsed).
 * Leaf = `children` omitted.
 */
export function isFolderNode(node: SwimThread): boolean {
  return node.children !== undefined;
}

/** @deprecated Category spacers removed (UI-71); kept for gutter i18n tests. */
export function isComputeCategory(node: SwimThread): boolean {
  return node.categoryKey === 'compute' || node.name === '计算';
}

/** Swimlane rows kept behind the experimental-lanes flag. */
const EXPERIMENTAL_LANE = /^(BUBBLES|SIMT|SIMD|FC|PUSHQ_DISPATCH)$|^PUSHQ_SLOT\d+$/;

function pruneExperimentalLanes(threads: SwimThread[]): SwimThread[] {
  const kept: SwimThread[] = [];
  for (const thread of threads) {
    if (EXPERIMENTAL_LANE.test(thread.name)) continue;
    kept.push(
      thread.children ? { ...thread, children: pruneExperimentalLanes(thread.children) } : thread,
    );
  }
  return kept;
}

/**
 * Drop BUBBLES, SIMT, SIMD, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT swimlane rows
 * and their descendants. PUSHQ and its queue charts stay. The adapted model
 * keeps the hidden rows; the report hides them unless the host sets the flag.
 */
export function withoutExperimentalLanes(model: SwimlaneModel): SwimlaneModel {
  return {
    ...model,
    processes: model.processes.map((proc) => ({ ...proc, threads: pruneExperimentalLanes(proc.threads) })),
  };
}

function meanUtilization(nodes: SwimThread[]): number | undefined {
  const vals = nodes.map((n) => n.utilization).filter((u): u is number => u != null);
  if (vals.length === 0) return undefined;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/** Flat CTEF `Core0.Cube/SCALAR` → Core0 + Cube + SCALAR. */
const CORE_UNIT_PIPE = /^(Core\d+)\.([^/]+)\/([^/]+)$/;

/**
 * Compute product pid `group{N}.veccore{M}` / `group{N}.aicore{M}` (no process_name).
 * One device = one Card0. `groupN` is a producer process group, not a Card
 * (HardwareInfo `npu count` is 1 on these packs). Core label keeps both
 * indices so group0.veccore1 and group4.veccore1 stay distinct.
 */
const GROUP_CORE_PID = /^group(\d+)\.(veccore|aicore)(\d+)$/i;

/** Emulate `AIV0_SCALAR (scalar_instr)` → unit + rest + kind. */
const EMULATE_PROC = /^(AIC|AIV\d+)_(.+)\s*\(([^)]+)\)\s*$/;

/** NPUSim `AIV0_SIMT_INSTR_WARP00` — no `(kind)` suffix. */
const SIMT_WARP_PROC = /^(AIV\d+)_SIMT_INSTR_(WARP\d+)$/;

/** NPUSim `AIC_BUBBLES` / `AIV0_BUBBLES` — no `(kind)` suffix. */
const BUBBLE_PROC = /^(AIC|AIV\d+)_BUBBLES$/;

const SLOT_NAME = /^(.+)_SLOT(\d+)$/;

type PipeBin = { leaf: SwimThread | null; children: SwimThread[] };
type UnitBin = { pipes: Map<string, PipeBin>; direct: SwimThread[] };
/** core name → unit name → bins */
type CoreBin = Map<string, Map<string, UnitBin>>;

function emptyCores(): CoreBin {
  return new Map();
}

function unitBin(cores: CoreBin, core: string, unit: string): UnitBin {
  let units = cores.get(core);
  if (!units) {
    units = new Map();
    cores.set(core, units);
  }
  let bin = units.get(unit);
  if (!bin) {
    bin = { pipes: new Map(), direct: [] };
    units.set(unit, bin);
  }
  return bin;
}

function pipeBin(unit: UnitBin, pipe: string): PipeBin {
  let bin = unit.pipes.get(pipe);
  if (!bin) {
    bin = { leaf: null, children: [] };
    unit.pipes.set(pipe, bin);
  }
  return bin;
}

function coreKey(name: string): [number, number] | null {
  const pair = /^Core(\d+)_(\d+)$/.exec(name);
  if (pair) return [Number(pair[1]), Number(pair[2])];
  const one = /^Core(\d+)$/.exec(name);
  if (one) return [0, Number(one[1])];
  return null;
}

function coreSort(a: string, b: string): number {
  const ka = coreKey(a);
  const kb = coreKey(b);
  if (ka && kb) return ka[0] - kb[0] || ka[1] - kb[1];
  return a.localeCompare(b);
}

function slotSort(a: SwimThread, b: SwimThread): number {
  const sa = SLOT_NAME.exec(a.name);
  const sb = SLOT_NAME.exec(b.name);
  if (sa && sb) return Number(sa[2]) - Number(sb[2]) || a.name.localeCompare(b.name);
  if (sa) return -1;
  if (sb) return 1;
  return a.name.localeCompare(b.name);
}

/** Memory pipes whose only child is the Trace `memory_utilization` track. */
const MEMORY_PIPE_NAME = /^(UB|L0A|L0B|L0C|L1)$/;

/**
 * A memory pipe that holds only `memory_utilization` paints that chart on the
 * pipe row. Multi-series keeps Utilization (%) and Using Bytes (KB) as children.
 */
function hoistMemoryUtilOntoPipe(
  pipe: SwimThread,
  dropIds: Set<string>,
  collapseIds: string[],
): SwimThread {
  const kids = pipe.children;
  if (!kids || kids.length !== 1 || !MEMORY_PIPE_NAME.test(pipe.name)) return pipe;
  const only = kids[0]!;
  if (only.name !== 'memory_utilization') return pipe;
  if ((only.counterSeries?.length ?? 0) > 0 && only.children) {
    dropIds.add(only.id);
    collapseIds.push(pipe.id);
    return {
      ...pipe,
      children: only.children,
      counterSeries: only.counterSeries,
      ...(only.utilization != null ? { utilization: only.utilization } : {}),
    };
  }
  if (only.counter) {
    return {
      id: pipe.id,
      name: pipe.name,
      events: [],
      counter: only.counter,
      ...(only.utilization != null ? { utilization: only.utilization } : {}),
    };
  }
  return pipe;
}

function hoistMemoryUtilPipes(
  nodes: SwimThread[],
  dropIds: Set<string>,
  collapseIds: string[],
): SwimThread[] {
  return nodes.map((n) => {
    if (!n.children) return n;
    const children = hoistMemoryUtilPipes(n.children, dropIds, collapseIds).map((child) =>
      hoistMemoryUtilOntoPipe(child, dropIds, collapseIds),
    );
    return { ...n, children };
  });
}

/** Tip title for a hoisted memory pipe chart (`UB Memory`, `L1 Memory`, …). */
export function memoryPipeTipTitle(thread: SwimThread): string | undefined {
  if (!MEMORY_PIPE_NAME.test(thread.name)) return undefined;
  if (thread.counter || (thread.counterSeries?.length ?? 0) > 0) return `${thread.name} Memory`;
  return undefined;
}

function materializePipe(id: string, pipe: string, bin: PipeBin): SwimThread {
  const kids = [...bin.children];
  if (bin.leaf) kids.unshift(bin.leaf);
  kids.sort(slotSort);
  // A lone non-slot thread is the pipe leaf. Slot rows stay under a pipe folder.
  const only = kids.length === 1 ? kids[0]! : undefined;
  if (only && !isFolderNode(only) && only.name === pipe) return only;
  return {
    id,
    name: pipe,
    events: [],
    utilization: meanUtilization(kids),
    children: kids,
  };
}

function materializeCores(cardId: string, cores: CoreBin): SwimThread[] {
  return [...cores.entries()]
    .sort(([a], [b]) => coreSort(a, b))
    .map(([core, units]) => {
      const unitNodes: SwimThread[] = [...units.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([unit, bin]) => {
          const pipes = [...bin.pipes.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([pipe, pbin]) =>
              materializePipe(`${cardId}/${core}/${unit}/${pipe}`, pipe, pbin),
            );
          const direct = [...bin.direct].sort((a, b) => a.name.localeCompare(b.name));
          const children = [...pipes, ...direct];
          return {
            id: `${cardId}/${core}/${unit}`,
            name: unit,
            events: [] as SwimEvent[],
            utilization: meanUtilization(children),
            children,
          };
        });
      return {
        id: `${cardId}/${core}`,
        name: core,
        events: [] as SwimEvent[],
        utilization: meanUtilization(unitNodes),
        children: unitNodes,
      };
    });
}

const CORE_FOLDER_NAME = /^Core[\d_]+$/;

function collectSubtreeIds(node: SwimThread, ids: Set<string>): void {
  ids.add(node.id);
  for (const child of node.children ?? []) collectSubtreeIds(child, ids);
}

/**
 * First core on each sibling group, plus every descendant. That subtree
 * starts expanded; later cores on the same card stay collapsed.
 */
function firstCoreSubtreeIds(threads: readonly SwimThread[]): Set<string> {
  const ids = new Set<string>();
  const walk = (nodes: readonly SwimThread[]) => {
    const cores = nodes.filter((n) => CORE_FOLDER_NAME.test(n.name) && isFolderNode(n));
    const first = cores[0];
    if (first) collectSubtreeIds(first, ids);
    for (const n of nodes) {
      if (n.children) walk(n.children);
    }
  };
  walk(threads);
  return ids;
}

/** Drop default-collapsed ids that sit on the first core or any of its descendants. */
export function expandFirstCoreSubtree(model: SwimlaneModel): SwimlaneModel {
  const prev = model.metadata?.defaultCollapsedIds;
  if (!Array.isArray(prev) || prev.length === 0) return model;
  const open = firstCoreSubtreeIds(model.processes.flatMap((p) => p.threads));
  if (open.size === 0) return model;
  const collapsed = prev.filter((id): id is string => typeof id === 'string' && !open.has(id));
  if (collapsed.length === prev.length) return model;
  const metadata = { ...model.metadata };
  if (collapsed.length > 0) metadata.defaultCollapsedIds = collapsed;
  else delete metadata.defaultCollapsedIds;
  return { ...model, metadata };
}

/**
 * When a Card has 2+ Core folders, keep the first sorted core open
 * (`Core0`, `Core0_0`, …) and collapse the rest. A sole core stays open.
 */
function collapsedCoreIds(threads: readonly SwimThread[]): string[] {
  const ids: string[] = [];
  const walk = (nodes: readonly SwimThread[]) => {
    const cores = nodes.filter((n) => CORE_FOLDER_NAME.test(n.name) && isFolderNode(n));
    if (cores.length >= 2) {
      const keep = cores[0]?.name;
      for (const n of cores) {
        if (n.name !== keep) ids.push(n.id);
      }
    }
    for (const n of nodes) {
      if (n.children) walk(n.children);
    }
  };
  walk(threads);
  return ids;
}

function placePipeLeaf(unit: UnitBin, pipe: string, node: SwimThread): void {
  const bin = pipeBin(unit, pipe);
  if (bin.children.length > 0 || bin.leaf) bin.children.push(node);
  else bin.leaf = node;
}

function placeUnderPipe(unit: UnitBin, pipe: string, node: SwimThread): void {
  const bin = pipeBin(unit, pipe);
  if (bin.leaf) {
    bin.children.push(bin.leaf, node);
    bin.leaf = null;
    return;
  }
  bin.children.push(node);
}

function mergeCollapsed(
  model: SwimlaneModel,
  threads: readonly SwimThread[],
): string[] | undefined {
  const prev = model.metadata?.defaultCollapsedIds;
  const collapsed = [
    ...new Set([
      ...(Array.isArray(prev) ? prev.filter((id): id is string => typeof id === 'string') : []),
      ...collapsedCoreIds(threads),
    ]),
  ];
  return collapsed.length > 0 ? collapsed : undefined;
}

function processPid(id: string): string | undefined {
  const m = /^p-(?:counter-)?(.+)$/.exec(id);
  return m?.[1];
}

function cardFolderFromProcess(proc: SwimProcess, children: SwimThread[]): SwimThread {
  return {
    id: proc.id,
    name: proc.name,
    events: [],
    utilization: meanUtilization(children) ?? proc.utilization,
    children,
  };
}

function coreForPid(
  proc: SwimProcess,
  coreByPid: ReadonlyMap<string, number> | undefined,
): string {
  const pid = processPid(proc.id);
  return pid != null && coreByPid?.has(pid) ? `Core${coreByPid.get(pid)}` : 'Core0';
}

/** Warp folder under SIMT. Slot leaves keep producer names (`WARP00_SLOT00`). */
function simtWarpFolder(proc: SwimProcess, warp: string): SwimThread {
  const children = proc.threads
    .map((t) => {
      const slot = SLOT_NAME.exec(t.name);
      return slot ? { ...t, name: `${slot[1]}_SLOT${slot[2]}` } : t;
    })
    .sort(slotSort);
  return {
    id: `${proc.id}/${warp}`,
    name: warp,
    events: [],
    utilization: meanUtilization(children) ?? proc.utilization,
    children,
  };
}

function groupCorePid(proc: SwimProcess): { card: string; core: string; unit: string } | null {
  const pid = processPid(proc.id) ?? proc.name;
  const m = GROUP_CORE_PID.exec(pid);
  if (!m) return null;
  const kind = m[2]!.toLowerCase();
  const group = m[1]!;
  const core = m[3]!;
  return {
    card: 'Card0',
    core: `Core${group}_${core}`,
    unit: kind === 'aicore' ? 'Cube' : 'Vec',
  };
}

function pipeNameFromThread(t: SwimThread): string {
  const fromCorePipe = CORE_UNIT_PIPE.exec(t.name);
  if (fromCorePipe) return fromCorePipe[3]!;
  if (/^tid-/i.test(t.name)) return t.name.slice(4);
  return t.name;
}

function pushCard(
  cards: Map<string, { id: string; cores: CoreBin }>,
  cardName: string,
  cardId: string,
): { id: string; cores: CoreBin } {
  let card = cards.get(cardName);
  if (!card) {
    card = { id: cardId, cores: emptyCores() };
    cards.set(cardName, card);
  }
  return card;
}

function materializeNamedCards(
  cards: Map<string, { id: string; cores: CoreBin }>,
): SwimThread[] {
  return [...cards.entries()]
    .sort(([a], [b]) => {
      const na = /^Card(\d+)$/.exec(a);
      const nb = /^Card(\d+)$/.exec(b);
      if (na && nb) return Number(na[1]) - Number(nb[1]);
      return a.localeCompare(b);
    })
    .map(([name, card]) => {
      const children = materializeCores(card.id, card.cores);
      return {
        id: card.id,
        name,
        events: [] as SwimEvent[],
        utilization: meanUtilization(children),
        children,
      };
    });
}

/**
 * Compute nest: `CoreN.Unit/PIPE` threads and product pid `groupN.veccoreM` /
 * `groupN.aicoreM` → Onboard → Card → Core → Unit → Pipe.
 * No-op when nothing matches (DATA-35: do not invent from AIV0/PIPE_*).
 * Leaf ids stay put for dependency EventRefs. Card folders are `Card0`…`CardN`
 * (UI-71) — never the CTEF process_name (`PipeTrace` / …).
 */
function nextUnusedCardName(used: Set<string>): string {
  let i = 0;
  while (used.has(`Card${i}`)) i += 1;
  const name = `Card${i}`;
  used.add(name);
  return name;
}

export function nestCardTreeFromFlatCorePipes(model: SwimlaneModel): SwimlaneModel {
  const namedCards = new Map<string, { id: string; cores: CoreBin }>();
  const sequential: SwimThread[] = [];
  const otherCards: SwimThread[] = [];
  let any = false;
  let anyNamed = false;
  const allowCoreUnitPipe = model.metadata?.nestCardTree === true;

  for (const proc of model.processes) {
    const group = groupCorePid(proc);
    if (group) {
      any = true;
      anyNamed = true;
      const card = pushCard(namedCards, group.card, `card-${group.card.toLowerCase()}`);
      for (const t of proc.threads) {
        const pipe = pipeNameFromThread(t);
        placePipeLeaf(unitBin(card.cores, group.core, group.unit), pipe, { ...t, name: pipe });
      }
      continue;
    }

    const cores = emptyCores();
    const loose: SwimThread[] = [];
    let matched = false;
    if (allowCoreUnitPipe) {
      for (const t of proc.threads) {
        const m = CORE_UNIT_PIPE.exec(t.name);
        if (!m) {
          loose.push(t);
          continue;
        }
        matched = true;
        const [, core, unit, pipe] = m;
        placePipeLeaf(unitBin(cores, core!, unit!), pipe!, { ...t, name: pipe! });
      }
    }
    if (!matched) {
      otherCards.push(cardFolderFromProcess(proc, proc.threads));
      continue;
    }
    any = true;
    sequential.push(
      cardFolderFromProcess(proc, [...materializeCores(proc.id, cores), ...loose]),
    );
  }

  if (!any) return model;

  const used = new Set(namedCards.keys());
  for (const card of sequential) card.name = nextUnusedCardName(used);
  const cards = [
    ...(anyNamed ? materializeNamedCards(namedCards) : []),
    ...sequential,
    ...otherCards,
  ];

  const root: SwimProcess = {
    id: 'root-onboard',
    name: 'Onboard',
    threads: cards,
  };
  const collapsed = mergeCollapsed(model, cards);

  return expandFirstCoreSubtree({
    ...model,
    processes: [root],
    metadata: {
      ...model.metadata,
      ...(collapsed ? { defaultCollapsedIds: collapsed } : {}),
    },
  });
}

/** Map emulate process token/kind → pipe folder name (UI-71: always Unit→Pipe). */
function emulatePipe(rest: string, kind: string): string {
  const queue = /^(.*)_(ISSUE|EXEC)_QUEUE_UTILIZATION$/.exec(rest);
  if (queue?.[1]) return queue[1];
  if (kind === 'memory_utilization') {
    const base = rest.replace(/_UTILIZATION$/, '');
    return base || rest;
  }
  // unit_utilization / UNIT_UTILIZATION → pipe folder UNIT_UTILIZATION
  return rest;
}

/**
 * Emulate adapter nest: Simulator → Card → Core → Unit → Pipe → Slot.
 * Core index from `coreByPid` (filename `core_N` stamped at merge); otherwise Core0.
 * Parsed util kinds hang under Unit→Pipe. A memory pipe whose only child is
 * `memory_utilization` hoists that chart onto the pipe row (UB / L1 / L0*).
 * Slot threads (`*_SLOTnn`) keep the pipe token in the display name for
 * lane colour. Unsuffixed `AIV{n}_SIMT_INSTR_WARP{nn}` nest as Unit → SIMT → WARPnn
 * → slot; `AIC_BUBBLES` / `AIV{n}_BUBBLES` nest as Unit → BUBBLES. Unparsed Cards
 * become sibling Card folders under the same Simulator root. No-op when nothing
 * matches. Leaf ids are preserved. Occupancy bars and Sub-Core counters attach
 * after this nest.
 */
export function nestEmulateHardwareTree(
  model: SwimlaneModel,
  opts: { coreByPid?: ReadonlyMap<string, number>; cardName: string },
): SwimlaneModel {
  const cores = emptyCores();
  const otherCards: SwimThread[] = [];
  /** Loose lanes when a CoreN.Unit/PIPE process spans multiple cores (card-level siblings). */
  const cardLoose: SwimThread[] = [];
  let matched = false;

  for (const proc of model.processes) {
    const coreHits = proc.threads.some((t) => CORE_UNIT_PIPE.test(t.name));
    if (coreHits) {
      matched = true;
      const loose: SwimThread[] = [];
      const local = emptyCores();
      for (const t of proc.threads) {
        const m = CORE_UNIT_PIPE.exec(t.name);
        if (!m) {
          loose.push(t);
          continue;
        }
        const [, core, unit, pipe] = m;
        placePipeLeaf(unitBin(local, core!, unit!), pipe!, { ...t, name: pipe! });
      }
      const coreKeys = [...local.keys()];
      if (loose.length > 0) {
        if (coreKeys.length === 1) {
          // Sole matched core owns unmatched siblings (not a hardcoded Core0).
          for (const t of loose) unitBin(local, coreKeys[0]!, 'Other').direct.push(t);
        } else {
          // Multi-core process: keep loose at Card level beside Core folders.
          cardLoose.push(...loose);
        }
      }
      // Merge local cores into the shared hardware card bins.
      for (const [core, units] of local) {
        for (const [unit, bin] of units) {
          const dest = unitBin(cores, core, unit);
          for (const [pipe, pbin] of bin.pipes) {
            const out = pipeBin(dest, pipe);
            if (pbin.leaf) {
              if (out.leaf || out.children.length > 0) out.children.push(pbin.leaf);
              else out.leaf = pbin.leaf;
            }
            out.children.push(...pbin.children);
          }
          dest.direct.push(...bin.direct);
        }
      }
      continue;
    }

    const parsed = EMULATE_PROC.exec(proc.name);
    const simt = parsed ? null : SIMT_WARP_PROC.exec(proc.name);
    const bubble = parsed || simt ? null : BUBBLE_PROC.exec(proc.name);
    if (!parsed && !simt && !bubble) {
      otherCards.push(cardFolderFromProcess(proc, proc.threads));
      continue;
    }
    matched = true;
    const unit = (parsed?.[1] ?? simt?.[1] ?? bubble?.[1])!;
    const core = coreForPid(proc, opts.coreByPid);
    const bin = unitBin(cores, core, unit);
    if (simt) {
      placeUnderPipe(bin, 'SIMT', simtWarpFolder(proc, simt[2]!));
      continue;
    }
    const pipe = bubble ? 'BUBBLES' : emulatePipe(parsed![2]!.trim(), parsed![3]!.trim());
    const threads = proc.threads;
    const only = threads[0];
    const singleWork =
      threads.length === 1 &&
      !!only &&
      !SLOT_NAME.test(only.name) &&
      !isFolderNode(only) &&
      !only.counter &&
      !(only.counterSeries?.length);
    if (singleWork) {
      placePipeLeaf(bin, pipe, { ...only, name: pipe });
      continue;
    }
    for (const t of threads) {
      const slot = SLOT_NAME.exec(t.name);
      // Keep pipe token in the slot label so lane colour stays pipe-derived.
      placeUnderPipe(
        bin,
        pipe,
        slot ? { ...t, name: `${slot[1]}_SLOT${slot[2]}` } : t,
      );
    }
  }

  if (!matched) return model;

  const cardId = 'card-emulate';
  const dropIds = new Set<string>();
  const memoryCollapse: string[] = [];
  const hwChildren = hoistMemoryUtilPipes(
    [...materializeCores(cardId, cores), ...cardLoose],
    dropIds,
    memoryCollapse,
  );
  const hwCard: SwimThread = {
    id: cardId,
    name: opts.cardName,
    events: [],
    utilization: meanUtilization(hwChildren),
    children: hwChildren,
  };
  const threads = [hwCard, ...otherCards];
  const root: SwimProcess = { id: 'root-simulator', name: 'Simulator', threads };
  const collapsed = [
    ...new Set([
      ...(mergeCollapsed(model, threads) ?? []).filter((id) => !dropIds.has(id)),
      ...memoryCollapse,
    ]),
  ];

  return expandFirstCoreSubtree({
    ...model,
    processes: [root],
    metadata: {
      ...model.metadata,
      ...(collapsed.length > 0 ? { defaultCollapsedIds: collapsed } : {}),
    },
  });
}

/** Depth-first collect events from leaf nodes only. */
export function collectLeafEvents(threads: SwimThread[]): SwimEvent[] {
  const out: SwimEvent[] = [];
  const walk = (nodes: SwimThread[]) => {
    for (const n of nodes) {
      if (isFolderNode(n)) walk(n.children ?? []);
      else out.push(...n.events);
    }
  };
  walk(threads);
  return out;
}

/** Leaf events with their owning lane display name (for single-event summary tooltips). */
function collectLeafEventSources(
  threads: SwimThread[],
): { event: SwimEvent; laneName: string }[] {
  const out: { event: SwimEvent; laneName: string }[] = [];
  const walk = (nodes: SwimThread[]) => {
    for (const n of nodes) {
      if (isFolderNode(n)) walk(n.children ?? []);
      else for (const event of n.events) out.push({ event, laneName: n.name });
    }
  };
  walk(threads);
  return out;
}

/** Depth-first folder/thread lookup by id (Cards are processes — not returned here). */
export function findThreadById(model: SwimlaneModel, id: string): SwimThread | null {
  const walk = (nodes: SwimThread[]): SwimThread | null => {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.children) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const p of model.processes) {
    const hit = walk(p.threads);
    if (hit) return hit;
  }
  return null;
}

/** One walk per model identity (PR-ROOT-012: replace the model ref to refresh). */
const eventIndexByModel = new WeakMap<SwimlaneModel, Map<string, SwimEvent>>();

function eventIndexFor(model: SwimlaneModel): Map<string, SwimEvent> {
  const cached = eventIndexByModel.get(model);
  if (cached) return cached;
  const index = new Map<string, SwimEvent>();
  const walk = (nodes: SwimThread[]): void => {
    for (const n of nodes) {
      for (const e of n.events) index.set(e.id, e);
      if (n.summaryEvents) for (const e of n.summaryEvents) index.set(e.id, e);
      if (n.children) walk(n.children);
    }
  };
  for (const p of model.processes) walk(p.threads);
  eventIndexByModel.set(model, index);
  return index;
}

/**
 * Event lookup by id across every thread's leaf `events` **and** any
 * collapsed-folder `summaryEvents` (folder-thread ghost bars). Callers that only need
 * leaf events (never summaries) should use `collectLeafEventsFromModel` instead.
 * Indexed once per model object so Shift-union / Alt-measure is O(1) after the first walk.
 */
export function findEventInModel(model: SwimlaneModel | null | undefined, id: string): SwimEvent | null {
  if (!model) return null;
  return eventIndexFor(model).get(id) ?? null;
}

/**
 * Disjoint-union summary bars for a folder's descendants (same shape as a collapsed
 * folder's `summaryEvents`). Empty when `folder` is not a folder or has no leaf events.
 */
export function buildFolderSummaryEvents(folder: SwimThread): SwimEvent[] {
  if (!isFolderNode(folder)) return [];
  const sources = collectLeafEventSources(folder.children ?? []);
  return unionEventIntervals(sources.map((s) => s.event)).map((r, i) => {
    const base: SwimEvent = {
      id: `${folder.id}/summary/${i}`,
      name: '',
      startTime: r.startTime,
      duration: r.duration,
      taskCount: r.count,
    };
    if (r.count === 1) {
      const src = sources.find(
        (s) => s.event.startTime === r.startTime && s.event.duration === r.duration,
      );
      if (src) {
        base.name = src.event.name;
        base.laneName = src.laneName;
        base.sourceEvent = src.event;
      }
    } else if (r.sources.length > 0) {
      base.sourceEvents = r.sources;
    }
    return base;
  });
}

/**
 * Disjoint union of event intervals: sort by start and merge overlapping *and touching*
 * spans (`next.start <= cur.end`) into the minimal set of non-overlapping ranges.
 * Each range carries `count` = the number of source events merged into it and `sources`
 * = those events in merge order.
 */
export function unionEventIntervals(
  events: SwimEvent[],
): { startTime: number; duration: number; count: number; sources: SwimEvent[] }[] {
  const sorted = [...events].sort(
    (a, b) => a.startTime - b.startTime || b.duration - a.duration,
  );
  const out: { startTime: number; duration: number; count: number; sources: SwimEvent[] }[] = [];
  for (const ev of sorted) {
    const start = ev.startTime;
    const end = ev.startTime + ev.duration;
    const last = out[out.length - 1];
    if (last && start <= last.startTime + last.duration) {
      last.duration = Math.max(last.startTime + last.duration, end) - last.startTime;
      last.count += 1;
      last.sources.push(ev);
    } else {
      out.push({ startTime: start, duration: Math.max(0, end - start), count: 1, sources: [ev] });
    }
  }
  return out;
}

export function collectLeafEventsFromModel(model: SwimlaneModel): SwimEvent[] {
  return model.processes.flatMap((p) => collectLeafEvents(p.threads));
}

/** Count event leaves (folders excluded). */
export function countLeafThreads(threads: SwimThread[]): number {
  let n = 0;
  const walk = (nodes: SwimThread[]) => {
    for (const node of nodes) {
      if (isFolderNode(node)) walk(node.children ?? []);
      else n += 1;
    }
  };
  walk(threads);
  return n;
}

/**
 * Drop descendants of collapsed ids.
 * - Collapsed Card: threads → [].
 * - Collapsed folder: keep folder row (`children: []`); leaf vs folder via property presence.
 */
export function filterCollapsedTree(
  model: SwimlaneModel,
  collapsedIds: readonly string[],
): SwimlaneModel {
  if (collapsedIds.length === 0) return model;
  const collapsed = new Set(collapsedIds);

  const filterThreads = (nodes: SwimThread[]): SwimThread[] =>
    nodes.map((n) => {
      if (!isFolderNode(n)) return n;
      if (collapsed.has(n.id)) {
        const skipSummaries =
          (n.counterSeries?.length ?? 0) > 0 || (n.occupancyBars?.length ?? 0) > 0;
        return {
          ...n,
          children: [],
          events: [],
          ...(skipSummaries ? {} : { summaryEvents: buildFolderSummaryEvents(n) }),
        };
      }
      return { ...n, children: filterThreads(n.children ?? []) };
    });

  return {
    ...model,
    processes: model.processes.map((p) => {
      if (collapsed.has(p.id)) return { ...p, threads: [] };
      return { ...p, threads: filterThreads(p.threads) };
    }),
  };
}

export type VisibleSwimRow =
  | { kind: 'header'; process: SwimProcess }
  | { kind: 'folder'; thread: SwimThread; depth: number }
  | { kind: 'leaf'; thread: SwimThread; depth: number };

/** Visible rows for gutter/layout (pass already-filtered model, or raw with no collapse). */
export function walkVisibleRows(model: SwimlaneModel): VisibleSwimRow[] {
  const rows: VisibleSwimRow[] = [];
  const walk = (nodes: SwimThread[], depth: number) => {
    for (const n of nodes) {
      if (isFolderNode(n)) {
        rows.push({ kind: 'folder', thread: n, depth });
        walk(n.children ?? [], depth + 1);
      } else {
        rows.push({ kind: 'leaf', thread: n, depth });
      }
    }
  };
  for (const p of model.processes) {
    rows.push({ kind: 'header', process: p });
    walk(p.threads, 0);
  }
  return rows;
}
