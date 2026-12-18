import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { isNpuRep, loadReportSource } from '../../src/index';
import * as adapters from '../../src/adapters';
import { MISSING_SOURCE_EMBED_PREFIX } from '../../src/adapters/sourceCorrelation/resolveSourceFile';
import App from '../../playground/App.vue';

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(() => new Promise(() => {})),
  newEditor: vi.fn(),
  newTextModel: vi.fn(),
  newTextModelFromLines: vi.fn(),
}));

const GELU_REP = resolve(__dirname, '../../data/gelu.npu-rep');
const GELU_SOURCE = '/demo/gelu_custom.cpp';

/**
 * The fixture is Git LFS: a checkout without the payload keeps a small text
 * pointer, so these cases skip instead of failing on a bad parse.
 */
function geluRepBytes(): Uint8Array | null {
  try {
    const bytes = new Uint8Array(readFileSync(GELU_REP));
    return isNpuRep(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

describe('PR-PLAYGROUND: gelu demo Source tab', () => {
  beforeEach(() => {
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('PR-PLAYGROUND-001: adapted gelu source is the embedded gelu_custom.cpp', () => {
    const bytes = geluRepBytes();
    if (!bytes) {
      console.info(
        '[playground] PR-PLAYGROUND-001 skipped: data/gelu.npu-rep is not the Git LFS payload',
      );
      return;
    }
    const file = loadReportSource(bytes).reportModel.sourceCorrelation?.files[0];
    expect(file?.path).toBe(GELU_SOURCE);
    expect(file?.text.startsWith(MISSING_SOURCE_EMBED_PREFIX)).toBe(false);
    expect(file?.text).toContain('#include "kernel_operator.h"');
  });

  it(
    'PR-PLAYGROUND-002: App gelu fixture shows the embedded source and keeps HTML export',
    { timeout: 30_000 },
    async () => {
      const bytes = geluRepBytes();
      if (!bytes) {
        console.info(
          '[playground] PR-PLAYGROUND-002 skipped: data/gelu.npu-rep is not the Git LFS payload',
        );
        return;
      }

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes.buffer })),
      );
      window.history.replaceState({}, '', '/?fixture=gelu');

      const wrapper = mount(App);
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(true);
        },
        { timeout: 10_000 },
      );

      expect(wrapper.find('[data-testid="export-html"]').exists()).toBe(true);
      await wrapper.get('[data-testid="tab-source"]').trigger('click');
      await flushPromises();
      await nextTick();

      expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe(GELU_SOURCE);
      expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="asm-empty"]').exists()).toBe(false);
      wrapper.unmount();
    },
  );
});
