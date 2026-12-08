<script setup lang="ts">
import { computed } from 'vue';
import {
  EVENT_TIME_SIGNIFICANT_DIGITS,
  formatDisplayTimeAuto,
  formatTimeAuto,
} from '../../domain/formatTime';
import { t, taskCountLabel } from '../../i18n';
import type { SwimEvent, TimeDisplayMode } from '../../domain/types';

const props = withDefaults(
  defineProps<{
    event: SwimEvent;
    stylePos: {
      left: string;
      top: string;
      right?: string;
      bottom?: string;
      position?: string;
      zIndex?: string | number;
    };
    timeDisplayMode: TimeDisplayMode;
    clockFreqMHz?: number;
    /** Display origin (usually model.minTime); start/end are relative to this. */
    timeOrigin?: number;
    /** Viewport ns per CSS px — zoom-aware fraction digits for start/end (PR-TIME-011). */
    nsPerPx?: number;
    locale?: string;
  }>(),
  { clockFreqMHz: undefined, locale: undefined, timeOrigin: 0, nsPerPx: undefined },
);

/** Duration keeps 4 significant digits; start/end follow zoom when `nsPerPx` is set. */
const durationOpts = computed(() => ({
  significantDigits: EVENT_TIME_SIGNIFICANT_DIGITS,
  mode: props.timeDisplayMode,
  clockFreqMHz: props.clockFreqMHz,
}));

const startEndOpts = computed(() => {
  const base = {
    mode: props.timeDisplayMode,
    clockFreqMHz: props.clockFreqMHz,
  };
  if (props.nsPerPx != null) return { ...base, nsPerPx: props.nsPerPx };
  return { ...base, significantDigits: EVENT_TIME_SIGNIFICANT_DIGITS };
});

/**
 * Multi-task summary bars title as "N tasks".
 * A single-event summary keeps the real event name (and shows `laneName` below).
 */
const title = computed(() => {
  const { taskCount, name } = props.event;
  if (taskCount != null && !(taskCount === 1 && name)) {
    return taskCountLabel(taskCount, props.locale);
  }
  return name;
});

/**
 * Optional Sub-Core / Trace util (#181): `SwimEvent.utilization` is 0..1.
 * Format like CounterHoverTip — integers bare, else up to 2 dp.
 */
const utilizationLabel = computed(() => {
  const u = props.event.utilization;
  if (u == null || !Number.isFinite(u) || u < 0) return null;
  const pct = u <= 1 ? u * 100 : u;
  if (!(pct >= 0) || pct > 100) return null;
  const text = Number.isInteger(pct) ? String(pct) : String(Number(pct.toFixed(2)));
  return `${t('counterTipUtilization', props.locale)}: ${text}%`;
});

/** Instant ticks (`duration === 0`) show a bare formatted time instead of Start/Dur/End. */
const isInstantTick = computed(() => props.event.duration === 0);
</script>

<template>
  <div
    class="pr-tooltip"
    data-testid="event-tooltip"
    :style="stylePos"
  >
    <div
      v-if="title"
      class="pr-tooltip__name"
    >
      {{ title }}
    </div>
    <div
      v-if="event.laneName"
      class="pr-tooltip__lane"
      data-testid="event-tooltip-lane"
    >
      {{ event.laneName }}
    </div>
    <div
      v-if="utilizationLabel"
      data-testid="event-tooltip-utilization"
    >
      {{ utilizationLabel }}
    </div>
    <template v-if="isInstantTick">
      <div data-testid="event-tooltip-timestamp">
        {{ formatDisplayTimeAuto(event.startTime, timeOrigin, startEndOpts) }}
      </div>
    </template>
    <template v-else>
      <div>
        {{ t('start', locale) }}:
        {{ formatDisplayTimeAuto(event.startTime, timeOrigin, startEndOpts) }}
      </div>
      <div>{{ t('dur', locale) }}: {{ formatTimeAuto(event.duration, durationOpts) }}</div>
      <div>
        {{ t('end', locale) }}:
        {{ formatDisplayTimeAuto(event.startTime + event.duration, timeOrigin, startEndOpts) }}
      </div>
    </template>
  </div>
</template>

<!--
  Unscoped: Teleport → body (CounterHoverTip / OverviewCharts parity). Scoped
  selectors can fail to paint position/color on the teleported node in prod.
-->
<style>
.pr-tooltip[data-testid='event-tooltip'] {
  position: fixed;
  z-index: 1000;
  pointer-events: none;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: #e8e8e8;
  font-size: 12px;
  line-height: 1.45;
  min-width: 180px;
  animation: pr-event-tooltip-in 120ms ease;
}

@keyframes pr-event-tooltip-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pr-tooltip[data-testid='event-tooltip'] {
    animation: none;
  }
}

.pr-tooltip[data-testid='event-tooltip'] .pr-tooltip__name {
  font-weight: 600;
  margin-bottom: 4px;
}

.pr-tooltip[data-testid='event-tooltip'] .pr-tooltip__lane {
  color: #969696;
  margin-top: -2px;
  margin-bottom: 4px;
}
</style>
