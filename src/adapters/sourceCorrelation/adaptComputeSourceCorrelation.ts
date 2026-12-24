import type {
  SourceCorrelationModel,
  SourceFileModel,
  SourceLineMetrics,
  SourceMetricsColumn,
  SourceStallBreakdown,
} from '../../domain/types';
import {
  parseObjdump,
  parseObjdumpSourceLines,
  normalizePc,
  type ObjdumpInsn,
} from './parseObjdump';
import { parseSymbolizer, type SymbolizerSite } from './parseSymbolizer';
import {
  isPcSamplingSqlReady,
  readPcSamplingDbSync,
  type PcSamplingRow,
} from './readPcSamplingDb';
import { missingSourceEmbedText } from './resolveSourceFile';

const SOURCE_COLUMNS: SourceMetricsColumn[] = [
  { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
  { id: 'samplingStall', label: 'Sampling Stall', kind: 'countBar' },
  { id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' },
];

/** Optional SourceCounter metrics — attached only when a pack has values (DATA-68). */
const SOURCE_COUNTER_COLUMNS: SourceMetricsColumn[] = [
  { id: 'cacheLineCount', label: 'Cache Line Count', kind: 'countBar' },
  { id: 'cacheLineUtilization', label: 'Cache Line Utilization', kind: 'percent' },
  { id: 'ubBankConflict', label: 'UB Bank Conflict', kind: 'countBar' },
  { id: 'activeThreads', label: 'Active Threads', kind: 'countBar' },
];

const ASM_COLUMNS: SourceMetricsColumn[] = [
  { id: 'address', label: 'Address', kind: 'text' },
  { id: 'assembly', label: 'Assembly', kind: 'text' },
  { id: 'instructionsExecuted', label: 'Instructions Executed', kind: 'countBar' },
  { id: 'samplingStall', label: 'Sampling Stall', kind: 'countBar' },
  { id: 'warpOccupancy', label: 'Warp Occupancy', kind: 'bar' },
];

function presentSourceCounterColumns(
  rows: Iterable<PcSamplingRow>,
): SourceMetricsColumn[] {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.cacheLineCount != null) seen.add('cacheLineCount');
    if (row.cacheLineUtilization != null) seen.add('cacheLineUtilization');
    if (row.ubBankConflict != null) seen.add('ubBankConflict');
    if (row.activeThreads != null) seen.add('activeThreads');
  }
  return SOURCE_COUNTER_COLUMNS.filter((col) => seen.has(col.id));
}

function sourceCounterValues(row?: PcSamplingRow): Record<string, number> {
  if (!row) return {};
  return {
    ...(row.cacheLineCount != null ? { cacheLineCount: row.cacheLineCount } : {}),
    ...(row.cacheLineUtilization != null
      ? { cacheLineUtilization: row.cacheLineUtilization }
      : {}),
    ...(row.ubBankConflict != null ? { ubBankConflict: row.ubBankConflict } : {}),
    ...(row.activeThreads != null ? { activeThreads: row.activeThreads } : {}),
  };
}

export const COMPUTE_SOURCE_EMBED_NAMES = {
  objdump: ['objdump.txt'],
  symbolizer: ['symbolizer.json'],
  summaryDb: ['summary.db'],
} as const;

