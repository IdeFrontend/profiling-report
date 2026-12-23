<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { emptyReportViewModel, loadReportSource, ProfilingReport } from '../src/index';
import { safeExternalHttpUrl } from '../src/ui/userGuide';
import {
  generateStressSwimlane,
  stressPresetFromQuery,
  stressSwimlaneStats,
  type StressSwimlanePreset,
} from '../src/domain/generateStressSwimlane';
import type { ReportCapability, ReportViewModel, SwimlaneModel } from '../src/domain/types';
import {
  createBaselinesHost,
  DEMO_RECENT_BASELINES,
  withDemoBaselineOperators,
} from '../src/host/baselinesHost';
import { pickSourceWorkspace } from '../src/host/sourceWorkspaceHost';
import { depsTraceFixture } from './depsFixture';
import { geluSourceCorrelation } from './geluSourceManifest';
import { hydrateSampleRep } from './hydrateSampleRep';

const FILE_FIXTURES = {
  sample: { name: 'sample.lite.rep', url: '/data/sample.lite.rep' },
  rep: { name: 'out.rep', url: '/data/out.rep' },
  example: { name: 'example.rep', url: '/data/example.rep' },
  npu160: { name: 'example160.rep', url: '/data/example160.rep' },
  vector_muladd: { name: 'vector_muladd_plain.npu-rep', url: '/data/vector_muladd_plain.npu-rep' },
  gelu: { name: 'gelu.npu-rep', url: '/data/gelu.npu-rep' },
  /** Same as gelu but SourceLines omitted — Pick source workspace → data/demo/gelu_custom.cpp. */
  gelu_workspace: {
    name: 'gelu_workspace.npu-rep',
    url: '/data/gelu_workspace.npu-rep',
  },
  /** #180 AICore utilization smoke (JSON + Occupancy CSV + short PipeTrace). */
  aicore_util: { name: 'aicore_util.npu-rep', url: '/data/aicore_util.npu-rep' },
  /** #182 SIMD bank-conflict args on DetailParameter (tiny non-LFS pack). */
  simd_bank_conflicts: {
    name: 'simd_bank_conflicts.npu-rep',
    url: '/data/simd_bank_conflicts.npu-rep',
  },
  gather_2d: { name: 'gather_2d.npu-rep', url: '/data/gather_2d.npu-rep' },
  /** §11.8.2 PDF sample: HardwareInfo Roofline category with several w/t/q circles. */
  roofline_multi: { name: 'roofline_multi.npu-rep', url: '/data/roofline_multi.npu-rep' },
  /** Emulate Roofline* CSVs (DATA-57a) — thin simt_gather_1d leaf. */
  simt_roofline: {
    name: 'simt_gather_1d_roofline.npu-rep',
    url: '/data/simt_gather_1d_roofline.npu-rep',
  },
  /** 源码对比 demo: three leaves whose source differs pairwise (baseline switching). */
  'source-diff': { name: 'source-diff-demo.npu-rep', url: '/data/source-diff/demo.npu-rep' },
  ffn_dense: { name: 'ffn_dense.trace.json', url: '/data/ffn_dense.trace.json' },
  /** Metrics-only `msprof op` pack (issue #349): PMU CSVs + OpBasicInfo, no trace embed. */
  exp: { name: 'exp-optimized.rep', url: '/data/exp-optimized.rep' },
} as const;

type FileFixtureKind = keyof typeof FILE_FIXTURES;
type FixtureKind = FileFixtureKind | 'stress' | 'deps';
type PreferRenderer = 'auto' | 'webgl' | 'canvas';

const status = ref('loading');
const source = shallowRef<ArrayBuffer | undefined>(undefined);
const stressModel = shallowRef<SwimlaneModel | null>(null);
const stressReport = computed<ReportViewModel | null>(() => {
  const m = stressModel.value;
  const processes = m?.processes.filter((p) => p.name) ?? [];
  if (processes.length === 0) return null;
  const spanUs = ((m?.maxTime ?? 0) - (m?.minTime ?? 0)) / 1000;
  const taskDurationUs = Number.isFinite(spanUs) && spanUs > 0 ? Math.round(spanUs) : undefined;
  const operatorRows = processes.map((p) => ({
    opName: p.name,
    opType: 'stress',
    ...(taskDurationUs === undefined ? {} : { taskDurationUs }),
    gridSize: p.threads.length,
  }));
  return { ...emptyReportViewModel(), operatorRows };
});

