import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { mockSourceCorrelation } from '../../adapters/sourceCorrelation/mockSourceCorrelation';
import type { SourceCorrelationModel, SourceFileModel } from '../../domain/types';
import { t } from '../../i18n';
import { DEFAULT_USER_GUIDE_URL, DEFAULT_USER_GUIDE_URL_EN } from '../userGuide';
import AsmTablePane from './AsmTablePane.vue';
import SourceView from './SourceView.vue';
import SuduCodePane from './SuduCodePane.vue';
import { resetSuduRuntimeForTests } from './suduRuntime';

vi.mock('@sudu-ide/code-review', () => ({
  newWorkerPool: vi.fn(async () => ({ getNumThreads: () => 3 })),
  // Mirror real Sudu: setPosition notifies setCaretListener when the line changes.
  newEditor: vi.fn(() => {
    let caretListener: ((lineNumber: number) => void) | null = null;
    let position = { lineNumber: 1, column: 1 };
    let highlights: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    }[] = [];
    const selectRange = (range: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    }) => {
      const prev = position.lineNumber;
      position = { lineNumber: range.startLineNumber, column: range.startColumn };
      if (caretListener && position.lineNumber !== prev) caretListener(position.lineNumber);
    };
    return {
      // Real Sudu setModel resets lastNotifiedCaretLine and always notifies line 1.
      setModel: vi.fn(() => {
        position = { lineNumber: 1, column: 1 };
        caretListener?.(1);
      }),
      setVScrollListener: vi.fn(),
      setVScrollVisible: vi.fn(),
      setCaretListener: vi.fn((cb: ((lineNumber: number) => void) | null) => {
        caretListener = cb;
      }),
      setPosition: vi.fn((pos: { lineNumber: number; column: number }) => {
        const prev = position.lineNumber;
        position = pos;
        if (caretListener && pos.lineNumber !== prev) caretListener(pos.lineNumber);
      }),
      getPosition: vi.fn(() => position),
      revealLine: vi.fn(),
      revealLineInCenter: vi.fn(),
      focus: vi.fn(),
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
      highlightRanges: vi.fn(
        (
          ranges: {
            startLineNumber: number;
            startColumn: number;
            endLineNumber: number;
            endColumn: number;
          }[] | null,
        ) => {
          highlights = ranges ? [...ranges] : [];
        },
      ),
      selectNextRange: vi.fn(() => {
        const next = highlights.find(
          (r) =>
            r.startLineNumber > position.lineNumber ||
            (r.startLineNumber === position.lineNumber && r.startColumn > position.column),
        );
        if (next) selectRange(next);
      }),
      selectPrevRange: vi.fn(() => {
        for (let i = highlights.length - 1; i >= 0; i--) {
          const r = highlights[i]!;
          if (
            r.startLineNumber < position.lineNumber ||
            (r.startLineNumber === position.lineNumber && r.startColumn < position.column)
          ) {
            selectRange(r);
            return;
          }
        }
      }),
      selectAndReveal: vi.fn(
        (
          range: {
            startLineNumber: number;
            startColumn: number;
            endLineNumber: number;
            endColumn: number;
          },
        ) => {
          selectRange(range);
        },
      ),
    };
  }),
  newTextModel: vi.fn(() => ({ dispose: vi.fn() })),
  newTextModelFromLines: vi.fn(() => ({ dispose: vi.fn() })),
}));

async function pickNavigate(
  wrapper: { get: (sel: string) => { trigger: (ev: string) => Promise<void> }; vm: { $nextTick: () => Promise<void> } },
  testId: string,
  value: string,
) {
  await wrapper.get(`[data-testid="${testId}"]`).trigger('click');
  const item = document.querySelector(
    `[data-testid="${testId}-menu"] [data-value="${value}"]`,
  ) as HTMLElement | null;
  expect(item).not.toBeNull();
  item!.click();
  await wrapper.vm.$nextTick();
}

async function latestSuduEditor() {
  const { newEditor } = await import('@sudu-ide/code-review');
  const results = vi.mocked(newEditor).mock.results;
  const last = results[results.length - 1]?.value as {
    setPosition: ReturnType<typeof vi.fn>;
    revealLine: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    setTheme: ReturnType<typeof vi.fn>;
    setVScrollPos: ReturnType<typeof vi.fn>;
    setVScrollListener: ReturnType<typeof vi.fn>;
    hasFocus: ReturnType<typeof vi.fn>;
    highlightRanges: ReturnType<typeof vi.fn>;
    selectNextRange: ReturnType<typeof vi.fn>;
    selectPrevRange: ReturnType<typeof vi.fn>;
  };
  return last;
}

