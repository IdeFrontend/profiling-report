<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { t } from '../../../i18n';
import type { VfTopDownModel, VfTopDownNode, VfTopDownSide } from '../../../domain/types';
import { formatAsidePct } from '../asideValueFormat';

const props = defineProps<{
  model: VfTopDownModel;
  locale?: string;
  /** `summary` = stacked aside body; `tree` = detail overlay waterfall. */
  mode?: 'summary' | 'tree';
  /** Tree: Vector side to show when opened from the summary bar. */
  initialSide?: 'aiv0' | 'aiv1';
  /** Tree: L1 key (`retired`, …) to select after open (PR-VFTD-010). */
  focusL1Key?: string | null;
}>();

const emit = defineEmits<{
  'open-tree': [payload: { side: 'aiv0' | 'aiv1'; l1Key: string }];
}>();

const mode = computed(() => props.mode ?? 'summary');

const sideId = ref<'aiv0' | 'aiv1'>('aiv0');

watch(
  () => props.model.sides.map((s) => s.side).join(','),
  () => {
    const first = props.model.sides[0]?.side;
    if (first && !props.model.sides.some((s) => s.side === sideId.value)) {
      sideId.value = first;
    }
  },
  { immediate: true },
);

watch(
  () => props.initialSide,
  (side) => {
    if (side && props.model.sides.some((s) => s.side === side)) sideId.value = side;
  },
  { immediate: true },
);

const activeSide = computed<VfTopDownSide | undefined>(() => {
  return (
    props.model.sides.find((s) => s.side === sideId.value) ?? props.model.sides[0]
  );
});

const showSideToggle = computed(() => props.model.sides.length > 1);
const singleSideLabel = computed(() =>
  props.model.sides.length === 1 ? props.model.sides[0].label : '',
);

const COLOR: Record<string, string> = {
  retired: 'var(--pr-color-td-retired)',
  frontend_bound: 'var(--pr-color-td-frontend)',
  backend_vec_bound: 'var(--pr-color-td-backend-vec)',
  backend_asu_bound: 'var(--pr-color-td-backend-asu)',
};
const L1_SET = new Set(Object.keys(COLOR));

/** Shared L1 emphasis id: bar segment ↔ legend item (PR-VFTD-007). */
const l1HoverId = ref<string | null>(null);

function setL1Hover(id: string | null) {
  l1HoverId.value = id;
}

/** Synthetic 100% root — busy-cycle partition frame for the selected Vector side. */
const TOTAL_ID = '__vftd_total__';
const totalNode = computed<VfTopDownNode>(() => ({
  id: TOTAL_ID,
  label: t('vfTopDownTotal', props.locale),
  parentId: null,
  level: 0,
  ratio: 1,
}));
/** Expanded node ids in the overlay tree. */
const expanded = ref<Set<string>>(new Set());

/** Selected waterfall row id (keyboard + click; PR-VFTD-008). */
const selectedId = ref<string | null>(null);
const treeEl = ref<HTMLElement | null>(null);

function sortByRatioDesc(a: VfTopDownNode, b: VfTopDownNode): number {
  return b.ratio - a.ratio || a.id.localeCompare(b.id);
}

/** Producer child map + synthetic `total` as sole display root (L1 as its kids). */
function buildDisplayChildren(
  side: VfTopDownSide,
): Map<string | null, VfTopDownNode[]> {
  const map = new Map<string | null, VfTopDownNode[]>();
  for (const n of side.nodes) {
    if (n.parentId == null || n.level === 1) continue; // re-parent under total
    const list = map.get(n.parentId) ?? [];
    list.push(n);
    map.set(n.parentId, list);
  }
  // One L1 row per label (last-wins), matching bar / dominant / side.l1.
  // Re-parent the overwritten root's children onto the survivor so their
  // subtrees stay reachable from `total`.
  const l1ByLabel = new Map<string, VfTopDownNode>();
  const extras: VfTopDownNode[] = [];
  const seen = new Set<string>();
  for (const n of side.nodes) {
    if (!(n.parentId == null || n.level === 1) || seen.has(n.id)) continue;
    seen.add(n.id);
    const key = n.label.toLowerCase();
    if (L1_SET.has(key)) {
      const prev = l1ByLabel.get(key);
      if (prev && prev.id !== n.id) {
        const orphans = map.get(prev.id);
        if (orphans?.length) {
          const dest = map.get(n.id) ?? [];
          for (const child of orphans) dest.push({ ...child, parentId: n.id });
          map.set(n.id, dest);
          map.delete(prev.id);
        }
      }
      l1ByLabel.set(key, { ...n, parentId: TOTAL_ID });
    } else {
      extras.push({ ...n, parentId: TOTAL_ID });
    }
  }
  const l1 = [...l1ByLabel.values(), ...extras];
  l1.sort(sortByRatioDesc);
  map.set(TOTAL_ID, l1);
  map.set(null, [totalNode.value]);
  for (const [, list] of map) {
    if (list === l1 || list[0]?.id === TOTAL_ID) continue;
    list.sort(sortByRatioDesc);
  }
  return map;
}