/** Host-managed pack for fixtures whose Source model the playground fakes. */
type HostReportPack = {
  swimlaneModel: SwimlaneModel | null;
  reportModel?: ReportViewModel;
  capabilities?: ReportCapability[];
  source?: ArrayBuffer;
};
const geluPack = shallowRef<HostReportPack | null>(null);
const hostPack = computed<HostReportPack | null>(() => {
  if (stressModel.value) {
    return {
      swimlaneModel: stressModel.value,
      reportModel: stressReport.value ?? undefined,
    };
  }
  return geluPack.value;
});
const error = ref<string | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const openedName = ref<string | null>(null);
const loadToken = ref(0);

/**
 * Baselines (对比基线) — host glue shared with report-shell/App.vue lives in
 * `src/host/baselinesHost.ts` (hidden file input, session-only state); the
 * playground is host code, the library itself keeps no storage.
 */
const baselineInputRef = ref<HTMLInputElement | null>(null);
const {
  baselines,
  baselineRows,
  baselineReports,
  pickBaselineFile,
  onBaselinesUpdate,
  onBaselineRows,
  onFileChosen: onBaselineFileChosen,
  onPickCancel: onBaselinePickCancel,
  // The playground is the demo host: a browsed pick is demo data too, so the
  // host stamps `demo: true` on it and the aside's Operator select lists the
  // demo operators (the e2e compares every demo operator on a browsed pack).
  // Real hosts (MSTT, the exported HTML shell, the DSH preview) keep picks
  // measured by leaving the option off.
} = createBaselinesHost(() => baselineInputRef.value, { demoPicks: true });

/**
 * The "baselines" link opens the picker popover — the same trigger the toolbar
 * button presses. The saved-baseline list always starts EMPTY and nothing is
 * selected; the popover then shows the recent view with the demo reports (the
 * same set Add Recent lists) as unchecked checkboxes. A real host (MSTT) would
 * persist its own list via the `update:*` emits; the web host keeps baselines
 * session-only.
 */
function openBaselinesPicker(): void {
  const attempt = (n: number): void => {
    const trigger = document.querySelector<HTMLElement>('[data-testid="toggle-baselines"]');
    if (trigger) trigger.click();
    // The viewer may still be loading — retry briefly (ponytail: demo harness).
    else if (n < 30) requestAnimationFrame(() => attempt(n + 1));
  };
  attempt(0);
}

/** Baselines as passed to the viewer: every entry carries demo operators (the
 *  aside's Operator dropdown source) the way MSTT would pass the pack's real ones. */
const viewerBaselines = computed(() => withDemoBaselineOperators(baselines.value));

function readQuery(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  return new URLSearchParams(window.location.search);
}

const queryFixture = computed((): FixtureKind => {
  const f = readQuery().get('fixture');
  if (f === 'stress' || f === 'deps') return f;
  if (f && f in FILE_FIXTURES) return f as FileFixtureKind;
  return 'sample';
});

const stressPreset = computed((): StressSwimlanePreset =>
  stressPresetFromQuery(readQuery().get('scale')),
);

const preferRenderer = computed((): PreferRenderer => {
  const r = readQuery().get('renderer');
  if (r === 'webgl' || r === 'canvas' || r === 'auto') return r;
  return 'auto';
});

type PlaygroundLocale = 'zh-CN' | 'en';
type PlaygroundTheme = 'light' | 'dark';

function localeFromQuery(): PlaygroundLocale {
  const loc = readQuery().get('locale')?.toLowerCase() ?? '';
  if (loc.startsWith('en')) return 'en';
  return 'zh-CN';
}

function themeFromQuery(): PlaygroundTheme {
  return readQuery().get('theme')?.toLowerCase() === 'light' ? 'light' : 'dark';
}

