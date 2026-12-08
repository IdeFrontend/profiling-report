<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import FilterIcon from '../FilterIcon.vue';
import CloseButton from '../CloseButton.vue';
import ToolbarSearch from './ToolbarSearch.vue';
import { t } from '../../i18n';
import {
  cardCoreKey,
  cardCoreShown,
  coreCheckState,
  wholeCardKey,
  type CardCoreGroup,
  type CardFilterEntry,
} from '../../domain/cardCoreFilter';

/**
 * Fallthrough attrs (ReportToolbar passes `data-toolbar-clip`) bind to the
 * trigger button, not the wrapper.
 */
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** Rows in timeline-gutter order. */
    entries?: CardFilterEntry[];
    /** Hidden `processId\\0coreId` pairs. An empty core id hides the whole card. */
    hiddenCardCores?: readonly string[];
    locale?: string;
  }>(),
  {
    entries: () => [],
    hiddenCardCores: () => [],
    locale: undefined,
  },
);

const emit = defineEmits<{
  'update:hiddenCardCores': [hidden: string[]];
}>();

const open = ref(false);
const wrapRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const panelStyle = ref<Record<string, string>>({
  position: 'fixed',
  top: '-9999px',
  left: '-9999px',
  zIndex: '1000',
});
const PANEL_GAP_PX = 6;
const PANEL_MARGIN_PX = 8;
/** Width captured on open. Search must not resize the panel. */
const openedWidth = ref<number | null>(null);

const hidden = computed(() => new Set(props.hiddenCardCores));
const query = ref('');
const queryText = computed(() => query.value.trim().toLowerCase());

function matchesQuery(label: string): boolean {
  return label.toLowerCase().includes(queryText.value);
}

/** Rows the search leaves listed. An empty query is the full list. */
const visibleEntries = computed((): CardFilterEntry[] => {
  if (!queryText.value) return props.entries;
  const out: CardFilterEntry[] = [];
  for (const entry of props.entries) {
    if (entry.kind === 'card') {
      if (matchesQuery(entry.card.name)) out.push(entry);
      continue;
    }
    const coreMatches = matchesQuery(
      t('cardFilterCore', props.locale).replace('{id}', entry.coreId),
    );
    const cards = coreMatches
      ? entry.cards
      : entry.cards.filter((card) => matchesQuery(card.name));
    if (cards.length > 0) out.push({ kind: 'core', coreId: entry.coreId, cards });
  }
  return out;
});

/** Search rebuilds a core with only the matching cards. The checkbox still counts every card. */
const coresById = computed(() => new Map(
  props.entries.flatMap((entry) => (entry.kind === 'core' ? [[entry.coreId, entry] as const] : [])),
));

function positionPanel() {
  const trigger = triggerRef.value;
  const panel = panelRef.value;
  if (!trigger || !panel) return;
  const rect = trigger.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  if (openedWidth.value == null && box.width > 0) openedWidth.value = box.width;
  const capW = Math.max(0, window.innerWidth - 2 * PANEL_MARGIN_PX);
  const width = Math.min(openedWidth.value ?? box.width, capW);
  const height = box.height;
  let left = rect.right - width;
  const maxLeft = Math.max(PANEL_MARGIN_PX, window.innerWidth - width - PANEL_MARGIN_PX);
  left = Math.min(Math.max(left, PANEL_MARGIN_PX), maxLeft);
  const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - PANEL_GAP_PX - PANEL_MARGIN_PX);
  const spaceAbove = Math.max(0, rect.top - PANEL_GAP_PX - PANEL_MARGIN_PX);
  const placeAbove = height > spaceBelow && spaceAbove > spaceBelow;
  const cap = Math.min(window.innerHeight - 2 * PANEL_MARGIN_PX, placeAbove ? spaceAbove : spaceBelow);
  const used = Math.min(height, Math.max(0, cap));
  const top = placeAbove
    ? Math.max(PANEL_MARGIN_PX, rect.top - PANEL_GAP_PX - used)
    : rect.bottom + PANEL_GAP_PX;
  panelStyle.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    right: 'auto',
    zIndex: '1000',
    maxHeight: `${Math.max(0, cap)}px`,
    ...(width > 0 ? { width: `${width}px`, minWidth: `${width}px` } : {}),
  };
}

function toggle() {
  if (!open.value) {
    openedWidth.value = null;
    panelStyle.value = { position: 'fixed', top: '-9999px', left: '-9999px', zIndex: '1000' };
  }
  open.value = !open.value;
}

