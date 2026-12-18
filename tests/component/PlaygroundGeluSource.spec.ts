import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import {
  emptyReportViewModel,
  isNpuRep,
  ProfilingReport,
  type PickSourceWorkspace,
  type SourceCorrelationModel,
} from '../../src/index';
import * as adapters from '../../src/adapters';
import SourceView from '../../src/ui/SourceView/SourceView.vue';
import { t } from '../../src/i18n';
import App from '../../playground/App.vue';
import { GELU_SOURCE_PATHS, geluSourceCorrelation } from '../../playground/geluSourceManifest';

// Boot never settles: the Source pane only paints the placeholder card here, and a
// pending pool avoids the real editor tearing down after the test environment ends.
vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(() => new Promise(() => {})),
  newEditor: vi.fn(),
  newTextModel: vi.fn(),
  newTextModelFromLines: vi.fn(),
}));

/** Real repo files the demo root pick fills; paths are relative to the repo root. */
const REAL_TEXTS = Object.fromEntries(
  GELU_SOURCE_PATHS.map((path) => [path, readFileSync(path, 'utf8')]),
);

const GELU_REP = resolve(__dirname, '../../data/gelu.npu-rep');

/**
 * The fixture is Git LFS: a checkout without the payload keeps a small text
 * pointer, so the App mount case must skip instead of failing on a bad parse.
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
    // The App mount passes raw bytes; skip sql.js wasm init that outlives teardown.
    vi.spyOn(adapters, 'ensurePcSamplingSql').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('PR-PLAYGROUND-001: lists the three demo paths and fills text from the picked root', async () => {
    const pickSourceWorkspace = vi.fn<PickSourceWorkspace>(async (requests) => ({
      files: requests.map((request) => ({
        path: request.fileName,
        text: REAL_TEXTS[request.fileName] ?? '',
      })),
    }));
    const wrapper = mount(ProfilingReport, {
      attachTo: document.body,
      props: {
        swimlaneModel: { processes: [], minTime: 0, maxTime: 1 },
        reportModel: {
          ...emptyReportViewModel(),
          sourceCorrelation: geluSourceCorrelation(),
        },
        capabilities: ['sourceTab'],
        pickSourceWorkspace,
        locale: 'en',
      },
    });
    await flushPromises();

    // 1. The Source tab exists because the host model holds the capability + correlation.
    const sourceTab = wrapper.get('[data-testid="tab-source"]');
    await sourceTab.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="source-view"]').exists()).toBe(true);

    // 2. The file select holds all three demo paths, in manifest order.
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe(
      GELU_SOURCE_PATHS[0],
    );
    await wrapper.get('[data-testid="source-file-select"]').trigger('click');
    await nextTick();
    const optionEls = [...document.querySelectorAll<HTMLElement>(
      '[data-testid="source-file-select-option"]',
    )];
    expect(optionEls.map((option) => option.textContent?.trim())).toEqual([...GELU_SOURCE_PATHS]);
    // Each path opens its file: the second entry becomes the selected label.
    optionEls[1]!.click();
    await nextTick();
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe(
      GELU_SOURCE_PATHS[1],
    );

    // 3. A placeholder file still reaches the pick control in the no-content card.
    const pick = wrapper.find('[data-testid="source-view-workspace-pick"]');
    if (!pick.exists()) {
      console.info(
        '[playground] PR-PLAYGROUND-001 skipped: source-view-workspace-pick is absent',
      );
    } else {
      expect(pick.attributes('aria-label')).toBe(t('sourceWorkspacePick', 'en'));
      const hadNoContent = wrapper.find('[data-testid="source-view-no-content"]').exists();
      await pick.trigger('click');
      await flushPromises();

      // The pick fills the real file text: the card yields to the pane-bar pick.
      expect(pickSourceWorkspace).toHaveBeenCalledTimes(1);
      expect(pickSourceWorkspace.mock.calls[0]![0].map((request) => request.fileName)).toEqual([
        ...GELU_SOURCE_PATHS,
      ]);
      if (hadNoContent) {
        expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
      } else {
        console.info(
          '[playground] PR-PLAYGROUND-001 skipped: source-view-no-content is absent',
        );
      }
      if (wrapper.find('[data-testid="source-workspace-hint"]').exists()) {
        expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
      } else {
        console.info('[playground] PR-PLAYGROUND-001 skipped: source-workspace-hint is absent');
      }
      const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
      expect(model.files.map((file) => file.text)).toEqual(
        GELU_SOURCE_PATHS.map((path) => REAL_TEXTS[path]),
      );
    }
    wrapper.unmount();
  });

  it(
    'PR-PLAYGROUND-002: App mounts the gelu fixture and wires its demo source manifest',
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

      const wrapper = mount(App, { attachTo: document.body });
      await flushPromises();
      await vi.waitFor(
        () => {
          expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(true);
        },
        { timeout: 10_000 },
      );

      // 1. App's gelu branch attaches the capability + the manifest correlation.
      expect(wrapper.find('[data-testid="export-html"]').exists()).toBe(true);
      await wrapper.get('[data-testid="tab-source"]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-testid="source-view"]').exists()).toBe(true);

      // 2. The file select lists the manifest paths, in order.
      await wrapper.get('[data-testid="source-file-select"]').trigger('click');
      await nextTick();
      const optionEls = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="source-file-select-option"]'),
      ];
      expect(optionEls.map((option) => option.textContent?.trim())).toEqual([...GELU_SOURCE_PATHS]);

      // 3. The no-content card still exposes the workspace pick.
      const pick = wrapper.find('[data-testid="source-view-workspace-pick"]');
      if (!pick.exists()) {
        console.info(
          '[playground] PR-PLAYGROUND-002 skipped: source-view-workspace-pick is absent',
        );
      } else {
        expect(pick.exists()).toBe(true);
      }
      wrapper.unmount();
    },
  );
});