function hottestChild(
  kids: VfTopDownNode[],
): VfTopDownNode | undefined {
  if (kids.length === 0) return undefined;
  return [...kids].sort(sortByRatioDesc)[0];
}

function resetExpanded(side: VfTopDownSide | undefined) {
  const next = new Set<string>();
  if (!side) {
    expanded.value = next;
    return;
  }
  const kidsOf = buildDisplayChildren(side);
  next.add(TOTAL_ID);
  // All L1 under total (so every L1's children are visible).
  for (const n of kidsOf.get(TOTAL_ID) ?? []) {
    if ((kidsOf.get(n.id)?.length ?? 0) > 0) next.add(n.id);
  }
  // Hottest path: expand each ancestor down to the leaf (deeper than L1).
  let cur: VfTopDownNode | undefined = totalNode.value;
  while (cur) {
    const kids = kidsOf.get(cur.id) ?? [];
    if (kids.length === 0) break;
    next.add(cur.id);
    cur = hottestChild(kids);
  }
  expanded.value = next;
}

watch(
  () => activeSide.value?.side,
  () => {
    l1HoverId.value = null;
    resetExpanded(activeSide.value);
    selectedId.value = null;
  },
  { immediate: true },
);

const childrenOf = computed(() => {
  const side = activeSide.value;
  if (!side) return new Map<string | null, VfTopDownNode[]>();
  return buildDisplayChildren(side);
});

type TreeRow = { node: VfTopDownNode; depth: number; hasChildren: boolean };

const visibleTreeRows = computed<TreeRow[]>(() => {
  const side = activeSide.value;
  if (!side) return [];
  const map = childrenOf.value;
  const roots = map.get(null) ?? [];
  const rows: TreeRow[] = [];
  const walk = (node: VfTopDownNode, depth: number) => {
    const kids = map.get(node.id) ?? [];
    rows.push({ node, depth, hasChildren: kids.length > 0 });
    if (!expanded.value.has(node.id)) return;
    for (const c of kids) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return rows;
});

function toggleNode(id: string) {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}

function expandNode(id: string) {
  if (expanded.value.has(id)) return;
  const next = new Set(expanded.value);
  next.add(id);
  expanded.value = next;
}

function collapseNode(id: string) {
  if (!expanded.value.has(id)) return;
  const next = new Set(expanded.value);
  next.delete(id);
  expanded.value = next;
}

watch(
  visibleTreeRows,
  (rows) => {
    if (mode.value !== 'tree') return;
    if (rows.length === 0) {
      selectedId.value = null;
      return;
    }
    if (!selectedId.value || !rows.some((r) => r.node.id === selectedId.value)) {
      selectedId.value = rows[0].node.id;
    }
  },
  { immediate: true },
);

async function selectNode(id: string, focusTree = true) {
  selectedId.value = id;
  if (focusTree) treeEl.value?.focus({ preventScroll: true });
  await nextTick();
  treeEl.value
    ?.querySelector<HTMLElement>('.pr-vftd__tree-row--selected')
    ?.scrollIntoView({ block: 'nearest' });
}

function onRowClick(id: string) {
  void selectNode(id);
}

function onChevronClick(id: string, e: MouseEvent) {
  e.stopPropagation();
  toggleNode(id);
  void selectNode(id);
}

function onBarSegClick(l1Key: string) {
  emit('open-tree', { side: sideId.value, l1Key });
}

function findL1NodeId(side: VfTopDownSide, l1Key: string): string | null {
  const key = l1Key.toLowerCase();
  // Last-wins — same rule as buildDisplayChildren / bar l1ByKey.
  let hit: VfTopDownNode | undefined;
  for (const n of side.nodes) {
    if ((n.parentId == null || n.level === 1) && n.label.toLowerCase() === key) {
      hit = n;
    }
  }
  return hit?.id ?? null;
}

watch(
  () => [mode.value, props.focusL1Key, props.initialSide, activeSide.value?.side] as const,
  async (curr, prev) => {
    if (mode.value !== 'tree' || !props.focusL1Key) return;
    await nextTick();
    const side = activeSide.value;
    if (!side) return;
    const id = findL1NodeId(side, props.focusL1Key);
    if (!id) return;
    // Focus the tree only on entry / new focus key — not when the side toggle
    // re-applies the same focusL1Key (that would steal the toggle's focus).
    const takeFocus = !prev || prev[0] !== curr[0] || prev[1] !== curr[1];
    void selectNode(id, takeFocus);
  },
  { immediate: true },
);

function onTreeKeydown(e: KeyboardEvent) {
  if (mode.value !== 'tree') return;
  // Let Alt+← (browser Back) and Cmd/Ctrl+Arrow keep working — this overlay
  // is an aside surface, not a modal that should trap platform chords.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const rows = visibleTreeRows.value;
  if (rows.length === 0) return;
  const idx = Math.max(
    0,
    rows.findIndex((r) => r.node.id === selectedId.value),
  );
  const cur = rows[idx];
  if (!cur) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    const next = rows[Math.min(rows.length - 1, idx + 1)];
    if (next) void selectNode(next.node.id);
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    const prev = rows[Math.max(0, idx - 1)];
    if (prev) void selectNode(prev.node.id);
    return;
  }
  if (e.key === 'Home') {
    e.preventDefault();
    void selectNode(rows[0].node.id);
    return;
  }
  if (e.key === 'End') {
    e.preventDefault();
    void selectNode(rows[rows.length - 1].node.id);
    return;
  }
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    if (cur.hasChildren) {
      if (!expanded.value.has(cur.node.id)) {
        expandNode(cur.node.id);
        return;
      }
      const child = rows[idx + 1];
      if (child && child.depth === cur.depth + 1) {
        void selectNode(child.node.id);
        return;
      }
    }
    // Leaf (or no visible child): advance to the next visible row.
    const next = rows[idx + 1];
    if (next) void selectNode(next.node.id);
    return;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    if (cur.hasChildren && expanded.value.has(cur.node.id)) {
      collapseNode(cur.node.id);
      return;
    }
    if (cur.depth > 0 && cur.node.parentId != null) {
      const parent = rows.find((r) => r.node.id === cur.node.parentId);
      if (parent) void selectNode(parent.node.id);
    }
    // Depth 0 is only the synthetic total — no previous top-level sibling.
  }
}

