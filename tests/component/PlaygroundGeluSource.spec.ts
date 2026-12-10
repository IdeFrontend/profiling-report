import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import {
  emptyReportViewModel,
  ProfilingReport,
  type PickSourceWorkspace,
  type SourceCorrelationModel,
} from '../../src/index';
import SourceView from '../../src/ui/SourceView/SourceView.vue';
import { t } from '../../src/i18n';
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

describe('PR-PLAYGROUND: gelu demo Source tab', () => {
  afterEach(() => {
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
    const pick = wrapper.get('[data-testid="source-view-workspace-pick"]');
    expect(pick.attributes('aria-label')).toBe(t('sourceWorkspacePick', 'en'));
    await pick.trigger('click');
    await flushPromises();

    // The pick fills the real file text: the card yields to the pane-bar pick.
    expect(pickSourceWorkspace).toHaveBeenCalledTimes(1);
    expect(pickSourceWorkspace.mock.calls[0]![0].map((request) => request.fileName)).toEqual([
      ...GELU_SOURCE_PATHS,
    ]);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    const model = wrapper.findComponent(SourceView).props('model') as SourceCorrelationModel;
    expect(model.files.map((file) => file.text)).toEqual(
      GELU_SOURCE_PATHS.map((path) => REAL_TEXTS[path]),
    );
    wrapper.unmount();
  });
});
