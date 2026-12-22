import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import {
  loadReportSource,
  ProfilingReport,
  type SourceCorrelationModel,
  type SwimlaneModel,
  type SwimThread,
} from '../../src/index';
import * as adapters from '../../src/adapters';
import SourceView from '../../src/ui/SourceView/SourceView.vue';
import App from '../../playground/App.vue';
import * as hydrateSampleRepModule from '../../playground/hydrateSampleRep';
import { hydrateSampleRep } from '../../playground/hydrateSampleRep';

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(() => new Promise(() => {})),
  newEditor: vi.fn(),
  newTextModel: vi.fn(),
  newTextModelFromLines: vi.fn(),
}));

const COMPUTE_REP = resolve(__dirname, '../../data/compute.npu-rep');
const EMULATE_REP = resolve(__dirname, '../../data/emulate.npu-rep');
const GELU_REP = resolve(__dirname, '../../data/gelu.npu-rep');
const SOURCE_MISSING_OBJDUMP_REP = resolve(
  __dirname,
  '../../data/source-missing-objdump.npu-rep',
);
const SOURCE_NONE_REP = resolve(__dirname, '../../data/source-none.npu-rep');

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

/**
 * Packs are Git LFS-backed: a checkout without payloads keeps a small text
 * pointer, so tests use `it.skipIf` only for that exact pointer. Every other
 * file returns raw bytes so corrupt fixtures fail parsing instead of being skipped.
 */
function readSource(path: string): Uint8Array | null {
  const bytes = new Uint8Array(readFileSync(path));
  const header = Buffer.from(bytes.subarray(0, LFS_POINTER_PREFIX.length)).toString('utf8');
  return header.startsWith(LFS_POINTER_PREFIX) ? null : bytes;
}

function stubFetch(source: Uint8Array) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () =>
      source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function findSwimCard(
  model: SwimlaneModel | null | undefined,
  pred: (card: { id: string; name: string; threads: SwimThread[] }) => boolean,
): { id: string; name: string; threads: SwimThread[] } | undefined {
  if (!model) return undefined;
  const top = model.processes.find((p) => pred(p));
  if (top) return top;
  if (model.processes.length !== 1) return undefined;
  const root = model.processes[0]!;
  for (const t of root.threads) {
    if (!t.children?.length) continue;
    const card = { id: t.id, name: t.name, threads: t.children };
    if (pred(card)) return card;
  }
  return undefined;
}

const computeBytes = readSource(COMPUTE_REP);
const emulateBytes = readSource(EMULATE_REP);
const geluBytes = readSource(GELU_REP);
const sourceMissingObjdumpBytes = readSource(SOURCE_MISSING_OBJDUMP_REP);
const sourceNoneBytes = readSource(SOURCE_NONE_REP);