async function close(opts?: { restoreFocus?: boolean }) {
  open.value = false;
  if (opts?.restoreFocus) {
    await nextTick();
    triggerRef.value?.focus();
  }
}

function onOutsidePointerDown(e: PointerEvent) {
  if (!(e.target instanceof Node)) return;
  if (wrapRef.value?.contains(e.target)) return;
  if (panelRef.value?.contains(e.target)) return;
  void close();
}

function onEscape(e: KeyboardEvent) {
  // An Escape that only cancels an IME composition must not close the panel.
  if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  void close({ restoreFocus: true });
}

function focusableInPanel(): HTMLElement[] {
  const panel = panelRef.value;
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>('button, input, a[href]')].filter(
    (el) => !el.hasAttribute('disabled'),
  );
}

function onPanelTab(e: KeyboardEvent) {
  if (e.key !== 'Tab') return;
  const panel = panelRef.value;
  const items = focusableInPanel();
  if (!panel || items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  const inBody = active != null && panel.contains(active) && active !== panel;
  if (!inBody) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }
  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

watch(
  () => props.entries,
  async () => {
    if (!open.value) return;
    await nextTick();
    positionPanel();
  },
);

watch(queryText, async () => {
  if (!open.value) return;
  await nextTick();
  positionPanel();
});

watch(open, async (isOpen) => {
  if (isOpen) {
    await nextTick();
    positionPanel();
    const firstCheck = panelRef.value?.querySelector<HTMLElement>('input[type="checkbox"]');
    (firstCheck ?? panelRef.value)?.focus();
    document.addEventListener('pointerdown', onOutsidePointerDown);
    document.addEventListener('keydown', onEscape);
    window.addEventListener('resize', positionPanel);
  } else {
    query.value = '';
    document.removeEventListener('pointerdown', onOutsidePointerDown);
    document.removeEventListener('keydown', onEscape);
    window.removeEventListener('resize', positionPanel);
  }
});

onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutsidePointerDown);
  document.removeEventListener('keydown', onEscape);
  window.removeEventListener('resize', positionPanel);
});

function publish(next: Set<string>) {
  emit('update:hiddenCardCores', [...next].sort());
}

function revealCard(next: Set<string>, processId: string, coreId: string) {
  const hadWhole = next.delete(wholeCardKey(processId));
  next.delete(cardCoreKey(processId, coreId));
  if (!hadWhole) return;
  for (const entry of props.entries) {
    if (entry.kind !== 'core' || entry.coreId === coreId) continue;
    if (entry.cards.some((card) => card.id === processId)) {
      next.add(cardCoreKey(processId, entry.coreId));
    }
  }
}

function onCoreChange(group: CardCoreGroup, checked: boolean) {
  const next = new Set(hidden.value);
  for (const card of group.cards) {
    if (checked) revealCard(next, card.id, group.coreId);
    else next.add(cardCoreKey(card.id, group.coreId));
  }
  publish(next);
}

function onCardChange(processId: string, coreId: string, checked: boolean) {
  const next = new Set(hidden.value);
  if (checked) revealCard(next, processId, coreId);
  else next.add(cardCoreKey(processId, coreId));
  publish(next);
}

function cardChecked(processId: string, coreId: string): boolean {
  return cardCoreShown(hidden.value, processId, coreId);
}

function entryKeys(entry: CardFilterEntry): string[] {
  if (entry.kind === 'card') return [cardCoreKey(entry.card.id, '')];
  return entry.cards.map((card) => cardCoreKey(card.id, entry.coreId));
}

const allKeys = computed(() => visibleEntries.value.flatMap(entryKeys));

const allState = computed((): 'all' | 'some' | 'none' => {
  let shown = 0;
  let total = 0;
  for (const entry of visibleEntries.value) {
    const rows = entry.kind === 'card'
      ? [{ id: entry.card.id, coreId: '' }]
      : entry.cards.map((card) => ({ id: card.id, coreId: entry.coreId }));
    for (const row of rows) {
      total += 1;
      if (cardCoreShown(hidden.value, row.id, row.coreId)) shown += 1;
    }
  }
  if (shown === 0) return 'none';
  if (shown === total) return 'all';
  return 'some';
});