function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: readonly string[],
): Uint8Array | undefined {
  for (const name of names) {
    if (payloads[name]) return payloads[name];
  }
  const lower = Object.fromEntries(
    Object.entries(payloads).map(([k, v]) => [k.toLowerCase(), v]),
  );
  for (const name of names) {
    const hit = lower[name.toLowerCase()];
    if (hit) return hit;
  }
  return undefined;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function basename(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || path;
}

/** Find source text by exact path, basename, or `.asc` / `.cpp` sibling name. */
function findSourceText(
  payloads: Record<string, Uint8Array>,
  fileName: string,
): { id: string; path: string; text: string } | null {
  const want = basename(fileName);
  const exact = payloads[fileName];
  if (exact) return { id: want, path: fileName, text: decodeText(exact) };
  for (const [key, bytes] of Object.entries(payloads)) {
    if (basename(key) === want) {
      return { id: want, path: key, text: decodeText(bytes) };
    }
  }
  const lowerWant = want.toLowerCase();
  for (const [key, bytes] of Object.entries(payloads)) {
    if (basename(key).toLowerCase() === lowerWant) {
      return { id: want, path: key, text: decodeText(bytes) };
    }
  }
  return null;
}

/** Two hex words (hi lo) for a report PC — supports full 64-bit hex strings. */
function formatAddress(pcHex: string): string {
  const clean = pcHex.replace(/^0x/i, '');
  const padded = clean.padStart(16, '0');
  return `${padded.slice(0, -8)} ${padded.slice(-8)}`;
}

/**
 * Sites from `objdump.txt` `file:line` annotations, used when `symbolizer.json`
 * is absent. The listing has no function names, so `functionName` stays empty.
 */
function sitesFromObjdump(insns: ObjdumpInsn[]): SymbolizerSite[] {
  const out: SymbolizerSite[] = [];
  for (const insn of insns) {
    if (!insn.source) continue;
    out.push({
      pc: insn.pc,
      fileName: insn.source.path,
      functionName: '',
      line: insn.source.line,
    });
  }
  return out;
}

function emptyMetrics(lineCount: number): SourceLineMetrics[] {
  return Array.from({ length: lineCount }, (_, i) => ({
    line: i + 1,
    values: {
      instructionsExecuted: 0,
      samplingStall: 0,
      warpOccupancy: 0,
    },
  }));
}

function languageFor(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.asc') || lower.endsWith('.cpp') || lower.endsWith('.h')) {
    return 'ascend-c';
  }
  return 'text';
}

/** Padded text and sparse rows from objdump snippets when the pack has no source file. */
function sparseSourceFromReferences(
  file: BuiltSourceFile,
  sourceToAsm: Map<number, number[]>,
): { text: string; lines: SourceLineMetrics[]; lineCount: number } | null {
  const refs = file.referenceLines;
  if (!refs?.size) return null;
  const lineMaps = [
    refs,
    sourceToAsm,
    file.stallByLine,
    file.instrByLine,
    file.occCountByLine,
    file.scByLine,
  ];
  let maxLine = 1;
  for (const map of lineMaps) {
    for (const line of map.keys()) {
      if (line > maxLine) maxLine = line;
    }
  }
  const lineArr = Array.from({ length: maxLine }, () => '');
  for (const [line, snippet] of refs) {
    if (line >= 1 && line <= maxLine) lineArr[line - 1] = snippet;
  }
  const reported = new Set<number>();
  for (const map of lineMaps) {
    for (const line of map.keys()) {
      if (line >= 1 && line <= maxLine) reported.add(line);
    }
  }
  const lines = [...reported]
    .sort((a, b) => a - b)
    .map(
      (line): SourceLineMetrics =>
        file.metrics[line - 1] ?? {
          line,
          values: {
            instructionsExecuted: 0,
            samplingStall: 0,
            warpOccupancy: 0,
          },
        },
    );
  return { text: `${lineArr.join('\n')}\n`, lines, lineCount: maxLine };
}

interface BuiltSourceFile {
  id: string;
  path: string;
  text: string;
  metrics: SourceLineMetrics[];
  stallByLine: Map<number, number>;
  breakdownByLine: Map<number, Map<string, number>>;
  /** Sum of mapped PC instruction counts. */
  instrByLine: Map<number, number>;
  /** Sum and count of mapped PC warp-occupancy fractions (mean, not sum). */
  occSumByLine: Map<number, number>;
  occCountByLine: Map<number, number>;
  /** SourceCounter rollups: counts mean, utilization mean, bank conflicts sum. */
  scByLine: Map<number, SourceCounterRollup>;
  /** Pack snippets from `objdump.txt` annotations, keyed by source line. */
  referenceLines?: Map<number, string>;
}

interface SourceCounterRollup {
  cacheLineSum: number;
  cacheLineN: number;
  utilSum: number;
  utilN: number;
  ubBankSum: number;
  ubBankN: number;
  threadsSum: number;
  threadsN: number;
}

function emptySourceCounterRollup(): SourceCounterRollup {
  return {
    cacheLineSum: 0,
    cacheLineN: 0,
    utilSum: 0,
    utilN: 0,
    ubBankSum: 0,
    ubBankN: 0,
    threadsSum: 0,
    threadsN: 0,
  };
}

