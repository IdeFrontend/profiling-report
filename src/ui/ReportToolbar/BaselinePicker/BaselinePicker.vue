<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import PrIcon from '../../PrIcon.vue';
import CloseButton from '../../CloseButton.vue';
import { t } from '../../../i18n';
import { newBaselineId } from '../../../domain/baselineId';
import { baselineDisplayTitle } from '../../../domain/baselineTitle';
import type { Baseline, BaselinePick } from '../../../domain/types';
import { resolvePrRootPortal } from '../../chromeTheme';

/**
 * Fallthrough attrs (ReportToolbar passes `data-toolbar-clip`) bind to the
 * trigger button, not the wrapper — the clip-inert scan and the right-aligned
 * tooltip rule both target the button.
 */
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /**
     * Host-owned checked reports (对比基线): the checkbox state IS this list.
     * Every toggle / 添加报告文件 pick emits the new list via `update:baselines`;
     * the host owns persistence.
     */
    baselines: Baseline[];
    /**
     * Host file dialog (添加报告文件 / Add report file). Absent = the trigger is
     * not rendered: the library never reads the filesystem itself (same
     * contract as `resolveSourceFile`).
     */
    pickBaselineFile?: () => Promise<BaselinePick | null>;
    /**
     * The host's own report list — every row is one checkbox (MSTT: the live
     * Performance results tree; the bundled web hosts: the shared demo list).
     */
    recentBaselines?: Baseline[];
    /** Comparison rows exist — the footer swaps Compare baselines for 取消对比 / Cancel comparison. */
    comparing?: boolean;
    locale?: string;
  }>(),
  {
    pickBaselineFile: undefined,
    recentBaselines: undefined,
    comparing: false,
    locale: undefined,
  },
);

const emit = defineEmits<{
  /** The new checked set after a toggle or Add report file — host-owned persistence. */
  'update:baselines': [baselines: Baseline[]];
  /** 基线对比 / Compare baselines: enter comparison mode with the checked set. */
  'compare-baselines': [baselines: Baseline[]];
  /** 取消对比 / Cancel comparison: leave comparison mode (the checked set stays). */
  'cancel-comparison': [];
}>();

const open = ref(false);
/** Wrap owns the trigger; the panel teleports into `.pr-root` when available. */
const wrapRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const portalTarget = ref<string | HTMLElement>('body');
onMounted(() => {
  portalTarget.value = resolvePrRootPortal(wrapRef.value);
});
/** Fixed coords — the panel teleports to body to clear the body-level hover
 *  stems (OverviewCharts paints them at z-index 998; an in-tree popover under
 *  `.pr-main`'s z-index 1 can never beat them). */
const panelStyle = ref<Record<string, string>>({
  position: 'fixed',
  top: '-9999px',
  left: '-9999px',
  zIndex: '1000',
});
const PANEL_GAP_PX = 6;
const PANEL_MARGIN_PX = 8;

/** Anchor under the trigger, right-aligned; clamp so the panel stays in the viewport. */
function positionPanel() {
  const trigger = triggerRef.value;
  const panel = panelRef.value;
  if (!trigger || !panel) return;
  const r = trigger.getBoundingClientRect();
  const width = panel.getBoundingClientRect().width;
  let left = r.right - width;
  const maxLeft = Math.max(PANEL_MARGIN_PX, window.innerWidth - width - PANEL_MARGIN_PX);
  left = Math.min(Math.max(left, PANEL_MARGIN_PX), maxLeft);
  panelStyle.value = {
    position: 'fixed',
    top: `${r.bottom + PANEL_GAP_PX}px`,
    left: `${left}px`,
    right: 'auto',
    zIndex: '1000',
  };
}

/**
 * One row per report: the host's recent list first, then checked entries the
 * recent list does not carry (browsed picks). Path is the baseline identity —
 * a checked state derives from the host-owned list, never a local copy.
 */
const rows = computed<Baseline[]>(() => {
  const recent = props.recentBaselines ?? [];
  const recentPaths = new Set(recent.map((entry) => entry.path));
  return [...recent, ...props.baselines.filter((entry) => !recentPaths.has(entry.path))];
});

