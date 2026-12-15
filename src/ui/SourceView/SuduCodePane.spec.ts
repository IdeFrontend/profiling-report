import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { mockSourceCorrelation } from '../../adapters/sourceCorrelation/mockSourceCorrelation';
import { t } from '../../i18n';
import type { SourceFileModel } from '../../domain/types';
import SuduCodePane from './SuduCodePane.vue';
import type { SuduApi, SuduWorkerPool } from './suduRuntime';

const runtime = vi.hoisted(() => ({
  loadSuduApi: vi.fn(),
  getSuduWorkerPool: vi.fn(),
  resetSuduRuntimeForTests: vi.fn(),
}));

vi.mock('./suduRuntime', () => runtime);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeSuduApi(): SuduApi {
  const editor = {
    setVScrollVisible: vi.fn(),
    setModel: vi.fn(),
    setVScrollListener: vi.fn(),
    setCaretListener: vi.fn(),
    setPosition: vi.fn(),
    getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
    revealLine: vi.fn(),
    focus: vi.fn(),
    highlightRanges: vi.fn(),
    selectNextRange: vi.fn(),
    selectPrevRange: vi.fn(),
    setTheme: vi.fn(),
    hasFocus: vi.fn(() => false),
    dispose: vi.fn(),
    getDevicePixelRatio: () => 1,
    getLineHeight: () => 18,
    getEditorHeight: () => 200,
    getMaxVScrollPos: () => 0,
    getNumLines: () => 10,
    getFontSize: () => 12,
    getFontFamily: () => 'monospace',
    getVScrollPos: () => 0,
    setVScrollPos: vi.fn(),
  };
  return {
    newEditor: vi.fn(() => editor),
    newTextModel: vi.fn(() => ({ dispose: vi.fn() })),
    newTextModelFromLines: vi.fn(() => ({ dispose: vi.fn() })),
  } as unknown as SuduApi;
}

const placeholder = (file: SourceFileModel): SourceFileModel => ({
  ...file,
  text: '// missing source embed: /home/build/k.asc\n',
});

