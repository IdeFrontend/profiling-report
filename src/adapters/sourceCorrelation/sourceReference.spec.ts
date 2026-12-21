import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { SourceCorrelationModel, SourceFileModel } from '../../domain/types';
import { parseObjdumpSourceLines } from './parseObjdump';
import {
  MISSING_SOURCE_EMBED_PREFIX,
  resolveMissingSourceFiles,
} from './resolveSourceFile';
import { detectSourceMismatch } from './sourceReference';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

const OBJDUMP = [
  './kernel.o:\tfile format elf64-hiipu',
  '',
  'Disassembly of section .text:',
  '',
  '0000000000000000 <_Z16gather_2d_customIfjEvPT_PT0_S1_jj$local>:',
  '_Z16gather_2d_customIfjEvPT_PT0_S1_jj():',
  '/home/build/gather_2d.asc:25',
  '{',
  '       0:\t02004880\tMOV\tX0, PARA_BASE',
  '       4:\t07c10000\tMOVK \tX0, #0, #3',
  '():',
  '/home/build/gather_2d.asc:27',
  '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;',
  '      10:\t077b000f\tMOVK \tX29, #15, #1',
  'C:\\build\\src\\helper.cpp:12',
  '  helper();',
  '      14:\t029e3880\tMOV \tX15, SYS_VA_BASE',
].join('\n');

function placeholderFile(overrides: Partial<SourceFileModel> = {}): SourceFileModel {
  return {
    id: 'gather_2d.asc',
    path: '/home/build/gather_2d.asc',
    language: 'ascend-c',
    text: `${MISSING_SOURCE_EMBED_PREFIX}/home/build/gather_2d.asc\n`,
    metricsColumns: [],
    lines: [{ line: 4, values: { samplingStall: 12 } }],
    referenceLines: new Map([
      [2, '{'],
      [4, '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;'],
    ]),
    ...overrides,
  };
}

function modelWith(files: SourceFileModel[]): SourceCorrelationModel {
  return {
    files,
    assembly: { id: 'sass', path: 'k.sass', text: '', metricsColumns: [], lines: [] },
    asmToSource: new Map(),
    navigateBy: ['samplingStall'],
    mock: false,
  };
}

describe('parseObjdumpSourceLines', () => {
  it('PR-SRC-023: records annotated source text and skips listing rows', () => {
    const refs = parseObjdumpSourceLines(OBJDUMP);
    expect([...refs.get('/home/build/gather_2d.asc')!.entries()]).toEqual([
      [25, '{'],
      [27, '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;'],
    ]);
    expect(refs.get('C:\\build\\src\\helper.cpp')!.get(12)).toBe('  helper();');
    // Instruction rows / labels are never source lines.
    expect(refs.has('kernel.o')).toBe(false);
  });

  it('PR-SRC-023: skips annotations with no printed source text', () => {
    const text = ['/p/k.asc:9', '      10:\tAAAA\tMOV R0, R1', '/p/k.asc:11', '():'].join('\n');
    expect(parseObjdumpSourceLines(text).size).toBe(0);
  });

  it('PR-SRC-023: gather_2d annotations match the real source fixture', () => {
    const refs = parseObjdumpSourceLines(
      readFileSync(join(root, 'data/gather_2d/objdump.txt'), 'utf8'),
    );
    const source = readFileSync(join(root, 'data/gather_2d/gather_2d.asc'), 'utf8').split(
      /\r?\n/,
    );
    const gather = refs.get(
      '/home/chenning/asc-devkit/examples/03_simt_api/00_introduction/01_gather/basic_gather/gather_2d/gather_2d.asc',
    )!;
    expect(gather.size).toBeGreaterThan(5);
    for (const [line, text] of gather) {
      expect(source[line - 1]).toBe(text);
    }
  });
});

