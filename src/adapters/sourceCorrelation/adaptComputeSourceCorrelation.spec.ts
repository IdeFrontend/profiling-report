import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import { adaptSourceCorrelation } from './adaptSourceCorrelation';
import { ensurePcSamplingSql } from './readPcSamplingDb';
import { parseObjdump } from './parseObjdump';
import { configurePcSamplingSqlForNodeTests } from '../../../tests/helpers/sqlJsNode';
import { loadReportSource } from '../loadReportSource';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const gather = join(root, 'data/gather_2d');
const require = createRequire(import.meta.url);

async function pcSamplingDb(
  rows: Array<{ pc: string; stall: number; instr: number; occ: number | null }>,
): Promise<Uint8Array> {
  const SQL = await initSqlJs({
    wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
  });
  const db = new SQL.Database();
  db.run(
    `CREATE TABLE pc_sampling (
      pc_offset TEXT PRIMARY KEY,
      IBuf_Empty INTEGER, Nop_Cycles INTEGER, Scoreboard_Not_Ready INTEGER,
      Register_bank_conflict INTEGER, Resource_conflict INTEGER,
      Warp_Level_Sync INTEGER, Divergence_Stack_Spill INTEGER, Others INTEGER,
      Instructions_Executed INTEGER, Warp_Occupancy REAL
    )`,
  );
  for (const row of rows) {
    db.run('INSERT INTO pc_sampling VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
      row.pc, row.stall, 0, 0, 0, 0, 0, 0, 0, row.instr, row.occ,
    ]);
  }
  const bytes = db.export();
  db.close();
  return bytes;
}

function loadGatherPayloads(): Record<string, Uint8Array> {
  return {
    'objdump.txt': new Uint8Array(readFileSync(join(gather, 'objdump.txt'))),
    'symbolizer.json': new Uint8Array(readFileSync(join(gather, 'symbolizer.json'))),
    'summary.db': new Uint8Array(readFileSync(join(gather, 'summary.db'))),
    'gather_2d.asc': new Uint8Array(readFileSync(join(gather, 'gather_2d.asc'))),
  };
}

