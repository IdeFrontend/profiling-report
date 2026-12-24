import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

const RENDER = join(process.cwd(), 'scripts', 'design-render.mjs');
const DIFF = join(process.cwd(), 'scripts', 'design-diff.mjs');
const SANITIZE = join(process.cwd(), 'scripts', 'design-sanitize.mjs');
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeScreen(root: string, name: string, dsl: unknown, png?: Buffer): void {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'arkUIDSL.json'), JSON.stringify(dsl));
  if (png) writeFileSync(join(dir, 'screenshot.png'), png);
}

describe('design-render trust boundary', () => {
  it('escapes attribute values, blocks scripts, and never loads assets outside the batch', () => {
    const root = tempRoot('design-render-');
    writeScreen(root, 'Hostile', {
      ui: {
        styles: { width: 120, height: 80 },
        componentName: 'Page',
        meta: { octoName: 'page', bbox: [0, 0, 120, 80] },
        children: [
          {
            componentName: 'Image',
            src: '../../../outside.png',
            styles: {},
            meta: { octoName: 'img', bbox: [0, 0, 50, 50] },
            children: [],
          },
          {
            componentName: 'Text',
            content: '<script>alert(1)</script>',
            styles: { fontSize: 12, fontColor: '#FFFFFFFF', boxShadow: '0 0 0 1px red" onmouseover="alert(1)' },
            meta: { octoName: 'text', bbox: [0, 50, 100, 70] },
            children: [],
          },
        ],
      },
    });

    execFileSync(process.execPath, [RENDER, 'Hostile', root], { encoding: 'utf-8' });
    const html = readFileSync(join(root, 'Hostile', '_rebuilt.html'), 'utf-8');

    expect(html).toContain('Content-Security-Policy');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script');
    expect(html).not.toContain('../../../outside.png');
    expect(html).not.toContain('" onmouseover="');
    expect(html).toContain('&quot; onmouseover=&quot;');
  });
});

describe('design-diff root handling', () => {
  it('renders and diffs a screen when the design root is relative', async () => {
    const root = tempRoot('design-diff-');
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 22, g: 24, b: 26, alpha: 1 } },
    }).png().toBuffer();
    writeScreen(root, 'Tiny', {
      ui: {
        styles: { width: 20, height: 20 },
        componentName: 'Page',
        meta: { octoName: 'page', bbox: [0, 0, 20, 20] },
        children: [],
      },
    }, png);

    const rows = JSON.parse(
      execFileSync(process.execPath, [DIFF, 'Tiny', relative(process.cwd(), root), '--json'], { encoding: 'utf-8' }),
    ) as Array<{ screen: string; diff?: number; error?: boolean; note?: string }>;

    expect(rows).toHaveLength(1);
    expect(rows[0].screen).toBe('Tiny');
    expect(rows[0].error).toBeUndefined();
    expect(typeof rows[0].diff).toBe('number');
  }, 120000);
});

// minimal stored-entry zip writer (no compression) for the malicious-archive fixture
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf-8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + entry.data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('design-sanitize archive trust boundary', () => {
  it('refuses an archive whose entry escapes the batch', () => {
    const batch = `unsafe-zip-${process.pid}`;
    const target = join(process.cwd(), 'docs', 'ui', 'source', batch);
    rmSync(target, { recursive: true, force: true });
    const zipPath = join(tempRoot('design-zip-'), `${batch}.zip`);
    writeFileSync(zipPath, buildZip([{ name: `${batch}/../evil.txt`, data: Buffer.from('x') }]));

    const res = spawnSync(process.execPath, [SANITIZE, zipPath], { encoding: 'utf-8' });

    expect(res.status).toBe(2);
    expect(res.stderr).toContain('unsafe archive entry');
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(process.cwd(), 'docs', 'ui', 'source', 'evil.txt'))).toBe(false);
  }, 120000);
});