function isChecked(path: string): boolean {
  return props.baselines.some((entry) => entry.path === path);
}

/** 基线对比 is available once at least one report is checked. */
const compareDisabled = computed(() => props.baselines.length === 0);

/** Row title: filename + timestamp instead of a generated boilerplate id (review PR #234). */
function titleOf(row: Baseline): string {
  return baselineDisplayTitle(row);
}

/**
 * Immediate toggle (the host list IS the checkbox set). Checking reuses the
 * already-committed entry when one exists, so a re-render never replaces its
 * id / host-declared `operators` / `pickedAt` with the display row's copy.
 */
function setChecked(row: Baseline, checked: boolean): void {
  const committed = props.baselines.find((entry) => entry.path === row.path);
  if (checked) {
    if (committed) return;
    emit('update:baselines', [...props.baselines, { ...row }]);
  } else {
    if (!committed) return;
    emit('update:baselines', props.baselines.filter((entry) => entry.path !== row.path));
  }
}

/** 基线对比 / Compare baselines: start comparing with the checked set, then close. */
function compareBaselines(): void {
  if (compareDisabled.value) return;
  emit('compare-baselines', props.baselines);
  void close({ restoreFocus: true });
}

/** 取消对比 / Cancel comparison: leave comparison mode; the checked set stays. */
function cancelComparison(): void {
  emit('cancel-comparison');
}

