import { execFileSync } from 'node:child_process';
import {
  mkdtempSync, readFileSync, readdirSync, rmSync, statSync, mkdirSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyHtmlFixes,
  assertSafeRoots,
  chooseAsset,
  cleanJsonExternalUrls,
  detectAssetExtension,
  findJsonExternalUrls,
  minifyHtmlBetweenTags,
  neutralizeSvgExternalUrls,
  normalizeEntryPath,
  sharedAssetName,
  unescapeHtml,
} from '../../scripts/design-import-1230.mjs';

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const svg = (w: number, h: number) => Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"></svg>`);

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
    // A .png file whose content is SVG XML is treated as SVG.
    expect(detectAssetExtension(Buffer.from('<svg viewBox="0 0 8.5 8.8"></svg>'))).toBe('svg');
    expect(detectAssetExtension(Buffer.from('not an image'))).toBeNull();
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
    const changes: Array<{ url: string; action: string; target?: string }> = [];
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
      resolveRemote: (name: string) => (name === 'keep.png' ? '../_shared/assets/aaaaaaaaaaaa.png' : null),
    });
    expect(out).toContain('<script src="../_shared/tailwind-play.js"></script>');
    expect(out).toContain('url("../_shared/fonts/ok.woff2")');
    expect(out).not.toContain('missing.woff2');
    expect([...missingFonts]).toEqual(['missing.woff2']);
    expect(sharedFonts.has('ok.woff2')).toBe(true);
    expect(out).not.toContain('m-[24px]');
    expect(out).toContain('../_shared/assets/aaaaaaaaaaaa.png');
    expect(out).not.toContain('drop.png');
    expect(out).not.toMatch(/https?:\/\//i);
    expect(changes).toEqual([
      { url: 'https://cdn.example/pix/keep.png', action: 'rewritten', target: '../_shared/assets/aaaaaaaaaaaa.png' },
      { url: 'https://cdn.example/pix/drop.png', action: 'dropped' },
    ]);
  });

  it('rejects unsafe output and temp roots and overlapping roots', () => {
    const root = '/repo/project';
    const home = '/home/user';
    expect(() => assertSafeRoots({ outRoot: '/', tempRoot: '/tmp/w', root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: home, tempRoot: '/tmp/w', root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: root, tempRoot: '/tmp/w', root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/repo', tempRoot: '/tmp/w', root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: home, root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp/out', root, home })).toThrow(/overlap/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp', root, home })).toThrow(/overlap/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp/out/work', root, home })).toThrow(/overlap/);
    expect(assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp/work', root, home }))
      .toEqual({ outRoot: '/tmp/out', tempRoot: '/tmp/work' });
  });

  it('produces a deterministic, idempotent output tree with zero external URLs', () => {
    const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
    const work = mkdtempSync(join(tmpdir(), 'design-import-1230-test-'));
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
            { styles: { backgroundImage: 'url("https://cdn.example/pix/remote.png")' } },
            { styles: { backgroundImage: 'url("https://cdn.example/pix/missing.png")', color: '#fff' } },
          ],
        },
      }));
      writeFileSync(join(src, 'Screen1', 'screenshot.png'), png(1, 1));
      writeFileSync(join(assetsDir, 'a.png'), png(300, 300));
      writeFileSync(join(assetsDir, 'a.svg'), svg(10, 10));
      writeFileSync(join(assetsDir, 'img.png'), svg(8, 8));
      writeFileSync(join(assetsDir, 'remote.png'), png(20, 20));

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
      const temp = join(work, 'temp');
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
        .toEqual([expect.stringMatching(/_shared\/assets\/[0-9a-f]{12}\.png$/)]);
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
      expect(firstLog).toContain('dropped remote images=1');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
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
    const result = cleanJsonExternalUrls(input, (name) => {
      if (name === 'abc.png') return '../_shared/assets/111111111111.png';
      if (name === 'ok.svg') return '../_shared/assets/222222222222.svg';
      return null;
    });
    expect(result.value.ui.children[0].styles.backgroundImage).toBe('url("../_shared/assets/111111111111.png")');
    expect('backgroundImage' in result.value.ui.children[1].styles).toBe(false);
    expect(result.value.ui.children[1].styles.color).toBe('#fff');
    expect(result.value.ui.children[2].styles.backgroundImage).toBe('url("../_shared/assets/222222222222.svg")');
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
});