describe('design-sanitize check-only', () => {
  function batch(): string {
    const root = tempRoot('design-sanitize-');
    const dir = join(root, 'Screen');
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'),
      '<html><head><script src="../_shared/tailwind-play.js"></script></head><body><img src="assets/missing.png"></body></html>');
    return root;
  }

  it('never writes into the batch and survives a screen without arkUIDSL.json', () => {
    const root = batch();
    const res = spawnSync(process.execPath, [SANITIZE, root], { encoding: 'utf-8' });

    expect(res.stderr).not.toContain('ENOENT');
    expect(res.stdout).toContain('screens: 1');
    expect(existsSync(join(root, '_shared'))).toBe(false);
  }, 120000);

  it('keeps the folder as the input when --tailwind-src comes first', () => {
    const root = batch();
    const tw = join(tempRoot('design-tw-'), 'tailwind-play.js');
    writeFileSync(tw, '// tailwind runtime\n');

    const res = spawnSync(process.execPath, [SANITIZE, '--tailwind-src', tw, root], { encoding: 'utf-8' });

    expect(res.stderr).not.toContain('ENOTDIR');
    expect(res.stdout).toContain('screens: 1');
  }, 120000);

  it('--fix survives incomplete screens', () => {
    const root = tempRoot('design-sanitize-fix-');
    // A: assets but no index.html — the dedupe rewrite must not read it
    mkdirSync(join(root, 'A', 'assets'), { recursive: true });
    writeFileSync(join(root, 'A', 'assets', 't.png'), Buffer.from('t'));
    // B: index.html + a shared asset, but no arkUIDSL.json — adoption must not read the
    // DSL, and the un-adoptable ref must still be reported
    mkdirSync(join(root, 'B'));
    writeFileSync(join(root, 'B', 'index.html'), '<img src="assets/s.png"><img src="assets/b.png">');
    mkdirSync(join(root, '_shared', 'assets'), { recursive: true });
    writeFileSync(join(root, '_shared', 'assets', 's.png'), Buffer.from('s'));

    // --fix regenerates the batch's DESIGN_INDEX section; restore it so the repo is untouched
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    try {
      const res = spawnSync(process.execPath, [SANITIZE, root, '--fix', '--skip-verify'], { encoding: 'utf-8' });
      expect(res.stderr).not.toContain('ENOENT');
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('problem: A: no index.html');
      expect(res.stdout).toContain('problem: B: no arkUIDSL.json');
      expect(res.stdout).toContain('B: 2 missing asset refs');
      expect(res.stdout).not.toContain('adoptable from _shared/assets');
    } finally {
      writeFileSync(idx, before);
    }
  }, 120000);
});

describe('design-sanitize remote fonts', () => {
  const remoteHtml = `<html><head><script src="../_shared/tailwind-play.js"></script><style>
@font-face { font-family: "HarmonyOS Sans SC"; src: url("http://fonts.example.test/OnlyRemote.woff2") format("woff2"); }
@font-face { font-family: "HMSymbol"; src: url("http://fonts.example.test/HMSymbolVF.ttf") format("truetype"); }
</style></head><body>plain</body></html>`;

  function remoteBatch(): string {
    const root = tempRoot('design-font-');
    const dir = join(root, 'Screen');
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'), remoteHtml);
    writeFileSync(join(dir, 'arkUIDSL.json'), JSON.stringify({ page: { name: 'Screen' }, ui: { styles: { width: 10, height: 10 } } }));
    mkdirSync(join(root, '_shared', 'd2c'), { recursive: true });
    writeFileSync(join(root, '_shared', 'd2c', 'note.txt'), 'polish');
    writeFileSync(join(dir, 'D2C.md'), 'see ../_shared/d2c\n');
    return root;
  }

  function joinedHttp(root: string): boolean {
    const walk = (dir: string): boolean => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name.includes('http:')) return true;
        if (e.isDirectory() && walk(join(dir, e.name))) return true;
      }
      return false;
    };
    return walk(root);
  }

  it('check-only reports a remote font and does not join it as a path', () => {
    const root = remoteBatch();
    const res = spawnSync(process.execPath, [SANITIZE, root], { encoding: 'utf-8' });

    expect(res.status).toBe(1);
    expect(res.stdout).toContain('remote font has no local donor: http://fonts.example.test/OnlyRemote.woff2');
    expect(res.stdout).toContain('HMSymbolVF.ttf is unused by any design text');
    expect(res.stdout).toContain('_shared/d2c present');
    expect(res.stdout).toContain('D2C.md present on 1 screen(s)');
    expect(readFileSync(join(root, 'Screen', 'index.html'), 'utf-8')).toBe(remoteHtml);
    expect(joinedHttp(root)).toBe(false);
  }, 120000);

  it('--fix copies a same-named donor font and strips an unused remote HMSymbol face', () => {
    const root = remoteBatch();
    const donor = join(process.cwd(), 'docs', 'ui', 'source', `zz-font-donor-${process.pid}`);
    mkdirSync(join(donor, '_shared', 'fonts'), { recursive: true });
    writeFileSync(join(donor, '_shared', 'fonts', 'OnlyRemote.woff2'), Buffer.from('font-bytes'));
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    try {
      const res = spawnSync(process.execPath, [SANITIZE, root, '--fix', '--skip-verify'], { encoding: 'utf-8' });
      const html = readFileSync(join(root, 'Screen', 'index.html'), 'utf-8');
      expect(res.status, res.stdout + res.stderr).toBe(0);
      expect(html).toContain('url("../_shared/fonts/OnlyRemote.woff2")');
      expect(html).not.toContain('http://');
      expect(html).not.toContain('HMSymbol');
      expect(readFileSync(join(root, '_shared', 'fonts', 'OnlyRemote.woff2')).equals(Buffer.from('font-bytes'))).toBe(true);
      expect(existsSync(join(root, '_shared', 'd2c'))).toBe(false);
      expect(existsSync(join(root, 'Screen', 'D2C.md'))).toBe(false);
      expect(joinedHttp(root)).toBe(false);
    } finally {
      writeFileSync(idx, before);
      rmSync(donor, { recursive: true, force: true });
    }
  }, 120000);
});

