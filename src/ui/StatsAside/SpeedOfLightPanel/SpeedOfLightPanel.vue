<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch, type CSSProperties } from 'vue';
import { t } from '../../../i18n';
import type { SpeedOfLightBarId, SpeedOfLightModel } from '../../../domain/types';
import { formatAsidePct } from '../asideValueFormat';
import { FIXED_TIP_OFFSET_PX, placeFixedTip } from '../../placeFixedTip';
import { resolvePrRootPortal } from '../../chromeTheme';

/**
 * DATA-65 Speed Of Light card. Bars come straight from the producer's
 * `SpeedOfLightData.csv` (Cube / Vector / Memory, each metric calculated
 * independently) — never derived from Roofline metrics. The panel is its own
 * StatsAside section, not a tab of the Roofline performance model.
 */
const props = defineProps<{
  model: SpeedOfLightModel;
  locale?: string;
}>();

const SOL_ORDER: SpeedOfLightBarId[] = ['cube', 'vector', 'memory'];
const SOL_AXIS = [0, 20, 40, 60, 80, 100];
/** Dashed grid overlay lines at 20/40/60/80% of the track (1130 design). */
const SOL_GRID = [20, 40, 60, 80];
const SOL_LABEL: Record<SpeedOfLightBarId, 'solCube' | 'solVector' | 'solMemory'> = {
  cube: 'solCube',
  vector: 'solVector',
  memory: 'solMemory',
};

/** Tooltip flip/clamp estimate: label + one raw-percent line. */
const TIP_EST_W = 200;
const TIP_EST_H = 56;

/** Displayed percent is clamped to 0..100; the stored ratio stays raw (DATA-65). */
function displayPct(ratio: number): number {
  return Math.min(100, Math.max(0, ratio * 100));
}

type SolRow = {
  id: SpeedOfLightBarId;
  ratio: number;
  labelKey: 'solCube' | 'solVector' | 'solMemory';
  pct: number;
};

/** Canonical Cube / Vector / Memory order; a row without a usable bar is omitted. */
const solRows = computed((): SolRow[] => {
  const bars = props.model.bars ?? [];
  return SOL_ORDER.flatMap((id) => {
    const bar = bars.find((candidate) => candidate.id === id);
    if (!bar || !Number.isFinite(bar.ratio)) return [];
    return [{ id, ratio: bar.ratio, labelKey: SOL_LABEL[id], pct: displayPct(bar.ratio) }];
  });
});

function solAria(row: SolRow): string {
  return `${t(row.labelKey, props.locale)} ${Math.round(row.pct)}%`;
}

/** Raw value is never clamped — a 150% ratio keeps 150.00% in the tip. */
const tipId = useId();
const tip = ref<{ id: SpeedOfLightBarId; x: number; y: number } | null>(null);
const tipStyle = computed<CSSProperties>(() => {
  if (!tip.value) return { display: 'none' };
  const pos = placeFixedTip({
    x: tip.value.x,
    y: tip.value.y,
    tipW: TIP_EST_W,
    tipH: TIP_EST_H,
    viewportW: typeof window !== 'undefined' ? window.innerWidth : 1024,
    viewportH: typeof window !== 'undefined' ? window.innerHeight : 768,
    offset: FIXED_TIP_OFFSET_PX,
  });
  return {
    position: 'fixed',
    zIndex: 1000,
    left: pos.left == null ? 'auto' : `${pos.left}px`,
    right: pos.right == null ? 'auto' : `${pos.right}px`,
    top: pos.top == null ? 'auto' : `${pos.top}px`,
    bottom: pos.bottom == null ? 'auto' : `${pos.bottom}px`,
  };
});

const tipRow = computed(() =>
  tip.value ? solRows.value.find((row) => row.id === tip.value!.id) : undefined,
);

function showTip(e: MouseEvent, id: SpeedOfLightBarId) {
  tip.value = { id, x: e.clientX, y: e.clientY };
}

function moveTip(e: MouseEvent, id: SpeedOfLightBarId) {
  if (tip.value?.id === id) tip.value = { id, x: e.clientX, y: e.clientY };
}

function hideTip() {
  tip.value = null;
}

/** StatsAside asks when the drill-in surface covers the stack (tip is on `body`, above it). */
defineExpose({ closeTip: hideTip });

