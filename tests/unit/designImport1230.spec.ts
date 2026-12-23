import { describe, expect, it } from 'vitest';
import {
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

  it('prefers an SVG only when dimensions match within 1 px', () => {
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
    expect(mismatch?.kind).toBe('png');
    expect(mismatch?.pngKept).toBe(true);

    const noSvg = chooseAsset({ requestedExt: '.png', png: { data: png(20, 20) }, svg: null });
    expect(noSvg?.kind).toBe('png');

    const disguised = chooseAsset({ requestedExt: '.png', png: { data: svg(8.5, 8.85) }, svg: null });
    expect(disguised?.kind).toBe('svg');
  });

  it('minifies newline whitespace between tags and keeps inline text spaces', () => {
    const input = '<div>\n  <span> </span>\n  <i>x</i>\n</div>';
    expect(minifyHtmlBetweenTags(input)).toBe('<div><span> </span><i>x</i></div>');
  });

  it('finds and cleans remote URLs from JSON style values by basename', () => {
    const input = {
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