function segWidth(ratio: number): string {
  const pct = Math.min(100, Math.max(0, ratio * 100));
  return `${Number(pct.toFixed(4))}%`;
}

/**
 * White → warm red heat for % (dotTrace-style intensity).
 * Selected rows use white on `#264f78`. Unselected ramp ends at green≥0x8a
 * so even a 100% row stays ≥ AA 4.5:1 on `#262626`.
 */
function pctHeatColor(ratio: number, selected: boolean): string {
  if (selected) return '#ffffff';
  const t = Math.min(1, Math.max(0, ratio));
  // Default text #e6e6e6 → capped hot #e88a23 (g floor 0x8a for contrast).
  const r = Math.round(0xe6 + (0xe8 - 0xe6) * t);
  const g = Math.round(0xe6 + (0x8a - 0xe6) * t);
  const b = Math.round(0xe6 + (0x23 - 0xe6) * t);
  return `rgb(${r}, ${g}, ${b})`;
}
</script>

<template>
  <div
    class="pr-vftd"
    :data-testid="mode === 'tree' ? 'vf-topdown-tree' : 'vf-topdown-panel'"
    :data-mode="mode"
  >
    <div
      v-if="showSideToggle"
      class="pr-vftd__toggle"
      data-testid="vf-topdown-side-toggle"
      role="group"
      :aria-label="t('vfTopDownSide', locale)"
    >
      <button
        v-for="s in model.sides"
        :key="s.side"
        type="button"
        class="pr-vftd__toggle-btn"
        :class="{ 'pr-vftd__toggle-btn--active': activeSide?.side === s.side }"
        :aria-pressed="activeSide?.side === s.side"
        :data-testid="`vf-topdown-side-${s.side}`"
        @click="sideId = s.side"
      >
        {{ s.label }}
      </button>
    </div>
    <span
      v-else-if="singleSideLabel"
      class="pr-vftd__side-label"
      data-testid="vf-topdown-side-label"
    >{{ singleSideLabel }}</span>

    <template v-if="mode === 'summary' && activeSide">
      <div
        class="pr-vftd__bar-track"
        data-testid="vf-topdown-track"
      >
        <span
          v-for="seg in activeSide.l1.filter((s) => s.ratio > 0)"
          :key="seg.id"
          class="pr-vftd__bar-seg"
          :class="{
            'pr-vftd__bar-seg--lit': l1HoverId === seg.id,
            'pr-vftd__bar-seg--dim': l1HoverId != null && l1HoverId !== seg.id,
          }"
          :style="{ width: segWidth(seg.ratio), background: COLOR[seg.colorKey] }"
          :data-testid="`vf-topdown-l1-${seg.id}`"
          :title="`${seg.label} ${formatAsidePct(seg.ratio * 100)}`"
          role="button"
          tabindex="0"
          @pointerenter="setL1Hover(seg.id)"
          @pointerleave="setL1Hover(null)"
          @click="onBarSegClick(seg.id)"
          @keydown.enter.prevent="onBarSegClick(seg.id)"
          @keydown.space.prevent="onBarSegClick(seg.id)"
        />
      </div>
      <div
        class="pr-vftd__legend"
        data-testid="vf-topdown-legend"
      >
        <span
          v-for="seg in activeSide.l1"
          :key="seg.id"
          class="pr-vftd__legend-item"
          :class="{
            'pr-vftd__legend-item--lit': l1HoverId === seg.id,
            'pr-vftd__legend-item--dim': l1HoverId != null && l1HoverId !== seg.id,
          }"
          :data-testid="`vf-topdown-legend-${seg.id}`"
          @pointerenter="setL1Hover(seg.id)"
          @pointerleave="setL1Hover(null)"
        >
          <span
            class="pr-vftd__swatch"
            :style="{ background: COLOR[seg.colorKey] }"
            aria-hidden="true"
          />
          {{ seg.label }} {{ formatAsidePct(seg.ratio * 100) }}
        </span>
      </div>
      <p
        v-if="activeSide.dominantBound && activeSide.l1.some((s) => s.ratio > 0)"
        class="pr-vftd__dominant"
        data-testid="vf-topdown-dominant"
      >
        <span class="pr-vftd__dominant-label">{{ t('vfTopDownDominant', locale) }}</span>
        {{ activeSide.dominantBound.label }}
        {{ formatAsidePct(activeSide.dominantBound.ratio * 100) }}
        <template v-if="activeSide.dominantResource">
          · {{ activeSide.dominantResource.label }}
          {{ formatAsidePct(activeSide.dominantResource.ratio * 100) }}
        </template>
      </p>
    </template>

    <ul
      v-else-if="mode === 'tree' && activeSide"
      ref="treeEl"
      class="pr-vftd__tree"
      data-testid="vf-topdown-waterfall"
      role="tree"
      tabindex="0"
      :aria-label="t('vfTopDownTree', locale)"
      :aria-activedescendant="selectedId ? `vf-topdown-opt-${selectedId}` : undefined"
      @keydown="onTreeKeydown"
    >
      <li
        v-for="row in visibleTreeRows"
        :id="`vf-topdown-opt-${row.node.id}`"
        :key="row.node.id"
        class="pr-vftd__tree-row"
        :class="{ 'pr-vftd__tree-row--selected': selectedId === row.node.id }"
        :style="{ paddingLeft: `${18 + row.depth * 14}px` }"
        role="treeitem"
        :aria-selected="selectedId === row.node.id"
        :aria-expanded="row.hasChildren ? expanded.has(row.node.id) : undefined"
        :aria-level="row.depth + 1"
        :data-testid="`vf-topdown-node-${row.node.id}`"
        :data-level="row.node.level"
        @click="onRowClick(row.node.id)"
      >
        <button
          v-if="row.hasChildren"
          type="button"
          class="pr-vftd__tree-chevron"
          tabindex="-1"
          aria-hidden="true"
          :data-testid="`vf-topdown-toggle-${row.node.id}`"
          @click="onChevronClick(row.node.id, $event)"
        >
          <span
            class="pr-vftd__tree-chevron-icon"
            :class="{ 'pr-vftd__tree-chevron-icon--open': expanded.has(row.node.id) }"
            aria-hidden="true"
          >▸</span>
        </button>
        <span
          v-else
          class="pr-vftd__tree-spacer"
          aria-hidden="true"
        />
        <!-- dotTrace-style Call Tree row: % before name (no right-hand column). -->
        <span
          class="pr-vftd__tree-pct"
          :style="{ color: pctHeatColor(row.node.ratio, selectedId === row.node.id) }"
        >{{ formatAsidePct(row.node.ratio * 100) }}</span>
        <span class="pr-vftd__tree-label">{{ row.node.label }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.pr-vftd {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.pr-vftd[data-mode='tree'] {
  flex: 1 1 auto;
  height: 100%;
}

/* Same segmented well as PIPE / Compute load analysis (`.pr-pipe-toggle`). */
.pr-vftd__toggle {
  display: inline-flex;
  align-self: flex-start;
  background: #111111;
  border-radius: 4px;
  padding: 2px;
}

.pr-vftd__toggle-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: #b3b3b3;
  font-size: 12px;
  padding: 5px 14px;
  border-radius: 4px;
  cursor: pointer;
}

.pr-vftd__toggle-btn--active {
  background: #343434;
  color: #ffffff;
}

.pr-vftd__side-label {
  font-size: 12px;
  color: #b3b3b3;
}

.pr-vftd__bar-track {
  display: flex;
  height: 10px;
  border-radius: 4px;
  overflow: hidden;
  background: #202020;
}

.pr-vftd__bar-seg {
  display: block;
  height: 100%;
  min-width: 0;
  cursor: pointer;
  transition: opacity 80ms ease, filter 80ms ease;
}

/* Track bg #202020 as a 1px edge so adjacent L1 colours clear WCAG 1.4.11. */
.pr-vftd__bar-seg + .pr-vftd__bar-seg {
  box-shadow: inset 1px 0 0 #202020;
}

.pr-vftd__bar-seg--dim {
  opacity: 0.35;
}

.pr-vftd__bar-seg--lit {
  filter: brightness(1.25);
  opacity: 1;
}

.pr-vftd__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 11px;
  color: #b3b3b3;
}

