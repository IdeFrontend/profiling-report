<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  ProfilingReport,
  createBaselinesHost,
  type CannbotPayload,
  type CannbotScope,
} from '@profiling-report';
import type { ViewerMountProps } from './types';

const props = defineProps<{
  model: ViewerMountProps;
}>();

/**
 * Baseline comparison for the native DSH preview (对比基线). Same host glue
 * the exported HTML shell uses: session-only checked list + hidden file
 * input; the library renders and diffs. Real picked packs keep their
 * measured metrics and their own operators.
 */
const baselineInputRef = ref<HTMLInputElement | null>(null);
const initialBaseline = props.model.initialBaseline;
const {
  baselines,
  baselineRows,
  baselineReports,
  pickBaselineFile,
  onBaselinesUpdate,
  onBaselineRows,
  onFileChosen: onBaselineFileChosen,
  onPickCancel: onBaselinePickCancel,
} = createBaselinesHost(
  () => baselineInputRef.value,
  initialBaseline
    ? {
        initial: {
          name: initialBaseline.name,
          path: initialBaseline.path,
          bytes: initialBaseline.bytes,
          operatorId: initialBaseline.operatorId,
          pickedAt: initialBaseline.pickedAt,
        },
      }
    : undefined,
);

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
function readHarnessTheme(): 'light' | 'dark' {
  const { body, documentElement } = document;
  if (body.hasAttribute('data-ds-dark-theme') || documentElement.hasAttribute('data-ds-dark-theme')) {
    return 'dark';
  }
  const scheme = getComputedStyle(body).colorScheme;
  if (scheme === 'light' || scheme === 'dark') return scheme;
  return systemTheme.matches ? 'dark' : 'light';
}

const theme = ref(readHarnessTheme());
const syncTheme = () => { theme.value = readHarnessTheme(); };
const themeObserver = new MutationObserver(syncTheme);
onMounted(() => {
  const options = { attributeFilter: ['data-ds-dark-theme', 'class', 'style'] };
  themeObserver.observe(document.body, options);
  themeObserver.observe(document.documentElement, options);
  systemTheme.addEventListener('change', syncTheme);
  syncTheme();
});
onUnmounted(() => {
  themeObserver.disconnect();
  systemTheme.removeEventListener('change', syncTheme);
});

const reportMeta = computed(() => props.model.reportMeta);
const locale = computed(() => props.model.locale ?? 'en');
const sessions = computed(() => props.model.cannbotSessions);
const suduWorkerUrl = computed(() => props.model.suduWorkerUrl);

function onCannbotRequest(payload: CannbotPayload): void {
  props.model.onCannbotRequest?.(payload);
}

function onCannbotStop(scope: CannbotScope): void {
  props.model.onCannbotStop?.(scope);
}

function onPerformOptimization(payload: { report_path: string; op_name: string }): void {
  props.model.onPerformOptimization?.(payload);
}

function onOpenCannwork(): void {
  props.model.onOpenCannwork?.();
}

function onOpenUserGuide(url: string): void {
  props.model.onOpenUserGuide?.(url);
}

function onViewFullCsv(payload: { fileName: string; text: string }): void {
  props.model.onViewFullCsv?.(payload);
}

function onReady(): void {
  props.model.onReady?.();
}

function onError(payload: { message?: string } | string): void {
  const message = typeof payload === 'string'
    ? payload
    : (payload?.message ?? 'viewer error');
  props.model.onError?.(message);
}
</script>

<template>
  <div class="dpr-viewer pr-root" :data-theme="theme">
    <ProfilingReport
      v-if="model.source"
      :title="reportMeta?.name"
      :source="model.source"
      :report-meta="reportMeta"
      :locale="locale"
      :theme="theme"
      :allow-html-export="false"
      :environment="'browser'"
      :sudu-worker-url="suduWorkerUrl"
      :cannbot-sessions="sessions"
      :baselines="baselines"
      :baseline-rows="baselineRows"
      :baseline-reports="baselineReports"
      :pick-baseline-file="pickBaselineFile"
      @cannbot-request="onCannbotRequest"
      @open-cannbot-stop="onCannbotStop"
      @perform-optimization="onPerformOptimization"
      @open-cannwork="onOpenCannwork"
      @open-user-guide="onOpenUserGuide"
      @view-full-csv="onViewFullCsv"
      @update:baselines="onBaselinesUpdate"
      @update:baseline-rows="onBaselineRows"
      @ready="onReady"
      @error="onError"
    />
    <input
      ref="baselineInputRef"
      type="file"
      accept=".rep,.ncrep,.npu-rep,.json"
      hidden
      @change="onBaselineFileChosen"
      @cancel="onBaselinePickCancel"
    >
  </div>
</template>

<style>
.dpr-viewer {
  box-sizing: border-box;
  height: 100%;
  width: 100%;
  min-height: 0;
  background: var(--pr-bg-deep);
  color: var(--pr-text);
  font-family: ui-sans-serif, system-ui, sans-serif;
}
</style>
