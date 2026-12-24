import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseAsset } from '../../scripts/design-import-1230.mjs';
import {
  ARCHIVE_PNG_SVG_ALIASES,
  SOURCE_MISMATCH_NODE_IDS,
  extractNodeTree,
  parseColor,
  parseCssRules,
  prepareArchiveNodeSvg,
  synthesizeSvg,
} from '../../scripts/design-svg-1230.mjs';

describe('design-svg-1230 synthesizer', () => {
  it('parses colors and CSS node rules deterministically', () => {
    expect(parseColor('rgba(244, 132, 12, 0.5)')).toEqual({ r: 244, g: 132, b: 12, a: 0.5 });
    expect(parseColor('#11223380')).toEqual({ r: 17, g: 34, b: 51, a: 128 / 255 });
    expect(parseColor('transparent')).toBeNull();
    const rules = parseCssRules('.node-1-2 { left: 4px; width: 10px; } /* x */ .node-1-3 { opacity: 0.5; }');
    expect(rules.get('node-1-2')).toEqual({ left: '4px', width: '10px' });
    expect(rules.get('node-1-3')).toEqual({ opacity: '0.5' });
  });

  it('extracts div subtrees and rejects text or non-div tags', () => {
    const html = '<div class="node-1-2"><div class="node-1-3"></div></div>';
    const extracted = extractNodeTree(html, '1_2');
    expect(extracted.tree?.children).toHaveLength(1);
    expect(extractNodeTree('<div class="node-1-2">text</div>', '1_2').error).toBe('subtree contains text');
    expect(extractNodeTree('<div class="node-1-2"><p></p></div>', '1_2').error).toBe('unsupported tag: p');
  });

  it('synthesizes absolute boxes, borders, gradients, shadows, blur, and child SVGs', () => {
    const html = `<div class="node-1-2">
      <div class="node-1-3"></div>
      <div class="node-1-4"></div>
    </div>`;
    const css = `
      .node-1-2 { position: absolute; left: 0px; top: 0px; width: 100px; height: 50px; border-radius: 6px; background-image: linear-gradient(180deg, rgba(1, 2, 3, 1) 0%, rgba(1, 2, 3, 0) 100%); border-top: 1px solid rgba(255, 0, 0, 1); border-right: 1px solid rgba(255, 0, 0, 1); border-bottom: 1px solid rgba(255, 0, 0, 1); border-left: 1px solid rgba(255, 0, 0, 1); box-shadow: 0px 2px 4px 0px rgba(0, 0, 0, 0.2); opacity: 0.5; }
      .node-1-3 { position: absolute; left: 5px; top: 6px; width: 10px; height: 10px; background-color: rgba(0, 128, 255, 1); border-radius: 2px; }
      .node-1-4 { position: absolute; left: 20px; top: 6px; width: 24px; height: 24px; background-image: url("assets/icon.svg"); background-size: cover; filter: blur(2px); }
    `;
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4"><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><path id="p" fill="url(#g)" d="M0 0H4V4H0Z"/></svg>';
    const result = synthesizeSvg({ html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/icon.svg' ? icon : null) });
    expect(result.reason).toBeNull();
    const svg = result.svg!;
    expect(svg).toContain('width="100" height="50" viewBox="0 0 100 50"');
    expect(svg).toContain('<linearGradient');
    expect(svg).toContain('fill-opacity="0.2"');
    expect(svg).toContain('<feGaussianBlur stdDeviation="2"/>');
    expect(svg).toContain('stroke="rgb(255 0 0)"');
    expect(svg).toContain('id="c1-g"');
    expect(svg).toContain('fill="url(#c1-g)"');
    expect(svg).not.toMatch(/data:image|foreignObject|<image\b/i);
    expect(svg).toContain('opacity="0.5"');
  });

  it('normalizes rotated root boxes to the PNG layout dimensions', () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 160px; height: 1.142857px; transform: rotate(90deg); border-top: 1px solid rgba(51, 51, 51, 1); border-right: 1px solid rgba(51, 51, 51, 1); border-bottom: 1px solid rgba(51, 51, 51, 1); border-left: 1px solid rgba(51, 51, 51, 1); }';
    const result = synthesizeSvg({ html, css, nodeId: '1_2', layoutWidth: 2, layoutHeight: 160 });
    expect(result.reason).toBeNull();
    expect(result.svg).toMatch(/^<svg[^>]*width="2" height="160" viewBox="0 0 2 160"/);
    expect(result.svg).toContain('rotate(90)');
  });

  it('returns a reason when CSS features are unsupported', () => {
    const html = '<div class="node-1-2"></div>';
    const unsupported = synthesizeSvg({
      html,
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; backdrop-filter: blur(4px); }',
      nodeId: '1_2',
    });
    expect(unsupported.svg).toBeNull();
    expect(unsupported.reason).toBe('unsupported CSS property: backdrop-filter');
    const noPaint = synthesizeSvg({
      html,
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; }',
      nodeId: '1_2',
    });
    expect(noPaint).toEqual({ svg: null, reason: 'no visual paint' });
  });

  it('keeps the original PNG when the wrong-default source diverges from it', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-847-2535"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-847-2535 { position: absolute; left: 0px; top: 0px; width: 1106px; height: 16px; background-color: rgba(1, 2, 3, 1); }');
      expect(SOURCE_MISMATCH_NODE_IDS.has('847_2535')).toBe(true);
      expect(prepareArchiveNodeSvg({ screenSrc: work, nodeId: '847_2535', layoutWidth: 1106, layoutHeight: 16 })).toEqual({
        svg: null,
        reason: 'source mismatch: wrong-default render differs from archive PNG',
      });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('reads wrong-default exports and aliases the archive vector layout box', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-7-9"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-7-9 { position: absolute; left: 0px; top: 0px; width: 12px; height: 8px; background-color: rgba(1, 2, 3, 1); }');
      const prepared = prepareArchiveNodeSvg({ screenSrc: work, nodeId: '7_9', layoutWidth: 13, layoutHeight: 9 });
      expect(prepared.reason).toBeNull();
      expect(prepared.svg).toContain('width="13" height="9" viewBox="0 0 12 8"');
      expect(ARCHIVE_PNG_SVG_ALIASES['4009605770af']).toEqual({
        archivePath: 'LightTheme_Baseline/wrong-default-html-export/assets/890_230.svg',
        layoutWidth: 244,
        layoutHeight: 184,
      });
      const chosen = chooseAsset({
        requestedExt: '.png',
        png: { data: Buffer.from('png'), priority: 0 },
        svg: { data: Buffer.from(prepared.svg!), priority: 2 },
      });
      expect(chosen?.kind).toBe('svg');
      expect(chosen?.pngDropped).toBe(true);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
