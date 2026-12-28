import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { chooseAsset } from '../../scripts/design-import-1230.mjs';
import {
  ARCHIVE_PNG_SVG_ALIASES,
  aliasArchiveSvg,
  TRACE_FALLBACK_PNG_HASHES,
  extractNodeTree,
  parseColor,
  parseCssRules,
  prepareArchiveNodeSvg,
  synthesizeSvg,
  tracePngToSvg,
  vectorizeEmbeddedRasterImages,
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

  it('extracts div subtrees with TEXT paragraphs and rejects stray text or non-div tags', () => {
    const html = '<div class="node-1-2"><div class="node-1-3"></div><p class="node-1-4">  hello &amp; world </p></div>';
    const extracted = extractNodeTree(html, '1_2');
    expect(extracted.tree?.children).toHaveLength(2);
    expect(extracted.tree?.children[0]).toMatchObject({ className: 'node-1-3', kind: 'div' });
    expect(extracted.tree?.children[1]).toMatchObject({ className: 'node-1-4', kind: 'text', text: 'hello & world' });
    expect(extractNodeTree('<div class="node-1-2">text</div>', '1_2').error).toBe('subtree contains text');
    expect(extractNodeTree('<div class="node-1-2"><span></span></div>', '1_2').error).toBe('unsupported tag: span');
  });

  it('paints TEXT nodes as SVG text using box and CSS typography', async () => {
    const html = '<div class="node-1-2"><p class="node-1-3">Trace &amp; text</p></div>';
    const css = `.node-1-2 { position: absolute; left: 0px; top: 0px; width: 100px; height: 40px; background-color: rgba(255, 255, 255, 1); }
      .node-1-3 { position: absolute; left: 5px; top: 10px; width: 90px; height: 20px; color: rgba(10, 20, 30, 1); font-size: 12px; font-weight: 600; font-family: "Arial", sans-serif; line-height: 16px; text-align: center; }`;
    const result = await synthesizeSvg({ html, css, nodeId: '1_2' });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('<text ');
    expect(result.svg).toContain('>Trace &amp; text</text>');
    expect(result.svg).toContain('font-size="12"');
    expect(result.svg).toContain('font-weight="600"');
    expect(result.svg).toContain('font-family="Arial, sans-serif"');
    expect(result.svg).toContain('text-anchor="middle"');
    expect(result.svg).toContain('fill="rgb(10 20 30)"');
    expect(result.svg).toMatch(/<text x="45" y="[\d.]+"/);
  });

  it('synthesizes a missing TEXT paragraph as the root overlay node', async () => {
    const html = '<p class="node-1-3">Welcome</p>';
    const css = '.node-1-3 { position: absolute; left: 431px; top: 48px; width: 55px; height: 20px; color: rgba(255, 255, 255, 1); font-size: 13px; font-family: Arial; line-height: 20px; text-align: left; }';
    const result = await synthesizeSvg({ html, css, nodeId: '1_3' });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('>Welcome</text>');
    expect(result.svg).toContain('width="55" height="20"');
  });

  it('synthesizes absolute boxes, borders, gradients, shadows, blur, and child SVGs', async () => {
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
    const result = await synthesizeSvg({ html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/icon.svg' ? icon : null) });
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

  it('rejects dashed non-uniform borders instead of drawing filled bars', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; border-top: 2px dashed rgba(255, 0, 0, 1); border-bottom: 2px solid rgba(0, 0, 255, 1); }';
    const result = await synthesizeSvg({ html, css, nodeId: '1_2' });
    expect(result).toEqual({ svg: null, reason: 'unsupported dashed non-uniform borders' });
  });

  it('normalizes rotated root boxes to the PNG layout dimensions', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 160px; height: 1.142857px; transform: rotate(90deg); border-top: 1px solid rgba(51, 51, 51, 1); border-right: 1px solid rgba(51, 51, 51, 1); border-bottom: 1px solid rgba(51, 51, 51, 1); border-left: 1px solid rgba(51, 51, 51, 1); }';
    const result = await synthesizeSvg({ html, css, nodeId: '1_2', layoutWidth: 2, layoutHeight: 160 });
    expect(result.reason).toBeNull();
    expect(result.svg).toMatch(/^<svg[^>]*width="2" height="160" viewBox="0 0 2 160"/);
    expect(result.svg).toContain('rotate(90)');
  });

  it('ignores backdrop-filter and reports other unsupported CSS features', async () => {
    const html = '<div class="node-1-2"></div>';
    const backdrop = await synthesizeSvg({
      html,
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; backdrop-filter: blur(4px); background-color: rgba(2, 3, 4, 1); }',
      nodeId: '1_2',
    });
    expect(backdrop.reason).toBeNull();
    expect(backdrop.svg).toContain('fill="rgb(2 3 4)"');
    const unsupported = await synthesizeSvg({
      html,
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; mask: url(#m); }',
      nodeId: '1_2',
    });
    expect(unsupported.svg).toBeNull();
    expect(unsupported.reason).toBe('unsupported CSS property: mask');
    const noPaint = await synthesizeSvg({
      html,
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 10px; height: 10px; }',
      nodeId: '1_2',
    });
    expect(noPaint).toEqual({ svg: null, reason: 'no visual paint' });
  });

  it('synthesizes nodes that were previously blocked by source mismatch', async () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-847-2535"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-847-2535 { position: absolute; left: 0px; top: 0px; width: 1106px; height: 16px; background-color: rgba(1, 2, 3, 1); }');
      const prepared = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '847_2535', layoutWidth: 1106, layoutHeight: 16,
      });
      expect(prepared.reason).toBeNull();
      expect(prepared.svg).toContain('width="1106" height="16"');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('reads wrong-default exports and aliases the archive vector layout box', async () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-7-9"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-7-9 { position: absolute; left: 0px; top: 0px; width: 12px; height: 8px; background-color: rgba(1, 2, 3, 1); }');
      const prepared = await prepareArchiveNodeSvg({ screenSrc: work, nodeId: '7_9', layoutWidth: 13, layoutHeight: 9 });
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

  it('rewrites alias root width and height without corrupting similarly named attributes', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    const pngData = Buffer.from('alias-root-attribute-test');
    const hash = createHash('sha1').update(pngData).digest('hex').slice(0, 12);
    const aliases = ARCHIVE_PNG_SVG_ALIASES as Record<string, {
      archivePath: string;
      layoutWidth: number;
      layoutHeight: number;
    }>;
    try {
      writeFileSync(
        join(work, 'alias.svg'),
        `<svg xmlns="http://www.w3.org/2000/svg" data-note=" width='1' height='2' preserveAspectRatio='xMinYMin slice'" preserveAspectRatio="xMidYMid meet" stroke-width="3" width='10' height='20' viewBox="0 0 10 20"><rect stroke-width="4"/></svg>`,
      );
      aliases[hash] = { archivePath: 'alias.svg', layoutWidth: 244, layoutHeight: 184 };
      const result = aliasArchiveSvg({ archiveDir: work, pngData });
      expect(result?.svg).toContain(`data-note=" width='1' height='2' preserveAspectRatio='xMinYMin slice'"`);
      expect(result?.svg).toContain(`stroke-width="3" width='244' height='184' viewBox="0 0 10 20"`);
      expect(result?.svg).toContain('preserveAspectRatio="none"');
      expect(result?.svg).not.toContain('xMidYMid meet');
      expect(result?.svg).toContain('<rect stroke-width="4"/>');
    } finally {
      delete aliases[hash];
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('traces RGBA pixels into standalone SVG paths with original dimensions', async () => {
    const png = await sharp({
      create: {
        width: 2, height: 2, channels: 4,
        background: { r: 240, g: 20, b: 10, alpha: 1 },
      },
    }).png().toBuffer();
    const traced = await tracePngToSvg(png);
    expect(traced).toMatchObject({ width: 2, height: 2, pathCount: 1 });
    expect(traced.svg).toContain('width="2" height="2" viewBox="0 0 2 2"');
    expect(traced.svg).toContain('<path');
    expect(traced.svg).not.toMatch(/data:image|<image\b|<script\b/i);
  });

  it('rejects oversized and high-entropy trace inputs with bounded work', async () => {
    const oversized = await sharp({
      create: { width: 1001, height: 1000, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
    }).png().toBuffer();
    await expect(tracePngToSvg(oversized)).rejects.toThrow('trace image exceeds 1000000 pixels');

    const width = 512;
    const height = 512;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        const toned = (x + y) % 2 === 0 ? 0 : 255;
        raw[offset] = toned;
        raw[offset + 1] = toned;
        raw[offset + 2] = toned;
        raw[offset + 3] = 255;
      }
    }
    const checker = await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
    await expect(tracePngToSvg(checker)).rejects.toThrow('trace edge map exceeds 250000 entries');
  });

  it('vectorizes embedded PNG tiles before embedding child SVGs', async () => {
    const tile = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const child = `<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" viewBox="0 0 2 2"><defs><image id="tile" width="2" height="2" href="data:image/png;base64,${tile.toString('base64')}"/><pattern id="p"><use href="#tile"/></pattern></defs><rect width="2" height="2" fill="url(#p)"/></svg>`;
    const result = await synthesizeSvg({
      html: '<div class="node-1-2"></div>',
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/tile.svg"); background-size: cover; background-repeat: no-repeat; }',
      nodeId: '1_2',
      loadAsset: (path: string) => (path === 'assets/tile.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('<pattern');
    expect(result.svg).toContain('<path');
    expect(result.svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(result.svg).not.toMatch(/data:image|<image\b/i);
    await expect(sharp(Buffer.from(result.svg!)).metadata()).resolves.toMatchObject({ width: 8, height: 8 });
  });

  it('rejects repeated child backgrounds instead of stretching them', async () => {
    const child = `<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" viewBox="0 0 2 2"><rect width="2" height="2" fill="rgb(1 2 3)"/></svg>`;
    const result = await synthesizeSvg({
      html: '<div class="node-1-2"></div>',
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/tile.svg"); background-size: cover; background-repeat: repeat; }',
      nodeId: '1_2',
      loadAsset: (path: string) => (path === 'assets/tile.svg' ? child : null),
    });
    expect(result).toEqual({ svg: null, reason: 'unsupported background-repeat: repeat' });
  });


  it('preserves embedded image aspect ratio and supported attributes', async () => {
    const tile = await sharp({
      create: { width: 4, height: 2, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const href = `data:image/png;base64,${tile.toString('base64')}`;
    const child = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image id="tile" x="10" y="5" width="20" height="20" transform="rotate(15 10 5)" clip-path="url(#clip)" style="opacity:0.5" href="${href}"/></svg>`;
    const result = await vectorizeEmbeddedRasterImages(child);
    expect(result).not.toBeNull();
    expect(result!.svg).toContain('<g id="tile" transform="rotate(15 10 5) translate(10 10) scale(5 5)" clip-path="url(#clip)" style="opacity:0.5">');
    expect(result!.svg).not.toMatch(/data:image|<image\b/i);

    const stretched = await vectorizeEmbeddedRasterImages(
      `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image id="tile" x="10" y="5" width="20" height="20" preserveAspectRatio="none" href="${href}"/></svg>`,
    );
    expect(stretched?.svg).toContain('transform="translate(10 5) scale(5 10)"');

    const sliced = await vectorizeEmbeddedRasterImages(
      `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image id="tile" width="20" height="20" preserveAspectRatio="xMidYMid slice" href="${href}"/></svg>`,
    );
    expect(sliced).toBeNull();
  });

  it('decodes entity-encoded embedded image attributes before escaping once', async () => {
    const tile = await sharp({
      create: { width: 4, height: 2, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const href = `data:image/png;base64,${tile.toString('base64')}`;
    const child = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image id="a&amp;b" x="10" y="5" width="20" height="20" transform="translate(&#49; 2)" clip-path="url(#a&amp;b)" href="${href}"/></svg>`;
    const result = await vectorizeEmbeddedRasterImages(child);
    expect(result).not.toBeNull();
    expect(result!.svg).toContain('id="a&amp;b"');
    expect(result!.svg).toContain('transform="translate(1 2) translate(10 10) scale(5 5)"');
    expect(result!.svg).toContain('clip-path="url(#a&amp;b)"');
    expect(result!.svg).not.toContain('&amp;amp;');
  });

  it('ignores embedded image markup inside XML comments and CDATA', async () => {
    const comment = '<!-- <image id="tile" width="4" height="4" href="data:image/png;base64,AAAA"/> -->';
    const cdata = '<![CDATA[<image id="tile" width="4" height="4" href="data:image/png;base64,AAAA"/>]]>';
    const child = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">${comment}${cdata}<rect width="4" height="4" fill="rgb(1 2 3)"/></svg>`;
    const vectorized = await vectorizeEmbeddedRasterImages(child);
    expect(vectorized).toEqual({ svg: child, pathCount: 0 });
    const result = await synthesizeSvg({
      html: '<div class="node-1-2"></div>',
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/commented.svg"); background-size: cover; }',
      nodeId: '1_2',
      loadAsset: (path: string) => (path === 'assets/commented.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toMatch(/<!-- <image id="(?:c1-)?tile" width="4" height="4" href="data:image\/png;base64,AAAA"\/> -->/);
    expect(result.svg).toMatch(/<!\[CDATA\[<image id="(?:c1-)?tile" width="4" height="4" href="data:image\/png;base64,AAAA"\/>\]\]>/);
    expect(result.svg).toMatch(/<rect[^>]*fill="rgb\(1 2 3\)"/);
  });

  it('rejects active markup in child SVGs returned by synthesizeSvg', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/evil.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><g onclick="alert(1)"><rect width="4" height="4"/></g></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><a href="javascript:alert(1)"><rect width="4" height="4"/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><a href="other.svg"><rect width="4" height="4"/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" style="background-image:url(https://evil.example/x.png)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" style="background-image:image-set(&quot;//evil.example/x&quot; 1x)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" style="background-image:-webkit-image-set(&quot;../../outside.png&quot; 1x)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>@import url(https://evil.example/x.css);</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { background-image: image-set("//evil.example/x" 1x); }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" style="background-image:image(&quot;assets/local.png&quot;)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" mask="image-set(&quot;assets/local.png&quot; 1x)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" mask="image-set(assets/local.png 1x)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" mask="assets/local.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="image(&quot;assets/local.png&quot;)"/></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/evil.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/evil.svg' });
    }
    const safeChild = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { opacity: 0.5; }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><rect class="x" width="4" height="4" fill="url(#g)"/></svg>';
    const safe = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/evil.svg' ? safeChild : null),
    });
    expect(safe.reason).toBeNull();
    expect(safe.svg).toContain('.x { opacity: 0.5; }');
    expect(safe.svg).toContain('fill="url(#c1-g)"');
  });

  it('rejects unbalanced child SVG markup and wrapper escapes', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/evil.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><g><rect width="4" height="4"/></g></g></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><g><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><g><rect width="4" height="4"/></defs></g></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/evil.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/evil.svg' });
    }
  });

  it('rejects unquoted attributes and mismatched closing tags in child SVGs', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/evil.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect x=1 width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect x = 1 width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"></RECT></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><g><rect width="4" height="4"/></x:g></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>#tile { fill: red; }</STYLE><rect width="4" height="4"/></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/evil.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/evil.svg' });
    }
  });

  it('rejects CSS-escaped URL presentation attributes in child SVGs', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/escaped.svg"); background-size: cover; }';
    for (const attr of ['fill', 'stroke', 'filter', 'clip-path', 'mask']) {
      const child = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" ${attr}="u\\72l(//evil.example/x.png)"/></svg>`;
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/escaped.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/escaped.svg' });
    }
  });

  it('rejects malformed or duplicate child SVG attribute names, valueless attributes, malformed entities, and literal angle brackets in values', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/evil.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect data-a<b="1" width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="1" width="2" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect 1bad="1" width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect a:b:c="1" width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect data-x="a<b" width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" data-x="a&b"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" data-x="a&#0;"/></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/evil.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/evil.svg' });
    }
  });

  it('preserves safe child SVG root presentation attributes and rewrites root fragment references', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/root.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4" fill="url(#g)" clip-path="url(#clip)" style="opacity:0.75" opacity="0.8" transform="translate(1 2)" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient><clipPath id="clip"><rect width="4" height="4"/></clipPath></defs><rect width="4" height="4" fill="url(#g)"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/root.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(result.svg).toContain('fill="url(#c1-g)"');
    expect(result.svg).toContain('clip-path="url(#c1-clip)"');
    expect(result.svg).toContain('style="opacity:0.75"');
    expect(result.svg).toContain('opacity="0.8"');
    expect(result.svg).toContain('transform="translate(1 2)"');
    expect(result.svg).not.toContain('preserveAspectRatio="xMidYMid slice"');
  });

  it('rewrites XML character-reference encoded fragment references in child SVG href, style, and url values', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/entity.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>&#x23;tile { fill: url(&#x23;g); } .x { stroke: url(&#35;g); }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient><rect id="tile" width="4" height="4"/></defs><use href="&#x23;tile"/><rect class="x" width="4" height="4" href="&#35;tile" fill="url(&#x23;g)"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/entity.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('#c1-tile { fill: url(#c1-g); } .x { stroke: url(#c1-g); }');
    expect(result.svg).toContain('href="#c1-tile"');
    expect(result.svg).toContain('fill="url(#c1-g)"');
    expect(result.svg).not.toContain('&#x23;');
  });

  it('rewrites whitespace-padded href and quoted style URL fragment references in child SVGs', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/spaced.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { fill: url(" #g"); } .y { fill: url( " #g" ); }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient><rect id="tile" width="4" height="4"/></defs><use href=" #tile"/><rect class="x" width="4" height="4" href="\t#tile" fill="url(&quot; #g&quot;)"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/spaced.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('.x { fill: url("#c1-g"); } .y { fill: url("#c1-g"); }');
    expect(result.svg).toContain('href="#c1-tile"');
    expect(result.svg).toContain('fill="url(&quot; #c1-g&quot;)"');
    expect(result.svg).not.toContain(' #tile');
    expect(result.svg).not.toContain(' #g');
  });

  it('derives a zero-origin viewBox from numeric child SVG dimensions and rejects invalid dimensions', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/dims.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="rgb(1 2 3)"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/dims.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('viewBox="0 0 4 4"');
    const badChild = '<svg xmlns="http://www.w3.org/2000/svg" width="4em" height="4"><rect width="4" height="4" fill="rgb(1 2 3)"/></svg>';
    const rejected = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/dims.svg' ? badChild : null),
    });
    expect(rejected).toEqual({ svg: null, reason: 'raster or active child svg: assets/dims.svg' });
  });

  it('rejects invalid XML character data in child SVG text nodes', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/text.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>a & b</text></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>a]]>b</text></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/text.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/text.svg' });
    }
    const safeChild = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>a &amp; b</text></svg>';
    const safe = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/text.svg' ? safeChild : null),
    });
    expect(safe.reason).toBeNull();
    expect(safe.svg).toContain('<text>a &amp; b</text>');
  });

  it('rejects invalid child SVG comments, nested declarations, characters, and tag tails', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/markup.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!-- a -- b --><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!-- a ---><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>ok</text><?xml version="1.0"?></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>a\u0001b</text></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect id="a\u0001b" width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/ foo></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "a & b"; }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "a]]>b"; }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "<"; }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "&lt;rect/>"; }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "&#60;rect/>"; }</style><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { fill: red; }</style x><rect width="4" height="4"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { fill: red; }</style/onload=alert(1)><rect width="4" height="4"/></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/markup.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/markup.svg' });
    }
    const safeChild = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><?xml version="1.0"?><text>a &amp; b</text><!-- ok --><rect width="4" height="4"/></svg>';
    const safe = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/markup.svg' ? safeChild : null),
    });
    expect(safe.reason).toBeNull();
    expect(safe.svg).toContain('<text>a &amp; b</text><!-- ok -->');
    expect(safe.svg).not.toContain('<?xml');
  });

  it('decodes child SVG style entities once and preserves literal entity text', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/entities.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { content: "&amp;quot;"; } .y { content: "&amp;lt;"; } #tile { fill: #fff; }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><rect id="tile" width="4" height="4"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/entities.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('.x { content: "&amp;quot;"; }');
    expect(result.svg).toContain('.y { content: "&amp;lt;"; }');
    expect(result.svg).toContain('#c1-tile { fill: #fff; }');
    expect(result.svg).not.toContain('content: """;');
  });

  it('rejects child SVGs without viewBox and missing or zero dimensions', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/dims.svg"); background-size: cover; }';
    const badChildren = [
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" fill="rgb(1 2 3)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="4"><rect width="4" height="4" fill="rgb(1 2 3)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="0px"><rect width="4" height="4" fill="rgb(1 2 3)"/></svg>',
    ];
    for (const child of badChildren) {
      const result = await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/dims.svg' ? child : null),
      });
      expect(result).toEqual({ svg: null, reason: 'raster or active child svg: assets/dims.svg' });
    }
  });

  it('rewrites nested selectors, at-rule selector preludes, and uppercase URL attributes in child SVGs', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/styled.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>@supports selector(#tile) { #tile { fill: #fff; } } @scope (#tile) { #tile { stroke: url(#g); } } #tile { &amp; #tile { opacity: 0.5; } #tile { fill: #000; } }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><rect id="tile" width="4" height="4" fill="URL(#g)"/></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/styled.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('@supports selector(#c1-tile) { #c1-tile { fill: #fff; } }');
    expect(result.svg).toContain('@scope (#c1-tile) { #c1-tile { stroke: url(#c1-g); } }');
    expect(result.svg).toContain('#c1-tile { &amp; #c1-tile { opacity: 0.5; } #c1-tile { fill: #000; } }');
    expect(result.svg).toContain('fill="URL(#c1-g)"');
  });

  it('namespaces child SVG styles and preserves literal text', async () => {
    const html = '<div class="node-1-2"></div>';
    const css = '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/styled.svg"); background-size: cover; }';
    const child = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>#tile { fill: #fff; stroke: url(#g); } /* #tile */ .x { content: "#tile"; }</style><defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><rect id="tile" class="x" width="4" height="4" fill="url(#g)"/><text>id="tile" url(#g) customFrame="x"</text><!-- id="tile" url(#g) --></svg>';
    const result = await synthesizeSvg({
      html, css, nodeId: '1_2', loadAsset: (path: string) => (path === 'assets/styled.svg' ? child : null),
    });
    expect(result.reason).toBeNull();
    expect(result.svg).toContain('id="c1-tile"');
    expect(result.svg).toContain('id="c1-g"');
    expect(result.svg).toContain('#c1-tile { fill: #fff; stroke: url(#c1-g); } /* #tile */ .x { content: "#tile"; }');
    expect(result.svg).toContain('<text>id="tile" url(#g) customFrame="x"</text>');
    expect(result.svg).toContain('<!-- id="tile" url(#g) -->');
  });

  it('traces PNG data when the wrong-default export files are missing', async () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const png = await sharp({
        create: { width: 3, height: 2, channels: 4, background: { r: 9, g: 8, b: 7, alpha: 1 } },
      }).png().toBuffer();
      const prepared = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '7_9', pngData: png,
      });
      expect(prepared.svg).toContain('width="3" height="2"');
      expect(prepared.traced).toBe(true);
      expect(prepared.traceReason).toBe('missing wrong-default export');
      expect(prepared.svg).not.toMatch(/data:image|<image\b/i);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects repeated checkerboard embedded rasters beyond count and output caps', async () => {
    const width = 240;
    const height = 240;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        const toned = (x + y) % 2 === 0 ? 0 : 255;
        raw[offset] = toned;
        raw[offset + 1] = toned;
        raw[offset + 2] = toned;
        raw[offset + 3] = 255;
      }
    }
    const checker = await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
    const href = `data:image/png;base64,${checker.toString('base64')}`;
    const svgWith = (count: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${Array.from({ length: count }, (_, i) => `<image id="tile${i}" width="${width}" height="${height}" href="${href}"/>`).join('')}</svg>`;
    await expect(vectorizeEmbeddedRasterImages(svgWith(40))).resolves.toBeNull();
    await expect(vectorizeEmbeddedRasterImages(svgWith(8))).resolves.toBeNull();
  }, 30_000);

  it('vectorizes malformed embedded rasters without throwing', async () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><image id="tile" width="2" height="2" href="data:image/png;base64,bm90YXBuZw=="/></svg>';
    await expect(vectorizeEmbeddedRasterImages(badSvg)).resolves.toBeNull();
    const result = await synthesizeSvg({
      html: '<div class="node-1-2"></div>',
      css: '.node-1-2 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/bad.svg"); background-size: cover; }',
      nodeId: '1_2',
      loadAsset: (path: string) => (path === 'assets/bad.svg' ? badSvg : null),
    });
    expect(result).toEqual({ svg: null, reason: 'unsupported raster child svg: assets/bad.svg' });
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-7-9"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-7-9 { position: absolute; left: 0px; top: 0px; width: 12px; height: 8px; mask: url(#m); }');
      const prepared = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '7_9', pngData: Buffer.from('not a png'),
      });
      expect(prepared.svg).toBeNull();
      expect(prepared.reason).toMatch(/trace failed:/);
      writeFileSync(join(wrong, 'index.html'), '<div class="node-7-9"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-7-9 { position: absolute; left: 0px; top: 0px; width: 12px; height: 8px; background-image: url("assets/bad.svg"); background-size: cover; }');
      mkdirSync(join(wrong, 'assets'), { recursive: true });
      writeFileSync(join(wrong, 'assets/bad.svg'), badSvg);
      const fallbackPng = await sharp({
        create: { width: 3, height: 2, channels: 4, background: { r: 9, g: 8, b: 7, alpha: 1 } },
      }).png().toBuffer();
      const fallback = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '7_9', pngData: fallbackPng,
      });
      expect(fallback.svg).toContain('width="3" height="2"');
      expect(fallback.traced).toBe(true);
      expect(fallback.traceReason).toBe('unsupported raster child svg: assets/bad.svg');
      expect(fallback.svg).not.toMatch(/data:image|<image\b/i);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('falls back to PNG tracing when dsl.json is malformed', async () => {
    const work = mkdtempSync(join(tmpdir(), 'design-svg-1230-'));
    try {
      const wrong = join(work, 'wrong-default-html-export');
      mkdirSync(wrong, { recursive: true });
      writeFileSync(join(wrong, 'index.html'), '<div class="node-7-9"></div>');
      writeFileSync(join(wrong, 'styles.css'), '.node-7-9 { position: absolute; left: 0px; top: 0px; width: 12px; height: 8px; background-color: rgba(1, 2, 3, 1); }');
      writeFileSync(join(work, 'dsl.json'), '{not valid json');
      const png = await sharp({
        create: { width: 3, height: 2, channels: 4, background: { r: 9, g: 8, b: 7, alpha: 1 } },
      }).png().toBuffer();
      const prepared = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '7_9', pngData: png,
      });
      expect(prepared.svg).toContain('width="3" height="2"');
      expect(prepared.traced).toBe(true);
      expect(prepared.traceReason).toMatch(/^synthesis failed: /);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('paints embedded-raster children sequentially and deterministically', async () => {
    const makePng = (width: number, height: number, r: number, g: number, b: number) => sharp({
      create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
    }).png().toBuffer();
    const tileA = await makePng(2, 2, 200, 10, 10);
    const tileB = await makePng(3, 2, 10, 200, 10);
    const child = (tile: Buffer) => `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4"><defs><image id="tile" width="4" height="4" href="data:image/png;base64,${tile.toString('base64')}"/></defs><rect width="4" height="4" fill="url(#tile)"/></svg>`;
    const assets = new Map([
      ['assets/a.svg', child(tileA)],
      ['assets/b.svg', child(tileB)],
    ]);
    const html = `<div class="node-1-2">
      <div class="node-1-3"></div>
      <div class="node-1-4"></div>
    </div>`;
    const css = `.node-1-2 { position: absolute; left: 0px; top: 0px; width: 20px; height: 20px; background-color: rgba(1, 2, 3, 1); }
      .node-1-3 { position: absolute; left: 0px; top: 0px; width: 8px; height: 8px; background-image: url("assets/a.svg"); background-size: cover; }
      .node-1-4 { position: absolute; left: 8px; top: 0px; width: 8px; height: 8px; background-image: url("assets/b.svg"); background-size: cover; }`;
    const results = [];
    for (let i = 0; i < 8; i++) {
      results.push(await synthesizeSvg({
        html, css, nodeId: '1_2', loadAsset: (path: string) => assets.get(path) ?? null,
      }));
    }
    expect(results[0].reason).toBeNull();
    expect(results[0].svg).toContain('id="c1-tile"');
    expect(results[0].svg).toContain('id="c2-tile"');
    expect(results[0].svg).not.toMatch(/data:image|<image\b/i);
    for (const result of results) expect(result.svg).toBe(results[0].svg);
  });

  it('uses 23 traced asset fallbacks and has no PNG exception set', async () => {
    const svgModule = await import('../../scripts/design-svg-1230.mjs');
    expect('PNG_EXCEPTION_HASHES' in svgModule).toBe(false);
    const expected = [
      '08c831ad891e', '0fe2e314f700', '1260ff6caff5', '1dbeef060a64',
      '2240e319c3cb', '2532e9b4ba43', '2a2fb8564b98', '39fc5f1152c4',
      '4c357e636078', '4e51822180bd', '59187b8b14b9', '6cc1e0e6e626',
      '72bd4f16df4b', '7650dff80be7', '81a924c98395', 'abd3ea8ef6d7',
      'bba61aa97b44', 'ca119e2a963d', 'db54f1cbb4ed', 'dd71c35ea5ae',
      'ede87d87831c', 'f9a4784fd323', 'fc5c0e66c4b9',
    ];
    expect([...TRACE_FALLBACK_PNG_HASHES].sort()).toEqual(expected);
  });

  it('traces a fallback-hash PNG directly without archive synthesis', async () => {
    const png = await sharp({
      create: { width: 5, height: 3, channels: 4, background: { r: 12, g: 200, b: 90, alpha: 1 } },
    }).png().toBuffer();
    const hash = createHash('sha1').update(png).digest('hex').slice(0, 12);
    TRACE_FALLBACK_PNG_HASHES.add(hash);
    const work = mkdtempSync(join(tmpdir(), 'design-svg-fallback-'));
    try {
      const prepared = await prepareArchiveNodeSvg({
        screenSrc: work, nodeId: '9_9', pngData: png,
      });
      expect(prepared).toMatchObject({ traced: true, reason: null, pngHash: hash });
      expect(prepared.svg).toContain('width="5" height="3" viewBox="0 0 5 3"');
      expect(prepared.svg).toContain('<path');
      expect(prepared.svg).toContain('d="M0 0h5v3h-5v-3Z"');
      expect(prepared.svg).not.toMatch(/data:image|<image\b|<script\b/i);
    } finally {
      TRACE_FALLBACK_PNG_HASHES.delete(hash);
      rmSync(work, { recursive: true, force: true });
    }
  });
});