const locale = ref<PlaygroundLocale>(localeFromQuery());
const theme = ref<PlaygroundTheme>(themeFromQuery());

function setLocale(next: PlaygroundLocale) {
  locale.value = next;
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (next === 'zh-CN') url.searchParams.delete('locale');
  else url.searchParams.set('locale', next);
  window.history.replaceState({}, '', url);
}

function setTheme(next: PlaygroundTheme) {
  theme.value = next;
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (next === 'dark') url.searchParams.delete('theme');
  else url.searchParams.set('theme', next);
  window.history.replaceState({}, '', url);
}

const title = computed(() => {
  if (openedName.value) return openedName.value;
  const kind = queryFixture.value;
  if (kind === 'stress') {
    const stats = stressModel.value ? stressSwimlaneStats(stressModel.value) : null;
    const n = stats ? `${stats.eventCount.toLocaleString()} events` : '…';
    return `stress (${stressPreset.value}, ${n})`;
  }
  if (kind === 'deps') return 'deps demo (DATA-36a)';
  return FILE_FIXTURES[kind].name;
});

const statusLine = computed(() => {
  const renderer = preferRenderer.value === 'auto' ? 'auto' : preferRenderer.value;
  return `${status.value} · ${title.value} · renderer=${renderer}`;
});

/**
 * cannbot meta 演示值：报告文件名/路径/采集时间只有宿主知道，组件本身只拿到
 * ArrayBuffer。真实宿主接入时应传实际的 reportMeta（文件名、磁盘绝对路径、
 * 报告 id、采集时间）；此处用 fixture 名 / 打开的文件名 / 加载时间演示。
 */
const reportMeta = computed(() => {
  const kind = queryFixture.value;
  const fixture = kind !== 'stress' && kind !== 'deps' ? FILE_FIXTURES[kind] : null;
  const name = openedName.value ?? fixture?.name ?? title.value;
  return {
    name,
    id: name,
    path: fixture && !openedName.value ? fixture.url : name,
    collectedAt: new Date().toISOString(),
  };
});

async function hydrateRepBytes(bytes: Uint8Array): Promise<Uint8Array> {
  status.value = 'generating op2 trace…';
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  return hydrateSampleRep(bytes);
}

