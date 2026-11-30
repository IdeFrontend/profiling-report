<script setup lang="ts">
import { computed } from 'vue';
import {
  ProfilingReport,
  type CannbotPayload,
  type CannbotScope,
} from '@profiling-report';
import type { ViewerMountProps } from './types';

const props = defineProps<{
  model: ViewerMountProps;
}>();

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
  <div class="dpr-viewer pr-root">
    <ProfilingReport
      v-if="model.source"
      :title="reportMeta?.name"
      :source="model.source"
      :report-meta="reportMeta"
      :locale="locale"
      :allow-html-export="false"
      :environment="'browser'"
      :sudu-worker-url="suduWorkerUrl"
      :cannbot-sessions="sessions"
      @cannbot-request="onCannbotRequest"
      @open-cannbot-stop="onCannbotStop"
      @perform-optimization="onPerformOptimization"
      @open-cannwork="onOpenCannwork"
      @open-user-guide="onOpenUserGuide"
      @view-full-csv="onViewFullCsv"
      @ready="onReady"
      @error="onError"
    />
  </div>
</template>

<style>
.dpr-viewer {
  box-sizing: border-box;
  height: 100%;
  width: 100%;
  min-height: 0;
  background: #1f1f1f;
  color: #ddd;
  font-family: ui-sans-serif, system-ui, sans-serif;
}
</style>
