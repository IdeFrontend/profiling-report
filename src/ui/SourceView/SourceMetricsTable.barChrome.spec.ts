import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { SourceFileModel } from '../../domain/types';
import SourceMetricsTable from './SourceMetricsTable.vue';

// 1130 bar chrome is a CSS contract, so assert the declared rule bodies in the SFC.
const src = readFileSync(resolve(__dirname, 'SourceMetricsTable.vue'), 'utf8');

function ruleBody(selector: string): string {
  const head = `\n${selector} {`;
  const start = src.indexOf(head);
  expect(src.indexOf(head, start + 1), `${selector} must have one rule`).toBe(-1);
  const open = start + head.length;
  return src.slice(open, src.indexOf('}', open));
}

describe('SourceMetricsTable overscroll', () => {
  it('PR-SOURCE-033: the metrics scroller does not rubber-band at the edges', () => {
    expect(ruleBody('.pr-src-metrics__scroll')).toContain('overscroll-behavior: none');
  });

  it('keeps the header bottom border on source border tokens like SourceDiff (PR-DIFF-111)', () => {
    const head = ruleBody('.pr-src-metrics__head');
    expect(head).toContain('border-bottom: 1px solid var(--pr-src-border-soft');
  });
});

describe('SourceMetricsTable 1130 metric bars', () => {
  it('uses a transparent track and themed --pr-src-bar-fill (no hatch capsule)', () => {
    const track = ruleBody('.pr-src-metrics__bar-track');
    expect(track).not.toContain('repeating-linear-gradient');
    expect(track).toContain('height: 16px');
    expect(track).toContain('width: 100%');
    expect(track).toContain('border-radius: 4px');
    expect(track).toContain('border: 1px solid var(--pr-src-bar-track-border');

    const fill = ruleBody('.pr-src-metrics__bar-fill');
    expect(fill).toContain('background: var(--pr-src-bar-fill, #3f64ae)');
    expect(fill).not.toContain('gradient');
    expect(fill).toContain('border-radius: 4px 0 0 4px');
    expect(ruleBody('.pr-src-metrics__bar-cell:hover .pr-src-metrics__bar-fill')).toContain(
      'background: #93ccff',
    );
    expect(src).not.toContain('.pr-src-metrics__bar-cell:hover .pr-src-metrics__bar-label');
    expect(ruleBody('.pr-src-metrics__bar-label--ink')).toContain('color: #1a1a1a');
    expect(ruleBody('.pr-src-metrics__bar-label--halo')).toContain('text-shadow:');

    const bar = ruleBody('.pr-src-metrics__bar');
    expect(bar).not.toContain('gap:');
    expect(bar).toContain('position: relative');

    const label = ruleBody('.pr-src-metrics__bar-label');
    expect(label).toContain('position: absolute');
    expect(label).toContain('right: 8px');

    const tip = ruleBody('.pr-src-metrics__tip');
    expect(tip).toContain('--table-bg: var(--pr-src-bg-metrics, #1e1e1e)');

    const tokens = readFileSync(resolve(__dirname, '../tokens.css'), 'utf8');
    expect(tokens).toMatch(/\[data-theme='light'\][\s\S]*--pr-src-bar-fill:\s*#bbd6ff/);
  });

  it('draws a 1px row rule on bar cells only (not # / Address / Assembly / gap / tinted / blank / current rows)', () => {
    const selector =
      '  tr:not(.pr-src-metrics__virt-pad):not(.pr-src-metrics__filler):not(.pr-src-metrics__row--gap):not(\n' +
      '      .pr-src-metrics__row--removed\n' +
      '    ):not(.pr-src-metrics__row--added):not(.pr-src-metrics__row--modified):not(\n' +
      '      .pr-src-metrics__row--blank\n' +
      '    ):not(.pr-src-metrics__row--current)\n' +
      '  td.pr-src-metrics__bar-cell';
    expect(src).toContain(selector);
    expect(ruleBody(selector)).toContain(
      'box-shadow: inset 0 -1px 0 var(--pr-src-bar-track-border',
    );
    // A later `box-shadow: none` declaration is less specific than this setter.
    expect(src).not.toContain('box-shadow: none;');
    // The current row's own border-token line must survive the bar paint (both planes).
    expect(ruleBody('.pr-src-metrics__row--current td')).toContain(
      'box-shadow: inset 0 -1px 0 var(--pr-src-border, #353535)',
    );
  });

  it('spaces value metrics 12px apart with 16px from the group edges', () => {
    const cell = ruleBody(
      '.pr-src-metrics__table th.pr-src-metrics__metric-pad,\n.pr-src-metrics__table td.pr-src-metrics__metric-pad',
    );
    expect(cell).toContain('padding: 0 6px');
    const first = ruleBody(
      '.pr-src-metrics__table th.pr-src-metrics__metric-pad.pr-src-metrics__metric--first,\n.pr-src-metrics__table td.pr-src-metrics__metric-pad.pr-src-metrics__metric--first',
    );
    expect(first).toContain('padding-left: 16px');
    const last = ruleBody(
      '.pr-src-metrics__table th.pr-src-metrics__metric-pad.pr-src-metrics__metric--last,\n.pr-src-metrics__table td.pr-src-metrics__metric-pad.pr-src-metrics__metric--last',
    );
    expect(last).toContain('padding-right: 16px');
    expect(ruleBody('.pr-src-metrics__bar-label')).toContain('right: 8px');
  });

  it('PR-SOURCE-039: current, plain and tinted bar cells cascade to their own row lines', () => {
    const style = document.createElement('style');
    // happy-dom drops functional pseudo-classes that span lines, so flatten
    // whitespace before injecting the real rule text.
    style.textContent = src
      .slice(src.indexOf('<style scoped>') + '<style scoped>'.length, src.lastIndexOf('</style>'))
      .replace(/\s+/g, ' ');
    document.head.append(style);
    const file: SourceFileModel = {
      id: 'asm',
      path: 'Assembly',
      language: 'sass',
      text: '',
      metricsColumns: [
        { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
      ],
      lines: [
        { line: 1, values: { instructionsExecuted: 10 } },
        { line: 2, values: { instructionsExecuted: 20 } },
        { line: 3, values: { instructionsExecuted: 30 } },
      ],
    };
    const wrapper = mount(SourceMetricsTable, {
      props: {
        file,
        currentLine: 1,
        rowHeightCss: 18,
        showHeader: false,
        showLineNumbers: false,
        rowTones: { 2: 'removed' },
      },
      attachTo: document.body,
    });
    try {
      const barCell = (line: number) =>
        wrapper.get(`tr[data-line="${line}"] td.pr-src-metrics__bar-cell`).element;
      // The toned current row paints the 0.08 line; the 1130 bar paint excludes it.
      expect(getComputedStyle(barCell(1)).boxShadow).toContain('rgba(255, 255, 255, 0.08)');
      expect(getComputedStyle(barCell(1)).boxShadow).not.toContain('0.05');
      // An untinted row gets the faint 1130 bar line.
      expect(getComputedStyle(barCell(3)).boxShadow).toContain('rgba(255, 255, 255, 0.05)');
      // A tinted diff row overrides the bar line with its stronger 0.08 line.
      expect(getComputedStyle(barCell(2)).boxShadow).toContain('rgba(255, 255, 255, 0.08)');
      // One cursor marker per pane: the toned table keeps its 0.08 line while
      // the pane's caret band carries the code-plane cue.
      const firstCell = wrapper.get('tr[data-line="1"] td').element;
      expect(getComputedStyle(firstCell).boxShadow).toContain('rgba(255, 255, 255, 0.08)');
      expect(getComputedStyle(firstCell).boxShadow).not.toContain('#c8c8c8');

      // The plain Source tab keeps its #353535 line and adds no accent.
      const plainFile: SourceFileModel = {
        ...file,
        metricsColumns: [
          { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
          { id: 'cycles', label: 'Cycles', kind: 'number' },
        ],
        lines: file.lines.map((line) => ({
          ...line,
          values: { ...line.values, cycles: 1 },
        })),
      };
      const plain = mount(SourceMetricsTable, {
        props: {
          file: plainFile,
          currentLine: 1,
          rowHeightCss: 18,
          showHeader: false,
          showLineNumbers: false,
        },
        attachTo: document.body,
      });
      try {
        const first = plain.get('tr[data-line="1"] td').element;
        expect(getComputedStyle(first).boxShadow).not.toContain('#c8c8c8');
        expect(getComputedStyle(first).boxShadow).toContain('#353535');
        // The body cell keeps the plain #353535 row line.
        const body = plain.get('tr[data-line="1"] td:nth-child(2)').element;
        expect(getComputedStyle(body).boxShadow).toContain('#353535');
      } finally {
        plain.unmount();
      }
    } finally {
      wrapper.unmount();
      style.remove();
    }
  });
});