describe('adaptComputeSourceCorrelation', () => {
  beforeAll(async () => {
    configurePcSamplingSqlForNodeTests();
    await ensurePcSamplingSql();
  });

  it('PR-SRC-005: compute pack builds mock:false SourceCorrelationModel', () => {
    const model = adaptSourceCorrelation(loadGatherPayloads());
    expect(model).not.toBeNull();
    expect(model!.mock).toBe(false);
    expect(model!.files[0]!.path).toMatch(/gather_2d\.asc/);
    expect(model!.files[0]!.language).toBe('ascend-c');
    expect(model!.files[0]!.text).toContain('gather_2d_custom');
    expect(model!.assembly.lines.length).toBeGreaterThan(40);
    expect(model!.assembly.metricsColumns.map((c) => [c.id, c.kind])).toEqual([
      ['address', 'text'],
      ['assembly', 'text'],
      ['instructionsExecuted', 'countBar'],
      ['samplingStall', 'countBar'],
      ['warpOccupancy', 'bar'],
    ]);
    // Source snippets from the objdump become mismatch references (PR-SRC-023).
    expect(model!.files[0]!.referenceLines?.get(23)).toBe('__global__ void gather_2d_custom(');
    const hot = model!.assembly.lines.find((l) => l.values.address?.toString().endsWith('00000268'));
    expect(hot?.values.samplingStall).toBe(15504);
    expect(hot?.values.instructionsExecuted).toBe(0);
    expect(hot?.values.warpOccupancy).toBe(0);
    expect(hot?.stallBreakdown?.length).toBeGreaterThan(0);
    // Source Sampling Stall tooltip needs rolled-up stallBreakdown (not only the total).
    const srcHot = model!.files[0]!.lines.find((l) => (l.values.samplingStall as number) > 0);
    expect(srcHot?.stallBreakdown?.length).toBeGreaterThan(0);
  });

  it('PR-SRC-006: symbolizer Line>0 fills maps; Line 0 stays unmapped', () => {
    const model = adaptSourceCorrelation(loadGatherPayloads())!;
    // Updated gather_2d sample: 12 sites with Line in {27,36–39}; 4 remain Line:0.
    const gatherMaps = model.files.find((f) => f.id === 'gather_2d.asc')?.sourceToAsm;
    expect(gatherMaps?.size).toBeGreaterThan(0);
    expect(gatherMaps?.get(39)?.length).toBeGreaterThan(0);
    const hotAsm = model.assembly.lines.findIndex((l) =>
      l.values.address?.toString().endsWith('00000268'),
    );
    expect(hotAsm).toBeGreaterThanOrEqual(0);
    expect(model.asmToSource.get(hotAsm + 1)).toEqual({ fileId: 'gather_2d.asc', line: 39 });
  });

  it('PR-SRC-009: each symbolizer basename is its own source file', () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        ['     100:\t11111111\tADD r0, r1', '     104:\t22222222\tADD r2, r3', '     108:\t33333333\tNOP'].join(
          '\n',
        ),
      ),
      'symbolizer.json': enc(
        JSON.stringify([
          { Address: '0x100', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 2 }] },
          { Address: '0x104', Symbol: [{ FileName: '/src/b.cpp', FunctionName: 'fb', Line: 3 }] },
          { Address: '0x108', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 0 }] },
        ]),
      ),
      'a.cpp': enc('line1\nline2\n'),
      'b.cpp': enc('b1\nb2\nb3\n'),
    });
    expect(model).not.toBeNull();
    expect(model!.files.map((f) => f.id)).toEqual(['a.cpp', 'b.cpp']);
    expect(model!.files[0]!.text).toContain('line2');
    expect(model!.files[0]!.sourceToAsm?.get(2)).toEqual([1]);
    expect(model!.files[1]!.sourceToAsm?.get(3)).toEqual([2]);
    expect(model!.files[0]!.sourceToAsm?.get(0)).toBeUndefined();
    expect(model!.asmToSource.get(1)).toEqual({ fileId: 'a.cpp', line: 2 });
    expect(model!.asmToSource.get(3)).toBeUndefined();
  });

  it('rolls stall and instructions up by sum and averages warp occupancy, including 0', async () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const summary = await pcSamplingDb([
      { pc: '0x100', stall: 10, instr: 4, occ: 0 },
      { pc: '0x104', stall: 30, instr: 6, occ: 1 },
      { pc: '0x108', stall: 99, instr: 50, occ: 0.5 },
    ]);
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        ['     100:\t11111111\tADD r0, r1', '     104:\t22222222\tADD r2, r3', '     108:\t33333333\tNOP'].join(
          '\n',
        ),
      ),
      'symbolizer.json': enc(
        JSON.stringify([
          { Address: '0x100', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 2 }] },
          { Address: '0x104', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 2 }] },
          { Address: '0x108', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 0 }] },
        ]),
      ),
      'a.cpp': enc('line1\nline2\n'),
      'summary.db': summary,
    });
    const line2 = model!.files[0]!.lines[1]!;
    expect(line2.values.samplingStall).toBe(40);
    expect(line2.values.instructionsExecuted).toBe(10);
    expect(line2.values.warpOccupancy).toBe(0.5);
    expect(line2.stallBreakdown?.find((row) => row.metric === 'IBuf Empty')?.value).toBe(40);
    // Line <= 0 stays unmapped: its counters stay on the asm row and off the source file.
    expect(model!.files[0]!.lines[0]!.values.samplingStall).toBe(0);
    expect(model!.files[0]!.lines[0]!.values.instructionsExecuted).toBe(0);
    expect(model!.asmToSource.get(3)).toBeUndefined();
    expect(model!.assembly.lines[2]!.values.samplingStall).toBe(99);
    expect(model!.assembly.lines[2]!.values.warpOccupancy).toBe(0.5);
    expect(model!.assembly.lines[0]!.values.warpOccupancy).toBe(0);
  });

  it('a NULL warp occupancy stays out of the source-line mean', async () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const summary = await pcSamplingDb([
      { pc: '0x100', stall: 5, instr: 1, occ: null },
      { pc: '0x104', stall: 5, instr: 1, occ: 0.4 },
    ]);
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(['     100:\t11111111\tADD r0, r1', '     104:\t22222222\tADD r2, r3'].join('\n')),
      'symbolizer.json': enc(
        JSON.stringify([
          { Address: '0x100', Symbol: [{ FileName: 'a.cpp', FunctionName: 'fa', Line: 1 }] },
          { Address: '0x104', Symbol: [{ FileName: 'a.cpp', FunctionName: 'fa', Line: 1 }] },
        ]),
      ),
      'a.cpp': enc('line1\n'),
      'summary.db': summary,
    });
    expect(model!.files[0]!.lines[0]!.values.warpOccupancy).toBe(0.4);
    expect(model!.assembly.lines[0]!.values.warpOccupancy).toBe(0);
    expect(model!.assembly.lines[1]!.values.warpOccupancy).toBe(0.4);
  });

  it('PR-SRC-007: parseObjdump counts gather_2d instructions', () => {
    const text = readFileSync(join(gather, 'objdump.txt'), 'utf8');
    expect(parseObjdump(text).length).toBe(124);
  });

  it('PR-SRC-011: parseObjdump attaches file:line annotations to following rows', () => {
    const insns = parseObjdump(readFileSync(join(gather, 'objdump.txt'), 'utf8'));
    const linesByPath = new Map<string, Set<number>>();
    for (const insn of insns) {
      if (!insn.source) continue;
      const lines = linesByPath.get(insn.source.path) ?? new Set<number>();
      lines.add(insn.source.line);
      linesByPath.set(insn.source.path, lines);
    }
    const paths = [...linesByPath.keys()].sort();
    expect(paths.length).toBe(2);
    const ascPath = paths.find((p) => p.endsWith('gather_2d.asc'))!;
    const headerPath = paths.find((p) => p.endsWith('__clang_cce_simt_builtin_vars.h'))!;
    expect(ascPath).toBe(
      '/home/chenning/asc-devkit/examples/03_simt_api/00_introduction/01_gather/basic_gather/gather_2d/gather_2d.asc',
    );
    expect(headerPath).toBe(
      '/home/chenning/AscendEnv/0930_test/cann-9.3.0/tools/bisheng_compiler/lib/clang/15.0.5/include/__clang_cce_simt_builtin_vars.h',
    );
    expect([...linesByPath.get(ascPath)!].sort((a, b) => a - b)).toEqual([
      23, 25, 27, 30, 35, 36, 37, 38, 39, 41,
    ]);
    expect([...linesByPath.get(headerPath)!].sort((a, b) => a - b)).toEqual([59, 73, 83]);
    // Every row in the fixture follows an annotation, so none stays unmapped.
    expect(insns.filter((insn) => insn.source).length).toBe(124);
  });

  it('PR-SRC-012: objdump annotations replace a missing symbolizer.json', () => {
    const model = adaptSourceCorrelation({
      'objdump.txt': new Uint8Array(readFileSync(join(gather, 'objdump.txt'))),
      'summary.db': new Uint8Array(readFileSync(join(gather, 'summary.db'))),
    })!;
    expect(model).not.toBeNull();
    expect(model.mock).toBe(false);
    expect(model.files.map((f) => f.id).sort()).toEqual([
      '__clang_cce_simt_builtin_vars.h',
      'gather_2d.asc',
    ]);
    expect(model.files.every((f) => f.sparse === true)).toBe(true);
    expect(model.files.some((f) => f.text.startsWith('// missing source embed:'))).toBe(false);
    const asc = model.files.find((f) => f.id === 'gather_2d.asc')!;
    expect(asc.sparse).toBe(true);
    expect(asc.lineCount).toBe(41);
    const ascLines = asc.text.split(/\r?\n/);
    expect(ascLines[22]).toBe('__global__ void gather_2d_custom(');
    expect(ascLines[24]).toBe('{');
    expect(asc.sourceToAsm!.get(23)?.length).toBeGreaterThan(0);
    expect(asc.sourceToAsm!.get(25)?.length).toBeGreaterThan(0);
    expect(model.asmToSource.size).toBeGreaterThan(0);
    // summary.db stalls still roll up through the annotation mapping.
    expect(asc.lines.some((l) => (l.values.samplingStall as number) > 0)).toBe(true);
  });

  it('objdump annotations produce partial sparse source text', () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        [
          '/src/partial.asc:3',
          'void partial_kernel() {',
          '     100:\t11111111\tMOV r0, r1',
          '/src/partial.asc:7',
          '  int x = 1;',
          '     104:\t22222222\tNOP',
        ].join('\n'),
      ),
      'symbolizer.json': enc('[]'),
    })!;
    expect(model).not.toBeNull();
    expect(model.files).toHaveLength(1);
    const file = model.files[0]!;
    expect(file.sparse).toBe(true);
    expect(file.lineCount).toBe(7);
    expect(file.text.startsWith('// missing source embed:')).toBe(false);
    const textLines = file.text.split(/\r?\n/);
    expect(textLines).toHaveLength(8);
    expect(textLines[0]).toBe('');
    expect(textLines[2]).toBe('void partial_kernel() {');
    expect(textLines[6]).toBe('  int x = 1;');
    expect(file.lines.map((l) => l.line)).toEqual([3, 7]);
    expect(file.sourceToAsm?.get(3)).toEqual([1]);
    expect(file.sourceToAsm?.get(7)).toEqual([2]);
  });

  it('missing source without objdump snippets keeps dense placeholder text', () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        ['     100:\t11111111\tMOV r0, r1', '     104:\t22222222\tNOP'].join('\n'),
      ),
      'symbolizer.json': enc(
        JSON.stringify([
          { Address: '0x100', Symbol: [{ FileName: '/src/missing.asc', FunctionName: 'k', Line: 3 }] },
          { Address: '0x104', Symbol: [{ FileName: '/src/missing.asc', FunctionName: 'k', Line: 3 }] },
        ]),
      ),
    })!;
    expect(model.files).toHaveLength(1);
    const file = model.files[0]!;
    expect(file.sparse).toBeUndefined();
    expect(file.lineCount).toBeUndefined();
    expect(file.referenceLines).toBeUndefined();
    expect(file.text.startsWith('// missing source embed:')).toBe(true);
    expect(file.text.split(/\r?\n/).length - 1).toBe(3);
    expect(file.lines.map((l) => l.line)).toEqual([1, 2, 3]);
  });

  it('keeps distinct objdump paths with the same basename as separate source files', () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const pathA = '/opt/arch_a/cube_datamove_intf_impl.h';
    const pathB = '/opt/arch_b/cube_datamove_intf_impl.h';
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        [
          `${pathA}:10`,
          '     100:\t11111111\tADD r0, r1',
          `${pathB}:20`,
          '     104:\t22222222\tADD r2, r3',
        ].join('\n'),
      ),
      'symbolizer.json': enc('[]'),
    })!;
    expect(model).not.toBeNull();
    expect(model.files).toHaveLength(2);
    expect(model.files.map((f) => f.path)).toEqual([pathA, pathB]);
    const [fileA, fileB] = model.files;
    expect(fileA!.id).not.toBe(fileB!.id);
    expect(fileA!.sourceToAsm?.get(10)).toEqual([1]);
    expect(fileB!.sourceToAsm?.get(20)).toEqual([2]);
    expect(model.asmToSource.get(1)).toEqual({ fileId: fileA!.id, line: 10 });
    expect(model.asmToSource.get(2)).toEqual({ fileId: fileB!.id, line: 20 });
  });

  it('PR-SRC-008: gather_2d.npu-rep load yields real sourceCorrelation (with .asc embed)', async () => {
    const bytes = new Uint8Array(readFileSync(join(root, 'data/gather_2d.npu-rep')));
    const adapted = loadReportSource(bytes);
    expect(adapted.capabilities).toContain('sourceTab');
    expect(adapted.reportModel.sourceCorrelation?.mock).toBe(false);
    expect(adapted.reportModel.sourceCorrelation?.files[0]?.text).toContain('gather_2d_custom');
    const maps = adapted.reportModel.sourceCorrelation?.files[0]?.sourceToAsm;
    expect(maps?.size).toBeGreaterThan(0);
  });

  it('PR-SRC-010: missing .asc embed renders sparse source and keeps mapped-line stall metrics', () => {
    const payloads = loadGatherPayloads();
    delete payloads['gather_2d.asc'];
    const model = adaptSourceCorrelation(payloads)!;
    expect(model.files[0]!.sparse).toBe(true);
    expect(model.files[0]!.text.startsWith('// missing source embed:')).toBe(false);
    expect(model.files[0]!.text.split(/\r?\n/)[22]).toBe('__global__ void gather_2d_custom(');
    expect(model.files[0]!.lineCount).toBe(41);
    expect(model.files[0]!.path).toMatch(/gather_2d\.asc/);
    // Padded sparse text line count matches lineCount so Navigate By / Sudu stay aligned.
    expect(model.files[0]!.text.split(/\r?\n/).length - 1).toBe(model.files[0]!.lineCount);
    // Stall rollups survive so resolveSourceFile can fill text without losing them.
    const srcHot = model.files[0]!.lines.find((l) => (l.values.samplingStall as number) > 0);
    expect(srcHot?.stallBreakdown?.length).toBeGreaterThan(0);
  });

  it('PR-SRC-022: SourceCounter columns attach on Source | SASS and roll up', async () => {
    const enc = (text: string) => new TextEncoder().encode(text);
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(
      `CREATE TABLE pc_sampling (
        pc_offset TEXT PRIMARY KEY,
        IBuf_Empty INTEGER, Nop_Cycles INTEGER, Scoreboard_Not_Ready INTEGER,
        Register_bank_conflict INTEGER, Resource_conflict INTEGER,
        Warp_Level_Sync INTEGER, Divergence_Stack_Spill INTEGER, Others INTEGER,
        Instructions_Executed INTEGER, Warp_Occupancy REAL
      )`,
    );
    db.run('INSERT INTO pc_sampling VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
      '0x100', 10, 0, 0, 0, 0, 0, 0, 0, 4, 0.2,
    ]);
    db.run('INSERT INTO pc_sampling VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
      '0x104', 30, 0, 0, 0, 0, 0, 0, 0, 6, 0.8,
    ]);
    db.run(`CREATE TABLE SourceCounter(
      address INTEGER,
      avg_cache_lines_num REAL,
      avg_cache_line_utilization REAL,
      ub_bank_conflict INTEGER,
      instructions_executed INTEGER,
      active_threads INTEGER
    )`);
    db.run('INSERT INTO SourceCounter VALUES (256, 2, 40, 1, 4, 8)');
    db.run('INSERT INTO SourceCounter VALUES (260, 4, 80, 3, 6, 12)');
    const summary = db.export();
    db.close();
    const model = adaptSourceCorrelation({
      'objdump.txt': enc(
        ['     100:\t11111111\tADD r0, r1', '     104:\t22222222\tADD r2, r3'].join('\n'),
      ),
      'symbolizer.json': enc(
        JSON.stringify([
          { Address: '0x100', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 2 }] },
          { Address: '0x104', Symbol: [{ FileName: '/src/a.cpp', FunctionName: 'fa', Line: 2 }] },
        ]),
      ),
      'a.cpp': enc('line1\nline2\n'),
      'summary.db': summary,
    })!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).toEqual([
      'address',
      'assembly',
      'instructionsExecuted',
      'samplingStall',
      'warpOccupancy',
      'cacheLineCount',
      'cacheLineUtilization',
      'ubBankConflict',
      'activeThreads',
    ]);
    expect(model.files[0]!.metricsColumns.map((c) => c.id)).toEqual([
      'instructionsExecuted',
      'samplingStall',
      'warpOccupancy',
      'cacheLineCount',
      'cacheLineUtilization',
      'ubBankConflict',
      'activeThreads',
    ]);
    expect(model.navigateBy).toEqual([
      'instructionsExecuted',
      'samplingStall',
      'warpOccupancy',
      'cacheLineCount',
      'cacheLineUtilization',
      'ubBankConflict',
      'activeThreads',
    ]);
    const asm0 = model.assembly.lines[0]!;
    expect(asm0.values.samplingStall).toBe(10);
    expect(asm0.values.cacheLineCount).toBe(2);
    expect(asm0.values.cacheLineUtilization).toBeCloseTo(0.4);
    expect(asm0.values.ubBankConflict).toBe(1);
    expect(asm0.values.activeThreads).toBe(8);
    const line2 = model.files[0]!.lines[1]!;
    expect(line2.values.samplingStall).toBe(40);
    expect(line2.values.cacheLineCount).toBe(3);
    expect(line2.values.cacheLineUtilization).toBeCloseTo(0.6);
    expect(line2.values.ubBankConflict).toBe(4);
    expect(line2.values.activeThreads).toBe(10);
    expect(model.files[0]!.lines[0]!.values.cacheLineCount).toBeUndefined();
  });

  it('corrupt summary.db keeps compute model with zero stalls', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const payloads = loadGatherPayloads();
    payloads['summary.db'] = new Uint8Array([1, 2, 3, 4]);
    const model = adaptSourceCorrelation(payloads);
    expect(model).not.toBeNull();
    expect(model!.mock).toBe(false);
    expect(model!.assembly.lines.every((l) => l.values.samplingStall === 0)).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('uninitialized sql.js keeps compute model with zero stalls', async () => {
    const { configurePcSamplingSql } = await import('./readPcSamplingDb');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Reset module sql state so isPcSamplingSqlReady() is false.
    configurePcSamplingSql({});
    const model = adaptSourceCorrelation(loadGatherPayloads());
    expect(model).not.toBeNull();
    expect(model!.mock).toBe(false);
    expect(model!.assembly.lines.every((l) => l.values.samplingStall === 0)).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    // Restore for any later tests in this file (none after, but keep suite isolation).
    configurePcSamplingSqlForNodeTests();
    await ensurePcSamplingSql();
  });
});