.pr-vftd__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: default;
  border-radius: 2px;
  padding: 1px 2px;
  margin: -1px -2px;
  transition: color 80ms ease, background 80ms ease;
}

.pr-vftd__legend-item--lit {
  color: #ffffff;
  background: #303030;
}

.pr-vftd__legend-item--dim {
  /* Color dim keeps ≥ AA 4.5:1; opacity 0.35 on #b3b3b3 was only 2.09:1. */
  color: #909090;
}

.pr-vftd__swatch {
  width: 8px;
  height: 8px;
  border-radius: 1px;
  flex-shrink: 0;
}

.pr-vftd__dominant {
  margin: 0;
  font-size: 12px;
  color: #c4c4c4;
  line-height: 1.4;
}

.pr-vftd__dominant-label {
  color: #b3b3b3;
  margin-right: 6px;
}

.pr-vftd__tree {
  list-style: none;
  margin: 0;
  /* Bleed selection into panel pad so the highlight is edge-to-edge (dotTrace line). */
  margin-inline: -10px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
  outline: none;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.pr-vftd__tree:focus-visible {
  box-shadow: inset 0 0 0 1px #e6e6e6;
}

.pr-vftd__tree-row {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 22px;
  padding-right: 10px;
  font-size: 12px;
  color: #e6e6e6;
  cursor: default;
  box-sizing: border-box;
}

.pr-vftd__tree-row--selected {
  background: #264f78;
  /* 2px accent clears WCAG 1.4.11 3:1 against #262626 (fill alone is ~1.78:1). */
  box-shadow: inset 2px 0 0 #79c0ff;
}

.pr-vftd__tree-chevron,
.pr-vftd__tree-spacer {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pr-vftd__tree-chevron {
  appearance: none;
  border: 0;
  background: transparent;
  /* #e6e6e6 clears 3:1 on both #262626 and the #264f78 selection fill. */
  color: #e6e6e6;
  padding: 0;
  cursor: pointer;
}

.pr-vftd__tree-chevron:hover {
  color: #ffffff;
}

.pr-vftd__tree-chevron-icon {
  display: inline-block;
  font-size: 14px;
  line-height: 1;
  transition: transform 0.15s ease;
}

.pr-vftd__tree-chevron-icon--open {
  transform: rotate(90deg);
}

.pr-vftd__tree-pct {
  flex: 0 0 4.5em;
  font-variant-numeric: tabular-nums;
  color: #e6e6e6;
  font-size: 11px;
  font-family: ui-monospace, 'SF Mono', 'Cascadia Code', 'Fira Code', monospace;
  /* Left-align so % sits tight after the chevron; fixed width still lines up names. */
  text-align: left;
}

.pr-vftd__tree-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, 'SF Mono', 'Cascadia Code', 'Fira Code', monospace;
  font-size: 11px;
}
</style>