function onAllChange(checked: boolean) {
  const next = new Set(hidden.value);
  if (queryText.value) {
    for (const entry of visibleEntries.value) {
      if (entry.kind === 'card') {
        const key = cardCoreKey(entry.card.id, '');
        if (checked) next.delete(key);
        else next.add(key);
        continue;
      }
      for (const card of entry.cards) {
        if (checked) revealCard(next, card.id, entry.coreId);
        else next.add(cardCoreKey(card.id, entry.coreId));
      }
    }
    publish(next);
    return;
  }
  for (const key of allKeys.value) {
    if (checked) next.delete(key);
    else next.add(key);
  }
  for (const entry of props.entries) {
    const cards = entry.kind === 'card' ? [entry.card] : entry.cards;
    for (const card of cards) {
      if (checked) next.delete(wholeCardKey(card.id));
      else next.add(wholeCardKey(card.id));
    }
  }
  publish(next);
}
</script>

<template>
  <div
    ref="wrapRef"
    class="pr-filter-wrap"
  >
    <button
      ref="triggerRef"
      v-bind="$attrs"
      type="button"
      class="pr-toolbar__icon-btn pr-icon-tip"
      data-testid="toggle-filter"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-controls="open ? 'card-filter-dialog' : undefined"
      :class="{ 'pr-toolbar__icon-btn--on': open || hiddenCardCores.length > 0 }"
      :aria-label="t('filter', locale)"
      @click="toggle"
    >
      <FilterIcon class="pr-filter__icon" />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        id="card-filter-dialog"
        ref="panelRef"
        class="pr-filter"
        :style="panelStyle"
        data-testid="card-filter"
        role="dialog"
        tabindex="-1"
        :aria-label="t('filter', locale)"
        @keydown="onPanelTab"
      >
        <div class="pr-filter__head">
          <span class="pr-filter__title">{{ t('filter', locale) }}</span>
          <CloseButton
            class="pr-filter__close"
            data-testid="card-filter-close"
            :label="t('closePanel', locale)"
            @click="close({ restoreFocus: true })"
          />
        </div>

        <ToolbarSearch
          class="pr-filter__search"
          fluid
          :model-value="query"
          :locale="locale"
          input-test-id="card-filter-search"
          clear-test-id="card-filter-search-clear"
          icon-test-id="card-filter-search-icon"
          @update:model-value="query = $event"
        />
        <div
          class="pr-filter__list"
          data-testid="card-filter-list"
        >
          <p
            v-if="visibleEntries.length === 0"
            class="pr-filter__empty"
            data-testid="card-filter-empty"
            role="status"
          >
            {{ entries.length === 0 ? t('filterNoCards', locale) : t('filterNoMatches', locale) }}
          </p>
          <template v-if="queryText ? visibleEntries.length > 0 : visibleEntries.length > 1">
            <label
              class="pr-filter__item pr-filter__item--core"
            >
              <span class="pr-filter__check">
                <input
                  type="checkbox"
                  class="pr-filter__check-input"
                  data-testid="card-filter-all"
                  :checked="allState === 'all'"
                  :indeterminate="allState === 'some'"
                  :aria-checked="allState === 'all' ? 'true' : allState === 'some' ? 'mixed' : 'false'"
                  @change="onAllChange(($event.target as HTMLInputElement).checked)"
                >
                <span
                  class="pr-filter__check-dot"
                  aria-hidden="true"
                />
              </span>
              <span class="pr-filter__name">{{ queryText ? t('filterAllMatching', locale) : t('filterAll', locale) }}</span>
            </label>
            <div
              class="pr-filter__rule"
              role="separator"
              data-testid="card-filter-all-rule"
            />
          </template>
          <template
            v-for="entry in visibleEntries"
            :key="entry.kind === 'core' ? `core:${entry.coreId}` : entry.card.id"
          >
            <template v-if="entry.kind === 'core'">
              <label class="pr-filter__item pr-filter__item--core">
                <span class="pr-filter__check">
                  <input
                    type="checkbox"
                    class="pr-filter__check-input"
                    data-testid="card-filter-core"
                    :data-core-id="entry.coreId"
                    :checked="coreCheckState(coresById.get(entry.coreId)!, hidden) === 'all'"
                    :indeterminate="coreCheckState(coresById.get(entry.coreId)!, hidden) === 'some'"
                    :aria-checked="coreCheckState(coresById.get(entry.coreId)!, hidden) === 'all' ? 'true' : coreCheckState(coresById.get(entry.coreId)!, hidden) === 'some' ? 'mixed' : 'false'"
                    @change="onCoreChange(coresById.get(entry.coreId)!, ($event.target as HTMLInputElement).checked)"
                  >
                  <span
                    class="pr-filter__check-dot"
                    aria-hidden="true"
                  />
                </span>
                <span class="pr-filter__name">{{ t('cardFilterCore', locale).replace('{id}', entry.coreId) }}</span>
              </label>
              <label
                v-for="card in entry.cards"
                :key="`${entry.coreId}:${card.id}`"
                class="pr-filter__item pr-filter__item--card"
              >
                <span class="pr-filter__check">
                  <input
                    type="checkbox"
                    class="pr-filter__check-input"
                    data-testid="card-filter-card"
                    :data-core-id="entry.coreId"
                    :data-card-id="card.id"
                    :checked="cardChecked(card.id, entry.coreId)"
                    @change="onCardChange(card.id, entry.coreId, ($event.target as HTMLInputElement).checked)"
                  >
                  <span
                    class="pr-filter__check-dot"
                    aria-hidden="true"
                  />
                </span>
                <span
                  class="pr-filter__name"
                  :title="card.name"
                >{{ card.name }}</span>
              </label>
            </template>
            <label
              v-else
              class="pr-filter__item"
            >
              <span class="pr-filter__check">
                <input
                  type="checkbox"
                  class="pr-filter__check-input"
                  data-testid="card-filter-ungrouped"
                  :data-card-id="entry.card.id"
                  :checked="cardChecked(entry.card.id, '')"
                  @change="onCardChange(entry.card.id, '', ($event.target as HTMLInputElement).checked)"
                >
                <span
                  class="pr-filter__check-dot"
                  aria-hidden="true"
                />
              </span>
              <span
                class="pr-filter__name"
                :title="entry.card.name"
              >{{ entry.card.name }}</span>
            </label>
          </template>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-filter-wrap {
  position: relative;
  display: inline-flex;
}