// Module-scope spies retain every component tree, so each test leaks one without teardown.
enableAutoUnmount(afterEach);

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('SourceView', () => {
  beforeEach(async () => {
    resetSuduRuntimeForTests();
    const { newEditor, newTextModel, newTextModelFromLines } = await import('@sudu-ide/code-review');
    vi.mocked(newEditor).mockClear();
    vi.mocked(newTextModel).mockClear();
    vi.mocked(newTextModelFromLines).mockClear();
  });

  it('PR-SOURCE-001: renders dual panes without dock shell', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
    });
    await flushPromises();
    const { newEditor } = await import('@sudu-ide/code-review');
    expect(vi.mocked(newEditor).mock.calls[0]?.[0]).toMatchObject({ disableParser: true });
    expect(wrapper.find('[data-testid="source-view"]').exists()).toBe(true);
    // Source keeps Sudu; SASS is a plain table (# · Address · Assembly · metrics).
    expect(wrapper.findAll('[data-testid="sudu-code-pane"]').length).toBe(1);
    expect(wrapper.find('[data-testid="asm-table-pane"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-dock"]').exists()).toBe(false);
    // Source metrics titles sit above the editor; SASS has its own header in the table.
    expect(wrapper.findAll('[data-testid="sudu-metrics-header-row"]').length).toBe(1);
    const sourceTitles = wrapper.find('[data-testid="sudu-source-header-titles"]');
    expect(sourceTitles.exists()).toBe(true);
    expect(sourceTitles.text()).toContain('#');
    expect(sourceTitles.text()).toContain('来源');
    expect(wrapper.find('[data-testid="asm-table-pane"] [data-testid="source-metrics-head"]').exists()).toBe(
      true,
    );
  });

  it('PR-SOURCE-030: chrome follows a teleport host that appears after mount', async () => {
    const errors: unknown[] = [];
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
      global: {
        config: {
          errorHandler: (err: unknown) => {
            errors.push(err);
          },
        },
      },
    });
    await flushPromises();
    // No host yet: the chrome renders in place instead of teleporting into a null target.
    expect(wrapper.find('[data-testid="source-view-toolbar"]').exists()).toBe(true);

    const host = document.createElement('div');
    host.dataset.testid = 'source-chrome-host';
    document.body.appendChild(host);
    await flushPromises();
    await wrapper.vm.$nextTick();

    expect(errors).toEqual([]);
    expect(host.querySelector('[data-testid="source-view-toolbar"]')).not.toBeNull();

    wrapper.unmount();
    host.remove();
    expect(errors).toEqual([]);
  });

  it('PR-SOURCE-002: mock badge visible for mock model', () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
    });
    expect(wrapper.find('[data-testid="source-mock-badge"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view"]').attributes('data-mock')).toBe('true');
  });

  it('PR-SOURCE-003: source row click marks correlated asm lines', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    // Hot mapped line from mock: sharpen.cpp:46 → asm 1..5
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await wrapper.vm.$nextTick();
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const correlated = asmTable.findAll('tr.pr-src-metrics__row--correlated');
    expect(correlated.map((r) => Number(r.attributes('data-line')))).toEqual([1, 2, 3, 4, 5]);
  });

  it('PR-SOURCE-004: stall cell hover shows stall-tooltip', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const stallCell = sourceTable.find('tr[data-line="46"] td[data-col="samplingStall"]');
    expect(stallCell.exists()).toBe(true);
    await stallCell.trigger('mouseenter');
    // Teleported to body (pane overflow / z-index seam).
    expect(document.querySelector('[data-testid="stall-tooltip"]')).toBeTruthy();
    await stallCell.trigger('mouseleave');
    expect(document.querySelector('[data-testid="stall-tooltip"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-SOURCE-004b: stall tooltip flips at the viewport edge (right pane)', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    // Right panel (SASS) 采样停滞 is where the card used to run off-screen.
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const stallCell = asmTable.find('tr[data-line="1"] td[data-col="samplingStall"]');
    expect(stallCell.exists()).toBe(true);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const style = () => document.querySelector('[data-testid="stall-tooltip"]')?.getAttribute('style') ?? '';

    await stallCell.trigger('mouseenter', { clientX: 40, clientY: 40 });
    expect(style()).toContain('left: 52px');
    expect(style()).toContain('right: auto');

    await stallCell.trigger('mouseenter', { clientX: vw - 10, clientY: 40 });
    expect(style()).toContain('left: auto');
    expect(style()).toContain(`right: 22px`);

    await stallCell.trigger('mouseenter', { clientX: 40, clientY: vh - 10 });
    expect(style()).toContain('top: auto');
    expect(style()).toContain('bottom: 22px');

    await stallCell.trigger('mouseleave');
    wrapper.unmount();
  });

  it('PR-SOURCE-005: asm row click keeps chosen asm line and marks source + siblings', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises(); // Sudu boot must finish before setLine can touch the editor
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    // asm line 2 maps to sharpen.cpp:46; must not snap caret to mapped[0]=1
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    // Sibling asm rows for the same source line stay correlated (right-panel start).
    expect(
      asmTable.findAll('tr.pr-src-metrics__row--correlated').map((r) => Number(r.attributes('data-line'))),
    ).toEqual([1, 2, 3, 4, 5]);
    // Sudu caret moves + gains focus so drawCaret paints the selection (no custom overlay).
    const ed = await latestSuduEditor();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 46, column: 1 });
    expect(ed.revealLine).toHaveBeenCalledWith(46);
    expect(ed.focus).toHaveBeenCalled();
    expect(wrapper.find('[data-testid="sudu-current-line-overlay"]').exists()).toBe(false);
    const pane = (await import('./SuduCodePane.vue?raw')).default as string;
    expect(pane).not.toContain('pr-sudu-pane__overlay--current');
  });

  it('PR-SOURCE-006b: unmapped asm row clears source metrics and Sudu current-line theme', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    // Mapped first so the editor has a caret/theme to clear.
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    const ed = await latestSuduEditor();
    ed.setTheme.mockClear();
    // Mock asm line 99 is unmapped (no asmToSource entry).
    const unmapped =
      model.assembly.lines.find((r) => !model.asmToSource.has(r.line))?.line ?? null;
    expect(unmapped).not.toBeNull();
    await asmTable.find(`tr[data-line="${unmapped}"]`).trigger('click');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    expect(ed.setTheme).toHaveBeenCalled();
    const theme = ed.setTheme.mock.calls.at(-1)?.[0] as Record<number | string, string>;
    // Hide paints current-line border/bg as the same plane as EditorBackground.
    expect(theme[11]).toBe('#1e1f22');
    expect(theme[13]).toBe(theme[11]);
    expect(theme[14]).toBe(theme[11]);
    // Clicking the line clearLine left in place must paint the band again.
    ed.setTheme.mockClear();
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    expect(ed.setTheme).toHaveBeenCalled();
    const restored = ed.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(restored[11]).toBe('#1e1f22');
    expect(restored[14]).toBeUndefined();
    // Further caret moves must not rebuild the theme (override already cleared).
    ed.setTheme.mockClear();
    ed.setPosition({ lineNumber: 50, column: 1 });
    expect(ed.setTheme).not.toHaveBeenCalled();
    // After clearLine again, a caret move (not a metrics click) restores the band once.
    await asmTable.find(`tr[data-line="${unmapped}"]`).trigger('click');
    await flushPromises();
    ed.setTheme.mockClear();
    ed.setPosition({ lineNumber: 51, column: 1 });
    expect(ed.setTheme).toHaveBeenCalled();
    const fromCaret = ed.setTheme.mock.calls.at(-1)?.[0] as Record<number, string>;
    expect(fromCaret[11]).toBe('#1e1f22');
    expect(fromCaret[14]).toBeUndefined();
    ed.setTheme.mockClear();
    ed.setPosition({ lineNumber: 52, column: 1 });
    expect(ed.setTheme).not.toHaveBeenCalled();
  });

  it('PR-SOURCE-006c: editor click on the cleared line selects it', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    const unmapped =
      model.assembly.lines.find((r) => !model.asmToSource.has(r.line))?.line ?? null;
    expect(unmapped).not.toBeNull();
    await asmTable.find(`tr[data-line="${unmapped}"]`).trigger('click');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    await wrapper.find('[data-testid="sudu-editor-host"]').trigger('pointerdown');
    await flushPromises();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
  });

  it('PR-SOURCE-005b: asm click switches file and selects the mapped source line', async () => {
    const base = mockSourceCorrelation();
    const other = {
      ...base.files[0]!,
      id: 'other.cpp',
      path: 'other.cpp',
      text: 'int other() {\n  return 0;\n}\n',
      lines: [
        { line: 1, values: { instructionsExecuted: 1, samplingStall: 0, warpOccupancy: 0.1 } },
        { line: 2, values: { instructionsExecuted: 0, samplingStall: 0, warpOccupancy: 0 } },
      ],
    };
    const model = { ...base, files: [other, base.files[0]!] };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="source-file-select-label"]').text()).toContain('sharpen.cpp');
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
  });

  it('PR-SOURCE-006: unmapped source line clears asm highlight', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated').length).toBeGreaterThan(0);
    // Line 1 is the include — not mapped in mock (sharpen.cpp:1 absent from sourceToAsm)
    await sourceTable.find('tr[data-line="1"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated')).toHaveLength(0);
    expect(asmTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
  });

  it('PR-SOURCE-007: sketch toolbar controls are present', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    expect(wrapper.find('[data-testid="source-search"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="source-search"]').attributes('placeholder')).toBe('搜索');
    expect(wrapper.find('[data-testid="source-toolbar-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-find-next"]').classes()).toContain('pr-icon-tip--sentence');
    expect(wrapper.find('[data-testid="source-nav-lowest"]').classes()).toContain('pr-icon-tip--sentence');
    expect(wrapper.find('[data-testid="source-find-next"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-find-prev"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-nav-highest"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-nav-lowest"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-scroll-top"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-scroll-bottom"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-sort-asc"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-sort-desc"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-download"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-hide-zeros"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-toggle-shortcuts"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-user-guide"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view-select"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-redo-resolve"]').exists()).toBe(false);
    // Shared chrome pill (tokens.css) — same family as CSV / PIPE block selects.
    expect(wrapper.find('[data-testid="source-file-select"]').element.closest('.pr-block-pill')).toBeTruthy();
    expect(wrapper.find('[data-testid="source-navigate-by"]').element.closest('.pr-block-pill')).toBeTruthy();
    expect(wrapper.find('[data-testid="source-asm-navigate-by"]').element.closest('.pr-block-pill')).toBeTruthy();
    const src = (await import('./SourceView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-source-view__views-row\s*\{[^}]*flex:\s*0 1 auto/);
    expect(src).not.toMatch(/\.pr-source-view__views-row\s*\{[^}]*width:\s*100%/);
  });

  it('PR-SOURCE-050: source-page user-guide button emits open-user-guide once without calling window.open', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    await wrapper.find('[data-testid="source-user-guide"]').trigger('click');
    expect(wrapper.emitted('open-user-guide')).toEqual([[DEFAULT_USER_GUIDE_URL]]);
    expect(openSpy).not.toHaveBeenCalled();

    await wrapper.setProps({ userGuideUrl: 'https://example.test/guide/' });
    await wrapper.find('[data-testid="source-user-guide"]').trigger('click');
    expect(wrapper.emitted('open-user-guide')).toEqual([
      [DEFAULT_USER_GUIDE_URL],
      ['https://example.test/guide/'],
    ]);
    expect(openSpy).not.toHaveBeenCalled();

    await wrapper.setProps({ locale: 'en', userGuideUrl: undefined });
    await wrapper.find('[data-testid="source-user-guide"]').trigger('click');
    expect(wrapper.emitted('open-user-guide')?.at(-1)).toEqual([DEFAULT_USER_GUIDE_URL_EN]);
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    wrapper.unmount();
  });

  it('PR-SOURCE-031: the workspace pick is the last control in the pane bar, left-aligned after Navigate By', async () => {
    const hidden = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    await flushPromises();
    expect(hidden.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    hidden.unmount();

    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true },
    });
    await flushPromises();
    const button = wrapper.get('[data-testid="source-workspace-hint"]');
    const bar = wrapper.get('[data-testid="source-pane-bar"]');
    expect(button.element.closest('[data-testid="source-pane-bar"]')).not.toBeNull();
    // Last control in the bar: the pick follows Navigate By.
    expect(bar.element.lastElementChild).toBe(button.element);
    expect(
      button.element.previousElementSibling?.querySelector('[data-testid="source-navigate-by"]'),
    ).not.toBeNull();
    // The canvas carries no overlay any more: one pick, in the pane bar.
    expect(wrapper.findAll('[data-testid="source-workspace-hint"]')).toHaveLength(1);
    expect(wrapper.find('.pr-sudu-pane__code [data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(button.text()).toBe(t('sourceImport'));
    const icon = button.get('.pr-source-view__workspace-icon');
    expect(icon.element.tagName).not.toBe('IMG');
    await button.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    wrapper.unmount();

    const src = (await import('./SourceView.vue?raw')).default as string;
    const pill = (await import('./SourcePillSelect.vue?raw')).default as string;
    const metrics = (await import('./SourceMetricsTable.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-source-view__workspace-pick\s*\{[^}]*color:\s*var\(--pr-src-label/);
    expect(src).not.toMatch(/\.pr-source-view__workspace-pick\s*\{[^}]*margin-left:\s*auto/);
    expect(pill).toMatch(/\.pr-source-view__field\s*\{[^}]*color:\s*var\(--pr-src-label/);
    expect(metrics).toMatch(/\.pr-src-metrics__table th\s*\{[^}]*color:\s*var\(--pr-src-label/);
    expect(src).toMatch(
      /\.pr-source-view__workspace-icon\s*\{[^}]*background-color:\s*currentColor[^}]*mask(?:-image)?:/,
    );
  });

  it('PR-SOURCE-031: Source and SASS shows the import button only on the Source pane bar', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);

    await pickNavigate(wrapper, 'source-view-select', 'asm');
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(true);
    await wrapper.get('[data-testid="source-asm-workspace-hint"]').trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);

    await pickNavigate(wrapper, 'source-view-select', 'source');
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('a load error clears the stale source caret and document row', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    await flushPromises();
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await sourceTable.find('tr[data-line="17"]').trigger('click');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(1);

    // The canvas is gone, so the row it could no longer paint must not stay lit.
    wrapper.findComponent(SuduCodePane).vm.$emit('update:loadError', 'boot failed');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    wrapper.unmount();
  });

  it('PR-SOURCE-040: the pane-bar pick follows the hook and hides on a load error', async () => {
    const base = mockSourceCorrelation();
    const missing: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const noPicker = mount(SourceView, { props: { model: missing } });
    await flushPromises();
    expect(noPicker.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    noPicker.unmount();

    const real = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true },
    });
    await flushPromises();
    expect(real.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    real.unmount();

    const src = (await import('./SuduCodePane.vue?raw')).default as string;
    expect(src).not.toMatch(/pr-sudu-pane__workspace-overlay/);
    const viewSrc = (await import('./SourceView.vue?raw')).default as string;
    expect(viewSrc).toMatch(/\.pr-source-view__workspace-pick\s*\{[^}]*height:\s*var\(--pr-src-control-h, 28px\)/);
    expect(viewSrc).not.toMatch(/\.pr-source-view__workspace-pick\s*\{[^}]*margin-left:\s*auto/);
    // Pane bar must not clobber root `--pr-src-*` (light inherits from `.pr-root`).
    expect(viewSrc).not.toMatch(/\.pr-source-view__pane-bar\s*\{[^}]*--pr-src-bg-control:\s*#ffffff0d/s);
    expect(viewSrc).toMatch(
      /\.pr-source-view__workspace-pick\s*\{[^}]*background:\s*var\(--pr-src-bg-control/s,
    );

    // A boot error hides the picker and keeps the fallback document.
    const { newEditor } = await import('@sudu-ide/code-review');
    vi.mocked(newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const failed = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    expect(failed.find('[data-testid="sudu-fallback"]').exists()).toBe(true);
    expect(failed.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(failed.findAll('[data-testid="source-workspace-hint"]')).toHaveLength(0);
    failed.unmount();
  });

  it('PR-SOURCE-040: a placeholder file shows the no-content card and keeps the bar import button', async () => {
    const base = mockSourceCorrelation();
    const missing: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const wrapper = mount(SourceView, {
      props: { model: missing, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    const card = wrapper.get('[data-testid="source-view-no-content"]');
    expect(card.classes()).toContain('pr-sudu-pane__no-content');
    // The placeholder has no editor host; the card holds the code plane.
    expect(card.element.closest('.pr-sudu-pane__code')).not.toBeNull();
    expect(card.text()).toContain(t('sourceMissingSource', 'en'));
    expect(card.text()).toContain(t('sourceImportHintBefore', 'en'));
    expect(card.text()).toContain(t('sourceImportHintAfter', 'en'));
    const image = card.get('img.pr-sudu-pane__empty-image');
    expect(image.attributes('src')).toBeTruthy();
    // The bar import button stays visible in empty states.
    const barPick = wrapper.get('[data-testid="source-workspace-hint"]');
    expect(barPick.text()).toBe(t('sourceImport', 'en'));
    const pick = card.get('[data-testid="source-view-workspace-pick"]');
    expect(pick.text()).toBe(t('sourceImport', 'en'));
    expect(pick.attributes('aria-label')).toBe(t('sourceWorkspacePick', 'en'));
    await pick.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);

    const src = (await import('./SuduCodePane.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-sudu-pane__no-content\s*\{[^}]*position:\s*absolute/);
    expect(src).toMatch(/\.pr-sudu-pane__no-content\s*\{[^}]*inset:\s*0/);
    // The card has no interactive element under it, so no pointer guard: a pane
    // press must bubble to the pane and select it.
    expect(src).not.toMatch(/\.pr-sudu-pane__no-content\s*\{[^}]*pointer-events/s);
    expect(src).not.toMatch(/\.pr-sudu-pane__empty-link\s*\{[^}]*pointer-events/s);
    // Start from the other pane so the card press must flip the selection.
    await wrapper.get('[data-testid="source-pane-asm"]').trigger('pointerdown');
    await wrapper.vm.$nextTick();
    expect(
      wrapper.get('[data-testid="source-pane-asm"]').classes(),
    ).toContain('pr-source-view__pane--selected');
    expect(
      wrapper.get('[data-testid="source-pane-source"]').classes(),
    ).not.toContain('pr-source-view__pane--selected');
    await card.trigger('pointerdown');
    await wrapper.vm.$nextTick();
    expect(
      wrapper.get('[data-testid="source-pane-source"]').classes(),
    ).toContain('pr-source-view__pane--selected');
    wrapper.unmount();
  });

  it('PR-SOURCE-040: a real file keeps the bar pick and shows no card', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-037: a missing-source placeholder draws the card, its link, and keeps the bar import button', async () => {
    const base = mockSourceCorrelation();
    const missing: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const wrapper = mount(SourceView, {
      props: { model: missing, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    // No Sudu load error, so the card stands in the code plane.
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    const card = wrapper.get('[data-testid="source-view-no-content"]');
    expect(card.classes()).toContain('pr-sudu-pane__no-content');
    expect(card.text()).toContain(t('sourceMissingSource', 'en'));
    expect(card.text()).toContain(t('sourceImportHintBefore', 'en'));
    expect(card.text()).toContain(t('sourceImportHintAfter', 'en'));
    // The card carries exactly one link that emits pick-workspace.
    const pick = card.get('[data-testid="source-view-workspace-pick"]');
    await pick.trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    // The pane-bar import button stays visible while the card shows.
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    wrapper.unmount();

    // A file with real text shows no card and keeps the bar pick.
    const real = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    expect(real.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(real.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    real.unmount();
  });

  it('PR-SOURCE-031: an empty or pathless model renders the Source empty card, None pill, and no workspace controls', async () => {
    const base = mockSourceCorrelation();
    const empty: SourceCorrelationModel = { ...base, files: [] };
    const wrapper = mount(SourceView, {
      props: { model: empty, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    const sourceCard = wrapper.get('[data-testid="source-view-empty-source"]');
    expect(sourceCard.text()).toContain(t('sourceMissingSource', 'en'));
    expect(sourceCard.text()).toContain(t('sourceImportHintBefore', 'en'));
    expect(sourceCard.text()).toContain(t('sourceImportHintAfter', 'en'));
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe(
      t('sourceEmptyValue', 'en'),
    );
    expect(
      wrapper.get('[data-testid="source-file-select-label"]').element.closest('.source-pill--empty'),
    ).not.toBeNull();
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-source-workspace-pick"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-asm-workspace-pick"]').exists()).toBe(false);
    const pickSrc = (await import('./SourcePillSelect.vue?raw')).default as string;
    expect(pickSrc).toMatch(/\.source-pill--empty[\s\S]*?color:\s*var\(--pr-text-muted/);
    expect(pickSrc).toMatch(
      /background-color:\s*var\(--pr-src-pill-bg, var\(--pr-src-bg-control, #ffffff0d\)\)/,
    );
    wrapper.unmount();

    const zh = mount(SourceView, { props: { model: empty, workspaceAvailable: true } });
    await flushPromises();
    expect(zh.get('[data-testid="source-file-select-label"]').text()).toBe('暂无');
    expect(zh.get('[data-testid="source-view-toolbar"] label').text()).toBe('视图：');
    expect(zh.get('[data-testid="source-view-select-label"]').text()).toBe('来源和 SASS');
    expect(zh.get('[data-testid="source-view-empty-source"]').text()).toContain('找不到源码');
    expect(zh.get('[data-testid="source-view-empty-source"]').text()).toContain('请从本地');
    expect(zh.get('[data-testid="source-view-empty-source"]').text()).not.toContain('导入源码');
    expect(zh.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(zh.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    zh.unmount();

    const pathlessFile: SourceCorrelationModel = {
      ...base,
      files: [{ ...base.files[0]!, path: '' }],
    };
    const pathless = mount(SourceView, {
      props: { model: pathlessFile, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    expect(pathless.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(pathless.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(pathless.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    expect(pathless.find('[data-testid="source-view-source-workspace-pick"]').exists()).toBe(false);
    expect(pathless.find('[data-testid="source-view-asm-workspace-pick"]').exists()).toBe(false);
    pathless.unmount();
  });

  it('PR-SOURCE-015: a file switch drops a queued line from the previous file', async () => {
    const { newEditor, newWorkerPool } = await import('@sudu-ide/code-review');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(newWorkerPool).mockImplementationOnce(async () => {
      await gate;
      return { getNumThreads: () => 3 } as unknown as Awaited<ReturnType<typeof newWorkerPool>>;
    });
    const mk = (id: string): SourceFileModel => ({
      id,
      path: `/tmp/${id}`,
      language: 'ascend-c',
      text: 'a\nb\nc\n',
      metricsColumns: [],
      lines: [],
    });
    const wrapper = mount(SuduCodePane, { props: { file: mk('a.cpp'), workerUrl: '/w.js' } });
    await flushPromises();
    // The line queues while the pool is still loading, then the file switches.
    (wrapper.vm as unknown as { setLine: (line: number) => void }).setLine(3);
    await wrapper.setProps({ file: mk('b.cpp') });
    release();
    await flushPromises();
    const editor = vi.mocked(newEditor).mock.results.at(-1)?.value as {
      setPosition: ReturnType<typeof vi.fn>;
    };
    // The queued line belonged to a.cpp, so the b.cpp document boots unqueued.
    expect(editor.setPosition).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-SOURCE-015: the same file gaining text keeps its queued caret line', async () => {
    const { newEditor, newWorkerPool } = await import('@sudu-ide/code-review');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(newWorkerPool).mockImplementationOnce(async () => {
      await gate;
      return { getNumThreads: () => 3 } as unknown as Awaited<ReturnType<typeof newWorkerPool>>;
    });
    const mk = (text: string): SourceFileModel => ({
      id: 'a.cpp',
      path: '/tmp/a.cpp',
      language: 'ascend-c',
      text,
      metricsColumns: [],
      lines: [],
    });
    const wrapper = mount(SuduCodePane, { props: { file: mk('a\nb\nc\n'), workerUrl: '/w.js' } });
    await flushPromises();
    // The line queues while the pool is still loading, then the same file gains text.
    (wrapper.vm as unknown as { setLine: (line: number) => void }).setLine(3);
    await wrapper.setProps({ file: mk('a\nb\nc\nd\n') });
    release();
    await flushPromises();
    const editor = vi.mocked(newEditor).mock.results.at(-1)?.value as {
      setPosition: ReturnType<typeof vi.fn>;
    };
    // The id did not change, so the queued line survives the text swap.
    expect(editor.setPosition).toHaveBeenCalledWith({ lineNumber: 3, column: 1 });
    wrapper.unmount();
  });

  it('PR-SOURCE-015b: a failed file swap releases the caret gate for the next file', async () => {
    const { newTextModel } = await import('@sudu-ide/code-review');
    const mk = (id: string): SourceFileModel => ({
      id,
      path: `/tmp/${id}`,
      language: 'ascend-c',
      text: 'a\nb\nc\n',
      metricsColumns: [],
      lines: [],
    });
    const wrapper = mount(SuduCodePane, { props: { file: mk('a.cpp'), workerUrl: '/w.js' } });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);

    vi.mocked(newTextModel).mockImplementationOnce(() => {
      throw new Error('model failed');
    });
    await wrapper.setProps({ file: mk('b.cpp') });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(true);
    expect(wrapper.emitted('update:loadError')?.at(-1)).toEqual(['model failed']);

    await wrapper.setProps({ file: mk('c.cpp') });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-fallback"]').exists()).toBe(false);
    await wrapper.setProps({ currentLine: 2 });
    await flushPromises();
    // The caret listener must emit again; a stuck ignoreCaret swallows it.
    expect(wrapper.emitted('update:currentLine')?.at(-1)).toEqual([2]);
    wrapper.unmount();
  });

  it('PR-SOURCE-043i: SourceView keeps the pane after a late pool rejection', async () => {
    const { newWorkerPool } = await import('@sudu-ide/code-review');
    let rejectPool!: (error: Error) => void;
    const gate = new Promise<never>((_, reject) => {
      rejectPool = reject;
    });
    vi.mocked(newWorkerPool).mockImplementationOnce(() => gate);
    const base = mockSourceCorrelation();
    const wrapper = mount(SourceView, {
      props: { model: base, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    // The boot still waits on the pool when the model turns into a placeholder.
    await wrapper.setProps({
      model: {
        ...base,
        files: [
          { ...base.files[0]!, text: '// missing source embed: /home/build/k.asc\n' },
        ],
      },
    });
    rejectPool(new Error('pool failed'));
    await flushPromises();
    expect(wrapper.findComponent(SuduCodePane).exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-038: a file that quotes the marker is real text, not a placeholder', async () => {
    const base = mockSourceCorrelation();
    const quoting: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\nvoid kernel() {}\n',
        },
      ],
    };
    const wrapper = mount(SourceView, {
      props: { model: quoting, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-038: a placeholder boots no editor host; real text boots one', async () => {
    const base = mockSourceCorrelation();
    const missing: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const { newEditor, newTextModel, newTextModelFromLines } = await import(
      '@sudu-ide/code-review'
    );
    const wrapper = mount(SourceView, {
      props: { model: missing, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    // The card is the whole code plane: no host, no editor, no model.
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(vi.mocked(newEditor)).not.toHaveBeenCalled();
    expect(vi.mocked(newTextModel)).not.toHaveBeenCalled();
    expect(vi.mocked(newTextModelFromLines)).not.toHaveBeenCalled();
    // Metrics and the card pick still run for the placeholder.
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.findAll('tr[data-line]').length).toBeGreaterThan(0);
    const card = wrapper.get('[data-testid="source-view-no-content"]');
    await card.get('[data-testid="source-view-workspace-pick"]').trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);

    // A host resolve swaps in real text: the canvas boots and the card goes.
    const original = vi.mocked(newEditor).getMockImplementation();
    let editorHeight = 0;
    vi.mocked(newEditor).mockImplementationOnce((args) => {
      const ed = (original?.(args) ?? {}) as unknown as Record<string, unknown>;
      return { ...ed, getEditorHeight: () => editorHeight } as ReturnType<typeof newEditor>;
    });
    await wrapper.setProps({
      model: {
        ...missing,
        files: [{ ...base.files[0]!, text: 'extern "C" void gather_2d() {}\n' }],
      },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(vi.mocked(newEditor)).toHaveBeenCalledTimes(1);
    // Ready resets for the transition: the plane stays covered until geometry lands.
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    editorHeight = 200;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    if (original) vi.mocked(newEditor).mockImplementation(original);
    wrapper.unmount();
  });

  it('PR-SOURCE-043c: a placeholder swap clears the Source current row and restores none', async () => {
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const sparse: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...dense,
          sparse: true,
          lineCount: 128,
          text: `${Array.from({ length: 128 }, () => '').join('\n')}\n`,
          lines: [
            { line: 17, values: { instructionsExecuted: 1 } },
            { line: 46, values: { instructionsExecuted: 9 } },
            { line: 61, values: { instructionsExecuted: 2 } },
          ],
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model: sparse } });
    await flushPromises();
    const sourceTable = () => wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    // Document: 17, gap, gap, 46, gap, gap, 61. Row 5 is the gap after 46.
    await sourceTable().find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    let ed = await latestSuduEditor();
    ed.setPosition({ lineNumber: 5, column: 1 });
    await flushPromises();
    expect(sourceTable().findAll('tr.pr-src-metrics__row--gap')[2]!.classes()).toContain(
      'pr-src-metrics__row--current',
    );

    // A sparse clearLine from a real file leaves the row in place.
    wrapper.findComponent(SuduCodePane).vm.$emit('update:caretDoc', null);
    await flushPromises();
    expect(sourceTable().findAll('tr.pr-src-metrics__row--gap')[2]!.classes()).toContain(
      'pr-src-metrics__row--current',
    );

    // Same file id: SourceView keeps its state, so only the pane can clear it.
    await wrapper.setProps({
      model: {
        ...sparse,
        files: [{ ...sparse.files[0]!, text: '// missing source embed: /home/build/k.asc\n' }],
      },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    expect(sourceTable().findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);

    // The next real file must not restore the row computed against the placeholder.
    await wrapper.setProps({
      model: { ...sparse, files: [{ ...sparse.files[0]!, text: 'alpha\nbeta\n' }] },
    });
    await flushPromises();
    ed = await latestSuduEditor();
    expect(ed.setPosition).not.toHaveBeenCalled();
    expect(sourceTable().findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    wrapper.unmount();
  });

  it('PR-SOURCE-008: a placeholder Source pane paints no canvas; real text matches', async () => {
    const base = mockSourceCorrelation();
    const missing: SourceCorrelationModel = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const { newEditor } = await import('@sudu-ide/code-review');
    const wrapper = mount(SourceView, {
      props: { model: missing, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    // No canvas exists, so a banner search has nothing to paint.
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    await wrapper.find('[data-testid="source-search"]').setValue('missing source embed');
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(vi.mocked(newEditor)).not.toHaveBeenCalled();

    // Real text paints its matches (the banner line was the only chrome).
    await wrapper.setProps({
      model: {
        ...missing,
        files: [{ ...base.files[0]!, text: 'alpha\nbeta\n' }],
      },
    });
    await wrapper.find('[data-testid="source-search"]').setValue('alpha');
    await wrapper.vm.$nextTick();
    await flushPromises();
    const ed = await latestSuduEditor();
    expect(ed.highlightRanges).toHaveBeenLastCalledWith([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 6 },
    ]);
    wrapper.unmount();
  });

  it('PR-SOURCE-008: both panes paint search; Enter and prev/next use selected pane', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const search = wrapper.find('[data-testid="source-search"]');
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const findNext = wrapper.find('[data-testid="source-find-next"]');
    const findPrev = wrapper.find('[data-testid="source-find-prev"]');

    expect(findNext.attributes('disabled')).toBeUndefined();
    expect(findPrev.attributes('disabled')).toBeUndefined();
    expect(findNext.attributes('aria-label')).toBe(t('sourceFindNext'));
    expect(findPrev.attributes('aria-label')).toBe(t('sourceFindPrev'));

    // Source selected — Sudu paints; Source metrics stay unmarked; Assembly chips still paint.
    await search.setValue('sharpen');
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(sourceTable.findAll('[data-testid="source-asm-match"]')).toHaveLength(0);
    const ed = await latestSuduEditor();
    expect(ed.highlightRanges).toHaveBeenCalled();
    const painted = ed.highlightRanges.mock.calls.at(-1)?.[0] as
      | { startLineNumber: number }[]
      | null;
    expect(painted?.length).toBeGreaterThan(0);

    // FFMA is Assembly-only — chips appear even while Source is selected.
    await search.setValue('FFMA');
    await wrapper.vm.$nextTick();
    expect(asmTable.findAll('[data-testid="source-asm-match"]').length).toBeGreaterThan(0);
    expect(sourceTable.findAll('[data-testid="source-asm-match"]')).toHaveLength(0);

    // Enter steps Source highlights (selected pane), not Assembly rows.
    await search.setValue('sharpen');
    await wrapper.vm.$nextTick();
    await flushPromises();
    ed.selectNextRange.mockClear();
    await search.trigger('keydown', { key: 'Enter' });
    await wrapper.vm.$nextTick();
    expect(ed.selectNextRange).toHaveBeenCalled();

    // Prev/next data buttons ignore search and skip a numeric 0.
    const srcLines = model.files[0]!.lines;
    const zeroBetween = srcLines.findIndex((row, i) => {
      if (i === 0 || i === srcLines.length - 1) return false;
      const v = row.values.instructionsExecuted;
      const prev = srcLines[i - 1]!.values.instructionsExecuted;
      const next = srcLines[i + 1]!.values.instructionsExecuted;
      return v === 0 && typeof prev === 'number' && prev !== 0 && typeof next === 'number' && next !== 0;
    });
    expect(zeroBetween).toBeGreaterThan(0);
    await sourceTable.find(`tr[data-line="${srcLines[zeroBetween]!.line}"]`).trigger('click');
    await findNext.trigger('click');
    await wrapper.vm.$nextTick();
    expect(Number(sourceTable.find('tr.pr-src-metrics__row--current').attributes('data-line'))).toBe(
      srcLines[zeroBetween + 1]!.line,
    );
    const firstData = srcLines.find((row) => row.values.instructionsExecuted !== 0)!.line;
    await sourceTable.find(`tr[data-line="${firstData}"]`).trigger('click');
    await findPrev.trigger('click');
    await wrapper.vm.$nextTick();
    expect(Number(sourceTable.find('tr.pr-src-metrics__row--current').attributes('data-line'))).toBe(
      firstData,
    );

    // Fresh mount: SASS selected, no caret → prev starts at last (independent of search).
    wrapper.unmount();
    const asmWrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const asmSearch = asmWrapper.find('[data-testid="source-search"]');
    const asmOnly = asmWrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmWrapper.find('[data-testid="source-pane-asm"]').trigger('pointerdown');
    await asmSearch.setValue('FFMA');
    await asmWrapper.vm.$nextTick();
    expect(asmOnly.findAll('[data-testid="source-asm-match"]').length).toBeGreaterThan(0);
    // Sudu still receives the query while SASS is selected.
    const asmEd = await latestSuduEditor();
    expect(asmEd.highlightRanges).toHaveBeenCalled();
    await asmSearch.setValue('00007f7b');
    await asmWrapper.vm.$nextTick();
    expect(asmOnly.findAll('[data-testid="source-asm-match"]')).toHaveLength(0);

    await asmSearch.setValue('anything');
    await asmWrapper.find('[data-testid="source-find-prev"]').trigger('click');
    await asmWrapper.vm.$nextTick();
    const lastAsm = model.assembly.lines[model.assembly.lines.length - 1]!.line;
    expect(Number(asmOnly.find('tr.pr-src-metrics__row--current').attributes('data-line'))).toBe(lastAsm);

    // Already on the last data row — next does not wrap.
    await asmWrapper.find('[data-testid="source-find-next"]').trigger('click');
    await asmWrapper.vm.$nextTick();
    expect(Number(asmOnly.find('tr.pr-src-metrics__row--current').attributes('data-line'))).toBe(lastAsm);

    // Enter walks Assembly search hits when SASS is selected.
    await asmSearch.setValue('FFMA');
    await asmSearch.trigger('keydown', { key: 'Enter' });
    await asmWrapper.vm.$nextTick();
    expect(asmOnly.findAll('tr.pr-src-metrics__row--current').length).toBe(1);
    asmWrapper.unmount();
  });

  it('PR-SOURCE-018: one pane selected (Source default); outside click keeps selection', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    const sourcePane = wrapper.find('[data-testid="source-pane-source"]');
    const asmPane = wrapper.find('[data-testid="source-pane-asm"]');
    expect(sourcePane.classes()).toContain('pr-source-view__pane--selected');
    expect(asmPane.classes()).not.toContain('pr-source-view__pane--selected');

    await asmPane.trigger('pointerdown');
    await wrapper.vm.$nextTick();
    expect(asmPane.classes()).toContain('pr-source-view__pane--selected');
    expect(sourcePane.classes()).not.toContain('pr-source-view__pane--selected');

    // Chrome / search is outside the panes — must not clear selection.
    await wrapper.find('[data-testid="source-search"]').trigger('pointerdown');
    await wrapper.vm.$nextTick();
    expect(asmPane.classes()).toContain('pr-source-view__pane--selected');

    const src = (await import('./SourceView.vue?raw')).default as string;
    expect(src).toMatch(
      /\.pr-source-view__pane-body\s*\{[^}]*border:\s*2px solid var\(--pr-divider,\s*#3a3a3a\)/,
    );
    expect(src).toMatch(/pane--selected \.pr-source-view__pane-body\s*\{[^}]*border-color:\s*var\(--pr-src-accent/);
    expect(src).not.toMatch(/#2e4a7a/);
  });

  it('PR-SOURCE-009: caret sync is always on; source click moves asm caret', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    // Link toggles are gone: no control may switch the sync off.
    expect(wrapper.find('[data-testid="source-link-source"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-link-asm"]').exists()).toBe(false);
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    // Always-on sync moves the asm caret to mapped[0] and marks the sibling rows.
    expect(asmTable.find('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--current');
    expect(
      asmTable.findAll('tr.pr-src-metrics__row--correlated').map((r) => Number(r.attributes('data-line'))),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it('PR-SOURCE-010: bottom dock (inline / markers / stats) is not rendered', () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    expect(wrapper.find('[data-testid="source-dock"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-dock-inline"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-dock-markers"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-dock-stats"]').exists()).toBe(false);
  });

  it('PR-SOURCE-011: linked Navigate By selects a shared metric on both panes', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    const asmNav = wrapper.get('[data-testid="source-asm-navigate-by"]');
    expect(asmNav.attributes('disabled')).toBeUndefined();

    await pickNavigate(wrapper, 'source-asm-navigate-by', 'samplingStall');
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain('采样停滞');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain('采样停滞');

    await pickNavigate(wrapper, 'source-navigate-by', 'warpOccupancy');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain('Warp占用率');
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain('Warp占用率');
    wrapper.unmount();
  });

  it('PR-SOURCE-025: Navigate By mirrors only when the other pane lists the metric', async () => {
    const model = mockSourceCorrelation();
    model.assembly = {
      ...model.assembly,
      metricsColumns: model.assembly.metricsColumns.filter((c) => c.id !== 'warpOccupancy'),
    };
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });

    // A metric present in both dropdowns mirrors to the other pane.
    await pickNavigate(wrapper, 'source-asm-navigate-by', 'samplingStall');
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain('采样停滞');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain('采样停滞');

    // A metric missing from the asm dropdown is not applied there.
    await wrapper.get('[data-testid="source-asm-navigate-by"]').trigger('click');
    expect(
      document.querySelector('[data-testid="source-asm-navigate-by-menu"] [data-value="warpOccupancy"]'),
    ).toBeNull();
    await wrapper.get('[data-testid="source-asm-navigate-by"]').trigger('click');

    await pickNavigate(wrapper, 'source-navigate-by', 'warpOccupancy');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain('Warp占用率');
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain('采样停滞');
    wrapper.unmount();
  });

  it('PR-SOURCE-012: highest selects the max Navigate By row and correlates', async () => {
    const model = mockSourceCorrelation();
    const file = model.files[0]!;
    for (const row of file.lines) {
      if (typeof row.values.instructionsExecuted === 'number') row.values.instructionsExecuted = 1;
    }
    // Later line wins a tie, and 46 is a mapped source line.
    file.lines.find((row) => row.line === 10)!.values.instructionsExecuted = 5000;
    file.lines.find((row) => row.line === 46)!.values.instructionsExecuted = 5000;
    const wrapper = mount(SourceView, { props: { model } });
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;

    await wrapper.find('[data-testid="source-nav-highest"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated').length).toBeGreaterThan(0);
    expect(sourceTable.find('tr[data-line="1"]').classes()).not.toContain('pr-src-metrics__row--current');

    await wrapper.find('[data-testid="source-nav-highest"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
  });

  it('PR-SOURCE-016: lowest selects the min non-zero of the selected pane', async () => {
    const model = mockSourceCorrelation();
    const file = model.files[0]!;
    file.lines.find((row) => row.line === 30)!.values.instructionsExecuted = 0.5;
    file.lines.find((row) => row.line === 12)!.values.instructionsExecuted = 0.5;
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    await flushPromises();
    // Linked Navigate By mirrors the asm pick onto Source; give Source its own metric back.
    await wrapper.find('[data-testid="source-pane-asm"]').trigger('pointerdown');
    await pickNavigate(wrapper, 'source-asm-navigate-by', 'warpOccupancy');
    await pickNavigate(wrapper, 'source-navigate-by', 'instructionsExecuted');
    await wrapper.find('[data-testid="source-pane-source"]').trigger('pointerdown');

    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await wrapper.find('[data-testid="source-nav-lowest"]').trigger('click');
    await wrapper.vm.$nextTick();
    // Earlier line wins the tie. A numeric 0 is not a candidate.
    expect(sourceTable.find('tr[data-line="12"]').classes()).toContain('pr-src-metrics__row--current');
    const zero = file.lines.find((row) => row.values.instructionsExecuted === 0);
    expect(zero).toBeTruthy();
    expect(sourceTable.find(`tr[data-line="${zero!.line}"]`).classes()).not.toContain(
      'pr-src-metrics__row--current',
    );
    wrapper.unmount();
  });

  it('PR-SOURCE-014d: asm click before boot still clears the echo gate', async () => {
    const model = mockSourceCorrelation();
    const line1Asm = model.assembly.lines.find((r) => !model.asmToSource.has(r.line))?.line;
    expect(line1Asm).toBeDefined();
    model.asmToSource.set(line1Asm!, { fileId: 'sharpen.cpp', line: 1 });
    model.files[0]!.sourceToAsm ??= new Map();
    model.files[0]!.sourceToAsm.set(1, [line1Asm!]);
    const wrapper = mount(SourceView, { props: { model } });
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmTable.find(`tr[data-line="${line1Asm}"]`).trigger('click');
    await flushPromises();
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.find('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.find(`tr[data-line="${line1Asm}"]`).classes()).toContain(
      'pr-src-metrics__row--current',
    );
    // Gate must be clear: a later source line moves the asm caret to mapped[0].
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    expect(asmTable.find('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.find(`tr[data-line="${line1Asm}"]`).classes()).not.toContain(
      'pr-src-metrics__row--current',
    );
  });

  it('PR-SOURCE-014e: boot reveal runs again once editor geometry is usable', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    const ed = await latestSuduEditor();
    const reveals = ed.revealLine.mock.calls.map((c) => c[0]);
    expect(reveals.filter((line) => line === 46).length).toBeGreaterThanOrEqual(2);
  });

  it('PR-SOURCE-013: SASS pane is table-only with model metric columns', () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    const asm = wrapper.find('[data-testid="asm-table-pane"]');
    expect(asm.exists()).toBe(true);
    expect(asm.find('[data-testid="sudu-editor-host"]').exists()).toBe(false);
    const heads = asm.findAll('[data-testid="source-metrics-head"] th').map((th) => th.text());
    expect(heads).toEqual([
      '#',
      '地址',
      '程序集',
      '指令执行',
      '采样停滞',
      'Warp占用率',
    ]);
    const row1 = asm.find('tr[data-line="1"]');
    expect(row1.find('[data-col="address"]').text()).toMatch(/00007f7b/);
    expect(row1.find('[data-col="assembly"]').text().length).toBeGreaterThan(0);
  });

  it('PR-SOURCE-034: empty metric columns are hidden in 来源和 SASS; zero stays data', async () => {
    const base = mockSourceCorrelation();
    const sourceFile = base.files[0]!;
    const asmFile = base.assembly;
    const model = {
      ...base,
      files: [
        {
          ...sourceFile,
          lines: sourceFile.lines.map((row) => ({
            ...row,
            values: {
              ...row.values,
              // Every row empty → hidden.
              warpOccupancy: null,
              // Recorded zero across every row → still a numeric column.
              instructionsExecuted: 0,
            },
          })),
        },
      ],
      assembly: {
        ...asmFile,
        lines: asmFile.lines.map((row) => ({
          ...row,
          values: { ...row.values, samplingStall: null },
        })),
      },
    };
    const wrapper = mount(SourceView, { props: { model } });

    const sourceLabels = wrapper
      .findAll('[data-testid="sudu-metrics-header-cols"] th.pr-sudu-pane__metric-th')
      .map((th) => th.text());
    expect(sourceLabels).toEqual(['指令执行', '采样停滞']);
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.find('tr[data-line="1"] [data-col="warpOccupancy"]').exists()).toBe(false);
    expect(sourceTable.find('tr[data-line="1"] [data-col="instructionsExecuted"]').exists()).toBe(true);

    const asm = wrapper.find('[data-testid="asm-table-pane"]');
    const asmLabels = asm.findAll('[data-testid="source-metrics-head"] th').map((th) => th.text());
    expect(asmLabels).toEqual([
      '#',
      '地址',
      '程序集',
      '指令执行',
      'Warp占用率',
    ]);
    expect(asm.find('tr[data-line="1"] [data-col="samplingStall"]').exists()).toBe(false);

    // The hidden column is not offered by Navigate By either.
    await wrapper.get('[data-testid="source-navigate-by"]').trigger('click');
    const sourceNav = [...document.querySelectorAll('[data-testid="source-navigate-by-menu"] [data-value]')]
      .map((el) => el.getAttribute('data-value'));
    // A column of zeros stays visible but has no row to step through.
    expect(sourceNav).not.toContain('warpOccupancy');
    expect(sourceNav).not.toContain('instructionsExecuted');
    expect(sourceNav).toEqual(['samplingStall']);
    await wrapper.get('[data-testid="source-asm-navigate-by"]').trigger('click');
    const asmNav = [...document.querySelectorAll('[data-testid="source-asm-navigate-by-menu"] [data-value]')]
      .map((el) => el.getAttribute('data-value'));
    expect(asmNav).not.toContain('samplingStall');
    expect(asmNav).toContain('warpOccupancy');
    wrapper.unmount();
  });

  it('PR-SOURCE-034: file switch falls back to the first visible Navigate By column', async () => {
    const base = mockSourceCorrelation();
    const first = base.files[0]!;
    const second = {
      ...first,
      id: 'other.cpp',
      path: 'other.cpp',
      // No row to step through for Warp占用率 here; Instructions still have data.
      lines: first.lines.map((row) => ({
        ...row,
        values: { ...row.values, warpOccupancy: null },
      })),
    };
    const model = { ...base, files: [first, second] };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();

    await pickNavigate(wrapper, 'source-navigate-by', 'warpOccupancy');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain('Warp占用率');

    await pickNavigate(wrapper, 'source-file-select', 'other.cpp');
    await flushPromises();
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toContain('other.cpp');
    expect(wrapper.get('[data-testid="source-navigate-by-label"]').text()).toContain(
      '指令已执行',
    );
    wrapper.unmount();
  });

  it('PR-SOURCE-034: model change falls back to the first navigable SASS column', async () => {
    const base = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model: base } });
    await flushPromises();

    await pickNavigate(wrapper, 'source-asm-navigate-by', 'warpOccupancy');
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain(
      'Warp占用率',
    );

    // Same file ids keep the current SASS pick. Only all-zero occupancy makes it stale.
    const next = {
      ...base,
      assembly: {
        ...base.assembly,
        lines: base.assembly.lines.map((row) => ({
          ...row,
          values: { ...row.values, warpOccupancy: 0 },
        })),
      },
    };
    await wrapper.setProps({ model: next });
    await flushPromises();
    expect(wrapper.get('[data-testid="source-asm-navigate-by-label"]').text()).toContain(
      '指令已执行',
    );
    wrapper.unmount();
  });

  it('PR-SOURCE-036: SASS Assembly paints instruction, type and operand runs', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const asm = wrapper.find('[data-testid="asm-table-pane"]');

    const row1 = asm.find('tr[data-line="1"] [data-col="assembly"]');
    expect(row1.find('.pr-src-asm__tok--mnemonic').text()).toBe('IMAD');
    expect(row1.text().trim()).toBe(model.assembly.lines[0]!.values.assembly);
    expect(row1.findAll('.pr-src-asm__tok--register').map((n) => n.text())).toEqual([
      'R0',
      'R1',
      'R2',
    ]);
    expect(row1.findAll('.pr-src-asm__tok--number').map((n) => n.text())).toEqual([
      '0x0',
      '0x4',
    ]);

    // Dotted modifiers are their own run: `LDG.E` → name + type.
    const row2 = asm.find('tr[data-line="2"] [data-col="assembly"]');
    expect(row2.find('.pr-src-asm__tok--type').text()).toBe('.E');

    // A search hit paints the chip over its run, and a hit that spans tokens
    // (name + modifier) stays one pill instead of two notched ones.
    await wrapper.find('[data-testid="source-search"]').setValue('FFMA');
    await wrapper.vm.$nextTick();
    const hit = asm.find('[data-testid="source-asm-match"]');
    expect(hit.exists()).toBe(true);
    expect(hit.classes()).toContain('pr-field-match');
    expect(hit.classes()).not.toContain('pr-src-asm__tok--mnemonic');

    await wrapper.find('[data-testid="source-search"]').setValue('IMAD R0');
    await wrapper.vm.$nextTick();
    const crossing = asm.find('tr[data-line="1"] [data-col="assembly"]')
      .findAll('[data-testid="source-asm-match"]');
    expect(crossing).toHaveLength(1);
    expect(crossing[0]!.text()).toBe('IMAD R0');

    const tokens = readFileSync(resolve(__dirname, '../tokens.css'), 'utf8');
    const dark = tokens.slice(0, tokens.indexOf(".pr-root[data-theme='light']"));
    const light = tokens.slice(tokens.indexOf(".pr-root[data-theme='light']"));
    expect(dark).toMatch(/--pr-asm-mnemonic:\s*#7eceb2;/);
    expect(dark).toMatch(/--pr-asm-type:\s*#a89ff9;/);
    expect(dark).toMatch(/--pr-asm-register:\s*#67afff;/);
    expect(dark).toMatch(/--pr-asm-number:\s*#36c18d;/);
    expect(dark).toMatch(/--pr-asm-operand:\s*#dfdfdf;/);
    expect(dark).toMatch(/--pr-asm-punct:\s*#777777;/);
    expect(light).toMatch(/--pr-asm-mnemonic:\s*#127180;/);
    expect(light).toMatch(/--pr-asm-type:\s*#5531eb;/);
    expect(light).toMatch(/--pr-asm-register:\s*#0a59f7;/);
    expect(light).toMatch(/--pr-asm-number:\s*#158429;/);
    expect(light).toMatch(/--pr-asm-operand:\s*#393939;/);
    expect(light).toMatch(/--pr-asm-punct:\s*#939393;/);

    const table = readFileSync(resolve(__dirname, 'SourceMetricsTable.vue'), 'utf8');
    expect(table).toContain('var(--pr-asm-mnemonic, #7eceb2)');
    expect(table).toContain('var(--pr-asm-type, #a89ff9)');
    expect(table).toContain('var(--pr-asm-register, #67afff)');
    expect(table).toContain('var(--pr-asm-number, #36c18d)');
    expect(table).toContain('var(--pr-asm-operand, #dfdfdf)');
    expect(table).toContain('var(--pr-asm-punct, #777777)');
    wrapper.unmount();
  });

  it('PR-SOURCE-014f: focused caret ownership + scroll-origin mirror', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const ed = await latestSuduEditor();
    ed.hasFocus.mockReturnValue(true);
    ed.revealLine.mockClear();
    ed.setVScrollPos.mockClear();
    ed.setPosition.mockClear();

    // Prop echo while focused must not bounce setPosition/revealLine back into Sudu.
    await wrapper.findComponent({ name: 'SuduCodePane' }).vm.$emit('update:currentLine', 46);
    await wrapper.vm.$nextTick();
    expect(ed.revealLine).not.toHaveBeenCalled();
    expect(ed.setPosition).not.toHaveBeenCalled();

    const scroll = wrapper.find('[data-testid="source-metrics-scroll"]');
    expect(scroll.exists()).toBe(true);
    // Editor→table mirror write: echo scroll must not re-enter setVScrollPos.
    const vScrollCb = ed.setVScrollListener.mock.calls[0]?.[0] as
      | ((pos: number) => void)
      | undefined;
    expect(vScrollCb).toBeTypeOf('function');
    Object.defineProperty(scroll.element, 'scrollTop', {
      value: 0,
      writable: true,
      configurable: true,
    });
    vScrollCb!(120);
    const mirrored = scroll.element.scrollTop;
    expect(mirrored).toBeGreaterThan(0);
    ed.setVScrollPos.mockClear();
    scroll.element.dispatchEvent(new Event('scroll'));
    await wrapper.vm.$nextTick();
    expect(ed.setVScrollPos).not.toHaveBeenCalled();

    // User wheel on metrics while Sudu is focused still locks the panes.
    Object.defineProperty(scroll.element, 'scrollTop', {
      value: mirrored + 240,
      writable: true,
      configurable: true,
    });
    scroll.element.dispatchEvent(new Event('scroll'));
    await wrapper.vm.$nextTick();
    expect(ed.setVScrollPos).toHaveBeenCalled();

    // Guard is one echo: scrolling back to the mirrored offset still moves Sudu.
    ed.setVScrollPos.mockClear();
    Object.defineProperty(scroll.element, 'scrollTop', {
      value: mirrored,
      writable: true,
      configurable: true,
    });
    scroll.element.dispatchEvent(new Event('scroll'));
    await wrapper.vm.$nextTick();
    expect(ed.setVScrollPos).toHaveBeenCalled();

    // Imperative setLine (asm / Navigate By) still reveals even when focused.
    const sudu = wrapper.findComponent({ name: 'SuduCodePane' });
    (sudu.vm as { setLine: (n: number) => void }).setLine(61);
    expect(ed.revealLine).toHaveBeenCalledWith(61);

    // File switch resets mirroredScrollTop — a scrollTop=0 echo must not push Sudu.
    ed.setVScrollPos.mockClear();
    const sharpen = model.files[0]!;
    const other = {
      ...sharpen,
      id: 'other.cpp',
      path: 'other.cpp',
      text: 'int other() {\n  return 0;\n}\n',
      sourceToAsm: new Map<number, number[]>(),
    };
    await wrapper.setProps({
      model: { ...model, files: [sharpen, other] },
    });
    await flushPromises();
    await pickNavigate(wrapper, 'source-file-select', 'other.cpp');
    Object.defineProperty(scroll.element, 'scrollTop', {
      value: 0,
      writable: true,
      configurable: true,
    });
    scroll.element.dispatchEvent(new Event('scroll'));
    await wrapper.vm.$nextTick();
    expect(ed.setVScrollPos).not.toHaveBeenCalled();
    // That reset consumed the echo. The next scroll to 0 is the user's.
    scroll.element.dispatchEvent(new Event('scroll'));
    await wrapper.vm.$nextTick();
    expect(ed.setVScrollPos).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('PR-SOURCE-014: Sudu caret echo after asm click does not snap asm to mapped[0]', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    // asm:2 → source:46; mapped group is [1..5] — must not bounce to 1 on caret echo.
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');

    // Simulate Sudu echoing caret after sourcePane.setLine(46).
    await wrapper.findComponent({ name: 'SuduCodePane' }).vm.$emit('update:currentLine', 46);
    await wrapper.vm.$nextTick();
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.find('tr[data-line="1"]').classes()).not.toContain('pr-src-metrics__row--current');
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
  });

  it('PR-SOURCE-014c: same-line asm jump does not stick the echo gate', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    // asm 2 → source 46, and the editor is already there, so Sudu emits no caret.
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    // Unmapped source line must still clear SASS (gate must not swallow the click).
    await sourceTable.find('tr[data-line="1"]').trigger('click');
    await flushPromises();
    expect(sourceTable.find('tr[data-line="1"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated')).toHaveLength(0);
  });

  it('PR-SOURCE-003b: re-clicking a cleared source line restores correlation', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    const unmapped =
      model.assembly.lines.find((r) => !model.asmToSource.has(r.line))?.line ?? null;
    expect(unmapped).not.toBeNull();
    await asmTable.find(`tr[data-line="${unmapped}"]`).trigger('click');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    // clearLine hides the theme and leaves the caret on 46. The click must still select.
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain('pr-src-metrics__row--current');
    expect(
      asmTable.findAll('tr.pr-src-metrics__row--correlated').map((r) => Number(r.attributes('data-line'))),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it('PR-SOURCE-014b: second caret echo for the same mapped group keeps asm caret', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model } });
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await wrapper.vm.$nextTick();
    const sudu = wrapper.findComponent({ name: 'SuduCodePane' });
    // First echo clears syncOrigin; a second echo must still not snap via mapped[0] / steal pane.
    await sudu.vm.$emit('update:currentLine', 46);
    await wrapper.vm.$nextTick();
    await sudu.vm.$emit('update:currentLine', 46);
    await wrapper.vm.$nextTick();
    expect(asmTable.find('tr[data-line="2"]').classes()).toContain('pr-src-metrics__row--current');
    expect(asmTable.find('tr[data-line="1"]').classes()).not.toContain('pr-src-metrics__row--current');
    expect(wrapper.find('[data-testid="source-pane-asm"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
  });

  it('PR-SOURCE-015: switching Source file clears caret and correlation', async () => {
    const base = mockSourceCorrelation();
    const other = {
      ...base.files[0]!,
      id: 'other.cpp',
      path: 'other.cpp',
      language: 'ascend-c',
      text: 'extern "C" __global__ __aicore__ void other(GM_ADDR x) {\n    AscendC::TPipe pipe;\n}\n',
      lines: [
        { line: 1, values: { instructionsExecuted: 1, samplingStall: 0, warpOccupancy: 0.1 } },
        { line: 2, values: { instructionsExecuted: 2, samplingStall: 0, warpOccupancy: 0.2 } },
      ],
    };
    const model = { ...base, files: [...base.files, other] };
    const wrapper = mount(SourceView, { props: { model } });
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated').length).toBeGreaterThan(0);

    const search = wrapper.get('[data-testid="source-search"]');
    await search.setValue('FFMA');
    await wrapper.vm.$nextTick();
    await flushPromises();

    const fileSelect = wrapper.find('[data-testid="source-file-select"]');
    await fileSelect.trigger('click');
    const otherOpt = document.querySelector(
      '[data-testid="source-file-select-menu"] [data-value="other.cpp"]',
    ) as HTMLElement;
    otherOpt.click();
    await wrapper.vm.$nextTick();
    expect(fileSelect.element.closest('.pr-block-pill')).toBeTruthy();
    expect(wrapper.find('[data-testid="source-file-select-label"]').text()).toContain('other.cpp');
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    expect(asmTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    expect(asmTable.findAll('tr.pr-src-metrics__row--correlated')).toHaveLength(0);
    expect(asmTable.find('tr[data-line="2"]').exists()).toBe(true);
    expect((search.element as HTMLInputElement).value).toBe('FFMA');
  });

  it('PR-SOURCE-017: column resize trades with the next col; other cols stay put', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    const asmHead = wrapper.find('[data-testid="asm-table-pane"] [data-testid="source-metrics-head"]');
    const handle = asmHead.find('[data-testid="source-col-resize"][data-col="assembly"]');
    expect(handle.exists()).toBe(true);
    // Last column has no right neighbor — no handle.
    expect(asmHead.find('[data-testid="source-col-resize"][data-col="warpOccupancy"]').exists()).toBe(
      false,
    );
    const pct = (el: { attributes: (n: string) => string | undefined }) =>
      Number.parseFloat((el.attributes('style') ?? '').match(/width:\s*([\d.]+)%/)?.[1] ?? '0');
    const assembly = asmHead.find('col.pr-src-metrics__col--assembly');
    const instr = asmHead.find('col.pr-src-metrics__col--instructionsExecuted');
    const stall = asmHead.find('col.pr-src-metrics__col--samplingStall');
    const beforeAsm = pct(assembly);
    const beforeInstr = pct(instr);
    const beforeStall = pct(stall);
    await handle.trigger('pointerdown', { button: 0, clientX: 100, pointerId: 1 });
    await handle.trigger('pointermove', { clientX: 160, pointerId: 1 });
    await handle.trigger('pointerup', { pointerId: 1 });
    await wrapper.vm.$nextTick();
    // Boundary assembly|instructionsExecuted moved; stall (further right) unchanged.
    expect(pct(assembly)).toBeGreaterThan(beforeAsm);
    expect(pct(instr)).toBeLessThan(beforeInstr);
    expect(pct(stall)).toBeCloseTo(beforeStall, 5);
  });

  it('PR-SOURCE-019: every Source dropdown opens; popup uses the metric menu', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() }, attachTo: document.body });
    const ids = [
      'source-view-select',
      'source-file-select',
      'source-navigate-by',
      'source-asm-select',
      'source-asm-navigate-by',
    ];
    for (const id of ids) {
      const trigger = wrapper.get(`[data-testid="${id}"]`);
      expect(trigger.element.tagName).toBe('BUTTON');
      expect(trigger.attributes('disabled')).toBeUndefined();
      expect(trigger.element.closest('.pr-block-pill')).toBeTruthy();
    }

    expect(wrapper.get('[data-testid="source-view-select"]').attributes('aria-label')).toBe('视图');
    await wrapper.get('[data-testid="source-view-select"]').trigger('click');
    const menu = document.querySelector('[data-testid="source-view-select-menu"]');
    expect(menu).toBeTruthy();
    expect(menu?.classList.contains('pr-source-select__menu')).toBe(true);
    const options = [...menu!.querySelectorAll('[data-testid="source-view-select-option"]')];
    expect(options.map((option) => option.textContent)).toEqual([
      '来源',
      'SASS',
      '来源和 SASS',
    ]);
    // Default mode is both panes.
    expect(options[0]?.classList.contains('pr-source-select__option--selected')).toBe(false);
    expect(options[2]?.classList.contains('pr-source-select__option--selected')).toBe(true);

    await wrapper.get('[data-testid="source-asm-select"]').trigger('click');
    const asmMenu = document.querySelector('[data-testid="source-asm-select-menu"]');
    expect(asmMenu?.querySelectorAll('[data-testid="source-asm-select-option"]')).toHaveLength(1);
    expect(asmMenu?.querySelector('.pr-source-select__option--selected')?.textContent).toContain(
      'sharpen[abi:v1,mock-ascendc]',
    );

    const popup = (await import('./SourcePillSelect.vue?raw')).default as string;
    expect(popup).toMatch(
      /\.pr-source-select__menu\s*\{[^}]*background:\s*var\(--pr-surface-raised/,
    );
    expect(popup).toMatch(
      /\.pr-source-select__option--selected\s*\{[^}]*background:\s*var\(--pr-src-accent/,
    );
    expect(popup).toMatch(/border-radius:\s*4px/);
    expect(popup).toMatch(
      /\.pr-source-select__menu\s*\{[^}]*max-height:\s*min\(240px,\s*calc\(100vh - 16px\)\)/,
    );
    expect(popup).toMatch(/\.pr-source-select__menu\s*\{[^}]*overflow-y:\s*auto/);
    // Own scrollbar chrome (teleport prefers `.pr-root` for light tokens).
    expect(popup).toMatch(/\.pr-source-select__menu::-webkit-scrollbar\s*\{[^}]*width:\s*8px/);
    expect(popup).toMatch(
      /\.pr-source-select__menu::-webkit-scrollbar-track\s*\{[^}]*background:\s*transparent/,
    );
    expect(popup).toMatch(
      /\.pr-source-select__menu::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--pr-scrollbar-thumb/,
    );
    expect(popup).toMatch(/\.pr-source-select__menu::-webkit-scrollbar-button\s*\{[^}]*display:\s*none/);
    wrapper.unmount();
  });

  it('PR-SOURCE-030: View selector defaults to both and filters the panes', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
      attachTo: document.body,
    });
    const view = wrapper.get('[data-testid="source-view-select"]');
    const viewLabel = wrapper.get('[data-testid="source-view-select-label"]');
    expect(view.attributes('aria-label')).toBe('视图');
    expect(wrapper.get('[data-testid="source-view-toolbar"] label').text()).toBe('视图：');
    expect(viewLabel.text()).toBe('来源和 SASS');
    expect(wrapper.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-pane-asm"]').exists()).toBe(true);

    // Source only hides the SASS pane and selects Source.
    await pickNavigate(wrapper, 'source-view-select', 'source');
    expect(viewLabel.text()).toBe('来源');
    expect(wrapper.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-pane-asm"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );

    // SASS only hides the Source pane and selects SASS.
    await pickNavigate(wrapper, 'source-view-select', 'asm');
    expect(viewLabel.text()).toBe('SASS');
    expect(wrapper.find('[data-testid="source-pane-source"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-pane-asm"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="source-pane-asm"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );

    // Both restores both panes and keeps the SASS selection.
    await pickNavigate(wrapper, 'source-view-select', 'both');
    expect(viewLabel.text()).toBe('来源和 SASS');
    expect(wrapper.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-pane-asm"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="source-pane-asm"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).not.toContain(
      'pr-source-view__pane--selected',
    );

    // Asm click while Source is unmounted must not swallow the next source click.
    await pickNavigate(wrapper, 'source-view-select', 'asm');
    await wrapper.get('[data-testid="source-pane-asm"] tr[data-line="2"]').trigger('click');
    await pickNavigate(wrapper, 'source-view-select', 'both');
    await wrapper.get('[data-testid="source-pane-source"] tr[data-line="61"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
    expect(
      wrapper.get('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--current').attributes('data-line'),
    ).toBe('6');
    wrapper.unmount();
  });

  it('PR-SOURCE-041: an assembly-only model keeps the Source pane with empty state and all View options', async () => {
    const base = mockSourceCorrelation();
    const assemblyOnly: SourceCorrelationModel = { ...base, files: [] };
    const wrapper = mount(SourceView, {
      props: { model: assemblyOnly, workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    // Source pane stays mounted with empty card, None file pill, and no workspace controls.
    expect(wrapper.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-view-empty-source"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-file-select"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toBe('暂无');
    expect(wrapper.find('[data-testid="source-navigate-by"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-source-workspace-pick"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="source-view-asm-workspace-pick"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
    // The View picker keeps all three options.
    const values = () =>
      [...document.querySelectorAll('[data-testid="source-view-select-menu"] [data-value]')].map(
        (el) => el.getAttribute('data-value'),
      );
    await wrapper.get('[data-testid="source-view-select"]').trigger('click');
    expect(values()).toEqual(['source', 'asm', 'both']);
    expect(wrapper.get('[data-testid="source-view-select-label"]').text()).toBe('来源和 SASS');
    await wrapper.get('[data-testid="source-view-select"]').trigger('click');
    wrapper.unmount();

    // A model swap in both directions keeps the panes and the picker consistent.
    const swapped = mount(SourceView, {
      props: { model: base, workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    expect(swapped.get('[data-testid="source-view-select-label"]').text()).toBe('来源和 SASS');
    await swapped.setProps({ model: assemblyOnly });
    await flushPromises();
    expect(swapped.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(swapped.find('[data-testid="source-view-empty-source"]').exists()).toBe(true);
    expect(swapped.find('[data-testid="source-workspace-hint"]').exists()).toBe(false);
    expect(swapped.get('[data-testid="source-view-select-label"]').text()).toBe('来源和 SASS');
    await swapped.setProps({ model: base });
    await flushPromises();
    expect(swapped.find('[data-testid="source-pane-source"]').exists()).toBe(true);
    expect(swapped.find('[data-testid="source-view-empty-source"]').exists()).toBe(false);
    expect(swapped.get('[data-testid="source-view-select-label"]').text()).toBe('来源和 SASS');
    swapped.unmount();
  });

  it('PR-SOURCE-044b: an explicit pick of a missing-source file survives a same-shape model swap', async () => {
    const base = mockSourceCorrelation();
    const first = base.files[0]!;
    const second = {
      ...first,
      id: 'other.asc',
      path: 'other.asc',
    };
    const two = { ...base, files: [first, second] };
    const wrapper = mount(SourceView, { props: { model: two } });
    await flushPromises();
    await pickNavigate(wrapper, 'source-file-select', 'other.asc');
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toContain('other.asc');

    // The user chose it, so a refresh that keeps the ids must not fall back.
    const blanked = {
      ...two,
      files: [
        first,
        { ...second, text: '// missing source embed: /build/other.asc\n' },
      ],
    };
    await wrapper.setProps({ model: blanked });
    await flushPromises();
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toContain('other.asc');
    expect(wrapper.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-SOURCE-044b: a swap without an explicit pick returns to the first real file', async () => {
    const base = mockSourceCorrelation();
    const first = base.files[0]!;
    const second = {
      ...first,
      id: 'other.asc',
      path: 'other.asc',
    };
    const two = { ...base, files: [first, second] };
    const wrapper = mount(SourceView, { props: { model: two } });
    await flushPromises();
    // Same ids and count, but the first file becomes a placeholder: without a
    // pick the reset must skip it and keep the second real file's text.
    const blanked = {
      ...two,
      files: [
        { ...first, text: '// missing source embed: /build/other.asc\n' },
        second,
      ],
    };
    await wrapper.setProps({ model: blanked });
    await flushPromises();
    expect(wrapper.get('[data-testid="source-file-select-label"]').text()).toContain('other.asc');
    wrapper.unmount();
  });

  it('PR-SOURCE-044: a source model after an assembly-only one selects Source again', async () => {
    const base = mockSourceCorrelation();
    const assemblyOnly: SourceCorrelationModel = { ...base, files: [] };
    const wrapper = mount(SourceView, { props: { model: assemblyOnly } });
    await flushPromises();
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
    expect(wrapper.get('[data-testid="source-pane-asm"]').classes()).not.toContain(
      'pr-source-view__pane--selected',
    );
    await wrapper.setProps({ model: base });
    await flushPromises();
    // The Source pane returns selected, so chrome drives Source rows again.
    expect(wrapper.get('[data-testid="source-pane-source"]').classes()).toContain(
      'pr-source-view__pane--selected',
    );
    expect(wrapper.get('[data-testid="source-pane-asm"]').classes()).not.toContain(
      'pr-source-view__pane--selected',
    );
    await wrapper.get('[data-testid="source-find-next"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(
      wrapper.findAll('[data-testid="source-pane-source"] tr.pr-src-metrics__row--current'),
    ).toHaveLength(1);
    expect(
      wrapper.findAll('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--current'),
    ).toHaveLength(0);

    // Search drives the selected pane only: a source-only token never moves SASS.
    await wrapper.get('[data-testid="source-pane-asm"]').trigger('pointerdown');
    const search = wrapper.get('[data-testid="source-search"]');
    await search.setValue('Convolve');
    await wrapper.vm.$nextTick();
    await flushPromises();
    await search.trigger('keydown', { key: 'Enter' });
    await wrapper.vm.$nextTick();
    expect(
      wrapper.findAll('[data-testid="source-pane-source"] tr.pr-src-metrics__row--current'),
    ).toHaveLength(1);
    expect(
      wrapper.findAll('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--current'),
    ).toHaveLength(0);

    // A token both panes carry: the match chips prove SASS sees the query, and
    // Enter must step the selected SASS pane instead of the Source one.
    await search.setValue('AD');
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(
      wrapper.findAll('[data-testid="source-pane-asm"] .pr-field-match').length,
    ).toBeGreaterThan(0);
    const sassMatches = base.assembly.lines
      .filter((row) => String(row.values.assembly ?? '').toLowerCase().includes('ad'))
      .map((row) => row.line);
    await search.trigger('keydown', { key: 'Enter' });
    await wrapper.vm.$nextTick();
    const sassCurrent = wrapper.findAll(
      '[data-testid="source-pane-asm"] tr.pr-src-metrics__row--current',
    );
    expect(sassCurrent).toHaveLength(1);
    expect(sassMatches).toContain(Number(sassCurrent[0]!.attributes('data-line')));
    wrapper.unmount();
  });

  it('PR-SOURCE-045b: SourceView forwards locale to the Sudu and SASS tables', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation(), locale: 'en' },
    });
    await flushPromises();
    const sassLabel = wrapper
      .get(
        '[data-testid="source-pane-asm"] [data-testid="source-metrics-head"] [data-testid="source-col-resize"]',
      )
      .attributes('aria-label');
    expect(sassLabel).toBe(t('sourceResizeColumn', 'en'));
    expect(sassLabel).not.toBe(t('sourceResizeColumn', 'zh-CN'));
    // The Sudu pane gets the same prop through SourceView, not a direct mount.
    const suduLabel = wrapper
      .get('[data-testid="source-pane-source"] [data-testid="source-col-resize"]')
      .attributes('aria-label');
    expect(suduLabel).toBe(t('sourceResizeColumn', 'en'));
    wrapper.unmount();
  });

  it('PR-SOURCE-045c: locale reaches both metrics table resize handles', async () => {
    const model = mockSourceCorrelation();
    const sourcePane = mount(SuduCodePane, {
      props: { file: model.files[0]!, workerUrl: '/w.js', locale: 'en' },
    });
    const asmPane = mount(AsmTablePane, { props: { file: model.assembly, locale: 'en' } });
    await flushPromises();
    // The English label is non-empty, so an empty aria-label fails this pair.
    expect(sourcePane.get('[data-testid="source-col-resize"]').attributes('aria-label')).toBe(
      t('sourceResizeColumn', 'en'),
    );
    expect(
      asmPane
        .get('[data-testid="source-metrics-head"] [data-testid="source-col-resize"]')
        .attributes('aria-label'),
    ).toBe(t('sourceResizeColumn', 'en'));
  });

  it('PR-SOURCE-030: remounting SASS scrolls to the stored asm line', async () => {
    const base = mockSourceCorrelation();
    const sharpen = base.files[0]!;
    const late = sharpen.sourceToAsm!.get(128)!;
    const sharpenMap = new Map(sharpen.sourceToAsm);
    sharpenMap.delete(128);
    const asmToSource = new Map(base.asmToSource);
    for (const line of late) asmToSource.set(line, { fileId: 'other.cpp', line: 2 });
    const model = {
      ...base,
      files: [
        { ...sharpen, sourceToAsm: sharpenMap },
        {
          ...sharpen,
          id: 'other.cpp',
          path: 'other.cpp',
          sourceToAsm: new Map([[2, late]]),
        },
      ],
      asmToSource,
    };
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    await pickNavigate(wrapper, 'source-view-select', 'source');
    await wrapper.get('[data-testid="source-pane-source"] tr[data-line="85"]').trigger('click');
    await pickNavigate(wrapper, 'source-view-select', 'both');
    const scroll = wrapper.get(
      '[data-testid="source-pane-asm"] [data-testid="source-metrics-scroll"]',
    ).element;
    let scrollTop = 0;
    Object.defineProperty(scroll, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set(next: number) {
        scrollTop = next;
      },
    });
    await flushPromises();
    // Line 85 maps to asm 17, past the fallback viewport's first third.
    expect(scrollTop).toBeGreaterThan(0);
    expect(
      wrapper.get('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--current').attributes('data-line'),
    ).toBe('17');

    // No caret: remount scrolls to the first instruction of the selected file.
    await pickNavigate(wrapper, 'source-view-select', 'source');
    await pickNavigate(wrapper, 'source-file-select', 'other.cpp');
    await pickNavigate(wrapper, 'source-view-select', 'both');
    const fileScroll = wrapper.get(
      '[data-testid="source-pane-asm"] [data-testid="source-metrics-scroll"]',
    ).element;
    let fileScrollTop = 0;
    Object.defineProperty(fileScroll, 'scrollTop', {
      configurable: true,
      get: () => fileScrollTop,
      set(next: number) {
        fileScrollTop = next;
      },
    });
    await flushPromises();
    expect(fileScrollTop).toBeGreaterThan(0);
    expect(
      wrapper
        .findAll('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--correlated')
        .map((row) => row.attributes('data-line')),
    ).toEqual(late.map(String));
    wrapper.unmount();
  });

  it('PR-SOURCE-032: the pill label toggles the menu and the chevron toggles it once', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
      attachTo: document.body,
    });
    await flushPromises();
    const button = wrapper.get('[data-testid="source-navigate-by"]');
    const label = wrapper.get('[data-testid="source-navigate-by-label"]');
    const menu = () => document.querySelector('[data-testid="source-navigate-by-menu"]');

    await label.trigger('click');
    expect(menu()).not.toBeNull();
    expect(button.attributes('aria-expanded')).toBe('true');

    await label.trigger('click');
    expect(menu()).toBeNull();
    expect(button.attributes('aria-expanded')).toBe('false');

    await button.trigger('click');
    expect(menu()).not.toBeNull();
    expect(button.attributes('aria-expanded')).toBe('true');
    wrapper.unmount();

    const pill = (await import('./SourcePillSelect.vue?raw')).default as string;
    // Light `.pr-block-pill` restates a filled triangle; Source pills keep the stroke chevron.
    expect(pill).toMatch(
      /\.pr-root\[data-theme='light'\]\s+\.pr-source-view__select\.pr-block-pill\s*\{[^}]*background-image:\s*none/,
    );
  });

  it('PR-SOURCE-020: search reuses the timeline control; clear does not widen it', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    expect(wrapper.find('.pr-source-view__search').exists()).toBe(false);
    expect(wrapper.find('.pr-toolbar__search').exists()).toBe(true);
    const search = wrapper.find('[data-testid="source-search"]');
    await search.setValue('FFMA');
    await wrapper.vm.$nextTick();
    const clear = wrapper.find('[data-testid="source-search-clear"]');
    expect(clear.exists()).toBe(true);
    expect(clear.element.parentElement?.classList.contains('pr-toolbar__search')).toBe(true);

    const src = (await import('../ReportToolbar/ToolbarSearch.vue?raw')).default as string;
    expect(src).toMatch(/width:\s*190px/);
    expect(src).toMatch(/box-sizing:\s*border-box/);
    expect(src).toMatch(/\.pr-toolbar__search-clear\s*\{[^}]*position:\s*absolute/);
    expect(src).toMatch(/flex:\s*0 0 190px/);
    const view = (await import('./SourceView.vue?raw')).default as string;
    expect(view).not.toMatch(/pr-source-view__search/);
    expect(view).toContain('ToolbarSearch');

    await wrapper.find('[data-testid="source-pane-asm"]').trigger('pointerdown');
    await search.trigger('keydown', { key: 'Enter' });
    await wrapper.vm.$nextTick();
    expect(wrapper.findAll('[data-testid="source-metrics"]')[1]!.findAll('tr.pr-src-metrics__row--current').length).toBe(
      1,
    );
  });

  it('PR-SOURCE-021: editor context menu is Copy only and copies the selection', async () => {
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation(), locale: 'en' } });
    await flushPromises();
    const ed = await latestSuduEditor() as {
      getText?: () => string;
      $editor0?: {
        $model: {
          $selection: {
            $startPos: { $line: number; $charPos: number };
            $endPos: { $line: number; $charPos: number };
          };
        };
      };
    };
    ed.getText = () => 'alpha\nbeta';
    ed.$editor0 = {
      $model: {
        $selection: {
          $startPos: { $line: 0, $charPos: 1 },
          $endPos: { $line: 0, $charPos: 4 },
        },
      },
    };
    const writeText = vi.fn(async () => {});
    const prevClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const host = wrapper.get('[data-testid="sudu-editor-host"]');
    let bubbled = false;
    host.element.addEventListener('contextmenu', () => {
      bubbled = true;
    });
    const opened = host.element.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 40,
    }));
    await wrapper.vm.$nextTick();
    expect(opened).toBe(false);
    expect(bubbled).toBe(false);

    const menu = document.querySelector('[data-testid="sudu-context-menu"]');
    expect(menu).toBeTruthy();
    expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(1);
    expect(menu?.textContent).toContain('Copy');
    expect(menu?.textContent ?? '').not.toMatch(/Go to|Align With|Language|Settings/);

    document.querySelector<HTMLButtonElement>('[data-testid="sudu-context-copy"]')?.click();
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('lph');
    expect(document.querySelector('[data-testid="sudu-context-menu"]')).toBeNull();

    writeText.mockClear();
    ed.$editor0!.$model.$selection.$endPos = { $line: 0, $charPos: 1 };
    host.element.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 40,
    }));
    await wrapper.vm.$nextTick();
    document.querySelector<HTMLButtonElement>('[data-testid="sudu-context-copy"]')?.click();
    await flushPromises();
    expect(writeText).not.toHaveBeenCalled();

    host.element.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 12,
    }));
    await wrapper.vm.$nextTick();
    expect(document.querySelector('[data-testid="sudu-context-menu"]')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await wrapper.vm.$nextTick();
    expect(document.querySelector('[data-testid="sudu-context-menu"]')).toBeNull();

    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard });
    wrapper.unmount();
    expect(document.querySelector('[data-testid="sudu-context-menu"]')).toBeNull();
  });

  it('PR-SOURCE-022: both pane bars wrap together when one overflows', async () => {
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation(), workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    const bars = wrapper.findAll('[data-testid="source-pane-bar"]');
    expect(bars).toHaveLength(2);

    function box(el: Element, width: number, which: 'client' | 'rect') {
      if (which === 'client') {
        Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
        return;
      }
      Object.defineProperty(el, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ width } as DOMRect),
      });
    }

    const [left, right] = bars.map((b) => b.element);
    // Left fits; right Source + Navigate By overflows by half a pixel.
    box(left!, 600, 'client');
    box(left!.querySelector('.pr-source-view__pane-bar-lead')!, 200, 'rect');
    box(left!.querySelector('.pr-source-view__pane-bar-nav')!, 180, 'rect');
    box(right!, 600, 'client');
    box(right!.querySelector('.pr-source-view__pane-bar-lead')!, 600.5, 'rect');
    box(right!.querySelector('.pr-source-view__pane-bar-nav')!, 180, 'rect');
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');
    expect(wrapper.get('[data-testid="source-view"]').classes()).toContain('pr-source-view--pane-bars-two');
    expect(wrapper.findAll('.pr-source-view__pane-bar-break')).toHaveLength(2);

    box(right!.querySelector('.pr-source-view__pane-bar-lead')!, 200, 'rect');
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('one');

    // The pick sits outside the lead now: its width must still reach the measure.
    const pick = left!.querySelector('.pr-source-view__workspace-pick');
    expect(pick).not.toBeNull();
    box(pick!, 240, 'rect');
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');

    box(pick!, 80, 'rect');
    box(pick!, 80, 'client');
    // A shrunk pick keeps its natural width: scrollWidth beats the shrunk box.
    Object.defineProperty(pick!, 'scrollWidth', { configurable: true, value: 240 });
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');

    Object.defineProperty(pick!, 'scrollWidth', { configurable: true, value: 0 });
    window.dispatchEvent(new Event('resize'));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('one');

    // Only the two-line mode shrinks the pick, so the wrapped row fits.
    const viewSrc = (await import('./SourceView.vue?raw')).default as string;
    const twoLinePick = /\.pr-source-view--pane-bars-two \.pr-source-view__workspace-pick\s*\{([^}]*)\}/.exec(viewSrc);
    expect(twoLinePick?.[1]).toMatch(/flex:\s*1 1 0/);
    expect(twoLinePick?.[1]).toMatch(/max-width:\s*max-content/);
    expect(twoLinePick?.[1]).not.toMatch(/max-width:\s*max\(96px/);
    expect(twoLinePick?.[1]).not.toMatch(/calc-size/);
    expect(twoLinePick?.[1]).toMatch(/min-width:\s*min\(96px,\s*max\(0px,\s*calc\(100% - 54px\)\)\)/);
    expect(twoLinePick?.[1]).toMatch(/text-overflow:\s*ellipsis/);
    // The pick shares the nav row's 8px top offset, so both sit on one baseline.
    expect(twoLinePick?.[1]).toMatch(/margin-top:\s*8px/);
    // Nav keeps its 44px floor; only a rendered pick reserves gap plus 96px floor.
    const twoLineNav = /\.pr-source-view--pane-bars-two \.pr-source-view__pane-bar-nav\s*\{([^}]*)\}/.exec(viewSrc);
    expect(twoLineNav?.[1]).toMatch(/min-width:\s*44px/);
    expect(twoLineNav?.[1]).toMatch(/max-width:\s*100%/);
    expect(twoLineNav?.[1]).toMatch(/overflow:\s*hidden/);
    const twoLineNavWithPick = /\.pr-source-view--pane-bars-two \.pr-source-view__pane-bar--has-pick \.pr-source-view__pane-bar-nav\s*\{([^}]*)\}/.exec(viewSrc);
    expect(twoLineNavWithPick?.[1]).toMatch(/max-width:\s*max\(44px,\s*calc\(100% - 106px\)\)/);
    expect(bars[0]!.classes()).toContain('pr-source-view__pane-bar--has-pick');
    expect(bars[1]!.classes()).not.toContain('pr-source-view__pane-bar--has-pick');
    wrapper.unmount();
  });

  it('PR-SOURCE-022: wrapped pane bar without a workspace pick lets Navigate By use the row', async () => {
    const base = mockSourceCorrelation();
    const pathless: SourceCorrelationModel = {
      ...base,
      files: [{ ...base.files[0]!, path: '' }],
    };
    const wrapper = mount(SourceView, {
      props: { model: pathless, workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    for (const bar of wrapper.findAll('[data-testid="source-pane-bar"]')) {
      expect(bar.find('.pr-source-view__workspace-pick').exists()).toBe(false);
      expect(bar.classes()).not.toContain('pr-source-view__pane-bar--has-pick');
    }
    wrapper.unmount();
  });

  it('PR-SOURCE-049: source and diff toolbars wrap instead of overlapping or stretching', async () => {
    const viewSrc = (await import('./SourceView.vue?raw')).default as string;
    const pillSrc = (await import('./SourcePillSelect.vue?raw')).default as string;
    expect(viewSrc).toMatch(/\.pr-source-view__views-row\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(viewSrc).toMatch(/\.pr-source-view__views-row\s*\{[^}]*overflow-x:\s*clip/);
    expect(viewSrc).toMatch(/\.pr-source-view__actions\s*\{[^}]*flex:\s*0 0 auto/);
    expect(viewSrc).toMatch(/\.pr-source-view__actions\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(viewSrc).toMatch(/\.pr-source-view__actions\s*\{[^}]*justify-content:\s*flex-end/);
    expect(viewSrc).toMatch(/\.pr-source-view__icon-btn\s*\{[^}]*flex:\s*0 0 auto/);
    const declarations = (css: string, selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const body = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
      return new Map(body.split(';').map((line) => line.split(':')).filter(([k, v]) => k && v != null)
        .map(([k, v]) => [k!.trim(), v!.trim()]));
    };
    const fieldDecls = declarations(pillSrc, '.pr-source-view__field');
    expect(fieldDecls.get('min-width')).toBe('44px');
    expect(fieldDecls.get('overflow')).toBe('hidden');
    const labelDecls = declarations(pillSrc, '.pr-source-view__field > label');
    expect(labelDecls.get('min-width')).toBe('0');
    expect(labelDecls.get('text-overflow')).toBe('ellipsis');
    const selectDecls = declarations(pillSrc, '.pr-source-view__select');
    expect(selectDecls.get('min-width')).toBe('38px');
    expect(selectDecls.get('overflow')).toBe('hidden');
  });

  it('PR-SOURCE-022b: a mounting pick re-measures the pane bars without a resize', async () => {
    const range = vi.spyOn(document, 'createRange').mockReturnValue({
      selectNodeContents: vi.fn(),
      getBoundingClientRect: () => ({ width: 240 }) as DOMRect,
    } as unknown as Range);
    try {
      const wrapper = mount(SourceView, {
        props: { model: mockSourceCorrelation() },
        attachTo: document.body,
      });
      await flushPromises();
      const bars = wrapper.findAll('[data-testid="source-pane-bar"]').map((b) => b.element);
      expect(bars).toHaveLength(2);

      function box(el: Element, width: number, which: 'client' | 'rect') {
        if (which === 'client') {
          Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
          return;
        }
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ width }) as DOMRect,
        });
      }

      for (const bar of bars) {
        box(bar, 600, 'client');
        box(bar.querySelector('.pr-source-view__pane-bar-lead')!, 200, 'rect');
        box(bar.querySelector('.pr-source-view__pane-bar-nav')!, 180, 'rect');
      }
      // Both bars fit while no pick is present.
      window.dispatchEvent(new Event('resize'));
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('one');

      // The pick mounts; its width must reach the measure without a host resize.
      await wrapper.setProps({ workspaceAvailable: true });
      await wrapper.vm.$nextTick();
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');
      wrapper.unmount();
    } finally {
      range.mockRestore();
    }
  });

  it('PR-SOURCE-031: the English import label widens the button and remeasures the bars', async () => {
    const viewSrc = (await import('./SourceView.vue?raw')).default as string;
    const pickRule = /(?:^|\n)\.pr-source-view__workspace-pick\s*\{([^}]*)\}/.exec(viewSrc);
    expect(pickRule?.[1]).toMatch(/width:\s*max-content/);
    expect(pickRule?.[1]).toMatch(/min-width:\s*96px/);
    expect(pickRule?.[1]).not.toMatch(/(?:^|[^-\w])width:\s*96px/);

    let labelWidth = 48;
    const range = vi.spyOn(document, 'createRange').mockImplementation(() => ({
      selectNodeContents: () => {},
      getBoundingClientRect: () => ({ width: labelWidth }) as DOMRect,
    }) as unknown as Range);
    try {
      const wrapper = mount(SourceView, {
        props: { model: mockSourceCorrelation(), workspaceAvailable: true, locale: 'zh-CN' },
        attachTo: document.body,
      });
      await flushPromises();
      const bars = wrapper.findAll('[data-testid="source-pane-bar"]').map((b) => b.element);
      expect(bars).toHaveLength(2);

      function box(el: Element, width: number, which: 'client' | 'rect') {
        if (which === 'client') {
          Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
          return;
        }
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ width }) as DOMRect,
        });
      }

      for (const bar of bars) {
        box(bar, 600, 'client');
        box(bar.querySelector('.pr-source-view__pane-bar-lead')!, 200, 'rect');
        box(bar.querySelector('.pr-source-view__pane-bar-nav')!, 180, 'rect');
      }
      window.dispatchEvent(new Event('resize'));
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-workspace-hint"]').text()).toBe(t('sourceImport', 'zh-CN'));
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('one');

      // English is longer than the 96px Chinese floor. No host resize — locale alone remeasures.
      labelWidth = 360;
      await wrapper.setProps({ locale: 'en' });
      await wrapper.vm.$nextTick();
      await wrapper.vm.$nextTick();
      const button = wrapper.get('[data-testid="source-workspace-hint"]');
      expect(button.text()).toBe(t('sourceImport', 'en'));
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');
      wrapper.unmount();
    } finally {
      range.mockRestore();
    }
  });

  it('PR-SOURCE-022: a wrapped bar keeps the 96px floor when the locale shortens the label', async () => {
    let labelWidth = 200;
    const range = vi.spyOn(document, 'createRange').mockImplementation(() => ({
      selectNodeContents: () => {},
      getBoundingClientRect: () => ({ width: labelWidth }) as DOMRect,
    }) as unknown as Range);
    try {
      const wrapper = mount(SourceView, {
        props: { model: mockSourceCorrelation(), workspaceAvailable: true, locale: 'en' },
        attachTo: document.body,
      });
      await flushPromises();
      const bars = wrapper.findAll('[data-testid="source-pane-bar"]').map((b) => b.element);
      expect(bars).toHaveLength(2);

      function box(el: Element, width: number, which: 'client' | 'rect') {
        if (which === 'client') {
          Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
          return;
        }
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ width }) as DOMRect,
        });
      }

      // Narrower than the 96px floor, wider than a short Chinese label.
      for (const bar of bars) {
        box(bar, 80, 'client');
        box(bar.querySelector('.pr-source-view__pane-bar-lead')!, 1, 'rect');
        box(bar.querySelector('.pr-source-view__pane-bar-nav')!, 1, 'rect');
      }
      window.dispatchEvent(new Event('resize'));
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');

      labelWidth = 20;
      await wrapper.setProps({ locale: 'zh-CN' });
      await wrapper.vm.$nextTick();
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-workspace-hint"]').text()).toBe(t('sourceImport', 'zh-CN'));
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('two');

      // The same short label unwraps once the bar can hold the 96px floor.
      for (const bar of bars) box(bar, 400, 'client');
      window.dispatchEvent(new Event('resize'));
      await wrapper.vm.$nextTick();
      expect(wrapper.get('[data-testid="source-view"]').attributes('data-pane-bars')).toBe('one');
      wrapper.unmount();
    } finally {
      range.mockRestore();
    }
  });

  it('PR-SOURCE-029: device pixel ratio change refreshes metrics row height', async () => {
    const { newEditor } = await import('@sudu-ide/code-review');
    const original = vi.mocked(newEditor).getMockImplementation();
    let dpr = 1;
    let lineHeight = 18;
    // Past the pre-commit max (row 18px) and inside the post-commit max (row 20px).
    const lineCount = 200;
    const viewportPx = 360;
    const vScroll = 3400 * 1.25;
    const setVScrollPos = vi.fn();
    vi.mocked(newEditor).mockImplementationOnce((args) => {
      const ed = (original?.(args) ?? {}) as unknown as Record<string, unknown>;
      return {
        ...ed,
        getDevicePixelRatio: () => dpr,
        getLineHeight: () => lineHeight,
        getFontSize: () => 12 * dpr,
        getVScrollPos: () => vScroll,
        setVScrollPos,
      } as unknown as ReturnType<typeof newEditor>;
    });
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation() }, attachTo: document.body });
    const publishSuduResize = () => {
      dpr = 1.25;
      lineHeight = 25;
    };
    try {
      await flushPromises();
      const pane = wrapper.get('[data-testid="sudu-code-pane"]').element as HTMLElement;
      const rowHeight = () => parseFloat(pane.style.getPropertyValue('--pr-src-row-h'));
      expect(rowHeight()).toBe(18);

      const scroll = wrapper.get('[data-testid="source-metrics-scroll"]').element;
      let scrollTop = 0;
      const maxFor = (rowH: number) => Math.max(0, lineCount * rowH - viewportPx);
      Object.defineProperty(scroll, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (v: number) => {
          const max = maxFor(rowHeight());
          const next = Math.min(Math.max(0, v), max);
          if (next === scrollTop) return;
          scrollTop = next;
          queueMicrotask(() => scroll.dispatchEvent(new Event('scroll')));
        },
      });

      // Sudu publishes the new line height from its own resize listener, registered
      // after the pane listener. Added after mount so it runs after scheduleGeomRefresh
      // and before the rAF. A synchronous readGeom in the pane listener still sees 18px at dpr 1.
      window.addEventListener('resize', publishSuduResize);
      setVScrollPos.mockClear();
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      await wrapper.vm.$nextTick();
      expect(rowHeight()).toBeCloseTo(25 / 1.25, 5);
      const metricsRow = wrapper.findAll('[data-testid="source-metrics"]')[0]!.find('tr[data-line="1"]');
      expect(parseFloat(metricsRow.attributes('style')?.match(/height:\s*([0-9.]+)px/)?.[1] ?? '')).toBeCloseTo(
        25 / 1.25,
        5,
      );
      expect(scrollTop).toBeCloseTo(vScroll / dpr, 5);
      expect(scrollTop).toBeGreaterThan(maxFor(18));
      expect(scrollTop).toBeLessThanOrEqual(maxFor(rowHeight()));
      expect(setVScrollPos).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('resize', publishSuduResize);
      if (original) vi.mocked(newEditor).mockImplementation(original);
      wrapper.unmount();
    }
  });

  it('PR-SOURCE-023: left pane hides columns until the editor geometry is ready', async () => {
    const { newEditor } = await import('@sudu-ide/code-review');
    const original = vi.mocked(newEditor).getMockImplementation();
    let editorHeight = 0;
    vi.mocked(newEditor).mockImplementationOnce((args) => {
      const ed = (original?.(args) ?? {}) as unknown as Record<string, unknown>;
      return { ...ed, getEditorHeight: () => editorHeight } as ReturnType<typeof newEditor>;
    });
    const wrapper = mount(SourceView, { props: { model: mockSourceCorrelation(), workspaceAvailable: true } });
    await flushPromises();
    const pane = wrapper.get('[data-testid="sudu-code-pane"]');
    expect(pane.classes()).toContain('pr-sudu-pane--loading');
    expect(pane.attributes('aria-busy')).toBe('true');
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="sudu-metrics-header-row"]').exists()).toBe(true);
    expect(pane.find('.pr-sudu-pane__stage').exists()).toBe(true);
    // Before boot the pane-bar pick is already the one pick control.
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);

    editorHeight = 200;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await wrapper.vm.$nextTick();
    expect(pane.classes()).not.toContain('pr-sudu-pane--loading');
    expect(wrapper.find('[data-testid="sudu-loading"]').exists()).toBe(false);
    expect(pane.attributes('aria-busy')).toBe('false');
    expect(wrapper.find('[data-testid="sudu-editor-host"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="source-metrics"]')[0]!.find('tr[data-line="1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="source-workspace-hint"]').exists()).toBe(true);
    if (original) vi.mocked(newEditor).mockImplementation(original);
    wrapper.unmount();
  });

  it('PR-SOURCE-024: asc/desc step the selected pane by its Navigate By metric', async () => {
    const model = mockSourceCorrelation();
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    await flushPromises();

    function ordered(file: { lines: { line: number; values: Record<string, number | string | null> }[] }, col: string, desc: boolean) {
      const rows = file.lines
        .filter((l) => {
          const v = l.values[col];
          return typeof v === 'number' ? v !== 0 : v != null && v !== '';
        })
        .map((l) => ({
          line: l.line,
          value: typeof l.values[col] === 'number' ? l.values[col] : 0,
        }));
      rows.sort((a, b) => {
        if (a.value !== b.value) return desc ? b.value - a.value : a.value - b.value;
        return desc ? b.line - a.line : a.line - b.line;
      });
      return rows;
    }

    const asmInstr = ordered(model.assembly, 'instructionsExecuted', false);
    const asmStall = ordered(model.assembly, 'samplingStall', false);
    expect(asmInstr[0]!.line).not.toBe(asmStall[0]!.line);

    await wrapper.find('[data-testid="source-pane-asm"]').trigger('pointerdown');

    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const asmCurrent = () => {
      const row = asmTable.find('tr.pr-src-metrics__row--current');
      return row.exists() ? Number(row.attributes('data-line')) : null;
    };

    await wrapper.find('[data-testid="source-sort-asc"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmCurrent()).toBe(asmInstr[0]!.line);
    // Action buttons — never stay in the selected/pressed chrome.
    expect(wrapper.find('[data-testid="source-sort-asc"]').classes()).not.toContain(
      'pr-source-view__icon-btn--on',
    );
    expect(wrapper.find('[data-testid="source-sort-asc"]').attributes('aria-pressed')).toBeUndefined();

    await wrapper.find('[data-testid="source-sort-asc"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmCurrent()).toBe(asmInstr[1]!.line);
    expect(asmInstr[1]!.value).toBeGreaterThanOrEqual(asmInstr[0]!.value);

    const asmDesc = ordered(model.assembly, 'instructionsExecuted', true);
    const from = asmCurrent()!;
    const descNext = asmDesc[(asmDesc.findIndex((r) => r.line === from) + 1) % asmDesc.length]!.line;
    await wrapper.find('[data-testid="source-sort-desc"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmCurrent()).toBe(descNext);
    expect(wrapper.find('[data-testid="source-sort-desc"]').classes()).not.toContain(
      'pr-source-view__icon-btn--on',
    );
    expect(wrapper.find('[data-testid="source-sort-desc"]').attributes('aria-pressed')).toBeUndefined();
    expect(wrapper.find('[data-testid="source-sort-asc"]').attributes('aria-label')).toBe(
      t('sourceSortAsc'),
    );
    expect(wrapper.find('[data-testid="source-sort-desc"]').attributes('aria-label')).toBe(
      t('sourceSortDesc'),
    );

    // Already on the lowest — next lower stays.
    await asmTable.find(`tr[data-line="${asmDesc[asmDesc.length - 1]!.line}"]`).trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.find('[data-testid="source-sort-desc"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmCurrent()).toBe(asmDesc[asmDesc.length - 1]!.line);

    // Already on the highest — next higher stays.
    await asmTable.find(`tr[data-line="${asmDesc[0]!.line}"]`).trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.find('[data-testid="source-sort-asc"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(asmCurrent()).toBe(asmDesc[0]!.line);

    // Source pane walks its Navigate By; the linked pick sets both panes to 采样停滞.
    await wrapper.find('[data-testid="source-pane-source"]').trigger('pointerdown');
    await pickNavigate(wrapper, 'source-navigate-by', 'samplingStall');
    const sourceStall = ordered(model.files[0]!, 'samplingStall', false);
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await wrapper.find('[data-testid="source-sort-asc"]').trigger('click');
    await wrapper.vm.$nextTick();
    const sourceRow = sourceTable.find('tr.pr-src-metrics__row--current');
    expect(Number(sourceRow.attributes('data-line'))).toBe(sourceStall[0]!.line);
    wrapper.unmount();
  });

  it('PR-SOURCE-026: focus selects that file and line', async () => {
    const base = mockSourceCorrelation();
    const sharpen = base.files[0]!;
    const model = {
      ...base,
      files: [{ ...sharpen, id: 'other.cpp', path: 'other.cpp' }, sharpen],
    };

    const atLine1 = mount(SourceView, {
      props: { model, focus: { fileId: 'sharpen.cpp', line: 1 } },
    });
    await flushPromises();
    expect(atLine1.get('[data-testid="source-file-select-label"]').text()).toBe('sharpen.cpp');
    expect(
      atLine1.get('[data-testid="source-pane-source"] tr.pr-src-metrics__row--current').attributes('data-line'),
    ).toBe('1');
    expect(atLine1.find('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--correlated').exists()).toBe(
      false,
    );
    atLine1.unmount();

    const atMapped = mount(SourceView, {
      props: { model, focus: { fileId: 'sharpen.cpp', line: 46 } },
    });
    await flushPromises();
    expect(
      atMapped.get('[data-testid="source-pane-source"] tr.pr-src-metrics__row--current').attributes('data-line'),
    ).toBe('46');
    expect(
      atMapped
        .findAll('[data-testid="source-pane-asm"] tr.pr-src-metrics__row--correlated')
        .map((row) => Number(row.attributes('data-line'))),
    ).toEqual([1, 2, 3, 4, 5]);
    atMapped.unmount();
  });

  it('PR-SOURCE-027: shared disassembly stays whole; empty assembly shows a placeholder', async () => {
    const base = mockSourceCorrelation();
    const sharpen = base.files[0]!;
    const other = {
      ...sharpen,
      id: 'other.cpp',
      path: 'other.cpp',
      text: 'int other() {\n  return 0;\n}\n',
      lines: [
        { line: 1, values: { instructionsExecuted: 1, samplingStall: 0, warpOccupancy: 0.1 } },
        { line: 2, values: { instructionsExecuted: 4, samplingStall: 1, warpOccupancy: 0.2 } },
      ],
    };
    const sharpenMap = new Map(sharpen.sourceToAsm);
    const moved = sharpenMap.get(128)!;
    sharpenMap.delete(128);
    const otherMap = new Map<number, number[]>([[2, moved]]);
    const asmToSource = new Map(base.asmToSource);
    for (const line of moved) asmToSource.set(line, { fileId: 'other.cpp', line: 2 });
    const model = {
      ...base,
      files: [
        { ...sharpen, sourceToAsm: sharpenMap },
        { ...other, sourceToAsm: otherMap },
      ],
      asmToSource,
    };

    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    await flushPromises();
    const asmLines = () =>
      wrapper
        .findAll('[data-testid="asm-table-pane"] tr[data-line]')
        .map((row) => row.attributes('data-line'));
    const correlated = () =>
      wrapper
        .findAll('[data-testid="asm-table-pane"] tr.pr-src-metrics__row--correlated')
        .map((row) => row.attributes('data-line'));

    expect(asmLines()).toContain('1');
    expect(asmLines()).toContain(String(moved[0]));
    expect(correlated()).toEqual([]);

    await pickNavigate(wrapper, 'source-file-select', 'other.cpp');
    expect(asmLines()).toContain('1');
    expect(asmLines()).toContain(String(moved[0]));
    expect(correlated()).toEqual(moved.map(String));
    // Sync stays on: the file match highlights without a link toggle.

    await wrapper.find('[data-testid="asm-table-pane"] tr[data-line="40"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="source-file-select-label"]').text()).toContain('other.cpp');
    expect(
      wrapper.find('[data-testid="source-pane-source"] tr[data-line="2"]').classes(),
    ).toContain('pr-src-metrics__row--current');
    wrapper.unmount();

    const empty = {
      ...base,
      assembly: { ...base.assembly, lines: [], text: '' },
    };
    const missing = mount(SourceView, { props: { model: empty } });
    expect(missing.find('[data-testid="asm-table-pane"]').exists()).toBe(false);
    const missingCard = missing.get('[data-testid="asm-empty"]');
    expect(missingCard.find('img.pr-source-view__empty-image').attributes('src')).toBeTruthy();
    expect(missingCard.text()).toContain('找不到源码指令');
    expect(missingCard.text()).toContain('请从本地');
    expect(missingCard.find('[data-testid="source-view-asm-workspace-pick"]').exists()).toBe(false);
    missing.unmount();

    const missingEn = mount(SourceView, {
      props: { model: empty, locale: 'en', workspaceAvailable: true },
    });
    const missingEnCard = missingEn.get('[data-testid="asm-empty"]');
    expect(missingEnCard.text()).toContain(t('sourceMissingAsm', 'en'));
    expect(missingEnCard.text()).toContain(t('sourceImportHintBefore', 'en'));
    expect(missingEnCard.text()).toContain(t('sourceImportHintAfter', 'en'));
    expect(missingEnCard.get('[data-testid="source-view-asm-workspace-pick"]').text()).toBe(
      t('sourceImport', 'en'),
    );
    expect(missingEn.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(false);
    missingEn.unmount();

    const missingAsmOnly = mount(SourceView, {
      props: { model: empty, locale: 'en', workspaceAvailable: true },
      attachTo: document.body,
    });
    await pickNavigate(missingAsmOnly, 'source-view-select', 'asm');
    expect(missingAsmOnly.find('[data-testid="source-asm-workspace-hint"]').exists()).toBe(true);
    missingAsmOnly.unmount();
  });

  it('keeps caret and search when resolveSourceFile overlays same-shaped model', async () => {
    const base = mockSourceCorrelation();
    const missing = {
      ...base,
      mock: false as const,
      files: [
        {
          ...base.files[0]!,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model: missing, session: 1 } });
    await wrapper.find('[data-testid="source-pane-source"] tr[data-line="1"]').trigger('click');
    await wrapper.get('[data-testid="source-search"]').setValue('AscendC');
    await wrapper.vm.$nextTick();
    expect(
      wrapper.find('[data-testid="source-pane-source"] tr[data-line="1"]').classes(),
    ).toContain('pr-src-metrics__row--current');
    expect((wrapper.get('[data-testid="source-search"]').element as HTMLInputElement).value).toBe(
      'AscendC',
    );

    const filled = {
      ...missing,
      files: [
        {
          ...missing.files[0]!,
          text: 'extern "C" void gather_2d_custom() {\n  AscendC::TPipe pipe;\n}\n',
        },
      ],
    };
    // Same session: resolve overlay only — keep UI state even though file ids match.
    await wrapper.setProps({ model: filled, session: 1 });
    await wrapper.vm.$nextTick();
    expect((wrapper.get('[data-testid="source-search"]').element as HTMLInputElement).value).toBe(
      'AscendC',
    );
    expect(
      wrapper.find('[data-testid="source-pane-source"] tr[data-line="1"]').classes(),
    ).toContain('pr-src-metrics__row--current');

    // New session (operator / host swap) with the same basenames resets search.
    await wrapper.setProps({ model: { ...filled }, session: 2 });
    await wrapper.vm.$nextTick();
    expect((wrapper.get('[data-testid="source-search"]').element as HTMLInputElement).value).toBe(
      '',
    );
    expect(
      wrapper.find('[data-testid="source-pane-source"] tr.pr-src-metrics__row--current').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('PR-SRC-018: sparse emulate source renders a mapped document with blank gap rows', async () => {
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const pick = (line: number) => dense.lines.find((row) => row.line === line)!;
    const model: SourceCorrelationModel = {
      ...base,
      files: [
        { ...dense, sparse: true, lineCount: 128, lines: [pick(1), pick(46), pick(61)] },
      ],
    };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();

    const { newTextModel, newTextModelFromLines } = await import('@sudu-ide/code-review');
    expect(vi.mocked(newTextModel)).not.toHaveBeenCalled();
    expect(vi.mocked(newTextModelFromLines)).toHaveBeenCalledTimes(1);
    const descriptors = vi.mocked(newTextModelFromLines).mock.calls[0]![1];
    expect(descriptors.map((row) => row.lineNumber ?? 0)).toEqual([1, 0, 0, 46, 0, 0, 61]);

    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    // Only reported lines carry a number; skipped ranges are two blank rows.
    expect(sourceTable.findAll('tr.pr-src-metrics__row--gap')).toHaveLength(4);
    expect(sourceTable.find('tr[data-line="46"]').exists()).toBe(true);
    expect(sourceTable.find('tr[data-line="45"]').exists()).toBe(false);

    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    await asmTable.find('tr[data-line="2"]').trigger('click');
    await flushPromises();
    const ed = await latestSuduEditor();
    // Source 46 sits at document row 4 (two blank rows follow line 1).
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 1 });
    expect(sourceTable.find('tr[data-line="46"]').classes()).toContain(
      'pr-src-metrics__row--current',
    );

    // Caret on the blank row after line 1: the metrics highlight follows it.
    ed.setPosition({ lineNumber: 2, column: 1 });
    await flushPromises();
    const gaps = sourceTable.findAll('tr.pr-src-metrics__row--gap');
    expect(gaps[0]!.classes()).toContain('pr-src-metrics__row--current');
    expect(sourceTable.find('tr[data-line="1"]').classes()).not.toContain(
      'pr-src-metrics__row--current',
    );
    expect(sourceTable.find('tr[data-line="46"]').classes()).not.toContain(
      'pr-src-metrics__row--current',
    );
    wrapper.unmount();
  });

  it('PR-SRC-018f: Navigate By steps from a gap caret, not the stale source line', async () => {
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const model: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...dense,
          sparse: true,
          lineCount: 128,
          lines: [
            { line: 17, values: { instructionsExecuted: 1 } },
            { line: 46, values: { instructionsExecuted: 9 } },
            { line: 61, values: { instructionsExecuted: 2 } },
          ],
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    // Document: 17, gap, gap, 46, gap, gap, 61.
    await sourceTable.find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    const ed = await latestSuduEditor();

    // Leave 46 onto the following gap. Previous must return to 46, not skip to 17.
    ed.setPosition({ lineNumber: 5, column: 1 });
    await flushPromises();
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-find-prev"]').trigger('click');
    await flushPromises();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 1 });

    // Gap after 17. Next must select 46, not the row after the stale line 46.
    ed.setPosition({ lineNumber: 2, column: 1 });
    await flushPromises();
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-find-next"]').trigger('click');
    await flushPromises();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 1 });

    // 46 is the highest value, but the caret is on a gap — highest still moves there.
    ed.setPosition({ lineNumber: 2, column: 1 });
    await flushPromises();
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-nav-highest"]').trigger('click');
    await flushPromises();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 4, column: 1 });

    // Next higher starts the ascending order (line 17) instead of staying on 46.
    ed.setPosition({ lineNumber: 2, column: 1 });
    await flushPromises();
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-sort-asc"]').trigger('click');
    await flushPromises();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 1, column: 1 });
    wrapper.unmount();
  });

  it('PR-SRC-018g: search uses document rows, and a gap click restores that row', async () => {
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const rows = Array.from({ length: 128 }, () => '');
    rows[0] = 'line one';
    rows[45] = 'UNIQUE_SPARSE_TOKEN';
    const model: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...dense,
          text: `${rows.join('\n')}\n`,
          sparse: true,
          lineCount: 128,
          lines: [
            { line: 17, values: { instructionsExecuted: 1 } },
            { line: 46, values: { instructionsExecuted: 9 } },
          ],
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const ed = await latestSuduEditor();
    await wrapper.get('[data-testid="source-search"]').setValue('UNIQUE_SPARSE_TOKEN');
    await flushPromises();
    const tokenHit = ed.highlightRanges.mock.calls.at(-1)?.[0] as
      | { startLineNumber: number }[]
      | null;
    // Line 46 is document row 4 (17, gap, gap, 46), not source line 46.
    expect(tokenHit?.map((range) => range.startLineNumber)).toEqual([4]);

    const sourceTable = wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    await sourceTable.find('tr[data-line="17"]').trigger('click');
    await flushPromises();
    ed.setPosition({ lineNumber: 2, column: 1 });
    await flushPromises();
    const asmTable = wrapper.findAll('[data-testid="source-metrics"]')[1]!;
    const unmapped = model.assembly.lines.find((row) => !model.asmToSource.has(row.line))?.line;
    expect(unmapped).not.toBeNull();
    await asmTable.find(`tr[data-line="${unmapped}"]`).trigger('click');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    await wrapper.find('[data-testid="sudu-editor-host"]').trigger('pointerdown');
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--gap')[0]!.classes()).toContain(
      'pr-src-metrics__row--current',
    );
    expect(sourceTable.find('tr[data-line="17"]').classes()).not.toContain(
      'pr-src-metrics__row--current',
    );

    // sourceLine stayed null on the gap, so a new session must still clear it.
    await wrapper.setProps({ model: { ...model }, session: 1 });
    await flushPromises();
    expect(sourceTable.findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-find-next"]').trigger('click');
    await flushPromises();
    // No caret: next starts at the first data row (17), not the row after the old gap.
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 1, column: 1 });
    wrapper.unmount();
  });

  it('PR-SRC-018h: editor load error shows the collapsed document', async () => {
    const { newEditor } = await import('@sudu-ide/code-review');
    vi.mocked(newEditor).mockImplementationOnce(() => {
      throw new Error('boot failed');
    });
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const rows = Array.from({ length: 128 }, () => '');
    rows[45] = 'UNIQUE_SPARSE_TOKEN';
    const model: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...dense,
          text: `${rows.join('\n')}\n`,
          sparse: true,
          lineCount: 128,
          lines: [
            { line: 17, values: { instructionsExecuted: 1 } },
            { line: 46, values: { instructionsExecuted: 3 } },
          ],
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model } });
    await flushPromises();
    const fallback = wrapper.get('[data-testid="sudu-fallback"]');
    expect(fallback.text()).toContain('UNIQUE_SPARSE_TOKEN');
    expect(fallback.text().split('\n').length).toBeLessThan(10);
    wrapper.unmount();
  });

  it('PR-SRC-018i: a gap caret survives hiding Source, and an unmapped asm click clears it', async () => {
    const base = mockSourceCorrelation();
    const dense = base.files[0]!;
    const model: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...dense,
          sparse: true,
          lineCount: 128,
          lines: [
            { line: 17, values: { instructionsExecuted: 1 } },
            { line: 46, values: { instructionsExecuted: 9 } },
            { line: 61, values: { instructionsExecuted: 2 } },
          ],
        },
      ],
    };
    const wrapper = mount(SourceView, { props: { model }, attachTo: document.body });
    await flushPromises();
    const sourceTable = () => wrapper.findAll('[data-testid="source-metrics"]')[0]!;
    // Document: 17, gap, gap, 46, gap, gap, 61. Row 5 is the gap after 46.
    await sourceTable().find('tr[data-line="46"]').trigger('click');
    await flushPromises();
    let ed = await latestSuduEditor();
    ed.setPosition({ lineNumber: 5, column: 1 });
    await flushPromises();
    expect(sourceTable().findAll('tr.pr-src-metrics__row--gap')[2]!.classes()).toContain(
      'pr-src-metrics__row--current',
    );

    await pickNavigate(wrapper, 'source-view-select', 'asm');
    await pickNavigate(wrapper, 'source-view-select', 'both');
    await flushPromises();
    ed = await latestSuduEditor();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 5, column: 1 });
    expect(sourceTable().findAll('tr.pr-src-metrics__row--gap')[2]!.classes()).toContain(
      'pr-src-metrics__row--current',
    );
    expect(sourceTable().find('tr[data-line="46"]').classes()).not.toContain(
      'pr-src-metrics__row--current',
    );

    await pickNavigate(wrapper, 'source-view-select', 'asm');
    const unmapped = model.assembly.lines.find((row) => !model.asmToSource.has(row.line))?.line;
    expect(unmapped).not.toBeNull();
    await wrapper.get(`[data-testid="source-pane-asm"] tr[data-line="${unmapped}"]`).trigger('click');
    await pickNavigate(wrapper, 'source-view-select', 'source');
    await flushPromises();
    expect(sourceTable().findAll('tr.pr-src-metrics__row--current')).toHaveLength(0);
    ed = await latestSuduEditor();
    ed.setPosition.mockClear();
    await wrapper.find('[data-testid="source-find-next"]').trigger('click');
    await flushPromises();
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 1, column: 1 });
    wrapper.unmount();
  });

  it('PR-SOURCE-046: both metric heads reserve the measured scrollbar gutter', async () => {
    const headRule = readFileSync(resolve(__dirname, 'SourceMetricsTable.vue'), 'utf8').match(
      /\.pr-src-metrics__head \{[^}]*\}/,
    );
    expect(headRule).not.toBeNull();
    const reserve = headRule![0].match(/padding-inline-end:\s*([^;]+);/)?.[1];
    expect(reserve).toBe('var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w))');
    const hcolsRule = readFileSync(resolve(__dirname, 'SuduCodePane.vue'), 'utf8').match(
      /\.pr-sudu-pane__hcols \{[^}]*\}/,
    );
    expect(hcolsRule).not.toBeNull();
    expect(hcolsRule![0]).toContain(
      'padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));',
    );
    // The measured var must be gated on a real read, or the head keeps the token.
    expect(readFileSync(resolve(__dirname, 'SourceMetricsTable.vue'), 'utf8')).toContain(
      "if (gutterMeasured.value) s['--pr-scrollbar-gutter-w']",
    );
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    const wrapper = mount(SourceView, {
      props: { model: mockSourceCorrelation() },
      attachTo: document.body,
    });
    await flushPromises();
    await wrapper.vm.$nextTick();

    const suduHead = wrapper.get('[data-testid="sudu-metrics-header-cols"]').element as HTMLElement;
    // The pane publishes the metrics head class that carries the reserve rule.
    expect(suduHead.classList).toContain('pr-sudu-pane__hcols');
    // The mount read publishes 0 through the reactive gate, so the head carries it.
    expect(suduHead.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('0px');

    const asmTable = wrapper.get('.pr-asm-table-pane [data-testid="source-metrics"]')
      .element as HTMLElement;
    // The SASS table root publishes its own mount read as an inline var.
    expect(asmTable.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('0px');

    const suduScroll = wrapper
      .get('.pr-sudu-pane__table [data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    // Different gutters prove each head reads its own published value: 4px pane, 10px table.
    Object.defineProperty(suduScroll, 'offsetWidth', { value: 100, configurable: true });
    Object.defineProperty(suduScroll, 'clientWidth', { value: 96, configurable: true });

    const asmScroll = wrapper
      .get('.pr-asm-table-pane [data-testid="source-metrics-scroll"]')
      .element as HTMLElement;
    Object.defineProperty(asmScroll, 'offsetWidth', { value: 100, configurable: true });
    Object.defineProperty(asmScroll, 'clientWidth', { value: 90, configurable: true });
    for (const callback of observers) callback();
    await wrapper.vm.$nextTick();

    // The Sudu external header mirrors the gutter its metrics table measured.
    expect(suduHead.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('4px');
    // The SASS head inherits the same measured value from its table root.
    expect(asmTable.style.getPropertyValue('--pr-scrollbar-gutter-w')).toBe('10px');
    wrapper.unmount();
  });

  it('PR-SOURCE-047: sparse source shows the incomplete-source banner and wires import and dismiss', async () => {
    const base = mockSourceCorrelation();
    const first = base.files[0]!;
    const sparse: SourceCorrelationModel = {
      ...base,
      files: [
        { ...first, sparse: true },
        { ...first, id: 'second-file', path: 'second.asc', sparse: true },
      ],
    };
    const wrapper = mount(SourceView, {
      props: { model: sparse, workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    const banner = wrapper.get('[data-testid="source-incomplete-banner"]');
    expect(banner.element.closest('.pr-sudu-pane')).not.toBeNull();
    expect(banner.text()).toContain('当前源码文件不完整');
    expect(banner.get('[data-testid="source-incomplete-import"]').text()).toBe('导入源码');
    expect(banner.find('[data-testid="source-incomplete-dismiss"]').exists()).toBe(false);
    expect(banner.get('[data-testid="source-incomplete-close"]').attributes('aria-label')).toBe(
      '隐藏',
    );
    expect(banner.get('[data-testid="source-incomplete-close"]').attributes('title')).toBe('隐藏');
    const icons = banner.findAll('img');
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon.attributes('src')).toBeTruthy();
      expect(icon.classes()).toContain('pr-source-view__incomplete-icon');
    }

    await banner.get('[data-testid="source-incomplete-import"]').trigger('click');
    expect(wrapper.emitted('pick-workspace')).toHaveLength(1);
    // Import keeps the banner; only close hides it.
    expect(wrapper.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);

    await banner.get('[data-testid="source-incomplete-close"]').trigger('click');
    expect(wrapper.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    // Dismissal is tracked per source file: another sparse file shows its own banner.
    await wrapper.get('[data-testid="source-file-select"]').trigger('click');
    const secondOpt = document.querySelector(
      '[data-testid="source-file-select-menu"] [data-value="second-file"]',
    ) as HTMLElement;
    expect(secondOpt).not.toBeNull();
    secondOpt.click();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);
    await wrapper.get('[data-testid="source-incomplete-close"]').trigger('click');
    expect(wrapper.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    // A new report session clears per-file dismissal.
    await wrapper.setProps({ session: 1 });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);
    wrapper.unmount();

    const english = mount(SourceView, {
      props: { model: sparse, workspaceAvailable: true, locale: 'en' },
    });
    await flushPromises();
    const enBanner = english.get('[data-testid="source-incomplete-banner"]');
    expect(enBanner.text()).toContain(t('sourceIncompleteNotice', 'en'));
    expect(enBanner.get('[data-testid="source-incomplete-import"]').text()).toBe(
      t('sourceImport', 'en'),
    );
    expect(enBanner.find('[data-testid="source-incomplete-dismiss"]').exists()).toBe(false);
    expect(enBanner.get('[data-testid="source-incomplete-close"]').attributes('aria-label')).toBe(
      t('sourceIncompleteClose', 'en'),
    );
    expect(enBanner.get('[data-testid="source-incomplete-close"]').attributes('title')).toBe(
      t('sourceIncompleteClose', 'en'),
    );
    english.unmount();

    const pathlessSparse: SourceCorrelationModel = {
      ...base,
      files: [{ ...first, path: '', sparse: true }],
    };
    const pathless = mount(SourceView, {
      props: { model: pathlessSparse, workspaceAvailable: true },
    });
    await flushPromises();
    expect(pathless.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);
    expect(pathless.find('[data-testid="source-incomplete-import"]').exists()).toBe(false);
    pathless.unmount();

    const noHook = mount(SourceView, { props: { model: sparse } });
    await flushPromises();
    expect(noHook.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);
    expect(noHook.find('[data-testid="source-incomplete-import"]').exists()).toBe(false);
    noHook.unmount();

    const src = (await import('./SourceView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*position:\s*absolute/);
    expect(src).toMatch(
      /\.pr-source-view__incomplete-banner\s*\{[^}]*top:\s*calc\(var\(--pr-src-row-h, 20px\) \+ 9px\)/,
    );
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*height:\s*26px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*padding:\s*3px 4px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*background:\s*#4a3824/);
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*color:\s*#e6e6e6/);
    expect(src).toMatch(
      /\.pr-source-view__incomplete-banner\s*\{[^}]*justify-content:\s*flex-start/,
    );
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*width:\s*max-content/);
    expect(src).toMatch(
      /\.pr-source-view__incomplete-banner\s*\{[^}]*max-width:\s*calc\(100% - 16px\)/,
    );
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*gap:\s*12px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-message\s*\{[^}]*gap:\s*4px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*border-radius:\s*4px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-banner\s*\{[^}]*font-size:\s*13px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-icon\s*\{[^}]*width:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-icon\s*\{[^}]*height:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__incomplete-action\s*\{[^}]*color:\s*#668cf7/);
    expect(src).toMatch(/\.pr-source-view__incomplete-close\s*\{[^}]*color:\s*#f4840c/);
    expect(src).toMatch(
      /\.pr-root\[data-theme='light'\]\s+\.pr-source-view__incomplete-banner\s*\{[^}]*background:\s*var\(--pr-src-bg-deep\)/,
    );
    expect(src).toMatch(
      /\.pr-root\[data-theme='light'\]\s+\.pr-source-view__incomplete-banner\s*\{[^}]*color:\s*var\(--pr-src-text\)/,
    );
    for (const file of ['840_358.svg', '840_363.svg']) {
      const svg = readFileSync(resolve(__dirname, 'assets', file), 'utf8');
      const fills = [...svg.matchAll(/<path\b[^>]*\bfill="([^"]+)"/g)].map((match) => match[1]);
      expect(fills).toEqual(['rgb(244,132,12)']);
    }
  });

  it('PR-SOURCE-048: current-file mismatch shows border and banner with import and dismiss', async () => {
    const base = mockSourceCorrelation();
    const first = base.files[0]!;
    const model: SourceCorrelationModel = {
      ...base,
      files: [first, { ...first, id: 'other.cpp', path: 'other.cpp' }],
      sourceMismatches: [
        {
          fileId: first.id,
          path: first.path,
          comparedLines: 2,
          mismatchedLines: 1,
          samples: [{ line: 1, expected: 'a', actual: 'b' }],
          signature: 'sig-1',
        },
      ],
    };
    const wrapper = mount(SourceView, {
      props: { model, workspaceAvailable: true },
      attachTo: document.body,
    });
    await flushPromises();
    expect(wrapper.find('.pr-source-view__pane-body--mismatch').exists()).toBe(true);
    const banner = wrapper.get('[data-testid="source-mismatch-banner"]');
    expect(banner.text()).toContain('当前源码文件不匹配');
    expect(banner.get('[data-testid="source-mismatch-import"]').text()).toBe('导入源码');

    await banner.get('[data-testid="source-mismatch-import"]').trigger('click');
    expect(wrapper.emitted('reimport-mismatch')).toHaveLength(1);
    expect(wrapper.find('[data-testid="source-mismatch-banner"]').exists()).toBe(true);

    await banner.get('[data-testid="source-mismatch-dismiss"]').trigger('click');
    expect(wrapper.find('[data-testid="source-mismatch-banner"]').exists()).toBe(false);
    expect(wrapper.find('.pr-source-view__pane-body--mismatch').exists()).toBe(false);

    await wrapper.setProps({ session: 1 });
    await flushPromises();
    expect(wrapper.find('[data-testid="source-mismatch-banner"]').exists()).toBe(true);

    await wrapper.get('[data-testid="source-file-select"]').trigger('click');
    const option = document.querySelector(
      '[data-testid="source-file-select-menu"] [data-value="other.cpp"]',
    ) as HTMLElement | null;
    expect(option).not.toBeNull();
    option!.click();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="source-mismatch-banner"]').exists()).toBe(false);
    expect(wrapper.find('.pr-source-view__pane-body--mismatch').exists()).toBe(false);
    wrapper.unmount();

    const plain = mount(SourceView, { props: { model: base } });
    await flushPromises();
    expect(plain.find('[data-testid="source-mismatch-banner"]').exists()).toBe(false);
    plain.unmount();

    const src = (await import('./SourceView.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-source-view__mismatch-banner\s*\{[^}]*background:\s*#472628/);
    expect(src).toMatch(/\.pr-source-view__mismatch-banner\s*\{[^}]*color:\s*#e6e6e6/);
    expect(src).toMatch(/\.pr-source-view__mismatch-action\s*\{[^}]*color:\s*#668cf7/);
    expect(src).toMatch(
      /\.pr-source-view__mismatch-banner\s*\{[^}]*justify-content:\s*flex-start/,
    );
    expect(src).toMatch(/\.pr-source-view__mismatch-banner\s*\{[^}]*width:\s*max-content/);
    expect(src).toMatch(
      /\.pr-source-view__mismatch-banner\s*\{[^}]*max-width:\s*calc\(100% - 16px\)/,
    );
    expect(src).toMatch(/\.pr-source-view__mismatch-banner\s*\{[^}]*gap:\s*12px/);
    expect(src).toMatch(/\.pr-source-view__mismatch-message\s*\{[^}]*gap:\s*4px/);
    expect(src).toMatch(
      /\.pr-source-view__mismatch-banner\s*\{[^}]*top:\s*calc\(var\(--pr-src-row-h, 20px\) \+ 9px\)/,
    );
    expect(src).toMatch(/\.pr-source-view__mismatch-icon\s*\{[^}]*width:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__mismatch-icon\s*\{[^}]*height:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__mismatch-icon\s*\{[^}]*margin:\s*0/);
    expect(src).toMatch(/\.pr-source-view__mismatch-close-icon\s*\{[^}]*width:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__mismatch-close-icon\s*\{[^}]*height:\s*16px/);
    expect(src).toMatch(/\.pr-source-view__mismatch-close\s*\{[^}]*color:\s*#e7434a/);
    expect(
      banner.get('[data-testid="source-mismatch-dismiss"] svg').attributes('viewBox'),
    ).toBe('0 0 16 16');
    expect(src).toMatch(/fill="#e7434a"/);
    expect(src).not.toMatch(/fill="#e02128"/);
    expect(src).toMatch(
      /\.pr-source-view__pane-body--mismatch\s*\{[^}]*outline:\s*1px solid #e7434a/,
    );
  });

  it('PR-SOURCE-047: no banner for complete files, placeholders, empty models, or SASS-only views', async () => {
    const complete = mount(SourceView, { props: { model: mockSourceCorrelation() } });
    await flushPromises();
    expect(complete.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    complete.unmount();

    const base = mockSourceCorrelation();
    const placeholder: SourceCorrelationModel = {
      ...base,
      files: [
        {
          ...base.files[0]!,
          sparse: true,
          text: '// missing source embed: /home/build/k.asc\n',
        },
      ],
    };
    const missing = mount(SourceView, { props: { model: placeholder } });
    await flushPromises();
    expect(missing.find('[data-testid="source-view-no-content"]').exists()).toBe(true);
    expect(missing.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    missing.unmount();

    const empty: SourceCorrelationModel = { ...base, files: [] };
    const emptyView = mount(SourceView, { props: { model: empty } });
    await flushPromises();
    expect(emptyView.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    await pickNavigate(emptyView, 'source-view-select', 'asm');
    expect(emptyView.find('[data-testid="source-pane-source"]').exists()).toBe(false);
    expect(emptyView.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    emptyView.unmount();

    const sparseOnly: SourceCorrelationModel = {
      ...base,
      files: [{ ...base.files[0]!, sparse: true }],
    };
    const sassOnly = mount(SourceView, { props: { model: sparseOnly } });
    await flushPromises();
    expect(sassOnly.find('[data-testid="source-incomplete-banner"]').exists()).toBe(true);
    await pickNavigate(sassOnly, 'source-view-select', 'asm');
    expect(sassOnly.find('[data-testid="source-pane-source"]').exists()).toBe(false);
    expect(sassOnly.find('[data-testid="source-incomplete-banner"]').exists()).toBe(false);
    sassOnly.unmount();
  });

  it('PR-SOURCE-052: Source view labels follow 1230 design v215 in zh-CN and English in en', async () => {
    const labels = async (locale?: string) => {
      const wrapper = mount(SourceView, {
        props: { model: mockSourceCorrelation(), locale },
      });
      await flushPromises();
      const paneCaptions = (pane: string) =>
        wrapper
          .get(`[data-testid="${pane}"]`)
          .findAll('.pr-source-view__pane-bar .pr-source-view__field > label')
          .map((label) => label.text());
      const result = {
        viewCaption: wrapper.get('[data-testid="source-view-toolbar"] label').text(),
        viewValue: wrapper.get('[data-testid="source-view-select-label"]').text(),
        searchPlaceholder: wrapper.get('[data-testid="source-search"]').attributes('placeholder'),
        sourceCaptions: paneCaptions('source-pane-source'),
        asmCaptions: paneCaptions('source-pane-asm'),
        sourceNavValue: wrapper.get('[data-testid="source-navigate-by-label"]').text(),
        asmNavValue: wrapper.get('[data-testid="source-asm-navigate-by-label"]').text(),
        sourceHead: wrapper
          .findAll('[data-testid="sudu-source-header-titles"] th')
          .map((th) => th.text()),
        sourceMetricHeads: wrapper
          .findAll('[data-testid="sudu-metrics-header-cols"] th.pr-sudu-pane__metric-th')
          .map((th) => th.text()),
        asmHeads: wrapper
          .findAll('[data-testid="asm-table-pane"] [data-testid="source-metrics-head"] th')
          .map((th) => th.text()),
      };
      wrapper.unmount();
      return result;
    };

    expect(await labels()).toEqual({
      viewCaption: '视图：',
      viewValue: '来源和 SASS',
      searchPlaceholder: '搜索',
      sourceCaptions: ['来源：', '导航方式：'],
      asmCaptions: ['来源：', '导航方式：'],
      sourceNavValue: '指令已执行',
      asmNavValue: '指令已执行',
      sourceHead: ['#', '来源'],
      sourceMetricHeads: ['指令执行', '采样停滞', 'Warp占用率'],
      asmHeads: ['#', '地址', '程序集', '指令执行', '采样停滞', 'Warp占用率'],
    });
    expect(await labels('en')).toEqual({
      viewCaption: 'View:',
      viewValue: 'Source and SASS',
      searchPlaceholder: 'Search',
      sourceCaptions: ['Source:', 'Navigate By:'],
      asmCaptions: ['Source:', 'Navigate By:'],
      sourceNavValue: 'Instructions Executed',
      asmNavValue: 'Instructions Executed',
      sourceHead: ['#', 'Source'],
      sourceMetricHeads: ['Instructions Executed', 'Sampling Stall', 'Warp Occupancy'],
      asmHeads: ['#', 'Address', 'Assembly', 'Instructions Executed', 'Sampling Stall', 'Warp Occupancy'],
    });
  });
});