describe('design-sanitize batch revision', () => {
  function dsl(text: string, octoId: string): unknown {
    return {
      ui: {
        styles: { width: 20, height: 20 },
        componentName: 'Page',
        meta: { octoName: 'page', bbox: [0, 0, 20, 20], octoId },
        children: [
          {
            componentName: 'Image', src: 'assets/a.png', styles: {},
            meta: { octoName: 'img', bbox: [0, 0, 10, 10], octoId: `${octoId}-img` }, children: [],
          },
          {
            componentName: 'Text', content: text, styles: {},
            meta: { octoName: 'text', bbox: [0, 10, 20, 20], octoId: `${octoId}-text` }, children: [],
          },
        ],
      },
    };
  }

  it('preserves existing required files when a patch omits arkUIDSL.json', async () => {
    const batch = `design-partial-${process.pid}`;
    const target = join(process.cwd(), 'docs', 'ui', 'source', batch);
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    rmSync(target, { recursive: true, force: true });
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 22, g: 24, b: 26, alpha: 1 } },
    }).png().toBuffer();
    const originalDsl = JSON.stringify(dsl('original', 'old'));
    try {
      const screen = join(target, 'Screen');
      mkdirSync(screen, { recursive: true });
      writeFileSync(join(screen, 'arkUIDSL.json'), originalDsl);
      writeFileSync(join(screen, 'screenshot.png'), png);
      writeFileSync(join(screen, 'index.html'), '<html><body>existing</body></html>');

      const zipPath = join(tempRoot('design-partial-zip-'), `${batch}-all.zip`);
      writeFileSync(zipPath, buildZip([
        { name: 'Screen/screenshot.png', data: png },
        { name: 'Screen/index.html', data: Buffer.from('<html><body>partial</body></html>') },
        { name: '_shared/tailwind-play.js', data: Buffer.from('// tailwind runtime\n') },
      ]));

      const res = spawnSync(process.execPath, [SANITIZE, zipPath, '--skip-verify'], { encoding: 'utf-8' });

      expect(res.status, res.stderr).toBe(2);
      expect(res.stderr).toContain('refusing to update');
      expect(readFileSync(join(screen, 'arkUIDSL.json'), 'utf-8')).toBe(originalDsl);
    } finally {
      writeFileSync(idx, before);
      rmSync(target, { recursive: true, force: true });
    }
  }, 120000);

  it('imports only changed screens and leaves identical ones untouched', async () => {
    const batch = `design-update-${process.pid}`;
    const target = join(process.cwd(), 'docs', 'ui', 'source', batch);
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    rmSync(target, { recursive: true, force: true });
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 22, g: 24, b: 26, alpha: 1 } },
    }).png().toBuffer();
    const html = '<html><head><script src="../_shared/tailwind-play.js"></script></head><body><img src="assets/a.png"></body></html>';
    try {
      // the existing sanitized batch: two screens, shared tailwind, identical asset bytes
      for (const [name, text] of [['Same', 'hello'], ['Changed', 'original']] as const) {
        const dir = join(target, name);
        mkdirSync(join(dir, 'assets'), { recursive: true });
        writeFileSync(join(dir, 'arkUIDSL.json'), JSON.stringify(dsl(text, `old-${name}`)));
        writeFileSync(join(dir, 'screenshot.png'), png);
        writeFileSync(join(dir, 'index.html'), html);
        writeFileSync(join(dir, 'assets', 'a.png'), Buffer.from('a'));
        writeFileSync(join(dir, 'marker.txt'), 'kept');
      }
      mkdirSync(join(target, '_shared'), { recursive: true });
      writeFileSync(join(target, '_shared', 'tailwind-play.js'), '// tailwind runtime\n');

      // the revision: Same is identical apart from session-scoped octoIds; Changed has new text
      const zipPath = join(tempRoot('design-update-zip-'), `${batch}-all.zip`);
      writeFileSync(zipPath, buildZip([
        { name: 'Same/arkUIDSL.json', data: Buffer.from(JSON.stringify(dsl('hello', 'new-Same'))) },
        { name: 'Same/screenshot.png', data: png },
        { name: 'Same/index.html', data: Buffer.from(html) },
        { name: 'Same/assets/a.png', data: Buffer.from('a') },
        { name: 'Changed/arkUIDSL.json', data: Buffer.from(JSON.stringify(dsl('revised', 'new-Changed'))) },
        { name: 'Changed/screenshot.png', data: png },
        { name: 'Changed/index.html', data: Buffer.from(html) },
        { name: 'Changed/assets/a.png', data: Buffer.from('a') },
      ]));

      const res = spawnSync(process.execPath, [SANITIZE, zipPath, '--skip-verify'], { encoding: 'utf-8' });

      expect(res.status).toBe(0);
      expect(res.stdout).toContain('1 imported (0 new, 1 changed)');
      expect(res.stdout).toContain('1 unchanged skipped');
      expect(res.stdout).toContain('changed: Changed (dsl)');
      expect(existsSync(join(target, 'Same', 'marker.txt'))).toBe(true);
      expect(existsSync(join(target, 'Changed', 'marker.txt'))).toBe(false);
      expect(readFileSync(join(target, 'Changed', 'arkUIDSL.json'), 'utf-8')).toContain('revised');
      expect(readdirSync(join(process.cwd(), 'docs', 'ui', 'source')).some((d) => d.startsWith('_ingest-'))).toBe(false);
    } finally {
      writeFileSync(idx, before);
      rmSync(target, { recursive: true, force: true });
    }
  }, 120000);

  it('treats a moved asset subfolder as a screen change', async () => {
    const batch = `design-subpath-${process.pid}`;
    const target = join(process.cwd(), 'docs', 'ui', 'source', batch);
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    rmSync(target, { recursive: true, force: true });
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 22, g: 24, b: 26, alpha: 1 } },
    }).png().toBuffer();
    const html = '<html><head><script src="../_shared/tailwind-play.js"></script></head><body></body></html>';
    const screenDsl = (src: string) => ({
      ui: {
        styles: { width: 20, height: 20 },
        componentName: 'Page',
        meta: { octoName: 'page', bbox: [0, 0, 20, 20] },
        children: [
          { componentName: 'Image', src, styles: {}, meta: { octoName: 'img', bbox: [0, 0, 20, 20] }, children: [] },
        ],
      },
    });
    try {
      const dir = join(target, 'Sub');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'arkUIDSL.json'), JSON.stringify(screenDsl('assets/a/x.png')));
      writeFileSync(join(dir, 'screenshot.png'), png);
      writeFileSync(join(dir, 'index.html'), html);
      writeFileSync(join(dir, 'marker.txt'), 'kept');
      mkdirSync(join(target, '_shared'), { recursive: true });
      writeFileSync(join(target, '_shared', 'tailwind-play.js'), '// tailwind runtime\n');

      // same pixels and bytes, only the asset subfolder moved: must count as a change
      const zipPath = join(tempRoot('design-subpath-zip-'), `${batch}-all.zip`);
      writeFileSync(zipPath, buildZip([
        { name: 'Sub/arkUIDSL.json', data: Buffer.from(JSON.stringify(screenDsl('assets/b/x.png'))) },
        { name: 'Sub/screenshot.png', data: png },
        { name: 'Sub/index.html', data: Buffer.from(html) },
      ]));

      const res = spawnSync(process.execPath, [SANITIZE, zipPath, '--skip-verify'], { encoding: 'utf-8' });

      expect(res.status).toBe(0);
      expect(res.stdout).toContain('1 imported (0 new, 1 changed)');
      expect(res.stdout).toContain('changed: Sub (dsl)');
      expect(existsSync(join(target, 'Sub', 'marker.txt'))).toBe(false);
      expect(readFileSync(join(target, 'Sub', 'arkUIDSL.json'), 'utf-8')).toContain('b/x.png');
    } finally {
      writeFileSync(idx, before);
      rmSync(target, { recursive: true, force: true });
    }
  }, 120000);
});

