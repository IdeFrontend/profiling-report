import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import { ensurePcSamplingSql, readPcSamplingDb, readPcSamplingDbSync } from './readPcSamplingDb';
import { configurePcSamplingSqlForNodeTests } from '../../../tests/helpers/sqlJsNode';

const require = createRequire(import.meta.url);

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixture = join(root, 'data/gather_2d/summary.db');

describe('readPcSamplingDb', () => {
  beforeAll(async () => {
    configurePcSamplingSqlForNodeTests();
    await ensurePcSamplingSql();
  });

  it('reads pc_sampling stall counters from gather_2d summary.db', async () => {
    const rows = await readPcSamplingDb(new Uint8Array(readFileSync(fixture)));
    expect(rows.length).toBe(77);
    const hot = rows.find((r) => r.pcOffset.toLowerCase() === '0x268');
    expect(hot).toBeTruthy();
    expect(hot!.samplingStall).toBe(15504);
    expect(hot!.scoreboardNotReady).toBeGreaterThan(0);
    expect(hot!.stallBreakdown.some((b) => b.metric === 'Scoreboard Not Ready')).toBe(true);
    expect(rows.every((r) => r.pcOffset.startsWith('0x'))).toBe(true);
    expect(readPcSamplingDbSync(new Uint8Array(readFileSync(fixture))).length).toBe(77);
  });

  it('rejects non-SQLite bytes', async () => {
    await expect(readPcSamplingDb(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it('rejects pc_sampling that has no stall counters', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run('CREATE TABLE pc_sampling (pc_offset TEXT, unrelated INTEGER)');
    db.run("INSERT INTO pc_sampling VALUES ('0x100', 1)");
    const bytes = db.export();
    db.close();
    await expect(readPcSamplingDb(bytes)).rejects.toThrow(/missing columns/);
  });

  const stallTableDdl = (name: string) => `CREATE TABLE ${name} (
      "pc_offset" TEXT,
      "IBuf_Empty" INTEGER,
      "Nop_Cycles" INTEGER,
      "Scoreboard_Not_Ready" INTEGER,
      "Register_bank_conflict" INTEGER,
      "Resource_conflict" INTEGER,
      "Warp_Level_Sync" INTEGER,
      "Divergence_Stack_Spill" INTEGER,
      "Others" INTEGER
    )`;

  it('reads producer PcSampling table spelling', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(stallTableDdl('"PcSampling"'));
    db.run(
      `INSERT INTO "PcSampling" VALUES ('0x268', 0, 0, 12, 0, 0, 0, 0, 3)`,
    );
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.pcOffset).toBe('0x268');
    expect(rows[0]!.samplingStall).toBe(15);
    expect(rows[0]!.scoreboardNotReady).toBe(12);
  });

  it('reads producer schema: address INTEGER + lowercase stall columns', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE PcSampling (
      address INTEGER PRIMARY KEY,
      ibuf_empty INTEGER, nop_cycles INTEGER, scoreboard_not_ready INTEGER,
      register_bank_conflict INTEGER, resource_conflict INTEGER,
      warp_level_sync INTEGER, divergence_stack_spill INTEGER, others INTEGER
    )`);
    db.run(`INSERT INTO PcSampling VALUES (616, 0, 272, 18360, 0, 0, 0, 0, 0)`);
    db.run(`INSERT INTO PcSampling VALUES (408, 0, 8, 0, 0, 0, 0, 0, 0)`);
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    // Порядок = скан БД (address — rowid), сортировки нет
    expect(rows.map((r) => r.pcOffset)).toEqual(['0x198', '0x268']);
    const hot = rows.find((r) => r.pcOffset === '0x268')!;
    expect(hot.scoreboardNotReady).toBe(18360);
    expect(hot.nopCycles).toBe(272);
    expect(hot.samplingStall).toBe(18632);
  });

  it('PR-SRC-011: zeroes missing counters and skips invalid addresses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const SQL = await initSqlJs({
        wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
      });
      const db = new SQL.Database();
      // Two of eight counters; the rest must read as 0, not throw.
      db.run(`CREATE TABLE PcSampling (
        address INTEGER,
        ibuf_empty INTEGER,
        nop_cycles INTEGER
      )`);
      db.run('INSERT INTO PcSampling VALUES (100, 0, 7)');
      db.run('INSERT INTO PcSampling VALUES (-4, 1, 1)');
      db.run('INSERT INTO PcSampling VALUES (2.5, 1, 1)');
      db.run("INSERT INTO PcSampling VALUES ('NaN', 1, 1)");
      db.run(`INSERT INTO PcSampling VALUES (${2 ** 48 + 1}, 1, 1)`);
      const bytes = db.export();
      db.close();
      const rows = await readPcSamplingDb(bytes);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.pcOffset).toBe('0x64');
      expect(rows[0]!.nopCycles).toBe(7);
      expect(rows[0]!.ibufEmpty).toBe(0);
      expect(rows[0]!.scoreboardNotReady).toBe(0);
      expect(rows[0]!.samplingStall).toBe(7);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('prefers pc_sampling when both spellings exist', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(stallTableDdl('pc_sampling'));
    db.run(stallTableDdl('"PcSampling"'));
    // Distinct stall totals so preference is observable (snake=7, Pascal=100).
    db.run(`INSERT INTO pc_sampling VALUES ('0x100', 1, 2, 4, 0, 0, 0, 0, 0)`);
    db.run(`INSERT INTO "PcSampling" VALUES ('0x100', 0, 0, 0, 0, 0, 0, 0, 100)`);
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.samplingStall).toBe(7);
    expect(rows[0]!.others).toBe(0);
  });

  it('reads producer SourceCounter table: named columns, leftover numerics ignored', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE SourceCounter (
      pc_offset TEXT PRIMARY KEY,
      Instructions_Executed INTEGER,
      Warp_Occupancy REAL,
      PipeBusy INTEGER,
      ScalarStall INTEGER
    )`);
    db.run("INSERT INTO SourceCounter VALUES ('0x200', 42, 0.5, 7, 3)");
    db.run("INSERT INTO SourceCounter VALUES ('0x204', 0, 0, 0, 0)");
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(2);
    const first = rows[0]!;
    expect(first.pcOffset).toBe('0x200');
    expect(first.instructionsExecuted).toBe(42);
    expect(first.warpOccupancy).toBeUndefined();
    expect(first.samplingStall).toBe(0);
    expect(first.ibufEmpty).toBe(0);
    expect(first.stallBreakdown).toEqual([]);
    expect(rows[1]!.pcOffset).toBe('0x204');
    expect(rows[1]!.samplingStall).toBe(0);
    expect(rows[1]!.stallBreakdown).toEqual([]);
  });

  it('PR-SRC-022: producer SourceCounter schema fills own metrics, not stalls', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE SourceCounter(
      Address INTEGER,
      avg_cache_lines_num REAL,
      avg_cache_line_utilization REAL,
      ub_bank_conflict INTEGER,
      instructions_executed INTEGER,
      active_threads INTEGER
    )`);
    db.run('INSERT INTO SourceCounter VALUES (512, 2.5, 75, 4, 42, 8)');
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.pcOffset).toBe('0x200');
    expect(row.instructionsExecuted).toBe(42);
    expect(row.cacheLineCount).toBe(2.5);
    expect(row.cacheLineUtilization).toBeCloseTo(0.75);
    expect(row.ubBankConflict).toBe(4);
    expect(row.activeThreads).toBe(8);
    expect(row.samplingStall).toBe(0);
    expect(row.stallBreakdown).toEqual([]);
  });

  it('falls back to populated SourceCounter when PcSampling has zero rows', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE PcSampling (
      address INTEGER PRIMARY KEY,
      ibuf_empty INTEGER, nop_cycles INTEGER, scoreboard_not_ready INTEGER,
      register_bank_conflict INTEGER, resource_conflict INTEGER,
      warp_level_sync INTEGER, divergence_stack_spill INTEGER, others INTEGER
    )`);
    db.run(`CREATE TABLE SourceCounter (
      pc_offset TEXT PRIMARY KEY,
      Instructions_Executed INTEGER,
      Warp_Occupancy REAL,
      PipeBusy INTEGER,
      ScalarStall INTEGER
    )`);
    db.run("INSERT INTO SourceCounter VALUES ('0x200', 42, 0.5, 7, 3)");
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.pcOffset).toBe('0x200');
    expect(row.instructionsExecuted).toBe(42);
    expect(row.warpOccupancy).toBeUndefined();
    expect(row.samplingStall).toBe(0);
    expect(row.stallBreakdown).toEqual([]);
  });

  it('merges SourceCounter named columns onto PcSampling stalls by PC', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE PcSampling (
      address INTEGER PRIMARY KEY,
      ibuf_empty INTEGER, nop_cycles INTEGER, scoreboard_not_ready INTEGER,
      register_bank_conflict INTEGER, resource_conflict INTEGER,
      warp_level_sync INTEGER, divergence_stack_spill INTEGER, others INTEGER
    )`);
    db.run('INSERT INTO PcSampling VALUES (512, 0, 0, 12, 0, 0, 0, 0, 3)');
    db.run(`CREATE TABLE SourceCounter(
      address INTEGER,
      avg_cache_lines_num REAL,
      avg_cache_line_utilization REAL,
      ub_bank_conflict INTEGER,
      instructions_executed INTEGER,
      active_threads INTEGER
    )`);
    db.run('INSERT INTO SourceCounter VALUES (512, 2, 50, 7, 9, 4)');
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.pcOffset).toBe('0x200');
    expect(row.samplingStall).toBe(15);
    expect(row.scoreboardNotReady).toBe(12);
    expect(row.instructionsExecuted).toBe(9);
    expect(row.cacheLineCount).toBe(2);
    expect(row.cacheLineUtilization).toBeCloseTo(0.5);
    expect(row.ubBankConflict).toBe(7);
    expect(row.activeThreads).toBe(4);
  });

  it('merge ignores SourceCounter warp occupancy and NULL instructions', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run(`CREATE TABLE PcSampling (
      address INTEGER PRIMARY KEY,
      ibuf_empty INTEGER, nop_cycles INTEGER, scoreboard_not_ready INTEGER,
      register_bank_conflict INTEGER, resource_conflict INTEGER,
      warp_level_sync INTEGER, divergence_stack_spill INTEGER, others INTEGER,
      Instructions_Executed INTEGER, Warp_Occupancy REAL
    )`);
    db.run('INSERT INTO PcSampling VALUES (512, 0, 0, 12, 0, 0, 0, 0, 3, 11, 0.4)');
    db.run(`CREATE TABLE SourceCounter(
      address INTEGER,
      instructions_executed INTEGER,
      Warp_Occupancy REAL,
      PipeBusy INTEGER,
      avg_cache_lines_num REAL
    )`);
    db.run('INSERT INTO SourceCounter VALUES (512, NULL, 0.9, 7, 2)');
    const bytes = db.export();
    db.close();
    const rows = await readPcSamplingDb(bytes);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.instructionsExecuted).toBe(11);
    expect(row.warpOccupancy).toBe(0.4);
    expect(row.cacheLineCount).toBe(2);
    expect(row.samplingStall).toBe(15);
  });

  it('rejects summary.db with neither pc_sampling nor PcSampling', async () => {
    const SQL = await initSqlJs({
      wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')),
    });
    const db = new SQL.Database();
    db.run('CREATE TABLE other (x INTEGER)');
    const bytes = db.export();
    db.close();
    await expect(readPcSamplingDb(bytes)).rejects.toThrow(/no pc_sampling \/ PcSampling/);
  });

  it('clears a failed ensure so a later call can retry', async () => {
    const { configurePcSamplingSql, ensurePcSamplingSql: ensure } = await import('./readPcSamplingDb');
    configurePcSamplingSql({
      initSqlJs: async () => {
        throw new Error('wasm boom');
      },
    });
    await expect(ensure()).rejects.toThrow(/wasm boom/);
    configurePcSamplingSqlForNodeTests();
    await ensure();
    expect(
      (await readPcSamplingDb(new Uint8Array(readFileSync(fixture)))).length,
    ).toBe(77);
  });

  it('a late failed ensure does not clear a newer in-flight init', async () => {
    const { configurePcSamplingSql, ensurePcSamplingSql: ensure, isPcSamplingSqlReady } =
      await import('./readPcSamplingDb');
    let releaseFail!: () => void;
    const failGate = new Promise<void>((resolve) => {
      releaseFail = resolve;
    });
    configurePcSamplingSql({
      initSqlJs: async () => {
        await failGate;
        throw new Error('stale boom');
      },
    });
    const stale = ensure();
    configurePcSamplingSqlForNodeTests();
    const fresh = ensure();
    releaseFail();
    await expect(stale).rejects.toThrow(/stale boom/);
    await fresh;
    expect(isPcSamplingSqlReady()).toBe(true);
    expect(
      (await readPcSamplingDb(new Uint8Array(readFileSync(fixture)))).length,
    ).toBe(77);
  });

  it('lets a host locateFile own wasm loading without the public fetch', async () => {
    vi.resetModules();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const { configurePcSamplingSql, ensurePcSamplingSql: ensure } =
        await import('./readPcSamplingDb');
      let seen: { wasmBinary?: unknown; locateFile?: (file: string) => string } | undefined;
      configurePcSamplingSql({
        initSqlJs: async (config) => {
          seen = config;
          return {
            Database: class {
              exec() { return []; }
              close() {}
            },
          };
        },
        locateFile: (file) => `blob:${file}`,
      });
      await ensure();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(seen?.wasmBinary).toBeUndefined();
      expect(seen?.locateFile?.('sql-wasm-browser.wasm')).toBe('blob:sql-wasm-browser.wasm');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
