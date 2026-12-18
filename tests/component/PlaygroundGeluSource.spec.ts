import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { SourceCorrelationModel } from '../../src/index';
import * as adapters from '../../src/adapters';
import SourceView from '../../src/ui/SourceView/SourceView.vue';
import App from '../../playground/App.vue';

// Boot never settles: the Source pane only paints the placeholder card here, and a
// pending pool avoids the real editor tearing down after the test environment ends.
vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(() => new Promise(() => {})),
  newEditor: vi.fn(),
  newTextModel: vi.fn(),
  newTextModelFromLines: vi.fn(),
}));

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

const GELU_REP = resolve(__dirname, '../../data/gelu.npu-rep');

/**
 * The fixture is Git LFS: a checkout without the payload keeps a small text
 * pointer, so the App mount case skips only that exact pointer. Every other
 * file returns raw bytes so corrupt fixtures fail parsing.
 */
function geluRepBytes(): Uint8Array | null {
  const bytes = new Uint8Array(readFileSync(GELU_REP));
  const header = Buffer.from(bytes.subarray(0, LFS_POINTER_PREFIX.length)).toString('utf8');
  return header.startsWith(LFS_POINTER_PREFIX) ? null : bytes;
}

describe('PR-PLAYGROUND: gelu demo Source tab', () => {
  beforeEach(() => {
    // The App mount passes raw bytes; skip sql.js wasm init that outlives teardown.
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it(
    'PR-PLAYGROUND-002: App mounts the gelu fixture with its real packed source and SASS',
    { timeout: 30_000 },
    async () => {
      const bytes = geluRepBytes();
      if (!bytes) {
        console.info(
          '[playground] PR-PLAYGROUND-002 skipped: data/gelu.npu-rep is not the Git LFS payload',
        );
        return;
      }
      console.info(
        '[playground] PR-PLAYGROUND-002 running: data/gelu.npu-rep LFS payload present',
      );

      // App reads the query at setup and fetches the fixture URL on mount.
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
      expect(wrapper.find('[data-testid="source-view"]').exists()).toBe(true);

      const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
      expect(model.mock).toBe(false);
      const file = model.files.find((f) => f.path === '/demo/gelu_custom.cpp');
      expect(file).toBeDefined();
      expect(file!.text.length).toBeGreaterThan(100);
      expect(model.assembly.text.length).toBeGreaterThan(100);
      expect(model.files.some((f) => f.path.startsWith('data/scripts/'))).toBe(false);
      expect(wrapper.text()).not.toContain('data/scripts/unpack_rep.py');
      wrapper.unmount();
    },
  );
});