describe('design-sanitize single-screen archive', () => {
  it('keeps a lone screen folder instead of unwrapping it', async () => {
    const batch = `design-single-${process.pid}`;
    const target = join(process.cwd(), 'docs', 'ui', 'source', batch);
    const idx = join(process.cwd(), 'docs', 'ui', 'DESIGN_INDEX.md');
    const before = readFileSync(idx, 'utf-8');
    rmSync(target, { recursive: true, force: true });
    const png = await sharp({
      create: { width: 20, height: 20, channels: 4, background: { r: 22, g: 24, b: 26, alpha: 1 } },
    }).png().toBuffer();
    const dsl = {
      ui: {
        styles: { width: 20, height: 20 },
        componentName: 'Page',
        meta: { octoName: 'page', bbox: [0, 0, 20, 20] },
        children: [],
      },
    };
    const html = '<html><head><script src="../_shared/tailwind-play.js"></script></head><body></body></html>';
    try {
      const zipPath = join(tempRoot('design-single-zip-'), `${batch}.zip`);
      writeFileSync(zipPath, buildZip([
        { name: 'Page/arkUIDSL.json', data: Buffer.from(JSON.stringify(dsl)) },
        { name: 'Page/screenshot.png', data: png },
        { name: 'Page/index.html', data: Buffer.from(html) },
      ]));

      const res = spawnSync(process.execPath, [SANITIZE, zipPath, '--skip-verify'], { encoding: 'utf-8' });

      expect(res.status).toBe(0);
      expect(res.stdout).toContain('screens: 1');
      expect(res.stdout).not.toContain('unwrapped archive folder');
      expect(existsSync(join(target, 'Page', 'arkUIDSL.json'))).toBe(true);
      expect(existsSync(join(target, 'arkUIDSL.json'))).toBe(false);
    } finally {
      writeFileSync(idx, before);
      rmSync(target, { recursive: true, force: true });
    }
  }, 120000);
});

describe('design-sanitize batch name trust boundary', () => {
  // The archive carries no screen folders: if validation regressed, the merge would abort
  // before any delete, so the test can never damage the working tree.
  function oneFileZip(name: string): string {
    const zipPath = join(tempRoot('design-batch-name-'), name);
    writeFileSync(zipPath, buildZip([{ name: 'note.txt', data: Buffer.from('x') }]));
    return zipPath;
  }

  it('refuses a zip whose stripped name escapes docs/ui/source', () => {
    const res = spawnSync(process.execPath, [SANITIZE, oneFileZip('...zip'), '--skip-verify'], { encoding: 'utf-8' });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('refusing batch name');
  }, 120000);

  it('refuses --batch that is not a single folder name', () => {
    const res = spawnSync(process.execPath, [SANITIZE, oneFileZip('revision.zip'), '--batch', '..', '--skip-verify'], { encoding: 'utf-8' });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('refusing batch name');
  }, 120000);
});