function addSourceCounter(file: BuiltSourceFile, line: number, stall: PcSamplingRow): void {
  const next = file.scByLine.get(line) ?? emptySourceCounterRollup();
  let used = false;
  if (stall.cacheLineCount != null) {
    next.cacheLineSum += stall.cacheLineCount;
    next.cacheLineN += 1;
    used = true;
  }
  if (stall.cacheLineUtilization != null) {
    next.utilSum += stall.cacheLineUtilization;
    next.utilN += 1;
    used = true;
  }
  if (stall.ubBankConflict != null) {
    next.ubBankSum += stall.ubBankConflict;
    next.ubBankN += 1;
    used = true;
  }
  if (stall.activeThreads != null) {
    next.threadsSum += stall.activeThreads;
    next.threadsN += 1;
    used = true;
  }
  if (used) file.scByLine.set(line, next);
}

/**
 * One source file per distinct full symbolizer path, in first-seen order.
 * Unique basenames keep the basename id; colliding basenames use the full path.
 * With no sites, fall back to the first embedded `.asc` / `.cpp` / `.h`.
 */
function sourceFilesFromSites(
  payloads: Record<string, Uint8Array>,
  sites: { fileName: string; line?: number | null }[],
  referenceByFile: Map<string, Map<number, string>> = new Map(),
): { order: BuiltSourceFile[]; byPath: Map<string, BuiltSourceFile> } {
  const byPath = new Map<string, BuiltSourceFile>();
  const order: BuiltSourceFile[] = [];
  // Fallback for symbolizer paths that spell the directory differently from the
  // objdump annotation: use a basename only when both sides are unambiguous.
  const refsByBase = new Map<string, Map<number, string> | null>();
  for (const [refPath, refs] of referenceByFile) {
    const refBase = basename(refPath);
    refsByBase.set(refBase, refsByBase.has(refBase) ? null : refs);
  }

  const paths: string[] = [];
  for (const site of sites) {
    if (site.fileName && !paths.includes(site.fileName)) paths.push(site.fileName);
  }
  if (paths.length === 0) {
    paths.push(
      Object.keys(payloads).find((k) => /\.(asc|cpp|h)$/i.test(k)) ?? 'source.asc',
    );
  }
  const baseCounts = new Map<string, number>();
  for (const fileName of paths) {
    const base = basename(fileName);
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }

  for (const fileName of paths) {
    const base = basename(fileName);
    const colliding = (baseCounts.get(base) ?? 0) > 1;
    const id = colliding ? fileName : base;
    const hit = findSourceText(payloads, fileName);
    const text = hit?.text ?? '';
    const lineCount = text.length ? text.split(/\r?\n/).length : 1;
    const built: BuiltSourceFile = {
      id,
      path: colliding ? fileName : (hit?.path ?? fileName),
      text,
      metrics: emptyMetrics(lineCount),
      stallByLine: new Map(),
      breakdownByLine: new Map(),
      instrByLine: new Map(),
      occSumByLine: new Map(),
      occCountByLine: new Map(),
      scByLine: new Map(),
      referenceLines:
        referenceByFile.get(fileName) ??
        (!colliding ? refsByBase.get(base) ?? undefined : undefined),
    };
    byPath.set(fileName, built);
    order.push(built);
  }

  // Missing pack text starts at 1 line; grow so mapped stall/instr lines still fit
  // until a host `resolveSourceFile` fills the real document.
  for (const site of sites) {
    if (!site.fileName || site.line == null || site.line < 1) continue;
    const file = byPath.get(site.fileName);
    if (!file || file.text) continue;
    if (site.line > file.metrics.length) {
      file.metrics = emptyMetrics(site.line);
    }
  }
  return { order, byPath };
}

/**
 * Detect compute Source pack: `objdump.txt` plus `symbolizer.json` and/or `summary.db`.
 */
export function hasComputeSourcePack(payloads: Record<string, Uint8Array>): boolean {
  const objdump = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.objdump);
  if (!objdump?.byteLength) return false;
  const symbolizer = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.symbolizer);
  const summaryDb = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.summaryDb);
  return !!(symbolizer?.byteLength || summaryDb?.byteLength);
}

/**
 * Build `SourceCorrelationModel` from compute embeds (`objdump` / `symbolizer` / `summary.db` / source).
 * Requires `ensurePcSamplingSql()` when `summary.db` is present.
 */
