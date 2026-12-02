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

/**
 * One filter row, in timeline-gutter order.
 * `core` is a core header plus the cards under it. `card` is a card with no core lane.
 */
export type CardFilterEntry =
  | { kind: 'core'; coreId: string; cards: CardCoreCard[] }
  | { kind: 'card'; card: CardCoreCard };

/** `all` every card shown, `none` every card hidden, `some` mixed. */
export type CoreCheckState = 'all' | 'some' | 'none';

const CORE_LANE = /^Core(\d+)\./;

/** Filter id for the 统计分析 overview-chart block. Not a swim process. */
export const OVERVIEW_CHARTS_CARD_ID = 'overview-charts';

/** Hidden-pair key. Process ids never contain NUL. */
export function cardCoreKey(processId: string, coreId: string): string {
  return `${processId}\0${coreId}`;
}

/** Empty core id. `filterSwimlaneCardCores` drops the whole card for this key. */
export function wholeCardKey(processId: string): string {
  return cardCoreKey(processId, '');
}

/** A core row is shown only when neither its pair nor the whole-card key is hidden. */
export function cardCoreShown(
  hidden: ReadonlySet<string>,
  processId: string,
  coreId: string,
): boolean {
  return !hidden.has(wholeCardKey(processId)) && !hidden.has(cardCoreKey(processId, coreId));
}

/** `Core0.Cube` and flat `Core0.Cube/SCALAR` → `"0"`. Other names → null. */
export function coreIdFromLaneName(name: string): string | null {
  const head = name.split('/')[0] ?? name;
  return CORE_LANE.exec(head)?.[1] ?? null;
}

/** Core ids in the order their lanes appear in the card tree (gutter order). */
function coresInGutterOrder(proc: SwimProcess): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const walk = (nodes: readonly SwimThread[]) => {
    for (const node of nodes) {
      const coreId = coreIdFromLaneName(node.name);
      if (coreId != null && !seen.has(coreId)) {
        seen.add(coreId);
        ids.push(coreId);
      }
      if (node.children) walk(node.children);
    }
  };
  walk(proc.threads);
  return ids;
}

/**
 * Filter rows in gutter order: a core group opens at the first card that
 * contains that core (tree order, not a numeric sort). A card with no core
 * lane stays where that card sits among the processes. Cards under a core
 * stay in process order.
 */
export function cardFilterEntries(model: SwimlaneModel): CardFilterEntry[] {
  const cardsByCore = new Map<string, CardCoreCard[]>();
  for (const proc of model.processes) {
    const card = { id: proc.id, name: proc.name };
    for (const coreId of coresInGutterOrder(proc)) {
      const list = cardsByCore.get(coreId) ?? [];
      list.push(card);
      cardsByCore.set(coreId, list);
    }
  }
  const emitted = new Set<string>();
  const entries: CardFilterEntry[] = [];
  for (const proc of model.processes) {
    const cores = coresInGutterOrder(proc);
    if (cores.length === 0) {
      entries.push({ kind: 'card', card: { id: proc.id, name: proc.name } });
      continue;
    }
    for (const coreId of cores) {
      if (emitted.has(coreId)) continue;
      emitted.add(coreId);
      entries.push({ kind: 'core', coreId, cards: cardsByCore.get(coreId)! });
    }
  }
  return entries;
}

/** Cards grouped by the core ids they contain, in gutter order. */
export function cardCoreGroups(model: SwimlaneModel): CardCoreGroup[] {
  return cardFilterEntries(model)
    .filter((entry): entry is Extract<CardFilterEntry, { kind: 'core' }> => entry.kind === 'core')
    .map((entry) => ({ coreId: entry.coreId, cards: entry.cards }));
}

/** Key that drops this whole card, including painted lanes that are not core folders. */
export function hiddenKeysForCard(model: SwimlaneModel, processId: string): string[] {
  if (processId === OVERVIEW_CHARTS_CARD_ID) return [wholeCardKey(processId)];
  if (!model.processes.some((item) => item.id === processId)) return [];
  return [wholeCardKey(processId)];
}

/**
 * Cards with no `CoreN.*` lane. Hidden with an empty core id (`processId\\0`),
 * which drops the whole card.
 */
export function ungroupedCards(model: SwimlaneModel): CardCoreCard[] {
  return cardFilterEntries(model)
    .filter((entry): entry is Extract<CardFilterEntry, { kind: 'card' }> => entry.kind === 'card')
    .map((entry) => entry.card);
}

export function coreCheckState(
  group: CardCoreGroup,
  hidden: ReadonlySet<string>,
): CoreCheckState {
  let shown = 0;
  for (const card of group.cards) {
    if (cardCoreShown(hidden, card.id, group.coreId)) shown += 1;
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
    if (hidden.has(wholeCardKey(proc.id))) {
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
