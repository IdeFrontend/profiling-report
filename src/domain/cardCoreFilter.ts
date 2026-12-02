import type { SwimlaneModel, SwimProcess, SwimThread } from './types';

/** One top-level card listed under a core in the timeline filter. */
export interface CardCoreCard {
  id: string;
  name: string;
}

/** Core id → the cards that contain a `Core{id}.*` lane. */
export interface CardCoreGroup {
  coreId: string;
  cards: CardCoreCard[];
}

/** `all` every card shown, `none` every card hidden, `some` mixed. */
export type CoreCheckState = 'all' | 'some' | 'none';

const CORE_LANE = /^Core(\d+)\./;

/** Hidden-pair key. Process ids never contain NUL. */
export function cardCoreKey(processId: string, coreId: string): string {
  return `${processId}\0${coreId}`;
}

/** `Core0.Cube` and flat `Core0.Cube/SCALAR` → `"0"`. Other names → null. */
export function coreIdFromLaneName(name: string): string | null {
  const head = name.split('/')[0] ?? name;
  return CORE_LANE.exec(head)?.[1] ?? null;
}

function collectCoreIds(nodes: readonly SwimThread[], into: Set<string>): void {
  for (const node of nodes) {
    const coreId = coreIdFromLaneName(node.name);
    if (coreId != null) into.add(coreId);
    if (node.children) collectCoreIds(node.children, into);
  }
}

function coreIdsOf(proc: SwimProcess): string[] {
  const ids = new Set<string>();
  collectCoreIds(proc.threads, ids);
  return [...ids].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
}

/** Cards grouped by the core ids they contain. Cores numeric; cards in model order. */
export function cardCoreGroups(model: SwimlaneModel): CardCoreGroup[] {
  const byCore = new Map<string, CardCoreCard[]>();
  for (const proc of model.processes) {
    for (const coreId of coreIdsOf(proc)) {
      const list = byCore.get(coreId) ?? [];
      list.push({ id: proc.id, name: proc.name });
      byCore.set(coreId, list);
    }
  }
  return [...byCore.keys()]
    .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
    .map((coreId) => ({ coreId, cards: byCore.get(coreId)! }));
}

/**
 * Cards with no `CoreN.*` lane. Hidden with an empty core id (`processId\\0`),
 * which drops the whole card.
 */
export function ungroupedCards(model: SwimlaneModel): CardCoreCard[] {
  return model.processes
    .filter((proc) => coreIdsOf(proc).length === 0)
    .map((proc) => ({ id: proc.id, name: proc.name }));
}

export function coreCheckState(
  group: CardCoreGroup,
  hidden: ReadonlySet<string>,
): CoreCheckState {
  let shown = 0;
  for (const card of group.cards) {
    if (!hidden.has(cardCoreKey(card.id, group.coreId))) shown += 1;
  }
  if (shown === 0) return 'none';
  if (shown === group.cards.length) return 'all';
  return 'some';
}

function hasOwnPaint(node: SwimThread): boolean {
  return (
    node.events.length > 0 ||
    node.counter != null ||
    (node.counterSeries?.length ?? 0) > 0 ||
    (node.summaryEvents?.length ?? 0) > 0
  );
}

function pruneThreads(
  nodes: readonly SwimThread[],
  processId: string,
  hidden: ReadonlySet<string>,
): SwimThread[] {
  const out: SwimThread[] = [];
  for (const node of nodes) {
    const coreId = coreIdFromLaneName(node.name);
    if (coreId != null && hidden.has(cardCoreKey(processId, coreId))) continue;
    if (!node.children) {
      out.push(node);
      continue;
    }
    const children = pruneThreads(node.children, processId, hidden);
    const same =
      children.length === node.children.length &&
      children.every((child, index) => child === node.children![index]);
    if (same) {
      out.push(node);
      continue;
    }
    if (children.length === 0 && !hasOwnPaint(node)) continue;
    out.push({ ...node, children });
  }
  return out;
}

/** A card stays when a core lane or any real event/counter lane remains. Empty spacers do not. */
function processPaintable(nodes: readonly SwimThread[]): boolean {
  for (const node of nodes) {
    if (coreIdFromLaneName(node.name) != null || hasOwnPaint(node)) return true;
    if (node.children && processPaintable(node.children)) return true;
  }
  return false;
}

/**
 * Drop `Core{id}.*` lanes for each hidden `processId\\0coreId` pair.
 * An empty core id drops the whole card.
 * Returns `model` unchanged when nothing is removed.
 */
export function filterSwimlaneCardCores(
  model: SwimlaneModel,
  hidden: ReadonlySet<string>,
): SwimlaneModel {
  if (hidden.size === 0) return model;
  let changed = false;
  const processes: SwimProcess[] = [];
  for (const proc of model.processes) {
    if (hidden.has(cardCoreKey(proc.id, ''))) {
      changed = true;
      continue;
    }
    const threads = pruneThreads(proc.threads, proc.id, hidden);
    const same =
      threads.length === proc.threads.length &&
      threads.every((thread, index) => thread === proc.threads[index]);
    if (same) {
      processes.push(proc);
      continue;
    }
    changed = true;
    if (!processPaintable(threads)) continue;
    processes.push({ ...proc, threads });
  }
  if (!changed) return model;
  return { ...model, processes };
}