/** Keyboard parity: focus opens the tip from the track's own rect. */
function focusTip(e: FocusEvent, id: SpeedOfLightBarId) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  tip.value = { id, x: rect.left, y: rect.bottom || rect.top };
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && tip.value) {
    e.stopPropagation();
    hideTip();
  }
}

const rootEl = ref<HTMLElement | null>(null);
/** Land tip inside `.pr-root` so light `--pr-*` tokens resolve. */
const portalTarget = ref<string | HTMLElement>('body');
let asideScrollEl: Element | null = null;
function bindAsideScroll() {
  const parent = rootEl.value?.closest('.pr-aside__body') ?? null;
  if (asideScrollEl === parent) return;
  asideScrollEl?.removeEventListener('scroll', hideTip);
  asideScrollEl = parent;
  asideScrollEl?.addEventListener('scroll', hideTip, { passive: true });
}

watch(rootEl, (el) => {
  portalTarget.value = resolvePrRootPortal(el);
}, { flush: 'post' });
onMounted(() => {
  bindAsideScroll();
  window.addEventListener('resize', hideTip);
});
onBeforeUnmount(() => {
  asideScrollEl?.removeEventListener('scroll', hideTip);
  window.removeEventListener('resize', hideTip);
});
</script>

<template>
  <section
    v-if="solRows.length > 0"
    ref="rootEl"
    class="pr-sol"
    :class="{ 'pr-sol--full': solRows.length === 3 }"
    data-testid="sol-card"
  >
    <div class="pr-sol__body">
      <div
        class="pr-sol__axis"
        aria-hidden="true"
      >
        <span
          v-for="tick in SOL_AXIS"
          :key="tick"
          :style="{ left: `${tick}%` }"
        >{{ tick }}%</span>
      </div>
      <div class="pr-sol__rows">
        <div
          v-for="row in solRows"
          :key="row.id"
          class="pr-sol__row"
          :class="`pr-sol__row--${row.id}`"
          data-testid="sol-row"
          :data-bar-id="row.id"
        >
          <!-- The track's role=img name already carries the label + percent. -->
          <span
            class="pr-sol__label"
            aria-hidden="true"
          >{{ t(row.labelKey, locale) }}</span>
          <div
            class="pr-sol__track"
            role="img"
            tabindex="0"
            :aria-label="solAria(row)"
            :aria-describedby="tip?.id === row.id ? tipId : undefined"
            data-testid="sol-track"
            :data-bar-id="row.id"
            @mouseenter="showTip($event, row.id)"
            @mousemove="moveTip($event, row.id)"
            @mouseleave="hideTip"
            @pointerleave="hideTip"
            @pointercancel="hideTip"
            @focus="focusTip($event, row.id)"
            @blur="hideTip"
            @keydown="onKeydown"
          >
            <span
              class="pr-sol__fill"
              data-testid="sol-fill"
              :data-bar-id="row.id"
              :style="{ width: `${row.pct}%` }"
            />
            <span
              class="pr-sol__pct"
              data-testid="sol-pct"
            >{{ Math.round(row.pct) }}%</span>
          </div>
        </div>
        <!-- One overlay across rows + gaps; above fills/hatch, below nothing interactive. -->
        <div
          class="pr-sol__grid"
          data-testid="sol-grid"
          aria-hidden="true"
        >
          <span
            v-for="pct in SOL_GRID"
            :key="pct"
            :style="{ left: `${pct}%` }"
          />
        </div>
      </div>
    </div>

    <!-- Teleported so the aside cannot crop the pointer-following box. -->
    <Teleport :to="portalTarget">
      <div
        v-if="tip && tipRow"
        :id="tipId"
        class="pr-tooltip pr-sol-tip"
        role="tooltip"
        data-testid="sol-tooltip"
        :style="tipStyle"
      >
        <div class="pr-sol-tip__name">
          {{ t(tipRow.labelKey, locale) }}
        </div>
        <div>
          {{ t('solPercent', locale) }}: {{ formatAsidePct(tipRow.ratio * 100) }}
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
/* 448×168 card with all three rows; the card shrinks when a row is omitted.
   --pr-bg-panel is the same composite as the export's #0DFFFFFF over the aside. */
