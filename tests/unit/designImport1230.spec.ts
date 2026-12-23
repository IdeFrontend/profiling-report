import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, mkdirSync, writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyHtmlFixes,
  assertSafeRoots,
  chooseAsset,
  cleanJsonExternalUrls,
  detectAssetExtension,
  findExternalUrls,
  findJsonExternalUrls,
  minifyHtmlBetweenTags,
  neutralizeSvgExternalUrls,
  normalizeEntryPath,
  sharedAssetName,
  unescapeHtml,
} from '../../scripts/design-import-1230.mjs';
import {
  extractHtmlRefs,
  findExternalUrls as verifyFindExternalUrls,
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
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp/out/work', root, home })).toThrow(/overlap/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: '/usr', tempRoot: '/tmp/w', root, home })).toThrow(/unsafe output root/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/usr', root, home })).toThrow(/unsafe temp root/);
    expect(() => assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/home', root, home })).toThrow(/unsafe temp root/);
    expect(assertSafeRoots({ outRoot: '/tmp/out', tempRoot: '/tmp/work', root, home }))
      .toEqual({ outRoot: '/tmp/out', tempRoot: '/tmp/work' });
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
    expect(verifyFindExternalUrls('url(//cdn.example/a.png)')).toEqual(['//cdn.example/a.png']);
  });

  it('rewrites or drops protocol-relative and entity-encoded HTML URLs without corrupting data URIs', () => {
    const dataUri = 'data:image/svg+xml,%3Csvg%3Ehttp://example%3C/svg%3E';
    const input = `<!DOCTYPE html><html><body>
<img src="//cdn.example/pix/remote.png">
<img src="&#104;ttps://cdn.example/pix/entity.png">
<style>.x{background-image:url(${dataUri})}</style>
</body></html>`;
    const out = applyHtmlFixes(input, {
      fonts: new Map(),
      missingFonts: new Set(),
      sharedFonts: new Map(),
      resolveRemote: (name: string) => (name === 'remote.png' ? '../_shared/assets/111111111111.png' : null),
    });
    expect(out).toContain('../_shared/assets/111111111111.png');
    expect(out).not.toContain('cdn.example');
    expect(out).toContain(dataUri);
    expect(findExternalUrls(out)).toEqual([]);
  });

  it('drops mixed resolvable/unresolvable JSON properties without leaving unreferenced assets', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-import-mixed-'));
    try {
      const okPng = png(99, 99);
      const zipPath = join(work, 'fixture.zip');
      const html = `<!DOCTYPE html><html><head></head><body>
<img src="//cdn.example/pix/remote.png"><img src="&#104;ttps://cdn.example/pix/entity.png">
<style>.x{background:url(data:image/svg+xml,%3Csvg%3Ehttp://example%3C/svg%3E)}</style>
</body></html>`;
      const json = JSON.stringify({
        ui: {
          children: [
            { styles: { backgroundImage: 'url("https://cdn.example/pix/ok.png") url("https://cdn.example/pix/missing.png")' } },
            { styles: { backgroundImage: 'url(//cdn.example/pix/remote.png)' } },
          ],
        },
      });
      writeZip(zipPath, [
        { name: 'Screen1/octo-mcp-html-export/index.html', data: html },
        { name: 'Screen1/octo-mcp-html-export/arkUIDSL.json', data: json },
        { name: 'Screen1/screenshot.png', data: verifyPng(10, 10) },
        { name: 'Screen1/assets/ok.png', data: okPng },
        { name: 'Screen1/assets/remote.png', data: png(20, 20) },
        { name: 'Screen1/assets/entity.png', data: png(30, 30) },
        { name: '.hidden/junk.txt', data: 'ignored' },
        { name: '_shared/tailwind-play.js', data: '/* tailwind */' },
      ]);
      const out = join(work, 'out');
      const temp = join(work, 'temp');
      const log = execFileSync(process.execPath, [resolve(process.cwd(), 'scripts/design-import-1230.mjs'),
        zipPath, out, temp], { encoding: 'utf8' });
      expect(log).toContain('Remote URL dropped: Screen1:ui.children[0].styles.backgroundImage https://cdn.example/pix/missing.png');
      expect(log).not.toContain('ok.png');
      const files = readdirSync(join(out, '_shared/assets')).sort();
      expect(files).toHaveLength(2);
      expect(files.some((name) => name.endsWith('.svg'))).toBe(false);
      expect(existsSync(join(out, '_shared/assets', sharedAssetName(okPng, 'png')))).toBe(false);
      expect(existsSync(join(out, '.hidden'))).toBe(false);
      const outHtml = readFileSync(join(out, 'Screen1/index.html'), 'utf8');
      const outJson = readFileSync(join(out, 'Screen1/arkUIDSL.json'), 'utf8');
      expect(outHtml).toContain('data:image/svg+xml,%3Csvg%3Ehttp://example%3C/svg%3E');
      expect(findExternalUrls(outHtml)).toEqual([]);
      expect(findExternalUrls(outJson)).toEqual([]);
      expect(outJson).not.toContain('ok.png');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('rejects traversal entries and quota bombs from archive extraction', () => {
    const work = mkdtempSync(join(tmpdir(), 'design-import-badzip-'));
    try {
      const script = resolve(process.cwd(), 'scripts/design-import-1230.mjs');
      const traversalZip = join(work, 'traversal.zip');
      writeZip(traversalZip, [{ name: '../escape.txt', data: 'x' }]);
      const out = join(work, 'out');
      const temp = join(work, 'temp');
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
});

describe('design-verify-1230', () => {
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
          other: 'url(\\u002f\\u002fcdn.example/json2.png)',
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
      expect(errors).not.toContain('data:image');
      expect(r.external).toBe(6);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
});