describe('SuduCodePane boot', () => {
  beforeEach(() => {
    runtime.loadSuduApi.mockReset();
    runtime.getSuduWorkerPool.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('PR-SOURCE-043: a placeholder during an in-flight boot clears the spinner and a later file boots', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const api = deferred<SuduApi>();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockReturnValue(api.promise);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    // Boot is parked on loadSuduApi.
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);

    // A row queued for the old file must not return on the next real file.
    (wrapper.vm as unknown as { setLine: (line: number) => string }).setLine(99);
    // The placeholder drops the editor host before the pool resolves.
    await wrapper.setProps({ file: placeholder(file) });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    // The placeholder clears the caret document for the parent (PR-SOURCE-043).
    expect(wrapper.emitted('update:caretDoc')).toEqual([[null]]);

    // The late boot finds no host and must not paint the spinner over the card.
    const fake = fakeSuduApi();
    api.resolve(fake);
    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(vi.mocked(fake.newEditor)).not.toHaveBeenCalled();

    // A later real file boots on the same pane.
    await wrapper.setProps({ file });
    await flushPromises();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await flushPromises();
    expect(vi.mocked(fake.newEditor)).toHaveBeenCalledTimes(1);
    // The row queued before the swap must not return on the next real file.
    const editor = vi.mocked(fake.newEditor).mock.results[0]!.value as {
      setPosition: ReturnType<typeof vi.fn>;
    };
    expect(editor.setPosition).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SOURCE-043b: a placeholder after a failed boot clears the error and shows the card', async () => {
    const file = reactive({ ...mockSourceCorrelation().files[0]! });
    const fake = fakeSuduApi();
    vi.mocked(fake.newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(true);

    // In-place text resolution flips `missingSource` without changing `file`, so
    // the file watcher and its boot do not run.
    file.text = '// missing source embed: /home/build/k.asc\n';
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-043h: a focused host moves focus to the fallback when newEditor throws', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    vi.mocked(fake.newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const host = wrapper.get('[data-testid="sudu-editor-host"]').element as HTMLElement;
    host.setAttribute('tabindex', '-1');
    host.focus();
    expect(document.activeElement).toBe(host);

    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    const fallback = wrapper.get('[data-testid="sudu-fallback"]');
    expect(fallback.attributes('tabindex')).toBe('0');
    expect(fallback.attributes('role')).toBe('group');
    const labelId = fallback.attributes('aria-labelledby')!;
    expect(wrapper.get(`[id="${labelId}"]`).text()).toBe('boot failed');
    expect(document.activeElement).toBe(fallback.element);
    wrapper.unmount();
  });

  it('PR-SOURCE-043j: the fallback retry clears the boot error and reboots', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    vi.mocked(fake.newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js', locale: 'en' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(true);
    expect(wrapper.emitted('update:loadError')?.at(-1)).toEqual(['boot failed']);
    const retry = wrapper.get('[data-testid="sudu-boot-retry"]');
    expect(retry.text()).toBe(t('sourceRetryBoot', 'en'));
    expect(t('sourceRetryBoot', 'zh-CN')).not.toBe('sourceRetryBoot');
    expect(retry.attributes('aria-label')).toBe(t('sourceRetryBoot', 'en'));

    await retry.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.emitted('update:loadError')?.at(-1)).toEqual([null]);
    expect(vi.mocked(fake.newEditor)).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('PR-SOURCE-043k: a retry keeps the spinner and aria-busy until the pool lands, then focuses the host', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    vi.mocked(fake.newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const retryPool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool
      .mockResolvedValueOnce({ getNumThreads: () => 3 } as unknown as SuduWorkerPool)
      .mockReturnValueOnce(retryPool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const retry = wrapper.get('[data-testid="sudu-boot-retry"]');
    (retry.element as HTMLElement).focus();
    await retry.trigger('click');
    await flushPromises();
    // The error cleared, so the button is gone; the pane must still show it is busy.
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('true');

    retryPool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    await nextTick();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(wrapper.get('[data-testid="sudu-editor-host"]').element);
    wrapper.unmount();
  });

  it('PR-SOURCE-043m: boot does not reclaim focus moved to an external control', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const host = wrapper.get('[data-testid="sudu-editor-host"]').element as HTMLElement;
    host.focus();
    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();

    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    await nextTick();

    expect(document.activeElement).toBe(outside);
    expect(vi.mocked(fake.newEditor).mock.results[0]?.value.focus).not.toHaveBeenCalled();
    outside.remove();
    wrapper.unmount();
  });

  it('PR-SOURCE-043l: a failed retry moves focus back to the fallback', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    vi.mocked(fake.newEditor)
      .mockImplementationOnce(() => {
        throw new Error('boot failed');
      })
      .mockImplementationOnce(() => {
        throw new Error('retry failed');
      });
    runtime.loadSuduApi.mockResolvedValue(fake);
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const retry = wrapper.get('[data-testid="sudu-boot-retry"]');
    (retry.element as HTMLElement).focus();
    await retry.trigger('click');
    await flushPromises();
    await nextTick();
    expect(wrapper.get('[data-testid="sudu-fallback"]').text()).toContain('retry failed');    expect(document.activeElement).toBe(wrapper.get('[data-testid="sudu-fallback"]').element);
    wrapper.unmount();
  });

  it('PR-SOURCE-042: two failed boot imports still reach the editor on the third try', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const fake = fakeSuduApi();
    runtime.loadSuduApi
      .mockRejectedValueOnce(new Error('first import failed'))
      .mockRejectedValueOnce(new Error('second import failed'))
      .mockResolvedValueOnce(fake);
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').text()).toContain('first import failed');
    await wrapper.get('[data-testid="sudu-boot-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').text()).toContain('second import failed');
    await wrapper.get('[data-testid="sudu-boot-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SOURCE-043d: a placeholder while the pool is pending keeps the card and boots no editor', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const api = deferred<SuduApi>();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockReturnValue(api.promise);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);

    // Resolve only the API: boot stays parked on the pool.
    const fake = fakeSuduApi();
    api.resolve(fake);
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);

    await wrapper.setProps({ file: placeholder(file) });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    // The placeholder clears the caret document for the parent (PR-SOURCE-043d).
    expect(wrapper.emitted('update:caretDoc')).toEqual([[null]]);

    // The late pool must not boot the editor under the card.
    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(vi.mocked(fake.newEditor)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-SOURCE-043g: an in-place placeholder flip while the API is pending clears the spinner', async () => {
    const file = reactive({ ...mockSourceCorrelation().files[0]! });
    const api = deferred<SuduApi>();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockReturnValue(api.promise);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('true');

    // In-place text resolution flips `missingSource` without changing `file`.
    file.text = '// missing source embed: /home/build/k.asc\n';
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('false');
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);

    // The delayed boot must not paint the spinner back over the card.
    api.resolve(fakeSuduApi());
    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SOURCE-038: a same-object flip back to real text boots the editor', async () => {
    const realText = mockSourceCorrelation().files[0]!.text;
    const file = reactive({ ...mockSourceCorrelation().files[0]! });
    const fake = fakeSuduApi();
    const api = deferred<SuduApi>();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockReturnValue(api.promise);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
    });
    await flushPromises();
    // The first real boot parks on the API while the placeholder replaces it.
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    file.text = '// missing source embed: /home/build/k.asc\n';
    await flushPromises();
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);

    // The file object is unchanged, so only the placeholder watcher can flip it back.
    file.text = realText;
    await flushPromises();
    // The parked boot has not landed: the overlay must own the real plane again.
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('true');

    api.resolve(fake);
    pool.resolve({ getNumThreads: () => 3 } as unknown as SuduWorkerPool);
    await flushPromises();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await flushPromises();
    expect(vi.mocked(fake.newEditor)).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="sudu-code-pane"]').attributes('aria-busy')).toBe('false');
    wrapper.unmount();
  });

  it('PR-SOURCE-043e: a late pool rejection after the placeholder swap keeps the card', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const api = deferred<SuduApi>();
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockReturnValue(api.promise);
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
    });
    await flushPromises();

    // The API arrives, then the placeholder drops the pane before the pool settles.
    api.resolve(fakeSuduApi());
    await flushPromises();
    await wrapper.setProps({ file: placeholder(file) });
    await flushPromises();

    // The failure belongs to the replaced file and must not hide the card.
    pool.reject(new Error('pool failed'));
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-SOURCE-043f: a focused canvas moves focus to the no-content card', async () => {
    const file = mockSourceCorrelation().files[0]!;
    runtime.loadSuduApi.mockResolvedValue(fakeSuduApi());
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const host = wrapper.get('[data-testid="sudu-editor-host"]').element as HTMLElement;
    // The canvas is programmatically focusable, so removing it would drop focus.
    host.setAttribute('tabindex', '-1');
    host.focus();
    expect(document.activeElement).toBe(host);

    await wrapper.setProps({ file: placeholder(file) });
    await flushPromises();
    const card = wrapper.get('[data-testid="source-view-no-content"]');
    expect(card.attributes('tabindex')).toBe('-1');
    expect(card.attributes('role')).toBe('group');
    const hint = card.get('.pr-sudu-pane__empty-hint');
    expect(card.attributes('aria-labelledby')).toBe(hint.attributes('id'));
    expect(document.activeElement).toBe(card.element);
    wrapper.unmount();
  });

  it('PR-SOURCE-017: a metric divider cancels its pointerdown default action', async () => {
    const file = mockSourceCorrelation().files[0]!;
    runtime.loadSuduApi.mockResolvedValue(fakeSuduApi());
    runtime.getSuduWorkerPool.mockResolvedValue({
      getNumThreads: () => 3,
    } as unknown as SuduWorkerPool);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js' },
      attachTo: document.body,
    });
    await flushPromises();
    const handle = wrapper.get('[data-testid="source-col-resize"]');
    const event = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 100,
      pointerId: 1,
    });
    handle.element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-045a: an English locale labels the Sudu status, not the spinner', async () => {
    const file = mockSourceCorrelation().files[0]!;
    const pool = deferred<SuduWorkerPool>();
    runtime.loadSuduApi.mockResolvedValue(fakeSuduApi());
    runtime.getSuduWorkerPool.mockReturnValue(pool.promise);
    const wrapper = mount(SuduCodePane, {
      props: { file, workerUrl: '/sudu/worker.js', locale: 'en' },
    });
    await flushPromises();
    const status = wrapper.get('[data-testid="sudu-loading"]');
    expect(status.attributes('role')).toBe('status');
    expect(status.attributes('aria-label')).toBeUndefined();
    expect(status.text()).toBe('Loading');
    expect(wrapper.get('.pr-sudu-pane__spinner').attributes('aria-label')).toBeUndefined();
    await wrapper.get('[data-testid="sudu-editor-host"]').trigger('contextmenu');
    const copy = document.querySelector('[data-testid="sudu-context-copy"]');
    expect(copy?.textContent?.trim()).toBe('Copy');
    wrapper.unmount();
  });
});