.pr-sol {
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  padding: 16px;
  border-radius: 8px;
  background: var(--pr-bg-panel, #262626);
  min-width: 0;
}

.pr-sol--full {
  min-height: 168px;
}

.pr-sol__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-self: stretch;
  min-width: 0;
}

/* Axis spans the track area, not the 64px label column. Ticks share the
   gridlines' exact 0/20/40/60/80/100% anchor, so a label never drifts left
   of its own line (space-between made the gutters equal, not the centers). */
.pr-sol__axis {
  position: relative;
  margin-left: 64px;
  height: 16px;
  font-size: 12px;
  line-height: 16px;
  color: var(--pr-text-muted, #999999);
}

.pr-sol__axis span {
  position: absolute;
  transform: translateX(-50%);
  white-space: nowrap;
}

/* Pin the ends so neither label paints outside the measured track. */
.pr-sol__axis span:first-child {
  transform: none;
}

.pr-sol__axis span:last-child {
  transform: translateX(-100%);
}

.pr-sol__rows {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 64px label column + a fluid track, so 448/352 are never hardcoded. */
.pr-sol__row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  min-height: 16px;
  min-width: 0;
}

/* Design draws the Cube row 20px tall with its 16px bar 2px below the row top. */
.pr-sol__row--cube {
  min-height: 20px;
}

.pr-sol__label {
  width: 64px;
  font-size: 13px;
  line-height: 16px;
  color: var(--pr-text-muted, #999999);
  white-space: nowrap;
}

/*
 * Solid fill + hatched remainder. Hatch colours and the 2px/2px stripe pairs
 * are sampled from the export's bar images (#4066B314 / #8CA5CE1F and siblings).
 */
.pr-sol__row--cube {
  --sol-fill: #3f64ae;
  --sol-hatch-dark: #4066b314;
  --sol-hatch-light: #8ca5ce1f;
}

.pr-sol__row--vector {
  --sol-fill: #007566;
  --sol-hatch-dark: #00736614;
  --sol-hatch-light: #63ada51f;
}

.pr-sol__row--memory {
  --sol-fill: #7456a7;
  --sol-hatch-dark: #7359a614;
  --sol-hatch-light: #ad9cc51f;
}

.pr-sol__track {
  position: relative;
  height: 16px;
  min-width: 0;
  border-radius: 2px;
  overflow: hidden;
  /* Design remainder: 45° stripes, 4px period, 2px dark / 2px light. */
  background-image: repeating-linear-gradient(
    -45deg,
    var(--sol-hatch-dark) 0 2px,
    var(--sol-hatch-light) 2px 4px
  );
  /* Export paints a 1px fill-colour ring around the whole track. */
  box-shadow: inset 0 0 0 1px var(--sol-fill);
}

.pr-sol__track:focus-visible {
  outline: 1px solid var(--pr-accent, #3078f0);
  outline-offset: 2px;
}

.pr-sol__fill {
  position: absolute;
  inset: 0 auto 0 0;
  height: 100%;
  border-radius: 2px;
  background: var(--sol-fill);
}

.pr-sol__pct {
  position: absolute;
  top: 0;
  left: 3px;
  z-index: 1;
  font-size: 12px;
  line-height: 16px;
  color: #ffffff;
}

/*
 * One dashed grid overlay across the whole rows column (rows + the 16px gaps),
 * above fills/hatch — unlike PIPE's per-row grid.
 */
.pr-sol__grid {
  position: absolute;
  inset: 0 0 0 64px;
  z-index: 1;
  pointer-events: none;
}

.pr-sol__grid span {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 1px dashed var(--pr-sol-grid, rgba(255, 255, 255, 0.122));
}
</style>

<!--
  Unscoped: Teleport → body (same as RooflinePanel / EventTooltip). Scoped
  selectors can fail to paint on the teleported node, so the tip would mount
  without its background, padding, border, or stacked layout.
-->
<style>
.pr-sol-tip.pr-tooltip {
  position: fixed;
  z-index: 1000;
  pointer-events: none;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-tip-border, rgba(255, 255, 255, 0.05));
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: var(--pr-text-muted, #b3b3b3);
  font-size: 12px;
  line-height: 1.45;
  min-width: 140px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pr-sol-tip__name {
  color: var(--pr-text, #ffffff);
  font-weight: 600;
}
</style>
