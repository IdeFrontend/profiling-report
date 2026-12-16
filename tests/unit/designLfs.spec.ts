import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LFS_POINTER_PREFIX,
  isLfsPointerBytes,
  lfsGlobsFromAttributes,
  nonLfsDesignPaths,
  parseCatFileBatch,
  parseLsFilesStage,
  pathMatchesLfsGlob,
} from '../../scripts/check-design-lfs.mjs';

const REQUIRED_SOURCE_EXTS = [
  '.jpeg',
  '.jpg',
  '.png',
  '.webp',
  '.gif',
  '.svg',
  '.json',
  '.html',
  '.woff2',
  '.woff',
  '.ttf',
  '.otf',
];

describe('design source Git LFS patterns', () => {
  it('tracks raster, vector, DSL, html, and font files under docs/ui/source', () => {
    const attrs = readFileSync(join(process.cwd(), '.gitattributes'), 'utf8');
    const globs = lfsGlobsFromAttributes(attrs);
    const exts = new Set(
      globs.map((g) => {
        const m = /\.[A-Za-z0-9]+$/.exec(g);
        return m ? m[0].toLowerCase() : '';
      }),
    );
    for (const ext of REQUIRED_SOURCE_EXTS) {
      expect(exts.has(ext), `.gitattributes LFS-tracks docs/ui/source/**/*${ext}`).toBe(true);
    }
  });

  it('matches nested design-export paths and ignores other trees', () => {
    const glob = 'docs/ui/source/**/*.json';
    expect(pathMatchesLfsGlob('docs/ui/source/1230/LightTheme_Baseline/arkUIDSL.json', glob)).toBe(
      true,
    );
    expect(pathMatchesLfsGlob('docs/ui/source/manifest.yaml', glob)).toBe(false);
    expect(pathMatchesLfsGlob('src/ui/Foo.json', glob)).toBe(false);
  });

  it('treats Git LFS pointer bytes as pointers and raw export bytes as blobs', () => {
    const pointer = Buffer.from(
      `${LFS_POINTER_PREFIX}\noid sha256:${'ab'.repeat(32)}\nsize 12\n`,
    );
    expect(isLfsPointerBytes(pointer)).toBe(true);
    expect(isLfsPointerBytes(Buffer.from('{"page":{}}'))).toBe(false);
  });

  it('flags design files whose git objects are not LFS pointers', () => {
    const listing = parseLsFilesStage(
      Buffer.from(
        '100644 abc 0\tdocs/ui/source/1230/Foo/arkUIDSL.json\0' +
          '100644 def 0\tdocs/ui/source/1230/Foo/screenshot.png\0',
      ),
    );
    const pointer = Buffer.from(`${LFS_POINTER_PREFIX}\noid sha256:${'cd'.repeat(32)}\nsize 4\n`);
    const errors = nonLfsDesignPaths(
      listing,
      ['docs/ui/source/**/*.json', 'docs/ui/source/**/*.png'],
      new Map([
        ['abc', Buffer.from('{"ui":{}}')],
        ['def', pointer],
      ]),
    );
    expect(errors).toEqual([
      'docs/ui/source/1230/Foo/arkUIDSL.json is stored as a Git blob, not a Git LFS pointer',
    ]);
  });

  it('parses git cat-file --batch payload framing', () => {
    const body = Buffer.from('hello');
    const framed = Buffer.concat([
      Buffer.from(`abc blob ${body.length}\n`),
      body,
      Buffer.from('\n'),
    ]);
    expect(parseCatFileBatch(framed)).toEqual([{ sha: 'abc', content: body }]);
  });
});