export function adaptComputeSourceCorrelation(
  payloads: Record<string, Uint8Array>,
): SourceCorrelationModel | null {
  if (!hasComputeSourcePack(payloads)) return null;

  const objdumpBytes = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.objdump);
  if (!objdumpBytes) return null;
  const objdumpText = decodeText(objdumpBytes);
  const insns = parseObjdump(objdumpText);
  if (!insns.length) return null;

  const symbolizerBytes = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.symbolizer);
  const symbolizerSites = symbolizerBytes ? parseSymbolizer(decodeText(symbolizerBytes)) : [];
  // No `symbolizer.json`: fall back to the `file:line` annotations in objdump.txt so
  // source paths and line mapping still exist.
  const sites = symbolizerSites.length ? symbolizerSites : sitesFromObjdump(insns);
  const siteByPc = new Map(sites.map((s) => [s.pc, s]));

  const summaryBytes = payloadByName(payloads, COMPUTE_SOURCE_EMBED_NAMES.summaryDb);
  let stallByPc = new Map<string, PcSamplingRow>();
  if (summaryBytes?.byteLength) {
    if (!isPcSamplingSqlReady()) {
      console.warn(
        '[profiling-report] ignoring summary.db: sql.js is not initialized (await ensurePcSamplingSql() for stall metrics)',
      );
    } else {
      try {
        stallByPc = new Map<string, PcSamplingRow>();
        for (const row of readPcSamplingDbSync(summaryBytes)) {
          if (!row.pcOffset) continue;
          stallByPc.set(normalizePc(row.pcOffset), row);
        }
      } catch (cause) {
        // Keep Source/SASS from objdump (+ symbolizer); omit stall metrics rather than failLoad.
        const detail = cause instanceof Error ? cause.message : String(cause);
        console.warn(`[profiling-report] ignoring summary.db: ${detail}`);
      }
    }
  }

  const sourceFiles = sourceFilesFromSites(
    payloads,
    sites,
    parseObjdumpSourceLines(objdumpText),
  );

  const asmLines: SourceLineMetrics[] = insns.map((insn, i) => {
    const stall = stallByPc.get(insn.pc);
    const samplingStall = stall?.samplingStall ?? 0;
    const executed = stall?.instructionsExecuted ?? 0;
    const occupancy = stall?.warpOccupancy;
    const site = siteByPc.get(insn.pc);
    const file = site ? sourceFiles.byPath.get(site.fileName) : undefined;
    if (file && site?.line != null) {
      if (samplingStall > 0) {
        file.stallByLine.set(site.line, (file.stallByLine.get(site.line) ?? 0) + samplingStall);
        if (stall?.stallBreakdown?.length) {
          let parts = file.breakdownByLine.get(site.line);
          if (!parts) {
            parts = new Map();
            file.breakdownByLine.set(site.line, parts);
          }
          for (const row of stall.stallBreakdown) {
            parts.set(row.metric, (parts.get(row.metric) ?? 0) + row.value);
          }
        }
      }
      if (executed > 0) {
        file.instrByLine.set(site.line, (file.instrByLine.get(site.line) ?? 0) + executed);
      }
      // 0 is a real 0–1 sample. Only a missing column (undefined) stays out of the mean.
      if (occupancy != null) {
        file.occSumByLine.set(site.line, (file.occSumByLine.get(site.line) ?? 0) + occupancy);
        file.occCountByLine.set(
          site.line,
          (file.occCountByLine.get(site.line) ?? 0) + 1,
        );
      }
      if (stall) addSourceCounter(file, site.line, stall);
    }
    return {
      line: i + 1,
      values: {
        address: formatAddress(insn.pcHex),
        assembly: insn.assembly,
        instructionsExecuted: executed,
        samplingStall,
        warpOccupancy: occupancy ?? 0,
        ...sourceCounterValues(stall),
      },
      ...(stall?.stallBreakdown?.length ? { stallBreakdown: stall.stallBreakdown } : {}),
    };
  });

  for (const file of sourceFiles.order) {
    const lineIds = new Set<number>([
      ...file.stallByLine.keys(),
      ...file.instrByLine.keys(),
      ...file.occCountByLine.keys(),
      ...file.scByLine.keys(),
    ]);
    for (const line of lineIds) {
      if (line < 1 || line > file.metrics.length) continue;
      const row = file.metrics[line - 1]!;
      const stall = file.stallByLine.get(line) ?? 0;
      if (stall > 0) row.values.samplingStall = stall;
      const executed = file.instrByLine.get(line);
      if (executed) row.values.instructionsExecuted = executed;
      const occN = file.occCountByLine.get(line) ?? 0;
      if (occN > 0) row.values.warpOccupancy = (file.occSumByLine.get(line) ?? 0) / occN;
      const sc = file.scByLine.get(line);
      if (sc) {
        if (sc.cacheLineN > 0) row.values.cacheLineCount = sc.cacheLineSum / sc.cacheLineN;
        if (sc.utilN > 0) row.values.cacheLineUtilization = sc.utilSum / sc.utilN;
        if (sc.ubBankN > 0) row.values.ubBankConflict = sc.ubBankSum;
        if (sc.threadsN > 0) row.values.activeThreads = sc.threadsSum / sc.threadsN;
      }
      const parts = file.breakdownByLine.get(line);
      if (!parts?.size || stall <= 0) continue;
      const stallBreakdown: SourceStallBreakdown[] = [...parts.entries()]
        .map(([metric, value]) => ({
          metric,
          value,
          percent: stall > 0 ? (value / stall) * 100 : 0,
        }))
        .filter((r) => r.value > 0);
      if (stallBreakdown.length) row.stallBreakdown = stallBreakdown;
    }
  }

  const extraColumns = presentSourceCounterColumns(stallByPc.values());
  const sourceColumns = [...SOURCE_COLUMNS, ...extraColumns];
  const assemblyColumns = [...ASM_COLUMNS, ...extraColumns];

  const fn =
    sites.find((s) => s.functionName)?.functionName ||
    'kernel';
  const assembly: SourceFileModel = {
    id: 'sass',
    path: `${basename(fn)}[abi:compute]`,
    language: 'sass',
    text: insns.map((i) => i.assembly).join('\n'),
    metricsColumns: assemblyColumns,
    lines: asmLines,
  };

  const pcToAsmLine = new Map(insns.map((insn, i) => [insn.pc, i + 1]));
  const sourceToAsmByFile = new Map<string, Map<number, number[]>>();
  const asmToSource = new Map<number, { fileId: string; line: number }>();

  for (const site of sites) {
    if (site.line == null) continue;
    const asmLine = pcToAsmLine.get(site.pc);
    if (asmLine == null) continue;
    const fileId = sourceFiles.byPath.get(site.fileName)?.id;
    if (!fileId) continue;
    let byLine = sourceToAsmByFile.get(fileId);
    if (!byLine) {
      byLine = new Map();
      sourceToAsmByFile.set(fileId, byLine);
    }
    const list = byLine.get(site.line);
    if (list) {
      if (!list.includes(asmLine)) list.push(asmLine);
    } else {
      byLine.set(site.line, [asmLine]);
    }
    if (!asmToSource.has(asmLine)) {
      asmToSource.set(asmLine, { fileId, line: site.line });
    }
  }

  return {
    files: sourceFiles.order.map((file) => {
      const sourceToAsm = sourceToAsmByFile.get(file.id) ?? new Map();
      const sparse = file.text ? null : sparseSourceFromReferences(file, sourceToAsm);
      if (sparse) {
        return {
          id: file.id,
          path: file.path,
          language: languageFor(file.path),
          text: sparse.text,
          metricsColumns: sourceColumns,
          lines: sparse.lines,
          lineCount: sparse.lineCount,
          sparse: true,
          sourceToAsm,
          ...(file.referenceLines?.size ? { referenceLines: file.referenceLines } : {}),
        };
      }
      return {
        id: file.id,
        path: file.path,
        language: languageFor(file.path),
        text: file.text || missingSourceEmbedText(file.path, file.metrics.length),
        metricsColumns: sourceColumns,
        // Keep rolled-up metrics even when text is a placeholder so resolveSourceFile
        // can fill the editor without dropping stall / instr / occupancy.
        lines: file.metrics,
        sourceToAsm,
        ...(file.referenceLines?.size ? { referenceLines: file.referenceLines } : {}),
      };
    }),
    assembly,
    asmToSource,
    navigateBy: sourceColumns.map((c) => c.id),
    mock: false,
  };
}