function toggle() {
  if (!open.value) {
    // Off-screen until the post-render anchor runs: the panel is teleported to
    // body, so an unpositioned first paint would flash at the document end.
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

/**
 * Pointer outside the trigger or the teleported panel closes it immediately —
 * the same dismiss contract as 显示控制: `pointerdown` so a drag that starts
 * outside still dismisses, and so the listener can be attached during the
 * opening click (that click's pointerdown already fired, so it cannot bounce
 * the panel shut). Focus stays where the user clicked — no restore here. The
 * checked set survives closing — the host-owned list lives in the parent.
 */
function onOutsidePointerDown(e: PointerEvent) {
  if (!(e.target instanceof Node)) return;
  if (wrapRef.value?.contains(e.target)) return;
  if (panelRef.value?.contains(e.target)) return;
  void close();
}

/** Keyboard dismissal returns focus to the trigger (the × close is removed with the panel). */
function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  void close({ restoreFocus: true });
}

watch(open, async (isOpen) => {
  if (isOpen) {
    await nextTick();
    positionPanel();
    document.addEventListener('pointerdown', onOutsidePointerDown);
    document.addEventListener('keydown', onEscape);
    window.addEventListener('resize', positionPanel);
  } else {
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

/**
 * The root is `v-if`-gated on the hook; removing the hook at runtime removes
 * the DOM without unmounting this component. Close so the stale open state and
 * its document listeners cannot survive a hook flip.
 */
watch(
  () => props.pickBaselineFile,
  (hook) => {
    if (!hook) void close();
  },
);

/**
 * 添加报告文件 / Add report file: the pick joins the host-owned list as a
 * CHECKED entry right away (the popover keeps no local state). The same path
 * already checked changes nothing.
 */
async function browse(): Promise<void> {
  if (!props.pickBaselineFile) return;
  let pick: BaselinePick | null;
  try {
    pick = await props.pickBaselineFile();
  } catch {
    return;
  }
  if (!pick) return;
  const path = pick.path;
  if (isChecked(path)) return;
  // A path already on screen keeps that row's identity: MSTT's tree record id
  // drives `baselineReports` and the host-declared operators, so browsing the
  // same file must not mint a second id for it. Only a path with no row gets a
  // fresh id.
  const known = (props.recentBaselines ?? []).find((entry) => entry.path === path);
  const entry: Baseline = known
    ? { ...known, pickedAt: pick.pickedAt ?? known.pickedAt }
    : {
        id: newBaselineId(),
        name: pick.name?.trim() || path.split(/[\\/]/).pop() || path,
        path,
        // The derived title's timestamp (review PR #234): the host's mtime,
        // else the pick moment.
        pickedAt: pick.pickedAt ?? Date.now(),
      };
  emit('update:baselines', [...props.baselines, entry]);
}

// The root closes the popover when the aside's Baseline / Operator bar is used
// (review PR #234) — the aside stops pointerdown, so the outside-dismiss never
// sees those clicks.
defineExpose({ close });
</script>

<template>
  <div
    v-if="pickBaselineFile"
    ref="wrapRef"
    class="pr-baseline-wrap"
  >
    <button
      ref="triggerRef"
      v-bind="$attrs"
      type="button"
      class="pr-toolbar__icon-btn pr-icon-tip"
      data-testid="toggle-baselines"
      :aria-expanded="open"
      :aria-pressed="open"
      :class="{ 'pr-toolbar__icon-btn--on': open }"
      :aria-label="t('baselines', locale)"
      @click="toggle"
    >
      <PrIcon name="add-baseline" />
    </button>

    <Teleport :to="portalTarget">
      <div
        v-if="open"
        ref="panelRef"
        class="pr-baseline"
        :style="panelStyle"
        data-testid="baselines-popover"
        role="dialog"
        :aria-label="t('baselines', locale)"
      >
        <div class="pr-baseline__head">
          <span class="pr-baseline__title">
            <PrIcon name="list" />
            <span>{{ t('baselineLabel', locale) }}</span>
          </span>
          <CloseButton
            class="pr-baseline__close"
            data-testid="baselines-close"
            :label="t('closePanel', locale)"
            @click="close({ restoreFocus: true })"
          />
        </div>

        <div
          class="pr-baseline__list"
          data-testid="baselines-recent-list"
        >
          <p
            v-if="rows.length === 0"
            class="pr-baseline__empty"
            data-testid="baselines-recent-empty"
          >
            {{ t('baselineRecentEmpty', locale) }}
          </p>
          <label
            v-for="row in rows"
            :key="row.path"
            class="pr-baseline__item pr-baseline__item--check"
          >
            <span class="pr-baseline__check">
              <input
                type="checkbox"
                class="pr-baseline__check-input"
                data-testid="baseline-check"
                :checked="isChecked(row.path)"
                @change="setChecked(row, ($event.target as HTMLInputElement).checked)"
              >
              <span
                class="pr-baseline__check-dot"
                aria-hidden="true"
              />
            </span>
            <span class="pr-baseline__pick">
              <span class="pr-baseline__name">{{ titleOf(row) }}</span>
              <span class="pr-baseline__path">{{ row.path }}</span>
            </span>
          </label>
        </div>

        <div class="pr-baseline__foot">
          <div class="pr-baseline__foot-left">
            <button
              type="button"
              class="pr-baseline__action pr-baseline__action--muted"
              data-testid="baseline-browse"
              @click="browse"
            >
              <PrIcon name="add-report-file" />
              <span>{{ t('baselineAddReportFile', locale) }}</span>
            </button>
          </div>
          <div class="pr-baseline__foot-right">
            <!-- One action slot: Compare baselines starts comparing; while a
                 comparison runs it is replaced by Cancel comparison (the
                 checked set is untouched). -->
            <button
              v-if="comparing"
              type="button"
              class="pr-baseline__action"
              data-testid="baseline-cancel-compare"
              @click="cancelComparison"
            >
              {{ t('baselineCancelCompare', locale) }}
            </button>
            <button
              v-else
              type="button"
              class="pr-baseline__action"
              data-testid="baseline-compare"
              :disabled="compareDisabled"
              @click="compareBaselines"
            >
              {{ t('baselineCompare', locale) }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-baseline-wrap {
  position: relative;
  display: inline-flex;
}

/* Width adapts to the content: short rows keep the compact 240px panel, wide
   names (full opprof run names like `OPPROF_<ts>_<16 letters>`) grow it up to
   480px before the row ellipsis takes over. The teleported panel's position,
   top/left and z-index come from the inline anchor style (fixed, 1000) so the
   body-level overview stems at 998 can never paint over it. */
.pr-baseline {
  box-sizing: border-box;
  width: max-content;
  min-width: 240px;
  max-width: 480px;
  padding: 16px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-toolbar-menu-border, #5e5e5e);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
}

.pr-baseline__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

.pr-baseline__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--pr-text, #ffffff);
  line-height: 1.2;
}

.pr-baseline__title .pr-icon {
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
}

.pr-baseline__close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
  line-height: 0;
  cursor: pointer;
}

.pr-baseline__close:hover {
  color: var(--pr-text, #ffffff);
}

.pr-baseline__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 260px;
  overflow-y: auto;
  /* Portal is `.pr-root` when available; keep AUTO so Chromium stays in
     custom-ruleset mode (non-auto drops ::-webkit-scrollbar — issue #266). */
  scrollbar-width: auto;
  scrollbar-color: auto;
}

.pr-baseline__list::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.pr-baseline__list::-webkit-scrollbar-track {
  background: transparent;
}

.pr-baseline__list::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 4px;
  background: var(--pr-scrollbar-thumb, #5a5a5a);
  background-clip: content-box;
}

.pr-baseline__list::-webkit-scrollbar-thumb:hover {
  background: var(--pr-scrollbar-thumb-hover, #6e6e6e);
  background-clip: content-box;
}

.pr-baseline__list::-webkit-scrollbar-corner {
  background: transparent;
}

.pr-baseline__list::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

.pr-baseline__empty {
  margin: 0;
  padding: 8px 4px;
  color: var(--pr-text-muted, #808080);
  font-size: 12px;
  line-height: 1.4;
}

.pr-baseline__item {
  display: flex;
  align-items: stretch;
  gap: 2px;
  margin: 0;
  padding: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--pr-toolbar-menu-item, #d0d0d0);
  font-size: 12px;
  line-height: 1.4;
}

/* Same two tints as the operator menu's rows, so every toolbar popover answers
   the pointer the same way. */
.pr-baseline__item:hover {
  background: var(--pr-toolbar-menu-hover, rgba(255, 255, 255, 0.1));
  color: var(--pr-text, #ffffff);
}

/* Checkbox rows are labels: the whole row toggles the check. */
.pr-baseline__item--check {
  cursor: pointer;
}

/* Checkbox: design square + white checkmark (not a dot). */
.pr-baseline__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 28px;
  align-self: center;
  padding: 0;
}

.pr-baseline__check-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

.pr-baseline__check-input:focus-visible ~ .pr-baseline__check-dot {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-baseline__check-dot {
  position: relative;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 1px solid var(--pr-text-muted, #8a8a8a);
  border-radius: 3px;
  background: transparent;
}

.pr-baseline__check-input:checked ~ .pr-baseline__check-dot {
  border-color: var(--pr-accent, #2d70e3);
  background: var(--pr-accent, #2d70e3);
}

.pr-baseline__check-input:checked ~ .pr-baseline__check-dot::after {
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

.pr-baseline__pick {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 6px 10px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
}

.pr-baseline__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-baseline__path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--pr-text-muted, #8a8a8a);
  font-size: 11px;
}

.pr-baseline__item:hover .pr-baseline__path {
  color: var(--pr-axis-label, #c8c8c8);
}

/* Footer: 添加报告文件 / Add report file on the left; one right-hand slot that
   is Compare baselines, or Cancel comparison while a comparison runs. */
.pr-baseline__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 12px 0 0;
}

.pr-baseline__foot-left,
.pr-baseline__foot-right {
  display: inline-flex;
  align-items: center;
  gap: 16px;
}

.pr-baseline__action {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--pr-accent, #2d70e3);
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  text-align: left;
  cursor: pointer;
}

.pr-baseline__action:hover:not(:disabled) {
  color: var(--pr-text-accent, #6a9ff0);
}

.pr-baseline__action--muted {
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
}

.pr-baseline__action--muted:hover:not(:disabled) {
  color: var(--pr-text, #ffffff);
}

.pr-baseline__action:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