async function loadUrl(
  url: string,
  opts?: { hydrateSample?: boolean; demoSources?: boolean },
): Promise<void> {
  status.value = 'loading';
  error.value = null;
  source.value = undefined;
  stressModel.value = null;
  geluPack.value = null;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status}`);
  }
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (opts?.hydrateSample) {
    bytes = await hydrateRepBytes(bytes);
  }
  if (opts?.demoSources) {
    // Demo-only: gelu carries no SourceFiles, so attach path-only placeholders.
    const adapted = loadReportSource(bytes);
    const caps = adapted.capabilities ?? [];
    geluPack.value = {
      swimlaneModel: adapted.swimlaneModel,
      reportModel: {
        ...adapted.reportModel,
        sourceCorrelation: geluSourceCorrelation(),
      },
      capabilities: caps.includes('sourceTab') ? caps : [...caps, 'sourceTab'],
      source: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  } else {
    source.value = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  loadToken.value += 1;
  status.value = 'ready';
}

function loadStress(preset: StressSwimlanePreset): void {
  status.value = 'loading';
  error.value = null;
  source.value = undefined;
  geluPack.value = null;
  openedName.value = null;
  // Defer so the loading chrome can paint before a large sync generate.
  requestAnimationFrame(() => {
    try {
      const model = generateStressSwimlane({}, preset);
      stressModel.value = model;
      loadToken.value += 1;
      status.value = 'ready';
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      status.value = 'error';
    }
  });
}

/** DATA-36a demo: synthetic CTEF trace with known edges, through the real load path. */
function loadDeps(): void {
  status.value = 'loading';
  error.value = null;
  stressModel.value = null;
  geluPack.value = null;
  const bytes = new TextEncoder().encode(JSON.stringify(depsTraceFixture()));
  source.value = bytes.buffer.slice(0) as ArrayBuffer;
  loadToken.value += 1;
  status.value = 'ready';
}

async function loadFixture(kind: FixtureKind): Promise<void> {
  openedName.value = null;
  if (kind === 'stress') {
    loadStress(stressPreset.value);
    return;
  }
  if (kind === 'deps') {
    loadDeps();
    return;
  }
  await loadUrl(FILE_FIXTURES[kind].url, {
    hydrateSample: kind === 'sample',
    demoSources: kind === 'gelu',
  });
}

function onOpenFileClick(e: MouseEvent): void {
  e.preventDefault();
  fileInputRef.value?.click();
}

async function onFileChosen(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  status.value = 'loading';
  error.value = null;
  source.value = undefined;
  stressModel.value = null;
  geluPack.value = null;
  try {
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.(rep|npu-rep|ncrep)$/i.test(file.name)) {
      bytes = await hydrateRepBytes(bytes);
    }
    source.value = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    openedName.value = file.name;
    loadToken.value += 1;
    status.value = 'ready';
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('fixture');
      url.searchParams.delete('scale');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
    status.value = 'error';
  }
}

/** DATA-33d: open full CSV text in a new browser tab. */
function onViewFullCsv(payload: { fileName: string; text: string }): void {
  const blob = new Blob([payload.text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function withLocaleQuery(q: URLSearchParams): void {
  if (locale.value !== 'zh-CN') q.set('locale', locale.value);
}

function withThemeQuery(q: URLSearchParams): void {
  if (theme.value !== 'dark') q.set('theme', theme.value);
}

function fixtureHref(kind: FixtureKind): string {
  const q = new URLSearchParams();
  q.set('fixture', kind);
  withLocaleQuery(q);
  withThemeQuery(q);
  return `/?${q.toString()}`;
}

function stressHref(scale: StressSwimlanePreset, renderer?: PreferRenderer): string {
  const q = new URLSearchParams();
  q.set('fixture', 'stress');
  q.set('scale', scale);
  if (renderer && renderer !== 'auto') q.set('renderer', renderer);
  else if (preferRenderer.value !== 'auto') q.set('renderer', preferRenderer.value);
  withLocaleQuery(q);
  withThemeQuery(q);
  return `/?${q.toString()}`;
}

onMounted(async () => {
  try {
    await loadFixture(queryFixture.value);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    status.value = 'error';
  }
});

function onOpenUserGuide(url: string) {
  const safe = safeExternalHttpUrl(url);
  if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
}
</script>

<template>
  <main
    class="playground"
    :data-theme="theme"
  >
    <header
      class="playground__chrome"
      :data-theme="theme"
    >
      <div class="playground__left">
        <strong>playground</strong>
        <a
          :href="fixtureHref('sample')"
          data-testid="fixture-sample"
        >sample.lite.rep</a>
        <a
          :href="fixtureHref('rep')"
          data-testid="fixture-rep"
        >out.rep</a>
        <a
          :href="fixtureHref('example')"
          data-testid="fixture-example"
        >example.rep</a>
        <a
          :href="fixtureHref('npu160')"
          data-testid="fixture-npu160"
        >example160.rep</a>
        <a
          :href="fixtureHref('gelu')"
          data-testid="fixture-gelu"
        >gelu.npu-rep</a>
        <a
          :href="fixtureHref('gelu_workspace')"
          data-testid="fixture-gelu-workspace"
        >gelu_workspace.npu-rep</a>
        <a
          :href="fixtureHref('aicore_util')"
          data-testid="fixture-aicore-util"
        >aicore_util.npu-rep</a>
        <a
          :href="fixtureHref('simd_bank_conflicts')"
          data-testid="fixture-simd-bank-conflicts"
        >simd_bank_conflicts.npu-rep</a>
        <a
          :href="fixtureHref('gather_2d')"
          data-testid="fixture-gather-2d"
        >gather_2d.npu-rep</a>
        <a
          :href="fixtureHref('roofline_multi')"
          data-testid="fixture-roofline-multi"
        >roofline_multi.npu-rep</a>
        <a
          :href="fixtureHref('simt_roofline')"
          data-testid="fixture-simt-roofline"
        >simt_gather_1d_roofline.npu-rep</a>
        <a
          :href="fixtureHref('source-diff')"
          data-testid="fixture-source-diff"
        >source-diff demo</a>
        <a
          :href="fixtureHref('deps')"
          data-testid="fixture-deps"
        >deps</a>
        <a
          :href="fixtureHref('ffn_dense')"
          data-testid="fixture-ffn-dense"
        >ffn_dense.trace.json</a>
        <a
          :href="fixtureHref('exp')"
          data-testid="fixture-exp"
        >exp-optimized.rep (metrics-only)</a>
        <a
          href="#"
          data-testid="baselines-link"
          @click.prevent="openBaselinesPicker"
        >baselines</a>
        <a
          :href="stressHref('medium')"
          data-testid="fixture-stress"
        >stress</a>
        <span class="playground__sep">·</span>
        <a
          :href="stressHref('small')"
          data-testid="stress-small"
        >small</a>
        <a
          :href="stressHref('medium')"
          data-testid="stress-medium"
        >medium</a>
        <a
          :href="stressHref('large')"
          data-testid="stress-large"
        >large</a>
        <a
          :href="stressHref('lanes')"
          data-testid="stress-lanes"
        >lanes</a>
        <span class="playground__sep">·</span>
        <a
          :href="stressHref(stressPreset, 'webgl')"
          data-testid="renderer-webgl"
        >webgl</a>
        <a
          :href="stressHref(stressPreset, 'canvas')"
          data-testid="renderer-canvas"
        >canvas</a>
        <span class="playground__sep">·</span>
        <span
          class="playground__locale"
          role="group"
          aria-label="Locale"
        >
          <button
            type="button"
            class="playground__locale-btn"
            :class="{ 'playground__locale-btn--active': locale === 'zh-CN' }"
            data-testid="locale-zh"
            @click="setLocale('zh-CN')"
          >
            中
          </button>
          <button
            type="button"
            class="playground__locale-btn"
            :class="{ 'playground__locale-btn--active': locale === 'en' }"
            data-testid="locale-en"
            @click="setLocale('en')"
          >
            en
          </button>
        </span>
        <span
          class="playground__locale"
          role="group"
          aria-label="Theme"
        >
          <button
            type="button"
            class="playground__locale-btn"
            :class="{ 'playground__locale-btn--active': theme === 'dark' }"
            data-testid="theme-dark"
            @click="setTheme('dark')"
          >
            Dark
          </button>
          <button
            type="button"
            class="playground__locale-btn"
            :class="{ 'playground__locale-btn--active': theme === 'light' }"
            data-testid="theme-light"
            @click="setTheme('light')"
          >
            Light
          </button>
        </span>
        <a
          href="#"
          data-testid="open-file"
          @click="onOpenFileClick"
        >Open file…</a>
        <input
          ref="fileInputRef"
          class="playground__file"
          type="file"
          accept=".rep,.ncrep,.npu-rep,.json,application/json,application/octet-stream,*/*"
          data-testid="open-file-input"
          @change="onFileChosen"
        >
        <input
          ref="baselineInputRef"
          class="playground__file"
          type="file"
          accept=".rep,.ncrep,.npu-rep,.json"
          data-testid="baseline-file-input"
          @change="onBaselineFileChosen"
          @cancel="onBaselinePickCancel"
        >
      </div>
      <p
        class="playground__note"
        data-testid="playground-ready"
      >
        {{ statusLine }}
      </p>
      <p
        v-if="error"
        class="playground__error"
        data-testid="playground-error"
      >
        {{ error }}
      </p>
    </header>
    <div class="playground__report">
      <ProfilingReport
        v-if="source"
        :key="`src-${loadToken}-${preferRenderer}`"
        :title="title"
        :source="source"
        :report-meta="reportMeta"
        :prefer-renderer="preferRenderer"
        :locale="locale"
        :theme="theme"
        :allow-html-export="true"
        :baselines="viewerBaselines"
        :baseline-rows="baselineRows"
        :pick-baseline-file="pickBaselineFile"
        :recent-baselines="DEMO_RECENT_BASELINES"
        :baseline-reports="baselineReports"
        :pick-source-workspace="pickSourceWorkspace"
        @view-full-csv="onViewFullCsv"
        @open-user-guide="onOpenUserGuide"
        @update:baselines="onBaselinesUpdate"
        @update:baseline-rows="onBaselineRows"
      />
      <ProfilingReport
        v-else-if="hostPack"
        :key="`host-${loadToken}-${preferRenderer}`"
        :title="title"
        :swimlane-model="hostPack.swimlaneModel ?? undefined"
        :report-model="hostPack.reportModel"
        :capabilities="hostPack.capabilities"
        :source="hostPack.source"
        :allow-html-export="true"
        :report-meta="reportMeta"
        :prefer-renderer="preferRenderer"
        :locale="locale"
        :theme="theme"
        :baselines="viewerBaselines"
        :baseline-rows="baselineRows"
        :pick-baseline-file="pickBaselineFile"
        :recent-baselines="DEMO_RECENT_BASELINES"
        :baseline-reports="baselineReports"
        :pick-source-workspace="pickSourceWorkspace"
        @view-full-csv="onViewFullCsv"
        @open-user-guide="onOpenUserGuide"
        @update:baselines="onBaselinesUpdate"
        @update:baseline-rows="onBaselineRows"
      />
      <div
        v-else-if="!error"
        class="playground__loading"
        data-testid="playground-loading"
      >
        <div class="playground__loading-frame">
          <div class="playground__loading-bar" />
          <div class="playground__loading-axis" />
          <div class="playground__loading-body" />
        </div>
        <p class="playground__loading-label">
          Loading report…
        </p>
      </div>
    </div>
  </main>
</template>

<style>
html,
body,
#app {
  margin: 0;
  height: 100%;
  background: #1f1f1f;
  color: #ddd;
  font-family: ui-sans-serif, system-ui, sans-serif;
}

.playground {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
}

.playground__chrome {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 10px;
  background: #1a1a1a;
  border-bottom: 1px solid #333;
  color: #ddd;
  font-size: 12px;
}

.playground__chrome[data-theme='light'] {
  background: #f3f3f3;
  border-bottom-color: #e0e0e0;
  color: #191919;
}

.playground__left {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

.playground__left a {
  color: #8ab4ff;
}

.playground__chrome[data-theme='light'] .playground__left a {
  color: #005fdb;
}

.playground__sep {
  opacity: 0.4;
}

.playground__locale {
  display: inline-flex;
  border: 1px solid #444;
  border-radius: 4px;
  overflow: hidden;
}

.playground__chrome[data-theme='light'] .playground__locale {
  border-color: #ccc;
}

.playground__locale-btn {
  appearance: none;
  margin: 0;
  padding: 2px 8px;
  border: 0;
  background: transparent;
  color: #aaa;
  font: inherit;
  cursor: pointer;
}

.playground__chrome[data-theme='light'] .playground__locale-btn {
  color: #666;
}

.playground__locale-btn--active {
  background: #333;
  color: #fff;
}

.playground__chrome[data-theme='light'] .playground__locale-btn--active {
  background: #e0e0e0;
  color: #191919;
}

.playground__file {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.playground__note {
  margin: 0;
  opacity: 0.7;
  white-space: nowrap;
}

.playground__error {
  margin: 0;
  color: #f88;
}

.playground__report {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
}

.playground__report > * {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
}

.playground__loading {
  display: flex;
  flex-direction: column;
  background: #1a1a1a;
}

.playground__loading-frame {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  opacity: 0.55;
}

.playground__loading-bar {
  flex: 0 0 36px;
  background: #242424;
  border-bottom: 1px solid #333;
}

.playground__loading-axis {
  flex: 0 0 45px;
  background: #222;
  border-bottom: 1px solid #333;
}

.playground__loading-body {
  flex: 1 1 auto;
  background:
    repeating-linear-gradient(
      to bottom,
      #1a1a1a 0,
      #1a1a1a 21px,
      #202020 21px,
      #202020 22px
    );
}

.playground__loading-label {
  flex: 0 0 auto;
  margin: 0;
  padding: 8px 12px;
  font-size: 12px;
  color: #9a9a9a;
  border-top: 1px solid #333;
}
</style>
