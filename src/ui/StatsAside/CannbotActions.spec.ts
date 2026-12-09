import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import CannbotActions from './CannbotActions.vue';
import CannworkAnalyseIcon from '../CannworkAnalyseIcon.vue';
import CannworkReferenceIcon from '../CannworkReferenceIcon.vue';
import CannworkReportIcon from '../CannworkReportIcon.vue';
import type { CannbotSessions } from '../../domain/cannbot';
import { t } from '../../i18n';

describe('CannbotActions', () => {
  it('PR-STATS-048: repeated icons keep local gradient references after a sibling unmounts', async () => {
    const showFirst = ref(true);
    const icons = [CannworkAnalyseIcon, CannworkReferenceIcon, CannworkReportIcon];
    const wrapper = mount(defineComponent({
      setup: () => () => h('div', [
        showFirst.value ? h('div', { key: 'first' }, icons.map((icon) => h(icon))) : null,
        h('div', { key: 'second' }, icons.map((icon) => h(icon))),
      ]),
    }), { attachTo: document.body });

    function checkGradients(count: number) {
      const ids = wrapper.findAll('linearGradient').map((gradient) => gradient.attributes('id'));
      expect(ids).toHaveLength(count);
      expect(new Set(ids).size).toBe(count);
      for (const svg of wrapper.findAll('svg')) {
        const localGradients = svg.findAll('linearGradient').map((gradient) => gradient.element);
        for (const shape of svg.findAll('[fill], [stroke]')) {
          for (const attribute of ['fill', 'stroke']) {
            const reference = shape.attributes(attribute)?.match(/^url\(#(.+)\)$/);
            if (reference) {
              expect(localGradients).toContain(document.getElementById(reference[1]!));
            }
          }
        }
      }
      return ids;
    }

    try {
      const initialIds = checkGradients(18);
      showFirst.value = false;
      await nextTick();
      expect(checkGradients(9)).toEqual(initialIds.slice(9));
    } finally {
      wrapper.unmount();
    }
  });

  const settled: CannbotSessions = {
    summary: { sessionId: 's-1', status: 'completed' },
  };
  const running: CannbotSessions = {
    summary: { sessionId: 's-2', status: 'running' },
  };

  it('PR-STATS-044: Reference is always visible and View follows the cached session ID', async () => {
    const idle = mount(CannbotActions, { props: { scope: 'summary' } });
    expect(idle.get('[data-testid="cannbot-summary"]').attributes('aria-label')).toBe(t('cannbotAsk'));
    expect(idle.findAll('button').map((button) => button.attributes('data-testid'))).toEqual([
      'cannbot-summary', 'cannbot-summary-reference',
    ]);

    await idle.setProps({ sessions: { summary: { sessionId: '', status: 'starting' } } });
    expect(idle.find('[data-testid="cannbot-summary-view"]').exists()).toBe(false);
    const pendingAnalysis = idle.get('[data-testid="cannbot-summary"]');
    expect(pendingAnalysis.attributes('aria-label')).toBe(t('cannbotAsk'));
    expect(pendingAnalysis.attributes('disabled')).toBeDefined();
    await pendingAnalysis.trigger('click');
    expect(idle.emitted('open-cannbot-stop')).toBeUndefined();
    expect(idle.emitted('open-cannbot')).toBeUndefined();

    await idle.setProps({ sessions: running });
    const stopBtn = idle.get('[data-testid="cannbot-summary"]');
    expect(stopBtn.attributes('aria-label')).toBe(t('cannbotStop'));
    expect(stopBtn.attributes('disabled')).toBeUndefined();
    expect(stopBtn.text()).toContain(t('cannbotAnalyzing'));
    expect(idle.findAll('button').map((button) => button.attributes('data-testid'))).toEqual([
      'cannbot-summary', 'cannbot-summary-reference', 'cannbot-summary-view',
    ]);

    await idle.setProps({ sessions: { summary: { sessionId: 's-2', status: 'stopping' } } });
    const pendingStop = idle.get('[data-testid="cannbot-summary"]');
    expect(pendingStop.attributes('aria-label')).toBe(t('cannbotStop'));
    expect(pendingStop.attributes('disabled')).toBeDefined();
    await pendingStop.trigger('click');
    expect(idle.emitted('open-cannbot-stop')).toBeUndefined();

    await idle.setProps({ sessions: settled });
    expect(idle.get('[data-testid="cannbot-summary-view"]').attributes('aria-label')).toBe(t('cannbotView'));
    expect(idle.get('[data-testid="cannbot-summary"]').attributes('aria-label')).toBe(t('cannbotAsk'));
    expect(idle.get('[data-testid="cannbot-summary"]').attributes('disabled')).toBeUndefined();
    await idle.setProps({ sessions: { summary: { sessionId: '', status: 'completed' } } });
    expect(idle.find('[data-testid="cannbot-summary-view"]').exists()).toBe(false);
  });

  it('PR-STATS-044b: each action click emits the corresponding scope', async () => {
    const idle = mount(CannbotActions, { props: { scope: 'summary' } });
    await idle.get('[data-testid="cannbot-summary"]').trigger('click');
    expect(idle.emitted('open-cannbot')).toEqual([['summary']]);
    await idle.get('[data-testid="cannbot-summary-reference"]').trigger('click');
    expect(idle.emitted('cannbot-reference')).toEqual([['summary']]);

    const run = mount(CannbotActions, { props: { scope: 'compute', sessions: { compute: { sessionId: 'c-1', status: 'running' } } } });
    await run.get('[data-testid="cannbot-compute"]').trigger('click');
    expect(run.emitted('open-cannbot-stop')).toEqual([['compute']]);
    expect(run.emitted('open-cannbot')).toBeUndefined();
    await run.get('[data-testid="cannbot-compute-view"]').trigger('click');
    expect(run.emitted('cannbot-view')).toEqual([['compute']]);

    const done = mount(CannbotActions, { props: { scope: 'memory', sessions: { memory: { sessionId: 'm-1', status: 'stopped' } } } });
    await done.get('[data-testid="cannbot-memory"]').trigger('click');
    expect(done.emitted('open-cannbot')).toEqual([['memory']]);
    expect(done.emitted('open-cannbot-stop')).toBeUndefined();
  });

  it('PR-STATS-044c: another scope’s session does not enable View', () => {
    const none = mount(CannbotActions, { props: { scope: 'summary' } });
    expect(none.get('[data-testid="cannbot-summary"]').attributes('aria-label')).toBe(t('cannbotAsk'));

    // Sibling scopes having sessions never leaks into a scope without its own key.
    const siblingOnly = mount(CannbotActions, { props: { scope: 'compute', sessions: running } });
    expect(siblingOnly.get('[data-testid="cannbot-compute"]').attributes('aria-label')).toBe(t('cannbotAsk'));
    expect(siblingOnly.find('[data-testid="cannbot-compute-reference"]').exists()).toBe(true);
    expect(siblingOnly.find('[data-testid="cannbot-compute-view"]').exists()).toBe(false);
  });

  it('PR-CANNBOT-003: starting or settled shows Analysis and running or stopping shows Stop', () => {
    for (const status of ['starting', 'completed', 'stopped', 'error', 'unknown'] as const) {
      const w = mount(CannbotActions, {
        props: { scope: 'summary', sessions: { summary: { sessionId: 's', status } } },
      });
      expect(w.get('button').attributes('aria-label'), status).toBe(t('cannbotAsk'));
    }
    for (const status of ['running', 'stopping'] as const) {
      const w = mount(CannbotActions, {
        props: { scope: 'summary', sessions: { summary: { sessionId: 's', status } } },
      });
      expect(w.get('button').attributes('aria-label'), status).toBe(t('cannbotStop'));
    }
  });
});
