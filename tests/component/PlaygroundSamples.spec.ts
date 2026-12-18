import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { loadReportSource, ProfilingReport, type SourceCorrelationModel } from '../../src/index';
import * as adapters from '../../src/adapters';
import SourceView from '../../src/ui/SourceView/SourceView.vue';
import App from '../../playground/App.vue';

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(() => new Promise(() => {})),
  newEditor: vi.fn(),
  newTextModel: vi.fn(),
  newTextModelFromLines: vi.fn(),
}));

const COMPUTE_REP = resolve(__dirname, '../../data/compute.npu-rep');
const EMULATE_REP = resolve(__dirname, '../../data/emulate.npu-rep');
const GELU_REP = resolve(__dirname, '../../data/gelu.npu-rep');

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

/**
 * Packs are Git LFS-backed: a checkout without payloads keeps a small text
 * pointer, so tests skip only that exact pointer. Every other file returns
 * raw bytes so corrupt fixtures fail parsing instead of being skipped.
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

describe('PR-PLAYGROUND #412 complete samples', () => {
  beforeEach(() => {
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('compute pack adapts with compute surfaces', () => {
    const bytes = readSource(COMPUTE_REP);
    if (!bytes) {
      console.info('[playground] compute pack test skipped: data/compute.npu-rep is not the Git LFS payload');
      return;
    }
    const adapted = loadReportSource(bytes);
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
  });

  it('emulate pack adapts with real embedded source and SASS', () => {
    const bytes = readSource(EMULATE_REP);
    if (!bytes) {
      console.info('[playground] emulate pack test skipped: data/emulate.npu-rep is not the Git LFS payload');
      return;
    }
    const adapted = loadReportSource(bytes);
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
  });

  it(
    'groups compute/emulate links and keeps secondary smoke controls',
    { timeout: 30_000 },
    async () => {
      const source = readSource(COMPUTE_REP);
      if (!source) {
        console.info('[playground] compute route test skipped: data/compute.npu-rep is not the Git LFS payload');
        return;
      }
      const fetchMock = stubFetch(source);
      window.history.replaceState({}, '', '/?fixture=compute');
      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="profiling-report"]').exists()).toBe(true);
        },
        { timeout: 30_000 },
      );
      expect(fetchMock).toHaveBeenCalledWith('/data/compute.npu-rep', { cache: 'no-store' });
      const reportSource = wrapper.findComponent(ProfilingReport).props('source') as ArrayBuffer;
      expect(new Uint8Array(reportSource)).toEqual(source);

      const compute = wrapper.get('[data-testid="switcher-compute"]');
      expect(compute.findAll('a')).toHaveLength(1);
      expect(compute.get('a').attributes('href')).toBe('/?fixture=compute');
      expect(compute.get('a').text()).toContain('compute');
      const emulate = wrapper.get('[data-testid="switcher-emulate"]');
      expect(emulate.findAll('a')).toHaveLength(1);
      expect(emulate.get('a').attributes('href')).toBe('/?fixture=emulate');
      expect(emulate.get('a').text()).toContain('emulate');

      const secondary = wrapper.get('[data-testid="switcher-secondary"]');
      expect(secondary.get('[data-testid="fixture-ffn-dense"]').attributes('href')).toBe(
        '/?fixture=ffn_dense',
      );
      expect(secondary.get('[data-testid="fixture-deps"]').attributes('href')).toBe('/?fixture=deps');
      expect(secondary.get('[data-testid="fixture-stress"]').attributes('href')).toContain(
        'fixture=stress',
      );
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
      ]) {
        expect(wrapper.find(`[data-testid="${removed}"]`).exists()).toBe(false);
      }
      expect(wrapper.find('[data-testid="stress-small"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="renderer-webgl"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="locale-en"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="open-file"]').exists()).toBe(true);
      wrapper.unmount();
    },
  );

  it(
    'loads emulate through its query route without placeholder masking',
    { timeout: 60_000 },
    async () => {
      const source = readSource(EMULATE_REP);
      if (!source) {
        console.info('[playground] emulate route test skipped: data/emulate.npu-rep is not the Git LFS payload');
        return;
      }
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

  it(
    'loads gelu through its query route with real packed source and SASS',
    { timeout: 60_000 },
    async () => {
      const source = readSource(GELU_REP);
      if (!source) {
        console.info('[playground] gelu route test skipped: data/gelu.npu-rep is not the Git LFS payload');
        return;
      }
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
});