describe('detectSourceMismatch', () => {
  it('returns null when every recorded line matches (trailing whitespace / CRLF ignored)', () => {
    const text = [
      '// 1',
      '{  ',
      '// 3',
      '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;   \r',
    ].join('\n');
    expect(detectSourceMismatch(placeholderFile(), text)).toBeNull();
  });

  it('PR-SRC-024: lone-CR line endings do not shift recorded lines', () => {
    const text = [
      '// 1',
      '{',
      '// 3',
      '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;',
      '// 5',
    ].join('\r');
    expect(detectSourceMismatch(placeholderFile(), text)).toBeNull();
  });

  it('PR-SRC-024: records differing and missing lines', () => {
    const mismatch = detectSourceMismatch(
      placeholderFile(),
      ['// 1', '{', '// 3', '    int32_t other = 0;', '// 5'].join('\n'),
    );
    expect(mismatch).toMatchObject({
      fileId: 'gather_2d.asc',
      path: '/home/build/gather_2d.asc',
      comparedLines: 2,
      mismatchedLines: 1,
      samples: [
        {
          line: 4,
          expected: '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;',
          actual: '    int32_t other = 0;',
        },
      ],
    });
    expect(mismatch!.signature).toMatch(/^[0-9a-f]{16}$/);
    const short = detectSourceMismatch(placeholderFile(), '{');
    expect(short?.mismatchedLines).toBe(2);
    expect(short?.samples[1]!.actual).toBeNull();
  });

  it('PR-SRC-024: signature covers content changes and lines past the sample cap', () => {
    const a = detectSourceMismatch(
      placeholderFile(),
      ['// 1', '{', '// 3', '    int32_t other = 0;', '// 5'].join('\n'),
    );
    const b = detectSourceMismatch(
      placeholderFile(),
      ['// 1', '{', '// 3', '    int32_t another = 0;', '// 5'].join('\n'),
    );
    expect(a!.signature).not.toBe(b!.signature);

    const referenceLines = new Map(
      Array.from({ length: 7 }, (_, i) => [i + 1, `expected ${i + 1}`]),
    );
    const file = placeholderFile({ referenceLines });
    const local = Array.from({ length: 7 }, (_, i) => `actual ${i + 1}`);
    const changedBeyondCap = [...local];
    changedBeyondCap[6] = 'changed past the sample cap';
    const c = detectSourceMismatch(file, local.join('\n'))!;
    const d = detectSourceMismatch(file, changedBeyondCap.join('\n'))!;
    expect(c.samples).toHaveLength(5);
    expect(c.mismatchedLines).toBe(7);
    expect(c.signature).not.toBe(d.signature);
  });

  it('ignores files without pack references', () => {
    expect(detectSourceMismatch(placeholderFile({ referenceLines: undefined }), 'x')).toBeNull();
  });
});

describe('resolveMissingSourceFiles mismatch collection', () => {
  it('PR-SRC-025: a diverging fill attaches sourceMismatches to the model', async () => {
    const resolved = await resolveMissingSourceFiles(
      modelWith([placeholderFile()]),
      async () => ['// 1', '{', '// 3', '    int32_t changed = 0;', '// 5'].join('\n'),
    );
    expect(resolved.files[0]!.text).toContain('changed');
    expect(resolved.sourceMismatches).toEqual([
      expect.objectContaining({
        fileId: 'gather_2d.asc',
        path: '/home/build/gather_2d.asc',
        comparedLines: 2,
        mismatchedLines: 1,
        samples: [
          {
            line: 4,
            expected: '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;',
            actual: '    int32_t changed = 0;',
          },
        ],
        signature: expect.stringMatching(/^[0-9a-f]{16}$/),
      }),
    ]);
  });

  it('PR-SRC-025: a CR-only fill keeps every line row', async () => {
    const resolved = await resolveMissingSourceFiles(
      modelWith([
        placeholderFile({
          referenceLines: new Map([
            [2, 'line2'],
            [4, 'line4'],
          ]),
        }),
      ]),
      async () => ['line1', 'line2', 'line3', 'line4'].join('\r'),
    );
    expect(resolved.files[0]!.lines.map((row) => row.line)).toEqual([1, 2, 3, 4]);
    expect(resolved.sourceMismatches).toBeUndefined();
  });

  it('PR-SRC-025: a matching fill keeps sourceMismatches absent', async () => {
    const resolved = await resolveMissingSourceFiles(
      modelWith([placeholderFile()]),
      async () =>
        ['// 1', '{', '// 3', '    int32_t out_row = blockIdx.x * blockDim.x + threadIdx.x;', '// 5'].join(
          '\n',
        ),
    );
    expect(resolved.sourceMismatches).toBeUndefined();
  });
});
