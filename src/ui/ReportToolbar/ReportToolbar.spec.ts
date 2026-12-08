import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ReportToolbar from './ReportToolbar.vue';
import { MAX_DEPENDENCY_DEPTH, MIN_DEPENDENCY_DEPTH } from '../../domain/types';
import { t } from '../../i18n';
import { DEFAULT_USER_GUIDE_URL } from '../userGuide';

describe('ReportToolbar', () => {
  const defaultProps = {
    searchQuery: '',
    asideVisible: false,
    asideAvailable: true,
    zoomPercent: 100,
    timeDisplayMode: 'time' as const,
    dependencyDepth: 1,
  } as const;

  it('PR-TOOLBAR-001: emits update:searchQuery on text input', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const input = wrapper.find('[data-testid="search-input"]');
    await input.setValue('test query');
    expect(wrapper.emitted('update:searchQuery')).toEqual([['test query']]);
  });

  it('PR-TOOLBAR-001: an IME composition updates the query only when it ends', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const input = wrapper.get('[data-testid="search-input"]').element as HTMLInputElement;
    input.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    input.value = 'hexin';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted('update:searchQuery')).toBeUndefined();
    input.value = '核心';
    input.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await flushPromises();
    expect(wrapper.emitted('update:searchQuery')).toEqual([['核心']]);
  });

  it('PR-TOOLBAR-001: a composing Enter does not submit the search', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        activeTab: 'source',
        sourceTabEnabled: true,
        compareMode: true,
        primaryBaselineId: 'b1',
        baselines: [{ id: 'b1', name: '', path: '/data/a.rep' }],
        compareOperators: [{ id: 'matmul', label: 'MatMul' }],
        compareOperatorId: 'matmul',
      },
    });
    const input = wrapper.get('[data-testid="compare-search"]').element as HTMLInputElement;
    input.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.emitted('compare-find-search')).toBeUndefined();
    input.dispatchEvent(new Event('compositionend', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.emitted('compare-find-search')).toEqual([[]]);
  });

  it('PR-TOOLBAR-026: 概览 first, 时间线 default, 源码 gated; 详情 / 缓存 absent', async () => {
    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, overviewTabEnabled: true },
    });
    const tabs = wrapper.findAll('.pr-tabs__tab');
    expect(tabs[0].attributes('data-testid')).toBe('tab-overview');

    const timeline = wrapper.find('[data-testid="tab-timeline"]');
    expect(timeline.exists()).toBe(true);
    expect(timeline.attributes('disabled')).toBeUndefined();
    expect(timeline.classes()).toContain('pr-tabs__tab--active');
    expect(wrapper.find('[data-testid="tab-overview"]').classes()).not.toContain(
      'pr-tabs__tab--active',
    );

    expect(wrapper.find('[data-testid="tab-source"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="tab-detail"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="tab-cache"]').exists()).toBe(false);

    await wrapper.find('[data-testid="tab-overview"]').trigger('click');
    expect(wrapper.emitted('update:activeTab')).toEqual([['overview']]);

    await wrapper.setProps({ sourceTabEnabled: true, activeTab: 'timeline' });
    expect(wrapper.find('[data-testid="tab-source"]').attributes('disabled')).toBeUndefined();
    await wrapper.find('[data-testid="tab-source"]').trigger('click');
    expect(wrapper.emitted('update:activeTab')).toEqual([['overview'], ['source']]);

    await wrapper.setProps({ activeTab: 'source' });
    expect(wrapper.find('[data-testid="search-input"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="zoom-pill"]').exists()).toBe(false);
  });

  it('PR-TOOLBAR-031: 概览 is gated by overviewTabEnabled (default hidden)', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    expect(wrapper.find('[data-testid="tab-overview"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="tab-timeline"]').exists()).toBe(true);

    await wrapper.setProps({ overviewTabEnabled: true });
    expect(wrapper.find('[data-testid="tab-overview"]').exists()).toBe(true);
  });

  it('PR-TOOLBAR-025: clear × emits empty searchQuery; inset focus ring is not clipped', async () => {
    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, searchQuery: 'scala' },
      attachTo: document.body,
    });
    const clear = wrapper.find('[data-testid="search-clear"]');
    expect(clear.exists()).toBe(true);
    expect(clear.attributes('aria-label')).toBe(t('searchClear'));
    // Sibling of the label — not nested (a11y name + valid label content model).
    expect(clear.element.closest('label')).toBeNull();
    expect(clear.element.parentElement?.classList.contains('pr-toolbar__search')).toBe(true);

    const input = wrapper.find('[data-testid="search-input"]').element as HTMLInputElement;
    input.focus();
    await clear.trigger('click');
    expect(wrapper.emitted('update:searchQuery')).toEqual([['']]);
    await flushPromises();
    expect(document.activeElement).toBe(input);

    // Keyboard Space must clear even if mousedown.prevent would suppress the synthetic click.
    await wrapper.setProps({ searchQuery: 'scala' });
    const clearAgain = wrapper.get('[data-testid="search-clear"]');
    await clearAgain.trigger('keydown', { key: ' ', code: 'Space' });
    expect(wrapper.emitted('update:searchQuery')!.at(-1)).toEqual(['']);

    await wrapper.setProps({ searchQuery: '' });
    expect(wrapper.find('[data-testid="search-clear"]').exists()).toBe(false);
    wrapper.unmount();

    const src = (await import('./ToolbarSearch.vue?raw')).default as string;
    expect(src).toMatch(
      /\.pr-toolbar__search input:focus-visible\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px/,
    );
    expect(src).toMatch(/\.pr-toolbar__search-clear:focus-visible\s*\{[^}]*outline:\s*2px/);
    expect(src).toMatch(/@mousedown\.prevent/);
    expect(src).toMatch(/@click="clearSearch"/);
    expect(src).toMatch(/@keydown\.space\.prevent="clearSearch"/);
    expect(src).toMatch(/@keydown\.enter\.prevent="clearSearch"/);
  });

  it('PR-TOOLBAR-002: emits zoom-in on button click', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    await wrapper.find('[data-testid="zoom-in"]').trigger('click');
    expect(wrapper.emitted('zoom-in')).toBeTruthy();
  });

  it('PR-TOOLBAR-003: emits zoom-out on button click', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    await wrapper.find('[data-testid="zoom-out"]').trigger('click');
    expect(wrapper.emitted('zoom-out')).toBeTruthy();
  });

  it('PR-TOOLBAR-004: emits zoom-to-fit on button click', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    await wrapper.find('[data-testid="zoom-to-fit"]').trigger('click');
    expect(wrapper.emitted('zoom-to-fit')).toBeTruthy();
  });

  it('PR-TOOLBAR-044: filter popup groups cards under cores and emits hidden pairs', async () => {
    const entries = [
      { kind: 'card' as const, card: { id: 'other', name: 'Other' } },
      {
        kind: 'core' as const,
        coreId: '0',
        cards: [
          { id: 'card0', name: 'Card0' },
          { id: 'card1', name: 'Card1' },
        ],
      },
    ];
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: entries,
      },
      attachTo: document.body,
    });
    const ids = wrapper.findAll('[data-toolbar-clip]').map((n) => n.attributes('data-testid'));
    expect(ids.indexOf('toggle-filter')).toBe(ids.indexOf('zoom-to-fit') + 1);
    const btn = wrapper.get('[data-testid="toggle-filter"]');
    expect(btn.find('[data-testid="filter-icon"]').exists()).toBe(true);
    expect(btn.attributes('aria-label')).toBe(t('filter'));
    expect(btn.attributes('aria-pressed')).toBeUndefined();
    expect(btn.attributes('aria-haspopup')).toBe('dialog');
    expect(btn.attributes('aria-expanded')).toBe('false');

    await btn.trigger('click');
    await flushPromises();
    const panel = document.querySelector('[data-testid="card-filter"]');
    expect(panel).not.toBeNull();
    expect(document.querySelector('[data-card-id="other"]')?.closest('label')?.querySelector('.pr-filter__name')?.getAttribute('title')).toBe('Other');
    expect(document.querySelector('[data-card-id="card0"]')?.closest('label')?.querySelector('.pr-filter__name')?.getAttribute('title')).toBe('Card0');
    expect(panel?.getAttribute('aria-modal')).toBeNull();
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(document.querySelector('[data-testid="card-filter-all"]'));
    const boxes = [...panel!.querySelectorAll('input')];
    boxes[boxes.length - 1]!.focus();
    panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(panel!.querySelector('button'));
    (panel as HTMLElement).focus();
    panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(panel!.querySelector('button'));
    (panel as HTMLElement).focus();
    panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(boxes[boxes.length - 1]);
    expect(btn.attributes('aria-expanded')).toBe('true');
    expect(panel?.id).toBe('card-filter-dialog');
    const box = (top: number, bottom: number, left = 0, right = 200) =>
      ({
        x: left,
        y: top,
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        toJSON() {
          return this;
        },
      }) as DOMRect;
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 220 });
    vi.spyOn(btn.element, 'getBoundingClientRect').mockReturnValue(box(160, 190, 400, 428));
    vi.spyOn(panel as HTMLElement, 'getBoundingClientRect').mockReturnValue(box(0, 120));
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect((panel as HTMLElement).style.top).toBe('34px');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 200 });
    vi.spyOn(btn.element, 'getBoundingClientRect').mockReturnValue(box(100, 130));
    vi.spyOn(panel as HTMLElement, 'getBoundingClientRect').mockReturnValue(box(0, 300));
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect((panel as HTMLElement).style.top).toBe('8px');
    expect((panel as HTMLElement).style.maxHeight).toBe('86px');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
    const cards = () =>
      [...document.querySelectorAll<HTMLInputElement>('[data-testid="card-filter-card"]')];
    const core = () =>
      document.querySelector<HTMLInputElement>('[data-testid="card-filter-core"]')!;
    expect(cards()).toHaveLength(2);
    const rowOrder = [...document.querySelectorAll<HTMLInputElement>('#app [data-testid="card-filter"] input[type="checkbox"], [data-testid="card-filter"] input[type="checkbox"]')].map(
      (input) => input.getAttribute('data-testid'),
    );
    expect(rowOrder[0]).toBe('card-filter-all');
    expect(rowOrder[1]).toBe('card-filter-ungrouped');
    expect(rowOrder[2]).toBe('card-filter-core');
    expect(core().closest('label')?.querySelector('.pr-filter__name')?.textContent).toBe('核心 0');
    const all = () =>
      document.querySelector<HTMLInputElement>('[data-testid="card-filter-all"]')!;
    expect(all().checked).toBe(true);
    expect(all().indeterminate).toBe(false);
    expect(all().closest('label')?.nextElementSibling?.getAttribute('data-testid')).toBe('card-filter-all-rule');
    expect(cards().every((input) => input.checked)).toBe(true);
    expect(core().checked).toBe(true);
    expect(core().indeterminate).toBe(false);

    cards()[0]!.click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([['card0\0' + '0']]);
    await wrapper.setProps({ hiddenCardCores: ['card0\u00000'] });
    expect(core().indeterminate).toBe(true);
    expect(core().getAttribute('aria-checked')).toBe('mixed');
    expect(all().indeterminate).toBe(true);
    expect(all().getAttribute('aria-checked')).toBe('mixed');
    all().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([[]]);
    await wrapper.setProps({ hiddenCardCores: ['card0\u00000'] });

    core().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([[]]);
    await wrapper.setProps({ hiddenCardCores: [] });
    core().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([[
      'card0\u00000',
      'card1\u00000',
    ]]);
    await wrapper.setProps({ hiddenCardCores: [] });
    all().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([[
      'card0\u0000',
      'card0\u00000',
      'card1\u0000',
      'card1\u00000',
      'other\u0000',
    ]]);
    await wrapper.setProps({
      cardFilterEntries: [
        { kind: 'core', coreId: '0', cards: [{ id: 'card0', name: 'Card0' }] },
        { kind: 'core', coreId: '1', cards: [{ id: 'card0', name: 'Card0' }] },
      ],
      hiddenCardCores: ['card0\u0000'],
    });
    await flushPromises();
    document.querySelector<HTMLInputElement>(
      '[data-testid="card-filter-card"][data-core-id="0"][data-card-id="card0"]',
    )!.click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([['card0\u00001']]);
    const grownHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 220 });
    vi.spyOn(btn.element, 'getBoundingClientRect').mockReturnValue(box(160, 190, 400, 428));
    const panelBox = vi.spyOn(panel as HTMLElement, 'getBoundingClientRect');
    panelBox.mockReturnValue(box(0, 20));
    await wrapper.setProps({ cardFilterEntries: entries });
    await flushPromises();
    expect((panel as HTMLElement).style.top).toBe('134px');
    panelBox.mockReturnValue(box(0, 120));
    await wrapper.setProps({
      cardFilterEntries: [...entries, { kind: 'card', card: { id: 'extra', name: 'Extra' } }],
    });
    await flushPromises();
    expect((panel as HTMLElement).style.top).toBe('34px');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: grownHeight });
    wrapper.unmount();

    const single = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [{ kind: 'card', card: { id: 'only', name: 'Only' } }],
      },
      attachTo: document.body,
    });
    await single.get('[data-testid="toggle-filter"]').trigger('click');
    expect(document.querySelector('[data-testid="card-filter-all"]')).toBeNull();
    expect(document.querySelector('[data-testid="card-filter-all-rule"]')).toBeNull();
    expect(document.querySelectorAll('[data-testid="card-filter-ungrouped"]')).toHaveLength(1);
    single.unmount();
  });

  it('PR-TOOLBAR-044: filter closes from the X and restores focus', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [{ kind: 'card', card: { id: 'only', name: 'Only' } }],
      },
      attachTo: document.body,
    });
    const btn = wrapper.get('[data-testid="toggle-filter"]');
    expect(btn.attributes('aria-controls')).toBeUndefined();
    await btn.trigger('click');
    await flushPromises();
    expect(btn.attributes('aria-controls')).toBe('card-filter-dialog');
    expect(document.getElementById('card-filter-dialog')).not.toBeNull();
    (document.querySelector('[data-testid="card-filter-close"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).toBeNull();
    expect(btn.attributes('aria-controls')).toBeUndefined();
    expect(document.activeElement).toBe(btn.element);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: filter closes on a second press of the trigger', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    const btn = wrapper.get('[data-testid="toggle-filter"]');
    await btn.trigger('click');
    expect(document.querySelector('[data-testid="card-filter"]')).not.toBeNull();
    await btn.trigger('click');
    expect(document.querySelector('[data-testid="card-filter"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: filter closes on an outside pointerdown and stays open on an inside one', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const panel = document.querySelector('[data-testid="card-filter"]') as HTMLElement;
    panel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).not.toBeNull();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: filter closes on Escape and restores focus', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    const btn = wrapper.get('[data-testid="toggle-filter"]');
    await btn.trigger('click');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).toBeNull();
    expect(document.activeElement).toBe(btn.element);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a composing Escape leaves the filter open', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [{ kind: 'card', card: { id: 'foo', name: 'Foo' } }],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = '核心';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const composing = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(composing, 'isComposing', { value: true });
    document.dispatchEvent(composing);
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).not.toBeNull();
    expect(search.value).toBe('核心');
    const ime = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(ime, 'keyCode', { value: 229 });
    document.dispatchEvent(ime);
    await flushPromises();
    expect(document.querySelector('[data-testid="card-filter"]')).not.toBeNull();
    expect((document.querySelector('[data-testid="card-filter-search"]') as HTMLInputElement).value).toBe('核心');
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: an empty filter list shows filterNoCards', async () => {
    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, cardFilterEntries: [] },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    expect(document.querySelector('[data-testid="card-filter-empty"]')?.textContent).toBe(t('filterNoCards'));
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a core-label search lists every card in that core', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          {
            kind: 'core',
            coreId: '0',
            cards: [
              { id: 'a', name: 'Alpha' },
              { id: 'b', name: 'Beta' },
            ],
          },
          { kind: 'card', card: { id: 'other', name: 'Other' } },
        ],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = t('cardFilterCore').replace('{id}', '0');
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(
      [...document.querySelectorAll('[data-testid="card-filter-card"]')].map((el) => el.getAttribute('data-card-id')),
    ).toEqual(['a', 'b']);
    expect(document.querySelector('[data-testid="card-filter-ungrouped"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a core stays mixed when the search hides its unchecked card', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          {
            kind: 'core',
            coreId: '0',
            cards: [
              { id: 'a', name: 'Alpha' },
              { id: 'b', name: 'Beta' },
            ],
          },
        ],
        hiddenCardCores: ['a\u00000'],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = 'Beta';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const core = document.querySelector<HTMLInputElement>('[data-testid="card-filter-core"]')!;
    expect(core.checked).toBe(false);
    expect(core.indeterminate).toBe(true);
    expect(core.getAttribute('aria-checked')).toBe('mixed');
    core.click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([[]]);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a search that leaves one row keeps All Matching', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          {
            kind: 'core',
            coreId: '0',
            cards: [
              { id: 'card0', name: 'Card0' },
              { id: 'card1', name: 'Card1' },
            ],
          },
        ],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = 'Card0';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const all = document.querySelector<HTMLInputElement>('[data-testid="card-filter-all"]')!;
    expect(all.closest('label')?.querySelector('.pr-filter__name')?.textContent).toBe(t('filterAllMatching'));
    expect(
      [...document.querySelectorAll('[data-testid="card-filter-card"]')].map((el) => el.getAttribute('data-card-id')),
    ).toEqual(['card0']);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a filter query that matches nothing shows filterNoMatches', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [{ kind: 'card', card: { id: 'foo', name: 'Foo' } }],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = 'zzz';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const empty = document.querySelector('[data-testid="card-filter-empty"]');
    expect(empty?.textContent).toBe(t('filterNoMatches'));
    expect(empty?.getAttribute('role')).toBe('status');
    expect(document.querySelector('[data-testid="card-filter-ungrouped"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a filter search renames All and toggles only matches', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          { kind: 'card', card: { id: 'foo', name: 'Foo' } },
          { kind: 'card', card: { id: 'bar', name: 'Bar' } },
          { kind: 'card', card: { id: 'baz', name: 'Baz' } },
        ],
        hiddenCardCores: ['foo\u0000'],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    expect(search.closest('.pr-toolbar__search')?.classList.contains('pr-toolbar__search--fluid')).toBe(true);
    expect(document.querySelector('[data-testid="card-filter-search-icon"]')).not.toBeNull();
    const all = () => document.querySelector<HTMLInputElement>('[data-testid="card-filter-all"]')!;
    const allLabel = () => all().closest('label')?.querySelector('.pr-filter__name')?.textContent;
    expect(search.compareDocumentPosition(all()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(allLabel()).toBe(t('filterAll'));
    search.value = 'ba';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(allLabel()).toBe(t('filterAllMatching'));
    expect(
      [...document.querySelectorAll('[data-testid="card-filter-ungrouped"]')].map((el) => el.getAttribute('data-card-id')),
    ).toEqual(['bar', 'baz']);
    all().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([['bar\u0000', 'baz\u0000', 'foo\u0000']]);
    await wrapper.setProps({ hiddenCardCores: ['bar\u0000', 'baz\u0000', 'foo\u0000'] });
    all().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([['foo\u0000']]);

    await wrapper.setProps({
      cardFilterEntries: [
        {
          kind: 'core',
          coreId: '0',
          cards: [
            { id: 'card0', name: 'Card0' },
            { id: 'card1', name: 'Card1' },
          ],
        },
        {
          kind: 'core',
          coreId: '1',
          cards: [
            { id: 'card0', name: 'Card0' },
            { id: 'card1', name: 'Card1' },
          ],
        },
      ],
      hiddenCardCores: [],
    });
    search.value = 'Card0';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(
      [...document.querySelectorAll('[data-testid="card-filter-card"]')].map((el) => el.getAttribute('data-card-id')),
    ).toEqual(['card0', 'card0']);
    all().click();
    await flushPromises();
    expect(wrapper.emitted('update:hiddenCardCores')?.at(-1)).toEqual([['card0\u00000', 'card0\u00001']]);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: filter panel width stays at the width it opened with', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          { kind: 'card', card: { id: 'long', name: 'A very long card name' } },
          { kind: 'card', card: { id: 'z', name: 'Z' } },
        ],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    await flushPromises();
    const panel = document.querySelector<HTMLElement>('[data-testid="card-filter"]')!;
    const rect = (width: number) => ({
      x: 0,
      y: 0,
      left: 0,
      right: width,
      top: 40,
      bottom: 240,
      width,
      height: 200,
      toJSON() { return {}; },
    });
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(rect(360) as DOMRect);
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(panel.style.width).toBe('360px');
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(rect(200) as DOMRect);
    const search = document.querySelector<HTMLInputElement>('[data-testid="card-filter-search"]')!;
    search.value = 'Z';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(panel.style.width).toBe('360px');
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a narrow window caps the filter panel width', async () => {
    const previous = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 400 });
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          { kind: 'card', card: { id: 'long', name: 'A very long card name' } },
          { kind: 'card', card: { id: 'z', name: 'Z' } },
        ],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    await flushPromises();
    const panel = document.querySelector<HTMLElement>('[data-testid="card-filter"]')!;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, right: 480, top: 40, bottom: 240, width: 480, height: 200, toJSON() { return {}; },
    } as DOMRect);
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(panel.style.width).toBe('384px');
    const left = Number.parseFloat(panel.style.left);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 384).toBeLessThanOrEqual(392);
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: previous });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(panel.style.width).toBe('480px');
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: the 240px floor yields on a narrower window', async () => {
    const previous = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 200 });
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        cardFilterEntries: [
          { kind: 'card', card: { id: 'long', name: 'A very long card name' } },
          { kind: 'card', card: { id: 'z', name: 'Z' } },
        ],
      },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    await flushPromises();
    const panel = document.querySelector<HTMLElement>('[data-testid="card-filter"]')!;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, right: 480, top: 40, bottom: 240, width: 480, height: 200, toJSON() { return {}; },
    } as DOMRect);
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(panel.style.width).toBe('184px');
    expect(panel.style.minWidth).toBe('184px');
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: previous });
    wrapper.unmount();
  });

  it('PR-TOOLBAR-044: a scrolled filter list stays in view after a row toggle', async () => {
    const src = (await import('./CardFilterPicker.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-filter__check\s*\{[^}]*position:\s*relative/);
    expect(src).toMatch(/\.pr-filter\s*\{[^}]*overflow:\s*clip/);

    const entries = Array.from({ length: 40 }, (_, index) => ({
      kind: 'card' as const,
      card: { id: `card${index}`, name: `Card ${index}` },
    }));
    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, cardFilterEntries: entries },
      attachTo: document.body,
    });
    await wrapper.get('[data-testid="toggle-filter"]').trigger('click');
    const panel = document.querySelector<HTMLElement>('[data-testid="card-filter"]')!;
    const list = document.querySelector<HTMLElement>('[data-testid="card-filter-list"]')!;
    list.scrollTop = 400;
    const row = [...list.querySelectorAll<HTMLElement>('[data-testid="card-filter-ungrouped"]')].at(-1)!;
    row.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect(list.scrollTop).toBe(400);
    expect(panel.scrollTop).toBe(0);
    expect(list.querySelectorAll('[data-testid="card-filter-ungrouped"]')).toHaveLength(40);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-005: layers opens display control with time mode select', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    expect(wrapper.find('[data-testid="time-display-mode"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(false);

    await wrapper.find('[data-testid="toggle-display-control"]').trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);
    const select = wrapper.find('[data-testid="time-display-mode"]');
    expect(select.exists()).toBe(true);
    await select.setValue('time');
    expect(wrapper.emitted('update:timeDisplayMode')).toEqual([['time']]);
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);
  });

  it('PR-TOOLBAR-006: emits update:asideVisible when aside toggle is clicked', async () => {
    const wrapper = mount(ReportToolbar, { props: { ...defaultProps, asideAvailable: true } });
    await wrapper.find('[data-testid="toggle-aside"]').trigger('click');
    expect(wrapper.emitted('update:asideVisible')).toEqual([[true]]);
  });

  it('PR-TOOLBAR-007: measure toggle renders and emits update:measureMode', async () => {
    const wrapper = mount(ReportToolbar, { props: { ...defaultProps, measureMode: false } });
    const btn = wrapper.find('[data-testid="toggle-measure"]');
    expect(btn.exists()).toBe(true);
    expect(btn.attributes('aria-pressed')).toBe('false');
    expect(wrapper.find('[data-testid="measure-icon"]').exists()).toBe(true);

    await btn.trigger('click');
    expect(wrapper.emitted('update:measureMode')).toEqual([[true]]);
  });

  it('PR-TOOLBAR-007b: measure toggle reflects active state via aria-pressed and --on', () => {
    const wrapper = mount(ReportToolbar, { props: { ...defaultProps, measureMode: true } });
    const btn = wrapper.find('[data-testid="toggle-measure"]');
    expect(btn.attributes('aria-pressed')).toBe('true');
    expect(btn.classes()).toContain('pr-toolbar__icon-btn--on');
  });

  it('PR-TOOLBAR-008: search magnifier icon and zoom compound pill chrome', () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    expect(wrapper.find('[data-testid="search-magnifier"]').exists()).toBe(true);
    expect(wrapper.find('.pr-toolbar__zoom-pill').exists()).toBe(true);
    expect(wrapper.find('[data-testid="zoom-out"] .pr-icon--zoom-out').exists()).toBe(true);
    expect(wrapper.find('[data-testid="zoom-in"] .pr-icon--zoom-in').exists()).toBe(true);
    // No design export was supplied for fit, so it keeps its hand-drawn glyph.
    expect(wrapper.find('[data-testid="zoom-to-fit"] svg').exists()).toBe(true);
  });

  it('PR-TOOLBAR-018: corner wash sits inside the strip, above its background, below the tabs', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const wash = wrapper.find('[data-testid="corner-wash"]');
    expect(wash.exists()).toBe(true);

    // The bug this replaces: the wash lived on the report root, where `.pr-main`
    // (z-index: 1, opaque) painted straight over it. Ownership is the fix, so assert it.
    const chrome = wrapper.find('.pr-chrome');
    expect(chrome.element.contains(wash.element)).toBe(true);
    expect(chrome.element.firstElementChild).toBe(wash.element);

    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-chrome__wash[\s\S]*?width:\s*208px/);
    // top+bottom (not a fixed height) so the wash stretches when the toolbar wraps.
    expect(src).toMatch(/\.pr-chrome__wash[\s\S]*?top:\s*0/);
    expect(src).toMatch(/\.pr-chrome__wash[\s\S]*?bottom:\s*0/);
    expect(src).not.toMatch(/\.pr-chrome__wash[\s\S]*?height:\s*100%/);
    expect(src).toMatch(
      /\.pr-chrome__wash[\s\S]*?radial-gradient\(\s*59%\s*100\.4%\s*at\s*41%\s*0%,\s*rgba\(44,\s*41,\s*175,\s*0\.2\)\s*0%/,
    );
    expect(src).toMatch(
      /\.pr-chrome__wash[\s\S]*?linear-gradient\(\s*90deg,\s*rgba\(0,\s*90,\s*219,\s*0\.1\)\s*3\.614%/,
    );
    // `.pr-chrome` must anchor the wash without becoming a stacking context, or the
    // OP menu and 显示控制 popover can no longer escape the strip.
    expect(src).toMatch(/\.pr-chrome\s*\{[^}]*position:\s*relative/);
    expect(src).not.toMatch(/\.pr-chrome\s*\{[^}]*(z-index|isolation)\s*:/);
    // Tabs paint over the wash only because they are positioned.
    expect(src).toMatch(/\.pr-tabs\s*\{[^}]*position:\s*relative/);
  });

  it('PR-TOOLBAR-016: design icons are currentColor-tinted masks, not per-state glyphs', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    for (const name of ['search', 'zoom-in', 'zoom-out', 'stats', 'measure', 'display-config']) {
      expect(wrapper.find(`.pr-icon--${name}`).exists()).toBe(true);
    }

    const src = (await import('../PrIcon.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-icon\s*\{[^}]*background-color:\s*currentColor/);
    expect(src).toMatch(/\.pr-icon\s*\{[^}]*width:\s*16px/);
    expect(src).toMatch(/\.pr-icon\s*\{[^}]*height:\s*16px/);
  });

  it('PR-TOOLBAR-028: icon actions tip via aria-label CSS, not native title', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const measure = wrapper.find('[data-testid="toggle-measure"]');
    expect(measure.attributes('title')).toBeUndefined();
    expect(measure.attributes('aria-label')).toBe(t('measure'));
    expect(measure.classes()).toContain('pr-icon-tip');

    const zoomOut = wrapper.find('[data-testid="zoom-out"]');
    expect(zoomOut.attributes('title')).toBeUndefined();
    expect(zoomOut.attributes('aria-label')).toBe(t('zoomOut'));
    expect(zoomOut.classes()).toContain('pr-icon-tip');

    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const tipCss = readFileSync(resolve(__dirname, '../tokens.css'), 'utf8');
    expect(tipCss).toMatch(/\.pr-icon-tip::after\s*\{[^}]*content:\s*attr\(aria-label\)/);
    expect(tipCss).toMatch(
      /\.pr-icon-tip:hover:not\(:disabled\):not\(\[aria-expanded='true'\]\)::after/,
    );
    expect(tipCss).toMatch(/\.pr-icon-tip\[data-toolbar-clip\]::after/);
    expect(tipCss).toMatch(/\.pr-icon-tip--sentence::after\s*\{[^}]*max-width:\s*none/);
    const guide = wrapper.find('[data-testid="open-user-guide"]');
    expect(guide.attributes('data-toolbar-clip')).toBeDefined();
    expect(guide.classes()).toContain('pr-icon-tip');
  });

  it('PR-TOOLBAR-017: connection-level help explains on hover, not via title', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    await wrapper.find('[data-testid="toggle-display-control"]').trigger('click');

    const help = wrapper.find('.pr-toolbar__display-help');
    expect(help.exists()).toBe(true);
    expect(help.element.tagName).toBe('BUTTON');
    expect(help.attributes('title')).toBeUndefined();
    expect(help.attributes('type')).toBe('button');
    expect(help.attributes('aria-label')).toBe(t('helpConnectionLevel'));
    expect(help.attributes('aria-label')).not.toBe(t('connectionLevelHelp'));
    expect(help.attributes('aria-describedby')).toBeTruthy();
    expect(help.find('.pr-icon--help').exists()).toBe(true);
    const tip = wrapper.find('[data-testid="connection-level-help"]');
    expect(tip.text()).toBe(t('connectionLevelHelp'));
    expect(tip.attributes('id')).toBe(help.attributes('aria-describedby'));
    expect(tip.attributes('role')).toBe('tooltip');

    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-toolbar__display-help:hover \.pr-toolbar__display-help-tip/);
  });

  it('PR-TOOLBAR-009: strip/search/zoom surface colors match sketch tokens', async () => {
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-chrome[\s\S]*?background:\s*var\(--pr-bg-deep/);
    expect(src).toMatch(/\.pr-chrome\s*\{[^}]*min-height:\s*60px/);
    expect(src).toMatch(/\.pr-chrome\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(src).toMatch(/\.pr-chrome\s*\{[^}]*padding:\s*8px/);
    expect(src).not.toMatch(/\.pr-chrome\s*\{[^}]*[^-\w]height:\s*60px/);
    expect(src).toMatch(/\.pr-chrome\s*\{[^}]*overflow-x:\s*clip/);
    expect(src).toMatch(/\.pr-toolbar\s*\{[^}]*flex-wrap:\s*nowrap/);
    expect(src).toMatch(/\.pr-toolbar\s*\{[^}]*overflow-x:\s*clip/);
    expect(src).toMatch(/\.pr-toolbar\s*\{[^}]*max-width:\s*100%/);
    const searchSrc = (await import('./ToolbarSearch.vue?raw')).default as string;
    expect(searchSrc).toMatch(/\.pr-toolbar__search input[\s\S]*?background:\s*#2a2a2a/);
    expect(src).toMatch(/\.pr-toolbar__zoom-pill[\s\S]*?background:\s*#363636/);
    expect(src).toMatch(/#ffffff\s+0%/); // filled track
    expect(src).toMatch(/#1a1a1a\s+var\(--pr-zoom-fill/); // unfilled webkit
    expect(src).toMatch(/::-moz-range-track[\s\S]*?background:\s*#1a1a1a/);
    expect(src).toMatch(/::-moz-range-progress[\s\S]*?background:\s*#ffffff/);
  });

  it('PR-TOOLBAR-009b: display-control popover uses sketch surface tokens', async () => {
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-toolbar__display-control[\s\S]*?background:\s*#363636/);
    expect(src).toMatch(/\.pr-toolbar__display-control[\s\S]*?border-radius:\s*12px/);
    expect(src).toMatch(/\.pr-toolbar__display-control[\s\S]*?border:\s*1px solid #5e5e5e/);
    expect(src).toMatch(
      /\.pr-toolbar__display-field input\[type='number'\][\s\S]*?background-color:\s*#404040/,
    );
    expect(src).toMatch(
      /\.pr-toolbar__display-field input\[type='number'\][\s\S]*?border-radius:\s*6px/,
    );
    // Time display unit <select> shares the field family: #404040 bg, 6px radius.
    expect(src).toMatch(/\.pr-toolbar__display-field select[\s\S]*?background-color:\s*#404040/);
    expect(src).toMatch(/\.pr-toolbar__display-field select[\s\S]*?border-radius:\s*6px/);
    // And carries a design chevron (native select chrome is removed).
    expect(src).toMatch(/\.pr-toolbar__display-field select[\s\S]*?appearance:\s*none/);
    expect(src).toMatch(/\.pr-toolbar__display-select-chevron/);

  });

  it('PR-TOOLBAR-009c: action icon rest/hover/pressed match sketch', async () => {
    const tokens = readFileSync(resolve(__dirname, '../tokens.css'), 'utf8');
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    // The action-icon block is shared chrome — tokens.css (the BaselinePicker
    // trigger in a child component needs it too).
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn\s*\{[^}]*background:\s*#363636/);
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn\s*\{[^}]*color:\s*#b3b3b3/);
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn\s*\{[^}]*border-radius:\s*6px/);
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn\s*\{[^}]*outline:\s*none/);
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn:focus\s*\{[^}]*outline:\s*none/);
    expect(tokens).toMatch(
      /\.pr-toolbar__icon-btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--pr-playhead/,
    );
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn:hover[\s\S]*?background:\s*#1e2a3e/);
    expect(tokens).toMatch(/\.pr-toolbar__icon-btn:hover[\s\S]*?color:\s*#2d70e3/);
    expect(src).toMatch(/\.pr-toolbar__zoom-btn\s*\{[^}]*outline:\s*none/);
    expect(src).toMatch(/\.pr-toolbar__zoom-btn:focus\s*\{[^}]*outline:\s*none/);
    expect(src).toMatch(
      /\.pr-toolbar__zoom-btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--pr-playhead/,
    );
  });

  it('PR-TOOLBAR-010: display control closes via X, layers toggle, outside pointerdown, or Escape', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    const btn = wrapper.find('[data-testid="toggle-display-control"]');
    await btn.trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);

    await wrapper.find('[data-testid="display-control-close"]').trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(false);

    await btn.trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);
    await btn.trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(false);

    // Outside click: the wrap includes the trigger, so a pointerdown on the body
    // (or any node not under the wrap) is what dismisses.
    await btn.trigger('click');
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(false);

    // A pointerdown inside the panel must not dismiss — typing / stepping would.
    await btn.trigger('click');
    const panel = wrapper.find('[data-testid="display-control"]').element;
    panel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(true);

    // Escape matches APG dialog dismiss (outside pointer alone left Tab-in users stuck).
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(wrapper.find('[data-testid="display-control"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('PR-TOOLBAR-011: 显示控制 carries the dependency depth field', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    await wrapper.find('[data-testid="toggle-display-control"]').trigger('click');

    const field = wrapper.find('[data-testid="dependency-depth"]');
    expect(field.exists()).toBe(true);
    expect((field.element as HTMLInputElement).value).toBe('1');

    // Commits on change, not on every keystroke — a half-typed number must not
    // rebuild the graph.
    await field.setValue('5');
    await field.trigger('change');
    expect(wrapper.emitted('update:dependencyDepth')?.at(-1)).toEqual([5]);

    // Cleared field falls back to the shared default instead of emitting NaN.
    await field.setValue('');
    await field.trigger('change');
    expect(wrapper.emitted('update:dependencyDepth')?.at(-1)).toEqual([1]);
  });

  it('PR-TOOLBAR-019: the depth stepper steps by one, stops at both clamps, and stays out of the tab order', async () => {
    const open = async (dependencyDepth: number) => {
      const wrapper = mount(ReportToolbar, { props: { ...defaultProps, dependencyDepth } });
      await wrapper.find('[data-testid="toggle-display-control"]').trigger('click');
      return wrapper;
    };

    const mid = await open(3);
    await mid.find('[data-testid="dependency-depth-up"]').trigger('click');
    expect(mid.emitted('update:dependencyDepth')?.at(-1)).toEqual([4]);
    await mid.find('[data-testid="dependency-depth-down"]').trigger('click');
    expect(mid.emitted('update:dependencyDepth')?.at(-1)).toEqual([2]);

    // -1 is the sentinel for "walk the whole chain", so there is nothing below it.
    const floor = await open(MIN_DEPENDENCY_DEPTH);
    expect(floor.find('[data-testid="dependency-depth-down"]').attributes('disabled')).toBeDefined();
    expect(floor.find('[data-testid="dependency-depth-up"]').attributes('disabled')).toBeUndefined();

    const ceiling = await open(MAX_DEPENDENCY_DEPTH);
    expect(ceiling.find('[data-testid="dependency-depth-up"]').attributes('disabled')).toBeDefined();

    // A number input already steps on ArrowUp / ArrowDown, so the buttons are a pointer
    // affordance only; exposing them would announce a second copy of the same control.
    const steps = mid.find('.pr-toolbar__display-steps');
    expect(steps.attributes('aria-hidden')).toBe('true');
    for (const b of mid.findAll('.pr-toolbar__display-step')) {
      expect(b.attributes('tabindex')).toBe('-1');
    }
  });

  it('PR-TOOLBAR-013: OP selector renders for multiple operators and emits selected id', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        operators: [
          { id: 'op1', label: 'op1' },
          { id: 'op2', label: 'op2' },
        ],
        selectedOperatorId: 'op1',
      },
    });

    expect(wrapper.find('[data-testid="op-selector"]').exists()).toBe(true);
    // Trigger shows the selected operator label.
    expect(wrapper.find('[data-testid="op-selector-label"]').text()).toBe('op1');
    expect(wrapper.find('.pr-op-select__trigger').classes()).not.toContain('pr-op-select__trigger--pill');

    await wrapper.find('[data-testid="op-selector"] button').trigger('click');
    const items = wrapper.findAll('[data-testid="op-item"]');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toBe('op1');
    expect(items[1].text()).toBe('op2');
    await items[1].trigger('click');
    expect(wrapper.emitted('update:selectedOperatorId')).toEqual([['op2']]);
  });

  it('PR-TOOLBAR-013a: trigger label follows selectedOperatorId', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        operators: [
          { id: 'op1', label: 'op1' },
          { id: 'op2', label: 'op2' },
        ],
        selectedOperatorId: 'op1',
      },
    });
    expect(wrapper.find('[data-testid="op-selector-label"]').text()).toBe('op1');
    await wrapper.setProps({ selectedOperatorId: 'op2' });
    expect(wrapper.find('[data-testid="op-selector-label"]').text()).toBe('op2');
  });

  it('PR-TOOLBAR-013b: OP listbox supports Escape / Enter / ArrowDown', async () => {
    const wrapper = mount(ReportToolbar, {
      attachTo: document.body,
      props: {
        ...defaultProps,
        operators: [
          { id: 'op1', label: 'op1' },
          { id: 'op2', label: 'op2' },
        ],
        selectedOperatorId: 'op1',
      },
    });

    const trigger = wrapper.find('[data-testid="op-selector"] button');
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    const menu = wrapper.find('[role="listbox"]');
    expect(menu.exists()).toBe(true);
    expect(trigger.attributes('aria-controls')).toBe(menu.attributes('id'));
    expect(menu.attributes('id')).toBeTruthy();

    const items = wrapper.findAll('[data-testid="op-item"]');
    expect(items[0].attributes('tabindex')).toBe('0');
    await items[0].trigger('keydown', { key: 'ArrowDown' });
    await wrapper.findAll('[data-testid="op-item"]')[1].trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(wrapper.emitted('update:selectedOperatorId')).toEqual([['op2']]);
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);

    await trigger.trigger('click');
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);
    await wrapper.findAll('[data-testid="op-item"]')[0].trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-013c: re-selecting active operator does not emit', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        operators: [
          { id: 'op1', label: 'op1' },
          { id: 'op2', label: 'op2' },
        ],
        selectedOperatorId: 'op1',
      },
    });
    await wrapper.find('[data-testid="op-selector"] button').trigger('click');
    await wrapper.findAll('[data-testid="op-item"]')[0].trigger('click');
    expect(wrapper.emitted('update:selectedOperatorId')).toBeUndefined();
  });

  it('PR-TOOLBAR-013d: closing selector clears open menu state', async () => {
    const ops = [
      { id: 'op1', label: 'op1' },
      { id: 'op2', label: 'op2' },
    ];
    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, operators: ops, selectedOperatorId: 'op1' },
    });
    await wrapper.find('[data-testid="op-selector"] button').trigger('click');
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);

    await wrapper.setProps({ operators: [{ id: 'op1', label: 'op1' }] });
    expect(wrapper.find('[data-testid="op-selector"]').exists()).toBe(false);

    await wrapper.setProps({ operators: ops, selectedOperatorId: 'op1' });
    expect(wrapper.find('[data-testid="op-selector"]').exists()).toBe(true);
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
  });

  it('PR-TOOLBAR-014: OP selector hidden for zero or one operator', () => {
    const single = mount(ReportToolbar, {
      props: { ...defaultProps, operators: [{ id: 'op1', label: 'op1' }] },
    });
    expect(single.find('[data-testid="op-selector"]').exists()).toBe(false);

    const none = mount(ReportToolbar, { props: defaultProps });
    expect(none.find('[data-testid="op-selector"]').exists()).toBe(false);
  });

  it('PR-TOOLBAR-015: OP selector is text+chevron (no pill fill or divider)', async () => {
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-op-select__trigger[\s\S]*?background:\s*transparent/);
    expect(src).toMatch(/\.pr-op-select__trigger[\s\S]*?font-size:\s*18px/);
    expect(src).toMatch(/\.pr-op-select__trigger[\s\S]*?font-weight:\s*700/);
    expect(src).toMatch(/\.pr-op-select__trigger[\s\S]*?line-height:\s*26px/);
    expect(src).not.toMatch(/\.pr-op-select[\s\S]*?border-right:\s*1px solid/);
  });

  it('PR-TOOLBAR-020: clipped trailing actions get inert; search/zoom never do', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    const bar = wrapper.find('.pr-toolbar').element as HTMLElement;
    const fit = wrapper.find('[data-testid="zoom-to-fit"]').element as HTMLElement;
    const measure = wrapper.find('[data-testid="toggle-measure"]').element as HTMLElement;
    const layers = wrapper.find('[data-testid="toggle-display-control"]').element as HTMLElement;
    const aside = wrapper.find('[data-testid="toggle-aside"]').element as HTMLElement;
    const guide = wrapper.find('[data-testid="open-user-guide"]').element as HTMLElement;
    const search = wrapper.find('.pr-toolbar__search').element as HTMLElement;
    const filter = wrapper.find('[data-testid="toggle-filter"]').element as HTMLElement;

    expect(fit.hasAttribute('data-toolbar-clip')).toBe(true);
    expect(measure.hasAttribute('data-toolbar-clip')).toBe(true);
    expect(layers.hasAttribute('data-toolbar-clip')).toBe(true);
    expect(aside.hasAttribute('data-toolbar-clip')).toBe(true);
    expect(guide.hasAttribute('data-toolbar-clip')).toBe(true);
    expect(search.hasAttribute('data-toolbar-clip')).toBe(false);

    const rect = (left: number, right: number, width = right - left) =>
      ({
        x: left,
        y: 0,
        left,
        right,
        top: 0,
        bottom: 28,
        width,
        height: 28,
        toJSON() {
          return this;
        },
      }) as DOMRect;

    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(rect(0, 100));
    vi.spyOn(fit, 'getBoundingClientRect').mockReturnValue(rect(40, 68));
    vi.spyOn(measure, 'getBoundingClientRect').mockReturnValue(rect(90, 118));
    vi.spyOn(layers, 'getBoundingClientRect').mockReturnValue(rect(120, 148));
    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(150, 178));
    vi.spyOn(guide, 'getBoundingClientRect').mockReturnValue(rect(180, 208));
    vi.spyOn(filter, 'getBoundingClientRect').mockReturnValue(rect(110, 138));

    (wrapper.vm as { syncToolbarClipInert: () => void }).syncToolbarClipInert();
    expect(fit.hasAttribute('inert')).toBe(false);
    expect(filter.hasAttribute('inert')).toBe(false);
    expect(filter.parentElement?.classList.contains('pr-filter-wrap--pin')).toBe(true);
    vi.spyOn(filter, 'getBoundingClientRect').mockReturnValue(rect(70, 98));
    (wrapper.vm as { syncToolbarClipInert: () => void }).syncToolbarClipInert();
    expect(filter.parentElement?.classList.contains('pr-filter-wrap--pin')).toBe(false);
    expect(measure.hasAttribute('inert')).toBe(true);
    expect(layers.hasAttribute('inert')).toBe(true);
    expect(aside.hasAttribute('inert')).toBe(true);
    expect(guide.hasAttribute('inert')).toBe(true);

    wrapper.unmount();

    // The baselines trigger is a conditional clip member too: it carries the
    // attribute (fallthrough lands on the button, not the wrapper) and gets
    // the same inert treatment when it sits past the clip edge.
    const withBaseline = mount(ReportToolbar, {
      props: { ...defaultProps, pickBaselineFile: vi.fn().mockResolvedValue(null) },
      attachTo: document.body,
    });
    const baseline = withBaseline.find('[data-testid="toggle-baselines"]').element as HTMLElement;
    expect(baseline.hasAttribute('data-toolbar-clip')).toBe(true);
    const bar2 = withBaseline.find('.pr-toolbar').element as HTMLElement;
    vi.spyOn(bar2, 'getBoundingClientRect').mockReturnValue(rect(0, 100));
    vi.spyOn(baseline, 'getBoundingClientRect').mockReturnValue(rect(120, 148));
    (withBaseline.vm as { syncToolbarClipInert: () => void }).syncToolbarClipInert();
    expect(baseline.hasAttribute('inert')).toBe(true);
    withBaseline.unmount();
  });

  it('PR-TOOLBAR-021: shortcut-help action renders first, before zoom-to-fit, with the keyboard glyph', () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const actions = wrapper.findAll('[data-toolbar-clip]');
    expect(actions[0].attributes('data-testid')).toBe('toggle-shortcuts');
    expect(actions[1].attributes('data-testid')).toBe('zoom-to-fit');
    expect(wrapper.find('[data-testid="toggle-shortcuts"] .pr-icon--keyboard').exists()).toBe(true);
    // Not open by default (teleported panel lives on document.body when open).
    expect(document.querySelector('[data-testid="shortcut-help"]')).toBeNull();
  });

  it('PR-TOOLBAR-022: shortcut-help popover opens and closes via X / toggle / outside / Escape', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    const trigger = wrapper.find('[data-testid="toggle-shortcuts"]');
    const panelEl = () => document.querySelector('[data-testid="shortcut-help"]');

    await trigger.trigger('click');
    expect(panelEl()).not.toBeNull();

    const closeBtn = document.querySelector('[data-testid="shortcut-help-close"]');
    expect(closeBtn).not.toBeNull();
    (closeBtn as HTMLElement).click();
    await flushPromises();
    expect(panelEl()).toBeNull();

    await trigger.trigger('click');
    expect(panelEl()).not.toBeNull();
    await trigger.trigger('click');
    expect(panelEl()).toBeNull();

    await trigger.trigger('click');
    expect(panelEl()).not.toBeNull();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(panelEl()).toBeNull();

    await trigger.trigger('click');
    expect(panelEl()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(panelEl()).toBeNull();

    wrapper.unmount();
  });

  it('PR-TOOLBAR-023: popover lists SVG glyphs and i18n section labels', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps, attachTo: document.body });
    await wrapper.find('[data-testid="toggle-shortcuts"]').trigger('click');
    await flushPromises();
    const panel = document.querySelector('[data-testid="shortcut-help"]');
    expect(panel).not.toBeNull();
    const icons = panel!.querySelectorAll('[data-shortcut-icon]');
    expect(icons.length).toBeGreaterThanOrEqual(8);
    const kinds = [...icons].map((el) => el.getAttribute('data-shortcut-icon'));
    expect(kinds).toContain('key-w');
    expect(kinds).toContain('key-s');
    expect(kinds).toContain('key-a');
    expect(kinds).toContain('key-d');
    expect(kinds).toContain('mouse-wheel');
    expect(kinds).toContain('mouse-click');
    expect(kinds).toContain('key-ctrl');
    expect(kinds).toContain('key-alt');
    expect(kinds).toContain('single-finger');
    expect(kinds).toContain('double-finger');
    expect(kinds).toContain('box-select');
    expect(panel!.querySelector('.pr-toolbar__shortcut-mouse-key')).not.toBeNull();
    expect(panel!.querySelector('.pr-toolbar__shortcut-column--combined')).not.toBeNull();
    expect(panel!.querySelectorAll('.pr-toolbar__shortcut-sep').length).toBeGreaterThanOrEqual(3);
    const text = panel!.textContent ?? '';
    expect(text).toContain(t('mouseControl'));
    expect(text).toContain(t('keyboardControl'));
    expect(text).toContain(t('combinedControl'));
    wrapper.unmount();
  });

  it('PR-TOOLBAR-024: user-guide is last clip action and opens userGuideUrl', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const actions = wrapper.findAll('[data-toolbar-clip]');
    expect(actions[actions.length - 1].attributes('data-testid')).toBe('open-user-guide');
    expect(wrapper.find('[data-testid="open-user-guide"] .pr-icon--help').exists()).toBe(true);

    await wrapper.find('[data-testid="open-user-guide"]').trigger('click');
    expect(wrapper.emitted('open-user-guide')).toEqual([[DEFAULT_USER_GUIDE_URL]]);
    expect(openSpy).toHaveBeenCalledWith(DEFAULT_USER_GUIDE_URL, '_blank', 'noopener,noreferrer');
    openSpy.mockClear();

    await wrapper.setProps({ userGuideUrl: 'https://example.test/guide/' });
    await wrapper.find('[data-testid="open-user-guide"]').trigger('click');
    expect(wrapper.emitted('open-user-guide')?.at(-1)).toEqual(['https://example.test/guide/']);
    expect(openSpy).toHaveBeenCalledWith('https://example.test/guide/', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });

  it('PR-TOOLBAR-027: html export sits before user-guide and emits export-html', async () => {
    const hidden = mount(ReportToolbar, { props: defaultProps });
    expect(hidden.find('[data-testid="export-html"]').exists()).toBe(false);
    hidden.unmount();

    const wrapper = mount(ReportToolbar, {
      props: { ...defaultProps, htmlExportAvailable: true },
    });
    expect(wrapper.find('[data-testid="export-html"]').exists()).toBe(true);
    const actions = wrapper.findAll('[data-toolbar-clip]');
    expect(actions[actions.length - 1].attributes('data-testid')).toBe('open-user-guide');
    expect(actions[actions.length - 2].attributes('data-testid')).toBe('export-html');
    await wrapper.find('[data-testid="export-html"]').trigger('click');
    expect(wrapper.emitted('export-html')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-032: baselines control sits after the aside toggle and before export/user-guide', () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        asideAvailable: true,
        htmlExportAvailable: true,
        pickBaselineFile: vi.fn().mockResolvedValue(null),
      },
    });
    const baselineWrap = wrapper.get('[data-testid="toggle-baselines"]').element.closest('[data-toolbar-clip]')!;
    const aside = wrapper.get('[data-testid="toggle-aside"]').element;
    const exportBtn = wrapper.get('[data-testid="export-html"]').element;
    const guide = wrapper.get('[data-testid="open-user-guide"]').element;
    // Baseline after aside, before export and user-guide.
    expect(baselineWrap.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(baselineWrap.compareDocumentPosition(exportBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(baselineWrap.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-033: baselines hidden without the hook; forwards the immediate checked-set emits', async () => {
    const hidden = mount(ReportToolbar, { props: defaultProps });
    expect(hidden.find('[data-testid="toggle-baselines"]').exists()).toBe(false);
    hidden.unmount();

    const hook = vi.fn().mockResolvedValue({ path: '/x.npu-rep', name: 'x' });
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        baselines: [],
        pickBaselineFile: hook,
        recentBaselines: [
          { id: 'r1', name: 'r1', path: '/r1' },
          { id: 'r2', name: 'r2', path: '/r2' },
        ],
      },
    });

    await wrapper.get('[data-testid="toggle-baselines"]').trigger('click');
    // The panel teleports to body (PR-BASELINE-027), so its content is read
    // from the document, not the wrapper.
    const firstCheck = document.querySelector<HTMLInputElement>(
      '[data-testid="baseline-check"]',
    )!;
    firstCheck.checked = true;
    firstCheck.dispatchEvent(new Event('change'));
    await nextTick();
    // The checkbox applies immediately; there is no Add baseline step.
    expect(wrapper.emitted('update:baselines')).toEqual([
      [[{ id: 'r1', name: 'r1', path: '/r1' }]],
    ]);
    // The host applies the emitted list back through the prop.
    await wrapper.setProps({ baselines: [{ id: 'r1', name: 'r1', path: '/r1' }] });

    // 添加报告文件 / Add report file appends the pick immediately too.
    (document.querySelector('[data-testid="baseline-browse"]') as HTMLElement).click();
    await nextTick();
    await flushPromises();
    const appended = wrapper.emitted('update:baselines')![1][0] as { id: string; name: string; path: string }[];
    expect(appended).toHaveLength(2);
    expect(appended[1]).toMatchObject({ name: 'x', path: '/x.npu-rep' });
    wrapper.unmount();
  });

  it('PR-TOOLBAR-035: forwards compare-baselines and cancel-comparison', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        baselines: [],
        pickBaselineFile: vi.fn().mockResolvedValue(null),
        recentBaselines: [{ id: 'r1', name: 'r1', path: '/r1' }],
      },
    });
    await wrapper.get('[data-testid="toggle-baselines"]').trigger('click');
    const check = document.querySelector<HTMLInputElement>('[data-testid="baseline-check"]')!;
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    await nextTick();
    expect(wrapper.emitted('update:baselines')).toEqual([[[{ id: 'r1', name: 'r1', path: '/r1' }]]]);
    // The host applies the emitted list back through the prop.
    await wrapper.setProps({ baselines: [{ id: 'r1', name: 'r1', path: '/r1' }] });
    (document.querySelector('[data-testid="baseline-compare"]') as HTMLElement).click();
    await nextTick();
    expect(wrapper.emitted('compare-baselines')).toEqual([[[{ id: 'r1', name: 'r1', path: '/r1' }]]]);

    // Compare closes the popover. While comparing, the same slot is Cancel.
    await wrapper.setProps({ comparing: true });
    await wrapper.get('[data-testid="toggle-baselines"]').trigger('click');
    (document.querySelector('[data-testid="baseline-cancel-compare"]') as HTMLElement).click();
    await nextTick();
    expect(wrapper.emitted('cancel-comparison')).toHaveLength(1);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-034: the exposed closeBaselinesPicker dismisses an open baselines popover', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        baselines: [],
        pickBaselineFile: vi.fn().mockResolvedValue(null),
        recentBaselines: [{ id: 'r1', name: 'r1', path: '/r1' }],
      },
    });
    await wrapper.get('[data-testid="toggle-baselines"]').trigger('click');
    expect(document.querySelector('[data-testid="baselines-popover"]')).not.toBeNull();
    (wrapper.vm as { closeBaselinesPicker: () => void }).closeBaselinesPicker();
    await flushPromises();
    expect(document.querySelector('[data-testid="baselines-popover"]')).toBeNull();
    wrapper.unmount();
  });

  it('PR-TOOLBAR-040: compare chrome has no html export and renders inline report/operator selectors', async () => {
    const base = {
      ...defaultProps,
      locale: 'en-US',
      activeTab: 'source' as const,
      sourceTabEnabled: true,
      compareMode: true,
      primaryBaselineId: 'b1',
      baselines: [{ id: 'b1', name: '', path: '/data/a.rep' }],
      compareOperators: [{ id: 'matmul', label: 'MatMul' }],
      compareOperatorId: 'matmul',
    };
    const hidden = mount(ReportToolbar, {
      props: { ...base, htmlExportAvailable: true },
    });
    expect(hidden.find('[data-testid="export-html"]').exists()).toBe(false);
    expect(hidden.find('[data-testid="compare-report-select"]').exists()).toBe(true);
    expect(hidden.find('[data-testid="compare-operator-select"]').exists()).toBe(true);
    expect(hidden.find('.pr-compare__title').text()).toBe(t('sourceDiffTitle', 'en-US'));
    expect(hidden.find('.pr-compare__field').exists()).toBe(true);
    expect(hidden.findAll('.pr-compare__k').map((n) => n.text())).toEqual([
      `${t('sourceDiffReport', 'en-US')}:`,
      `${t('sourceDiffOperator', 'en-US')}:`,
    ]);
    hidden.unmount();

    const zh = mount(ReportToolbar, { props: { ...base, locale: 'zh-CN' } });
    expect(zh.find('.pr-compare__title').text()).toBe(t('sourceDiffTitle', 'zh-CN'));
    expect(zh.findAll('.pr-compare__k').map((n) => n.text())).toEqual([
      `${t('sourceDiffReport', 'zh-CN')}：`,
      `${t('sourceDiffOperator', 'zh-CN')}：`,
    ]);
    expect(zh.get('[data-testid="compare-report-select"] button').attributes('aria-label'))
      .toBe(`${t('sourceDiffReport', 'zh-CN')}: a.rep`);
    expect(zh.get('[data-testid="compare-operator-select"] button').attributes('aria-label'))
      .toBe(`${t('sourceDiffOperator', 'zh-CN')}: MatMul`);
    zh.unmount();
  });

  it('PR-TOOLBAR-041: compare chrome matches the Timeline band', async () => {
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    const searchSrc = (await import('./ToolbarSearch.vue?raw')).default as string;
    // Same band as Timeline: 60px tall, 8px padding, #3a3a3a edge, accent wash shown.
    expect(src).not.toMatch(/\.pr-chrome--compare \.pr-chrome__wash/);
    expect(src).not.toMatch(/\.pr-chrome--compare\s*\{[^}]*box-shadow/);
    expect(src).toMatch(/\.pr-chrome--compare\s*\{[^}]*border-bottom-color:\s*#3a3a3a/);
    expect(src).toMatch(/\.pr-chrome--compare\s*\{[^}]*min-height:\s*60px/);
    expect(src).toMatch(/\.pr-chrome--compare\s*\{[^}]*padding:\s*8px/);
    expect(src).toMatch(/\.pr-toolbar--compare\s*\{[^}]*gap:\s*8px/);
    // Left group uses the shared 8px rhythm; selects share one aside-style field.
    expect(src).toMatch(/\.pr-compare__left\s*\{[^}]*gap:\s*8px/);
    expect(src).toMatch(/\.pr-compare__title\s*\{[^}]*font-weight:\s*400/);
    expect(src).toMatch(/\.pr-compare__title\s*\{[^}]*color:\s*#ffffff/);
    expect(src).toMatch(/\.pr-compare__field\s*\{[^}]*background:\s*rgba\(42,\s*42,\s*42,\s*0\.41\)/);
    expect(src).toMatch(/\.pr-compare__field\s*\{[^}]*height:\s*28px/);
    expect(src).toMatch(/\.pr-compare__k\s*\{[^}]*color:\s*#999999/);
    // Aside chevron: masked glyph, CSS triangle hidden (bare 20px box looked broken).
    expect(src).toMatch(/\.pr-compare__field :deep\(\.pr-metric-select__chev\)\s*\{[^}]*mask:\s*url\('\.\.\/icons\/chevron-down\.png'\)/);
    expect(src).toMatch(/\.pr-compare__field :deep\(\.pr-metric-select__chev::before\)\s*\{[^}]*display:\s*none/);
    expect(src).not.toMatch(/\.pr-compare__baseline/);
    expect(src).not.toMatch(/\.pr-compare__select/);
    expect(src).toMatch(/\.pr-compare__exit\s*\{[^}]*color:\s*#b4b4b4/);
    expect(src).toMatch(/\.pr-compare__exit\s*\{[^}]*background:\s*#343434/);
    // Compare action icons inherit the 6px base radius; the right group gaps 8px.
    expect(src).not.toMatch(/\.pr-compare__right \.pr-toolbar__icon-btn/);
    expect(src).toMatch(/\.pr-toolbar__icon-btn\s*\{[^}]*border-radius:\s*6px/);
    expect(src).toMatch(/\.pr-compare__right\s*\{[^}]*gap:\s*8px/);
    // Compare search pill uses the shared 190px / 4px / 32px tokens.
    expect(searchSrc).toMatch(/\.pr-compare-search\s*\{[^}]*width:\s*190px/);
    expect(searchSrc).toMatch(/\.pr-compare-search input\s*\{[^}]*width:\s*190px/);
    expect(searchSrc).toMatch(/\.pr-compare-search input\s*\{[^}]*padding-left:\s*32px/);
    expect(searchSrc).toMatch(/\.pr-compare-search input\s*\{[^}]*border-radius:\s*4px/);
    expect(searchSrc).toMatch(/\.pr-compare-search input::placeholder\s*\{[^}]*color:\s*#999999/);
    // Shared pill keeps its documented 190px / 4px for timeline and source.
    expect(searchSrc).toMatch(/flex:\s*0 0 190px/);
    expect(searchSrc).toMatch(/\.pr-toolbar__search input\s*\{[^}]*border-radius:\s*4px/);
  });

  it('PR-TOOLBAR-042: report and operator selectors list their options and emit a pick', async () => {
    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        locale: 'en-US',
        activeTab: 'source' as const,
        sourceTabEnabled: true,
        compareMode: true,
        primaryBaselineId: 'b1',
        baselines: [
          { id: 'b1', name: '', path: '/data/a.rep' },
          { id: 'b2', name: '', path: '/data/b.rep' },
        ],
        compareOperators: [
          { id: 'matmul', label: 'MatMul' },
          { id: 'relu', label: 'Relu' },
        ],
        compareOperatorId: 'relu',
      },
    });
    expect(wrapper.find('select').exists()).toBe(false);
    const report = wrapper.get('[data-testid="compare-report-select"]');
    expect(report.text()).toBe('a.rep');
    expect(report.get('button').attributes('aria-label')).toContain('a.rep');

    await report.get('button').trigger('click');
    const reportOption = document.querySelector<HTMLElement>(
      '[data-testid="compare-report-option-b2"]',
    );
    expect(reportOption?.textContent?.trim()).toBe('b.rep');
    reportOption?.click();
    await nextTick();
    expect(wrapper.emitted('update:primaryBaselineId')?.[0]).toEqual(['b2']);

    const operator = wrapper.get('[data-testid="compare-operator-select"]');
    expect(operator.text()).toBe('Relu');
    expect(operator.get('button').attributes('aria-label')).toContain('Relu');
    await operator.get('button').trigger('click');
    const operatorOption = document.querySelector<HTMLElement>(
      '[data-testid="compare-operator-option-matmul"]',
    );
    expect(operatorOption?.textContent?.trim()).toBe('MatMul');
    operatorOption?.click();
    await nextTick();
    expect(wrapper.emitted('update:compareOperatorId')?.[0]).toEqual(['matmul']);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-043: the compare entry is rendered but disabled without a comparable baseline', async () => {
    const src = (await import('./ReportToolbar.vue?raw')).default as string;
    const base = { ...defaultProps, activeTab: 'source' as const, sourceTabEnabled: true, compareMode: false };
    const off = mount(ReportToolbar, { props: base });
    const offBtn = off.get('[data-testid="compare-enter"]');
    expect(offBtn.attributes('disabled')).toBeDefined();
    expect(offBtn.classes()).toContain('pr-compare__btn--text');
    off.unmount();

    const on = mount(ReportToolbar, { props: { ...base, compareAvailable: true } });
    expect(on.get('[data-testid="compare-enter"]').attributes('disabled')).toBeUndefined();
    on.unmount();

    expect(src).toMatch(/\.pr-compare__btn--text\s*\{[^}]*margin-right:\s*8px/);
    expect(src).not.toMatch(/\.pr-compare__btn--text\s*\{[^}]*order:\s*1/);
    expect(src).toMatch(/\.pr-compare__btn--text:disabled\s*\{[^}]*opacity:\s*0\.45/);
    expect(src).toMatch(/\.pr-compare__btn--text:disabled\s*\{[^}]*cursor:\s*default/);
    expect(src).toMatch(/\.pr-compare__btn--text:disabled:hover\s*\{[^}]*background:\s*#343434/);
  });

  it('PR-TOOLBAR-029: timeline-trace radios emit on select; hidden for 0–1 traces', async () => {
    const none = mount(ReportToolbar, { props: defaultProps });
    expect(none.find('[data-testid="timeline-trace-selector"]').exists()).toBe(false);
    none.unmount();

    const one = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        timelineTraces: [{ id: 'pipeTrace', embedName: 'PipeTrace.json' }],
        selectedTimelineTraceId: 'pipeTrace',
      },
    });
    expect(one.find('[data-testid="timeline-trace-selector"]').exists()).toBe(false);
    one.unmount();

    const wrapper = mount(ReportToolbar, {
      props: {
        ...defaultProps,
        timelineTraces: [
          { id: 'communication', embedName: 'Communication.json' },
          { id: 'pipeTrace', embedName: 'PipeTrace.json' },
        ],
        selectedTimelineTraceId: 'pipeTrace',
      },
      attachTo: document.body,
    });
    expect(wrapper.find('[data-testid="timeline-trace-selector"]').exists()).toBe(true);
    expect(
      wrapper.find('[data-testid="toggle-timeline-trace"] .pr-icon--pipeline-view').exists(),
    ).toBe(true);
    // 1130: bars+eye trigger sits immediately before measure.
    const actionIds = wrapper
      .findAll('[data-toolbar-clip]')
      .map((n) => n.attributes('data-testid'));
    const traceIdx = actionIds.indexOf('toggle-timeline-trace');
    const measureIdx = actionIds.indexOf('toggle-measure');
    expect(traceIdx).toBeGreaterThanOrEqual(0);
    expect(measureIdx).toBe(traceIdx + 1);
    await wrapper.find('[data-testid="toggle-timeline-trace"]').trigger('click');
    const options = wrapper.findAll('[data-testid="timeline-trace-option"]');
    expect(options).toHaveLength(2);
    expect(options[0].attributes('aria-checked')).toBe('false');
    expect(options[1].attributes('aria-checked')).toBe('true');

    await options[1].trigger('click');
    expect(wrapper.emitted('update:selectedTimelineTraceId')).toBeUndefined();

    await wrapper.find('[data-testid="toggle-timeline-trace"]').trigger('click');
    await wrapper.find('[data-trace-id="communication"]').trigger('click');
    expect(wrapper.emitted('update:selectedTimelineTraceId')).toEqual([['communication']]);
    expect(wrapper.find('[data-testid="timeline-trace-option"]').exists()).toBe(false);

    const trigger = wrapper.find('[data-testid="toggle-timeline-trace"]');
    expect(document.activeElement).toBe(trigger.element);
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();
    let radios = wrapper.findAll('[data-testid="timeline-trace-option"]');
    expect(document.activeElement).toBe(radios[1].element);
    await radios[1].trigger('keydown', { key: 'ArrowUp' });
    await flushPromises();
    radios = wrapper.findAll('[data-testid="timeline-trace-option"]');
    expect(document.activeElement).toBe(radios[0].element);

    const seen: string[] = [];
    const onWindow = (e: KeyboardEvent) => {
      if (e.key === 'Escape') seen.push('window');
    };
    window.addEventListener('keydown', onWindow);
    radios[0].element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await flushPromises();
    window.removeEventListener('keydown', onWindow);
    expect(seen).toEqual([]);
    expect(wrapper.find('[data-testid="timeline-trace-option"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);

    await trigger.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    await wrapper.findAll('[data-testid="timeline-trace-option"]')[0].trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(wrapper.emitted('update:selectedTimelineTraceId')).toEqual([
      ['communication'],
      ['communication'],
    ]);
    expect(document.activeElement).toBe(trigger.element);

    await wrapper.setProps({ sourceTabEnabled: true });
    await trigger.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="timeline-trace-option"]').exists()).toBe(true);
    const leaked: string[] = [];
    const onWindowEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') leaked.push('window');
    };
    window.addEventListener('keydown', onWindowEscape);
    await wrapper.setProps({ activeTab: 'source' });
    await flushPromises();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    window.removeEventListener('keydown', onWindowEscape);
    expect(leaked).toEqual(['window']);
    wrapper.unmount();
  });

  it('PR-TOOLBAR-030: 打开CANNWork renders left of the search field on the timeline tab and emits open-cannwork; Source tab omits it', async () => {
    const wrapper = mount(ReportToolbar, { props: defaultProps });
    const cannwork = wrapper.get('[data-testid="open-cannwork-trigger"]');
    expect(cannwork.attributes('aria-label')).toBe(t('openCannwork'));
    expect(cannwork.find('svg').exists()).toBe(true);

    // Left of the search field, inside the timeline-only toolbar strip.
    const cannworkEl = cannwork.element;
    const searchEl = wrapper.get('[data-testid="search-input"]').element;
    expect(
      searchEl.compareDocumentPosition(cannworkEl) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(cannworkEl.closest('.pr-toolbar')).not.toBeNull();

    await cannwork.trigger('click');
    expect(wrapper.emitted('open-cannwork')).toHaveLength(1);
    wrapper.unmount();

    // Source tab owns its own chrome — no search, no 打开CANNWork.
    const source = mount(ReportToolbar, {
      props: { ...defaultProps, sourceTabEnabled: true, activeTab: 'source' },
    });
    expect(source.find('[data-testid="open-cannwork-trigger"]').exists()).toBe(false);
    source.unmount();
  });
});