describe('PR-PLAYGROUND #412 complete samples', () => {
  it('has checkout LFS payloads for all sample packs in CI', () => {
    if (!process.env.CI) return;
    const missing = [
      ...(computeBytes ? [] : [`compute: ${COMPUTE_REP}`]),
      ...(emulateBytes ? [] : [`emulate: ${EMULATE_REP}`]),
      ...(geluBytes ? [] : [`gelu: ${GELU_REP}`]),
      ...(sourceMissingObjdumpBytes ? [] : [`source-missing-objdump: ${SOURCE_MISSING_OBJDUMP_REP}`]),
      ...(sourceNoneBytes ? [] : [`source-none: ${SOURCE_NONE_REP}`]),
    ];
    expect(missing, 'Run scripts/checkout-lfs.sh before tests in CI').toEqual([]);
  });

  beforeEach(() => {
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.skipIf(!computeBytes)('compute pack adapts with compute surfaces', { timeout: 30_000 }, () => {
    const adapted = loadReportSource(computeBytes!);
    expect(adapted.reportModel.profile).not.toBe('emulate');
    expect(adapted.reportModel.speedOfLight).toBeUndefined();
    expect(adapted.capabilities).toEqual(
      expect.arrayContaining([
        'roofline',
        'hardwareDetails',
        'memoryDiagram',
        'memoryHeatmap',
        'dependencies',
        'sourceTab',
        'performanceHints',
      ]),
    );
    expect(adapted.operators?.length).toBeGreaterThan(1);
    expect(adapted.reportModel.operatorRows?.length).toBeGreaterThan(0);
    expect(adapted.reportModel.overviewSeries?.map((s) => s.id)).toEqual(
      expect.arrayContaining(['CUBE', 'VECTOR']),
    );
    expect(adapted.reportModel.computeTables?.map((t) => t.fileName)).toEqual(
      expect.arrayContaining([
        'PipeUtilizationHist.csv',
        'ArithmeticUtilization.csv',
        'ResourceConflictRatio.csv',
      ]),
    );
    expect(adapted.reportModel.memoryTables?.map((t) => t.fileName)).toEqual(
      expect.arrayContaining(['MemoryL0.csv', 'L2Cache.csv', 'Memory.csv', 'MemoryUB.csv']),
    );
    expect(adapted.reportModel.roofline).toBeDefined();
    expect(adapted.reportModel.memoryHeatmap).toBeDefined();
    expect(adapted.reportModel.hardwareDetails).toBeDefined();
    expect(adapted.reportModel.performanceHints?.length).toBeGreaterThan(0);
    expect(adapted.reportModel.sourceCorrelation?.mock).toBe(false);
    expect(adapted.reportModel.sourceCorrelation?.files.length).toBeGreaterThan(0);
    expect(adapted.reportModel.sourceCorrelation?.files.every((f) => f.text.length > 0)).toBe(true);
    expect(adapted.reportModel.sourceCorrelation?.assembly.lines.length).toBeGreaterThan(0);
    expect(adapted.timelineTraces?.map((trace) => trace.id)).toEqual(
      expect.arrayContaining(['communication', 'warpOccupy', 'pipeTrace']),
    );
    expect([...new Set(adapted.reportModel.pipeOccupancy.map((row) => row.side))].sort()).toEqual([
      'cube',
      'vector',
    ]);
    expect(
      adapted.reportModel.computeTables.find((table) => table.fileName === 'ArithmeticUtilization.csv')
        ?.blockIds.length,
    ).toBeGreaterThan(1);
    expect(adapted.reportModel.summary.taskDurationUs).toBeGreaterThan(0);
    expect(adapted.reportModel.computeCard).toBeDefined();
    expect(adapted.reportModel.bandwidthCards?.length).toBeGreaterThan(0);
    const computeOperatorIds = (adapted.operators ?? []).map((op) => op.id);
    expect(computeOperatorIds).toEqual(
      expect.arrayContaining(['op1.npu.rep', 'op2.npu.rep']),
    );
    for (const id of computeOperatorIds) {
      expect(adapted.operatorReports?.[id]?.reportModel).toBeDefined();
    }
    expect(adapted.operatorReports?.['op2.npu.rep']?.swimlaneModel).toBeNull();
    const hydrated = loadReportSource(hydrateSampleRep(computeBytes!));
    for (const id of computeOperatorIds) {
      expect(hydrated.operatorReports?.[id]?.reportModel).toBeDefined();
    }
    expect(hydrated.operatorReports?.['op1.npu.rep']?.swimlaneModel).not.toBeNull();
    expect(hydrated.operatorReports?.['op2.npu.rep']?.swimlaneModel).not.toBeNull();
    expect(
      hydrated.reportModel.memoryTopology?.plates?.some((plate) => plate.node === 'simt'),
    ).toBe(true);
    const heatmapTotals = computeOperatorIds.map((id) => {
      const heatmap = adapted.operatorReports?.[id]?.reportModel.memoryHeatmap;
      let total = 0;
      for (const unit of heatmap?.units ?? []) {
        for (const view of unit.views) {
          for (const block of view.blocks) total += block.accessCount;
        }
      }
      return total;
    });
    expect(heatmapTotals.every((total) => total > 0)).toBe(true);
    expect(new Set(heatmapTotals).size).toBe(heatmapTotals.length);
  });

  it.skipIf(!emulateBytes)('emulate pack adapts with real embedded source and SASS', () => {
    const adapted = loadReportSource(emulateBytes!);
    expect(adapted.reportModel.profile).toBe('emulate');
    expect(adapted.capabilities).toEqual(
      expect.arrayContaining([
        'dependencies',
        'archDiagram',
        'memoryHeatmap',
        'performanceHints',
        'roofline',
        'sourceTab',
      ]),
    );
    expect(adapted.reportModel.speedOfLight?.bars.length).toBeGreaterThan(0);
    expect(adapted.reportModel.roofline).toBeDefined();
    expect(adapted.reportModel.memoryHeatmap).toBeDefined();
    expect(adapted.reportModel.performanceHints?.length).toBeGreaterThan(0);
    const source = adapted.reportModel.sourceCorrelation!;
    expect(source.mock).toBe(false);
    expect(source.files.some((f) => f.path.startsWith('data/scripts/'))).toBe(false);
    const file = source.files.find((f) => f.path === '/demo/gelu_custom.cpp');
    expect(file).toBeDefined();
    expect(file!.text.length).toBeGreaterThan(100);
    expect(source.assembly.text.length).toBeGreaterThan(100);
    expect(source.assembly.lines.length).toBeGreaterThan(0);
    expect(source.assembly.metricsColumns.map((c) => c.id)).toEqual(
      expect.arrayContaining(['ubCrossInstructionBankConflicts', 'simdStallSampling']),
    );
    expect(adapted.timelineTraces).toEqual([
      { id: 'pipeTrace', embedName: 'core_0_tracing_report_0.json' },
    ]);
    const aicore = findSwimCard(adapted.swimlaneModel, (card) => card.id === 'p-aicore-utilization');
    expect(aicore?.name).toBe('AICore utilization');
    expect(aicore?.threads.map((thread) => thread.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
    const subCore = findSwimCard(adapted.swimlaneModel, (card) => card.id === 'p-subcore-util');
    expect(subCore?.name).toBe('Sub-Core utilization');
    expect(subCore?.threads.map((thread) => thread.name)).toEqual(['AIC', 'AIV0', 'AIV1']);
  });

  it.skipIf(!computeBytes)(
    'groups compute/emulate links and keeps the stress sample link',
    { timeout: 30_000 },
    async () => {
      const source = computeBytes!;
      const fetchMock = stubFetch(source);
      // happy-dom cannot mount the hydrated ~150k-event op2 swimlane; keep the
      // switcher mount cheap and lock hydration in the adapt test above.
      const hydrateSpy = vi
        .spyOn(hydrateSampleRepModule, 'hydrateSampleRep')
        .mockImplementation((input) => (input instanceof Uint8Array ? input : new Uint8Array(input)));
      window.history.replaceState({}, '', '/?fixture=compute');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="profiling-report"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(wrapper.find('[data-testid="tab-overview"]').exists()).toBe(true);
      expect(fetchMock).toHaveBeenCalledWith('/data/compute.npu-rep', { cache: 'no-store' });
      expect(hydrateSpy).toHaveBeenCalled();
      const reportSource = wrapper.findComponent(ProfilingReport).props('source') as ArrayBuffer;
      expect(new Uint8Array(reportSource)).toEqual(source);

      const compute = wrapper.get('[data-testid="switcher-compute"]');
      expect(compute.findAll('a')).toHaveLength(1);
      expect(compute.get('a').attributes('href')).toBe('/?fixture=compute');
      expect(compute.get('a').text()).toContain('compute');
      expect(compute.find('.playground__group-label').exists()).toBe(false);
      expect(compute.text()).toBe('compute.npu-rep');
      const emulate = wrapper.get('[data-testid="switcher-emulate"]');
      expect(emulate.findAll('a')).toHaveLength(1);
      expect(emulate.get('a').attributes('href')).toBe('/?fixture=emulate');
      expect(emulate.get('a').text()).toContain('emulate');
      expect(emulate.find('.playground__group-label').exists()).toBe(false);
      expect(emulate.text()).toBe('emulate.npu-rep');

      const stress = wrapper.get('[data-testid="fixture-stress"]');
      expect(stress.attributes('href')).toContain('fixture=stress');
      expect(stress.attributes('href')).toContain('scale=medium');
      const missingObjdump = wrapper.get('[data-testid="fixture-source-missing-objdump"]');
      expect(missingObjdump.attributes('href')).toBe('/?fixture=source-missing-objdump');
      expect(missingObjdump.text()).toBe('source-missing-objdump');
      const sourceNone = wrapper.get('[data-testid="fixture-source-none"]');
      expect(sourceNone.attributes('href')).toBe('/?fixture=source-none');
      expect(sourceNone.text()).toBe('source-none');
      for (const removed of [
        'fixture-sample',
        'fixture-rep',
        'fixture-example',
        'fixture-npu160',
        'fixture-gelu',
        'fixture-gelu-workspace',
        'fixture-aicore-util',
        'fixture-simd-bank-conflicts',
        'fixture-gather-2d',
        'fixture-roofline-multi',
        'fixture-simt-roofline',
        'fixture-source-diff',
        'fixture-exp',
        'fixture-ffn-dense',
        'fixture-deps',
        'baselines-link',
        'switcher-secondary',
        'stress-small',
        'stress-medium',
        'stress-large',
        'stress-lanes',
        'renderer-webgl',
        'renderer-canvas',
      ]) {
        expect(wrapper.find(`[data-testid="${removed}"]`).exists()).toBe(false);
      }
      expect(wrapper.find('[data-testid="locale-zh"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="locale-en"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="open-file"]').exists()).toBe(true);
      wrapper.unmount();
    },
  );

  it.skipIf(!emulateBytes)(
    'loads emulate through its query route without placeholder masking',
    { timeout: 60_000 },
    async () => {
      const source = emulateBytes!;
      const fetchMock = stubFetch(source);
      window.history.replaceState({}, '', '/?fixture=emulate');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(fetchMock).toHaveBeenCalledWith('/data/emulate.npu-rep', { cache: 'no-store' });

      await wrapper.get('[data-testid="tab-source"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="source-view"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe(
        '/demo/gelu_custom.cpp',
      );
      const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
      expect(model.mock).toBe(false);
      expect(model.files[0]?.path).toBe('/demo/gelu_custom.cpp');
      expect(model.files[0]?.text.length).toBeGreaterThan(100);
      expect(model.assembly.text.length).toBeGreaterThan(100);
      expect(wrapper.text()).not.toContain('data/scripts/unpack_rep.py');
      expect(wrapper.text()).not.toContain('gelu.README.md');
      wrapper.unmount();
    },
  );

  it.skipIf(!geluBytes)(
    'loads gelu through its query route with real packed source and SASS',
    { timeout: 60_000 },
    async () => {
      const source = geluBytes!;
      const fetchMock = stubFetch(source);
      window.history.replaceState({}, '', '/?fixture=gelu');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(fetchMock).toHaveBeenCalledWith('/data/gelu.npu-rep', { cache: 'no-store' });
      await wrapper.get('[data-testid="tab-source"]').trigger('click');
      await flushPromises();
      const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
      expect(model.mock).toBe(false);
      const file = model.files.find((f) => f.path === '/demo/gelu_custom.cpp');
      expect(file).toBeDefined();
      expect(file!.text.length).toBeGreaterThan(100);
      expect(model.assembly.text.length).toBeGreaterThan(100);
      expect(model.files.some((f) => f.path.startsWith('data/scripts/'))).toBe(false);
      wrapper.unmount();
    },
  );

  it.skipIf(!sourceMissingObjdumpBytes)(
    'loads source-missing-objdump with placeholder source and assembly',
    { timeout: 60_000 },
    async () => {
      const source = sourceMissingObjdumpBytes!;
      const fetchMock = stubFetch(source);
      window.history.replaceState({}, '', '/?fixture=source-missing-objdump');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(fetchMock).toHaveBeenCalledWith('/data/source-missing-objdump.npu-rep', {
        cache: 'no-store',
      });
      await wrapper.get('[data-testid="tab-source"]').trigger('click');
      await flushPromises();
      const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
      expect(model.mock).toBe(false);
      expect(model.files.length).toBeGreaterThan(0);
      const sparse = model.files.find((f) => f.sparse === true);
      expect(sparse).toBeDefined();
      expect(sparse!.text).toContain('__global__ void gather_2d_custom(');
      expect(model.files.some((f) => f.text.includes('// missing source embed:'))).toBe(false);
      expect(model.assembly.text.length).toBeGreaterThan(0);
      expect(model.assembly.lines.length).toBeGreaterThan(0);
      wrapper.unmount();
    },
  );

  it.skipIf(!sourceNoneBytes)(
    'loads source-none without the source tab',
    { timeout: 60_000 },
    async () => {
      const source = sourceNoneBytes!;
      const fetchMock = stubFetch(source);
      window.history.replaceState({}, '', '/?fixture=source-none');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="profiling-report"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(fetchMock).toHaveBeenCalledWith('/data/source-none.npu-rep', { cache: 'no-store' });
      expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(false);
      wrapper.unmount();
    },
  );
});