.pr-filter-wrap--pin {
  position: absolute;
  right: 0;
  z-index: 1;
  background: var(--pr-bg-deep, #1f1f1f);
}

.pr-filter__icon {
  width: 16px;
  height: 16px;
  display: block;
}

.pr-filter {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: max-content;
  /* The 240px floor yields when the viewport is narrower than the panel plus its margins. */
  min-width: min(240px, calc(100vw - 16px));
  max-width: 480px;
  max-height: calc(100vh - 16px);
  /* clip, not hidden: hidden is still a scrollport, so focusing a row scrolls
     the panel itself and the list slides out of view. */
  overflow: clip;
  padding: 16px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid #5e5e5e;
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
}

.pr-filter__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

.pr-filter__title {
  font-size: 13px;
  font-weight: 600;
  color: #ffffff;
  line-height: 1.2;
}

.pr-filter__close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: #b3b3b3;
  line-height: 0;
  cursor: pointer;
}

.pr-filter__close:hover {
  color: #ffffff;
}

.pr-filter__search {
  width: 100%;
  margin: 0 0 8px;
}

.pr-filter__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 260px;
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  scrollbar-width: auto;
  scrollbar-color: auto;
}

.pr-filter__list::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.pr-filter__list::-webkit-scrollbar-track {
  background: transparent;
}

.pr-filter__list::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 4px;
  background: #5a5a5a;
  background-clip: content-box;
}

.pr-filter__list::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

.pr-filter__empty {
  margin: 0;
  padding: 8px 4px;
  color: #808080;
  font-size: 12px;
  line-height: 1.4;
}

.pr-filter__rule {
  height: 1px;
  margin: 6px 0;
  background: #5e5e5e;
  flex: 0 0 auto;
}

.pr-filter__item {
  display: flex;
  align-items: center;
  gap: 2px;
  margin: 0;
  padding: 0;
  border-radius: 4px;
  color: #d0d0d0;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
}

.pr-filter__item:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.pr-filter__item--card {
  padding-left: 16px;
}

.pr-filter__check {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 28px;
  align-self: center;
  padding: 0;
}

.pr-filter__check-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

.pr-filter__check-input:focus-visible ~ .pr-filter__check-dot {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-filter__check-dot {
  position: relative;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 1px solid #8a8a8a;
  border-radius: 3px;
  background: transparent;
}

.pr-filter__check-input:checked ~ .pr-filter__check-dot,
.pr-filter__check-input:indeterminate ~ .pr-filter__check-dot {
  border-color: var(--pr-accent, #2d70e3);
  background: var(--pr-accent, #2d70e3);
}

.pr-filter__check-input:checked ~ .pr-filter__check-dot::after {
  content: '';
  position: absolute;
  left: 5px;
  top: 1.5px;
  width: 4px;
  height: 8px;
  border: solid #ffffff;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.pr-filter__check-input:indeterminate ~ .pr-filter__check-dot::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 6px;
  width: 8px;
  height: 2px;
  background: #ffffff;
}

.pr-filter__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  padding: 6px 10px 6px 0;
}
</style>
