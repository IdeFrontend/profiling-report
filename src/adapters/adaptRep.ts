import type {
  AdaptedReport,
  BandwidthCardModel,
  BandwidthSideRow,
  ComputeCardModel,
  ComputeSideRow,
  CsvTableModel,
  DurationBreakdown,
  HardwareDetailsModel,
  HardwareSection,
  OverviewSeries,
  ParsedRep,
  PerformanceHintItem,
  PipeOccupancyItem,
  ReportCapability,
  ReportOperatorRow,
  ReportViewModel,
  SummaryCategory,
  SummaryMetrics,
  SwimlaneModel,
} from '../domain/types';
import { firstPresentColumn, parseCsv } from './parseCsv';
import { withPipeLaneUtilizations } from './withPipeLaneUtilizations';
import { hasDependencies } from '../domain/dependencies';
import { nestCardTreeFromFlatCorePipes } from '../domain/swimTree';
import { chromeTraceToSwimlane } from './chromeTraceToSwimlane';
import { buildMemoryTopologyFromCategories, firstLabelledMemoryTopology } from './memoryTopology';
import {
  csvTableFromPipeUtilizationHist,
  pipeOccupancyPreferHist,
} from './pipeOccupancyEmulate';
import { memoryHeatmapFromTexts } from './emulateMemoryHeatmap';
import { adaptSourceCorrelation } from './sourceCorrelation/adaptSourceCorrelation';
import { rooflineFromRows } from './roofline';
import {
  speedOfLightFromPipeOccupancy,
  speedOfLightMemoryFromComputeRows,
  speedOfLightMemoryFromGm,
  speedOfLightModelFromBars,
} from './speedOfLight';
import { buildTimelineTraceBundle } from './timelineTraces';

export { rooflineFromRows } from './roofline';

const COMPUTE_CSV_FILES = [
  'PipeUtilization.csv',
  'ArithmeticUtilization.csv',
  'ResourceConflictRatio.csv',
] as const;

const MEMORY_CSV_FILES = [
  'MemoryL0.csv',
  'L2Cache.csv',
  'Memory.csv',
  'MemoryUB.csv',
] as const;

const BANDWIDTH_COLUMNS = {
  input: {
    aic: ['aic_main_mem_read_bw(GB/s)', 'aic_main_mem_read_bw'],
    aiv: ['aiv_main_mem_read_bw(GB/s)', 'aiv_main_mem_read_bw'],
  },
  output: {
    aic: ['aic_main_mem_write_bw(GB/s)', 'aic_main_mem_write_bw'],
    aiv: ['aiv_main_mem_write_bw(GB/s)', 'aiv_main_mem_write_bw'],
  },
} as const;

/** DATA-5: SOL 1600 GB/s hardware peak shared by every bandwidth side (DATA-6). */
const BANDWIDTH_PEAK_GBS = 1600;

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/**
 * Case-insensitive payload lookup. The product `npu-rep` spec names embeds
 * `trace.json` / `summary.jsonl` / `sampling.json` (lowercase), but the shipped
 * sample uses `PipeTrace.json` / `Summary.jsonl` / `Sampling.json` (capital),
 * and `PipeTrace.json` replaces `trace.json` as the timeline source. This maps
 * any of the accepted spellings to the present payload.
 */
function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: readonly string[],
): Uint8Array | undefined {
  for (const name of names) {
    const exact = payloads[name];
    if (exact) return exact;
  }
  const lower = new Map(
    Object.entries(payloads).map(([k, v]) => [k.toLowerCase(), v] as const),
  );
  for (const name of names) {
    const hit = lower.get(name.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

/** `ai core count` / `AI Core Count` / `ai_core_count` → `ai_core_count` (space/underscore + case). */
function normalizeFieldKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function blockIdsFromRows(rows: Record<string, string>[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const row of rows) {
    const id = row['block_id'];
    if (id == null || id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function csvTableFromPayload(fileName: string, payload?: Uint8Array): CsvTableModel | null {
  if (!payload || payload.byteLength === 0) return null;
  const text = decodeUtf8(payload);
  const { headers, rows } = parseCsv(text);
  if (headers.length === 0) return null;
  return {
    fileName,
    headers,
    rows,
    blockIds: blockIdsFromRows(rows),
  };
}

function collectCsvTables(
  payloads: Record<string, Uint8Array>,
  fileNames: readonly string[],
): { tables: CsvTableModel[]; texts: Record<string, string> } {
  const tables: CsvTableModel[] = [];
  const texts: Record<string, string> = {};
  for (const name of fileNames) {
    const payload = payloads[name];
    const table = csvTableFromPayload(name, payload);
    if (!table) continue;
    tables.push(table);
    texts[name] = decodeUtf8(payload!);
  }
  return { tables, texts };
}

/** Producers write `NA` (or blank) for a missing cell: both are absent, never data. */
function isAbsentValue(raw: string | undefined): boolean {
  const v = raw?.trim();
  return !v || v === 'NA';
}

function parseNumber(raw: string | undefined): number | undefined {
  if (isAbsentValue(raw)) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * JSONL scalar → finite number. `null` / `''` / non-numeric are **absent**, never `0`: a producer
 * that writes `"aicore_gm_read_bw(GB/s)": null` means "not collected", and reading it as `0` would
 * suppress the fallback that has the real value (DATA-8).
 */
function finiteJsonNumber(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * 整体耗时 bar from `OpInfoSummary` (npu-compute PDF, 耗时显示 / page 95).
 * Producer ships 通信 / 头开销 / 通算重叠; 计算时间 is the remainder of task duration
 * so the three bar segments sum to the card total. `null` on either bar source omits
 * the breakdown (same "not collected" rule as `finiteJsonNumber`).
 */
function durationBreakdownFromOpInfo(
  taskDurationUs: number | undefined,
  communicationUs: number | undefined,
  overheadUs: number | undefined,
  overlapUs: number | undefined,
): DurationBreakdown | undefined {
  if (communicationUs == null || overheadUs == null) return undefined;
  const communication = Math.max(0, communicationUs);
  const overhead = Math.max(0, overheadUs);
  // No task duration yet: keep the two sources (compute 0) so a later OpBasicInfo
  // total can derive 计算时间. Callers drop this when no total exists at all.
  const compute = taskDurationUs == null ? 0 : Math.max(0, taskDurationUs - communication - overhead);
  return {
    overheadUs: overhead,
    communicationUs: communication,
    computeUs: compute,
    ...(overlapUs == null ? {} : { overlapUs: Math.max(0, overlapUs) }),
  };
}

function optionalText(raw: string | undefined): string | undefined {
  return isAbsentValue(raw) ? undefined : raw!.trim();
}

function meanFamily(rows: Record<string, string>[], columns: readonly string[]): number | undefined {
  const vals: number[] = [];
  for (const col of columns) {
    for (const row of rows) {
      const n = parseNumber(row[col]);
      if (n != null) vals.push(n);
    }
  }
  if (vals.length === 0) return undefined;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function bandwidthSide(
  rows: Record<string, string>[],
  side: BandwidthSideRow['side'],
  columns: readonly string[],
): BandwidthSideRow | undefined {
  const col = firstPresentColumn(rows, columns);
  if (!col) return undefined;
  const measuredGBs = meanFamily(rows, [col]);
  if (measuredGBs == null) return undefined;
  return { side, measuredGBs, peakGBs: BANDWIDTH_PEAK_GBS };
}

/** DATA-8 fallback (classic `.rep`): per-side mean non-NA `Memory.csv` main-mem BW; peak = SOL 1600 GB/s. */
function bandwidthCardsFromMemory(payload?: Uint8Array): BandwidthCardModel[] {
  if (!payload) return [];
  const { rows } = parseCsv(decodeUtf8(payload));
  return bandwidthCardsPerSideFromRows(rows);
}

/** Per-side cards (`aic` + `aiv` rows) — the classic `.rep` shape, kept for the `Memory.csv` fallback. */
function bandwidthCardsPerSideFromRows(rows: Record<string, string>[]): BandwidthCardModel[] {
  if (rows.length === 0) return [];
  const cards: BandwidthCardModel[] = [];
  for (const id of ['input', 'output'] as const) {
    const sides: BandwidthSideRow[] = [];
    const aic = bandwidthSide(rows, 'aic', BANDWIDTH_COLUMNS[id].aic);
    const aiv = bandwidthSide(rows, 'aiv', BANDWIDTH_COLUMNS[id].aiv);
    if (aic) sides.push(aic);
    if (aiv) sides.push(aiv);
    if (sides.length > 0) cards.push({ id, sides });
  }
  return cards;
}

/**
 * DATA-8 / DATA-19: one block's I/O bandwidth from its `Memory.csv` row. Read / write = that row's
 * aic + aiv sides **summed**, exactly as the producer sums them into `OpInfoSummary`, peak = SOL.
 * Emits a single `aicore` side so the UI's per-direction `reduce` stays a no-op (no double count).
 */
export function bandwidthCardsFromRows(
  rows: Record<string, string>[],
  peakGBs: number = BANDWIDTH_PEAK_GBS,
): BandwidthCardModel[] {
  if (rows.length === 0) return [];
  const cards: BandwidthCardModel[] = [];
  for (const id of ['input', 'output'] as const) {
    // One spelling per side, summed per row; All = the mean of those row totals
    // (DATA-8 / DATA-28), so a row missing one side never borrows the other row's mean.
    const columns = [BANDWIDTH_COLUMNS[id].aic, BANDWIDTH_COLUMNS[id].aiv]
      .map((aliases) => firstPresentColumn(rows, aliases))
      .filter((column): column is string => column != null);
    if (columns.length === 0) continue;
    const totals: number[] = [];
    for (const row of rows) {
      let total: number | undefined;
      for (const column of columns) {
        const v = parseNumber(row[column]);
        if (v != null) total = (total ?? 0) + v;
      }
      if (total != null) totals.push(total);
    }
    if (totals.length === 0) continue;
    const measuredGBs = totals.reduce((a, b) => a + b, 0) / totals.length;
    cards.push({ id, sides: [{ side: 'aicore', measuredGBs, peakGBs }] });
  }
  return cards;
}

/** ponytail: FP16 dtype until op dtype is in CSV (DATA-2 cube peak formula). */
const COMPUTE_DTYPE_BYTES_DEFAULT = 2;

interface HardwareComputeInputs {
  cubeCores?: number;
  vectorCores?: number;
  freqMhz?: number;
}

function numericFieldsFromJsonObject(obj: Record<string, unknown>): Record<string, number> {
  const fields: Record<string, number> = {};
  for (const [key, value] of Object.entries(obj)) {
    const norm = normalizeFieldKey(key);
    if (norm === 'category') continue;
    const raw = Array.isArray(value) && value.length > 0 ? value[0] : value;
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n)) fields[norm] = n;
  }
  return fields;
}

function hardwareComputeInputsFromJsonl(text: string): HardwareComputeInputs {
  const out: HardwareComputeInputs = {};
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!normalizeFieldKey(String(obj.category ?? '')).includes('ai_core')) continue;
    const fields = numericFieldsFromJsonObject(obj);
    out.cubeCores = pickPositiveField(fields, ['ai_cube_count', 'aic_cube_count']);
    out.vectorCores = pickPositiveField(fields, ['ai_vector_count', 'aic_vector_count']);
    const freq =
      pickPositiveField(fields, [
        'ai_core_frequency_mhz',
        'ai_cube_frequency_mhz',
        'ai_vector_frequency_mhz',
        'aic_core_frequency_mhz',
      ]) ?? undefined;
    if (freq != null) out.freqMhz = freq;
  }
  return out;
}

function measuredTflopsForSide(
  rows: Record<string, string>[],
  side: ComputeSideRow['side'],
): number | undefined {
  const fopsCols = side === 'aic' ? ['aic_cube_fops'] : ['aiv_vec_fops'];
  const timeCols = side === 'aic' ? ['aic_time(us)'] : ['aiv_time(us)'];
  const fops = meanFamily(rows, fopsCols);
  const timeUs = meanFamily(rows, timeCols);
  if (fops == null || timeUs == null || !(timeUs > 0)) return undefined;
  return fops / timeUs / 1e6;
}

function peakTflopsForSide(
  side: ComputeSideRow['side'],
  hw: HardwareComputeInputs,
  summary: SummaryMetrics,
): number | undefined {
  // ponytail: OpBasicInfo Rated/Current Freq treated as MHz (same as ai_core_frequency_MHZ).
  // Units unconfirmed — if reports emit Hz/GHz, peak is off by 1000× (DATA-3). Prefer jsonl MHZ.
  const freqMhz = hw.freqMhz ?? summary.ratedFreq ?? summary.currentFreq;
  if (freqMhz == null || !(freqMhz > 0)) return undefined;
  const freqGhz = freqMhz / 1000;
  if (side === 'aic') {
    const cores = hw.cubeCores;
    if (cores == null || !(cores > 0)) return undefined;
    return (16 * COMPUTE_DTYPE_BYTES_DEFAULT * 16 * cores * freqGhz * 2) / 1000;
  }
  const cores = hw.vectorCores;
  if (cores == null || !(cores > 0)) return undefined;
  return (128 * cores * freqGhz * 2) / 1000;
}


/** Product OpInfoSummary → computeCard sides (measured/theoretical TFLOPS). */
function computeCardFromSummaryMetrics(summary: SummaryMetrics): ComputeCardModel | undefined {
  const sides: ComputeSideRow[] = [];
  if (
    summary.aicFlops != null &&
    summary.aicFlopsTheoretical != null &&
    summary.aicFlopsTheoretical > 0
  ) {
    sides.push({
      side: 'aic',
      measuredTflops: summary.aicFlops,
      peakTflops: summary.aicFlopsTheoretical,
    });
  }
  if (
    summary.aivFlops != null &&
    summary.aivFlopsTheoretical != null &&
    summary.aivFlopsTheoretical > 0
  ) {
    sides.push({
      side: 'aiv',
      measuredTflops: summary.aivFlops,
      peakTflops: summary.aivFlopsTheoretical,
    });
  }
  return sides.length > 0 ? { sides } : undefined;
}

/** DATA-2..4 / UI-33: ArithmeticUtilization measured + HardwareInfo peak per aic/aiv side. */
function computeCardFromPayloads(
  arithPayload: Uint8Array | undefined,
  hwPayload: Uint8Array | undefined,
  summary: SummaryMetrics,
): ComputeCardModel | undefined {
  if (!arithPayload) return undefined;
  const { rows } = parseCsv(decodeUtf8(arithPayload));
  if (rows.length === 0) return undefined;
  const hw = hwPayload ? hardwareComputeInputsFromJsonl(decodeUtf8(hwPayload)) : {};
  const sides: ComputeSideRow[] = [];
  for (const side of ['aic', 'aiv'] as const) {
    const measuredTflops = measuredTflopsForSide(rows, side);
    const peakTflops = peakTflopsForSide(side, hw, summary);
    if (measuredTflops == null || peakTflops == null || !(peakTflops > 0)) continue;
    sides.push({ side, measuredTflops, peakTflops });
  }
  return sides.length > 0 ? { sides } : undefined;
}

/**
 * DATA-19 / DATA-29: one block's compute card — measured from that block's `ArithmeticUtilization.csv`
 * row, peak from the chip-level theoretical FLOPS in `OpInfoSummary` (a peak is per-chip, not per block;
 * `peakFallback` carries the All card's peak for a classic `.rep` with no `OpInfoSummary`).
 */
export function computeCardFromRows(
  arithRows: Record<string, string>[],
  summary: SummaryMetrics,
  peakFallback?: ComputeCardModel,
): ComputeCardModel | undefined {
  if (arithRows.length === 0) return undefined;
  const sides: ComputeSideRow[] = [];
  for (const side of ['aic', 'aiv'] as const) {
    const measuredTflops = measuredTflopsForSide(arithRows, side);
    // Peak is per-chip, not per block, so a classic `.rep` (no OpInfoSummary) may take it from
    // the All card built out of HardwareInfo peaks.
    const peakTflops =
      (side === 'aic' ? summary.aicFlopsTheoretical : summary.aivFlopsTheoretical) ??
      peakFallback?.sides.find((s) => s.side === side)?.peakTflops;
    if (measuredTflops == null || peakTflops == null || !(peakTflops > 0)) continue;
    sides.push({ side, measuredTflops, peakTflops });
  }
  return sides.length > 0 ? { sides } : undefined;
}

/**
 * Product bandwidth cards from `summary.jsonl` (DATA-8): `OpInfoSummary` provides the SOL peak
 * (`aicore_gm_bw_theoretical(GB/s)`, default 1600) and the aic + aiv sides already **summed**
 * (`aicore_gm_read_bw` / `aicore_gm_write_bw`). The `Memory` per-side columns are the classic
 * `.rep` fallback. Falls back to the `Memory.csv` path when `summary.jsonl` is absent.
 */
function bandwidthCardsFromSummary(payload?: Uint8Array): BandwidthCardModel[] {
  if (!payload) return [];
  let peakGBs = BANDWIDTH_PEAK_GBS;
  const mem: Record<string, number> = {};
  const stripUnit = (key: string): string => key.replace(/\([^)]*\)/g, '');
  for (const line of decodeUtf8(payload).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const category = obj.category;
    if (category === 'OpInfoSummary') {
      const peak = finiteJsonNumber(obj['aicore_gm_bw_theoretical(GB/s)']);
      if (peak != null && peak > 0) peakGBs = peak;
      for (const key of ['aicore_gm_read_bw(GB/s)', 'aicore_gm_write_bw(GB/s)']) {
        const n = finiteJsonNumber(obj[key]);
        if (n != null) mem[stripUnit(key)] = n;
      }
      continue;
    }
    if (category !== 'Memory') continue;
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'category') continue;
      const n = finiteJsonNumber(value);
      if (n != null) mem[stripUnit(key)] = n;
    }
  }

  const side = (
    sideKind: BandwidthSideRow['side'],
    keys: readonly string[],
  ): BandwidthSideRow | undefined => {
    for (const k of keys) {
      const v = mem[k];
      if (v != null) return { side: sideKind, measuredGBs: v, peakGBs };
    }
    return undefined;
  };

  const cards: BandwidthCardModel[] = [];
  /**
   * DATA-8: `OpInfoSummary.aicore_gm_read_bw` / `aicore_gm_write_bw` publish the aic + aiv sides
   * already summed — read them directly so the viewer cannot drift from the producer. Fall back to
   * the two `Memory` per-side columns when the category does not carry the summed field (classic `.rep`).
   */
  const direction = (combinedKey: string, aicKey: string, aivKey: string): BandwidthSideRow[] => {
    const sum = mem[combinedKey];
    if (sum != null) return [{ side: 'aicore', measuredGBs: sum, peakGBs }];
    return [side('aic', [aicKey]), side('aiv', [aivKey])].filter(
      (row): row is BandwidthSideRow => row != null,
    );
  };
  const input = direction('aicore_gm_read_bw', 'aic_main_mem_read_bw', 'aiv_main_mem_read_bw');
  const output = direction('aicore_gm_write_bw', 'aic_main_mem_write_bw', 'aiv_main_mem_write_bw');
  if (input.length > 0) cards.push({ id: 'input', sides: input });
  if (output.length > 0) cards.push({ id: 'output', sides: output });
  return cards;
}

function summaryFromOpBasicInfo(payload?: Uint8Array): SummaryMetrics {
  if (!payload) return {};
  const { rows } = parseCsv(decodeUtf8(payload));
  const row = rows[0];
  if (!row) return {};
  return {
    opName: firstDefined(row, 'Op Name'),
    opType: firstDefined(row, 'Op Type'),
    taskDurationUs: parseNumber(row['Task Duration(us)']),
    currentFreq: parseNumber(row['Current Freq']),
    ratedFreq: parseNumber(row['Rated Freq']),
    pid: optionalText(row['Pid']) ?? optionalText(row['PID']),
    blockDim: optionalDim(row['Block Dim']),
    mixBlockDim: optionalMixBlockDim(row['Mix Block Dim']),
  };
}

/** Column spelling aliases on `OpBasicInfo`: first present value wins; `NA` falls through. */
function firstDefined(row: Record<string, string>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = row[key];
    if (!isAbsentValue(v)) return v;
  }
  return undefined;
}

/** Every `OpBasicInfo.csv` row → one 概览 row (summary keeps rows[0]). */
function operatorRowsFromOpBasicInfo(payload?: Uint8Array): ReportOperatorRow[] {
  if (!payload) return [];
  const { rows } = parseCsv(decodeUtf8(payload));
  return rows.map((row) => ({
    opName: firstDefined(row, 'Op Name'),
    opType: firstDefined(row, 'Op Type'),
    taskDurationUs: parseNumber(row['Task Duration(us)']),
    blockDim: optionalDim(row['Block Dim']),
    mixBlockDim: optionalMixBlockDim(firstDefined(row, 'Mix Block Dim', 'MixBlockDim')),
    demangledName: demangledOrSignature(row),
    gridSize: optionalDim(firstDefined(row, 'Grid Size', 'Grid Dim')),
    blockSize: optionalDim(firstDefined(row, 'Block Size', 'Block Num')),
  }));
}

/** Some packs put the full signature in `Op Name` and omit the demangled column. */
function demangledOrSignature(row: Record<string, string>): string | undefined {
  const demangled = firstDefined(row, 'Demangled Name', 'DemangledName');
  if (demangled) return demangled;
  return signatureFromName(row['Op Name']);
}

/** A raw name is a signature when it carries a parameter list. */
function signatureFromName(name: string | undefined): string | undefined {
  return name?.includes('(') ? name : undefined;
}

/** OpBasicInfo dim column: omit blank / NA. */
function optionalDim(raw: string | undefined): string | number | undefined {
  if (isAbsentValue(raw)) return undefined;
  const v = raw!.trim();
  const n = Number(v);
  return Number.isFinite(n) ? n : v;
}

/** MIX blocks are never zero blocks, so a numeric 0 means "not a MIX operator". */
function optionalMixBlockDim(raw: string | undefined): string | number | undefined {
  const v = optionalDim(raw);
  return v === 0 ? undefined : v;
}

/**
 * Product `npu-rep` summary source: `Summary.jsonl`. Op identity lives in the
 * `OpInfoSummary` category (same field names as `OpBasicInfo.csv`, but JSON
 * typed values with `null` for absent fields), plus the derived compute /
 * bandwidth / utilization fields computed by `summarize_npu_rep.py`.
 */
function summaryFromSummaryJsonl(payload?: Uint8Array): SummaryMetrics {
  if (!payload) return {};
  for (const line of decodeUtf8(payload).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (obj.category !== 'OpInfoSummary') continue;

    const text = (v: unknown): string | undefined => {
      if (v == null) return undefined;
      const s = String(v).trim();
      return isAbsentValue(s) ? undefined : s;
    };
    const num = finiteJsonNumber;

    return {
      opName: text(obj['Op Name']),
      opType: text(obj['Op Type']),
      taskDurationUs: num(obj['Task Duration(us)']),
      currentFreq: num(obj['Current Freq']),
      ratedFreq: num(obj['Rated Freq']),
      pid: text(obj['Pid']),
      blockDim: num(obj['Block Dim']) ?? text(obj['Block Dim']),
      mixBlockDim: optionalMixBlockDim(text(obj['Mix Block Dim'])),
      // Derived compute / bandwidth / utilization (absent when the producer did not emit them).
      aicFlops: num(obj['aic_flops']),
      aivFlops: num(obj['aiv_flops']),
      aicFlopsTheoretical: num(obj['aic_flops_theoretical']),
      aivFlopsTheoretical: num(obj['aiv_flops_theoretical']),
      gmBwTheoreticalGBs: num(obj['aicore_gm_bw_theoretical(GB/s)']),
      gmReadBw: num(obj['aicore_gm_read_bw(GB/s)']),
      gmWriteBw: num(obj['aicore_gm_write_bw(GB/s)']),
      gmBwUsageRate: num(obj['aicore_gm_bw_usage_rate(%)']),
      parallelUtilization: num(obj['aicore_parallel_utilization']),
      parallelBalance: num(obj['aicore_parallel_balance']),
      durationBreakdown: durationBreakdownFromOpInfo(
        num(obj['Task Duration(us)']),
        num(obj['communication_time']),
        num(obj['compute_overhead_time']),
        num(obj['compute_communication_overlap_time']),
      ),
    };
  }
  return {};
}

/**
 * Compute `Summary.jsonl` `PerformanceHints` → dock rows (#177). Each non-empty
 * string becomes `{ message, origin: 'kernel' }` (no pc / sourceLineId). First
 * line that yields ≥1 usable string wins; non-array / all-empty `hints` skips
 * that line so a later valid record can still load. No usable lines → `[]` so
 * the caller omits the field and capability (DATA-30). Does not re-run H01–H12.
 */
function performanceHintsFromSummaryJsonl(payload?: Uint8Array): PerformanceHintItem[] {
  if (!payload) return [];
  for (const line of decodeUtf8(payload).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (obj.category !== 'PerformanceHints') continue;
    // Non-array / zero usable strings: skip and keep scanning.
    if (!Array.isArray(obj.hints)) continue;
    const hints: PerformanceHintItem[] = [];
    for (const raw of obj.hints) {
      if (typeof raw !== 'string') continue;
      const message = raw.trim();
      if (!message) continue;
      hints.push({ message, origin: 'kernel' });
    }
    if (hints.length === 0) continue;
    return hints;
  }
  return [];
}

/** Metric categories surfaced by the detail panels (summary.jsonl). */
export const SUMMARY_COMPUTE_CATEGORIES = ['PipeUtilization', 'ArithmeticUtilization', 'ResourceConflictRatio'] as const;
export const SUMMARY_MEMORY_CATEGORIES = ['MemoryL0', 'L2Cache', 'Memory', 'MemoryUB'] as const;

/**
 * Product `npu-rep` detail source: `Summary.jsonl` category lines (block-mean,
 * per spec "默认显示 summary.jsonl 分组数据"). OpInfoSummary and PerformanceHints
 * are excluded (summary card / 性能提示 dock — not detail groups).
 */
function summaryCategoriesFromSummaryJsonl(payload?: Uint8Array): SummaryCategory[] {
  if (!payload) return [];
  const seen = new Set<string>();
  const categories: SummaryCategory[] = [];
  for (const line of decodeUtf8(payload).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const category = typeof obj.category === 'string' ? obj.category : undefined;
    if (!category || category === 'OpInfoSummary' || category === 'PerformanceHints') continue;
    if (seen.has(category)) continue;
    seen.add(category);

    const fields = Object.entries(obj)
      .filter(([k]) => k !== 'category')
      .map(([key, value]) => ({ key, value: value == null ? '' : String(value) }))
      .filter((f) => f.value !== '');
    if (fields.length === 0) continue;
    categories.push({ id: category, title: category, fields });
  }
  return categories;
}

/** DATA-1: numeric fields from HardwareInfo.jsonl. Keys normalized so `ai core count` / `ai_core_count` resolve alike. */
function hardwareNumericFieldsFromJsonl(text: string): Record<string, number> {
  const fields: Record<string, number> = {};
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(obj)) {
      const norm = normalizeFieldKey(key);
      if (norm === 'category') continue;
      const n = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(n)) fields[norm] = n;
    }
  }
  return fields;
}

function pickPositiveField(fields: Record<string, number>, keys: string[]): number | undefined {
  for (const key of keys) {
    const n = fields[key];
    if (n != null && n > 0) return n;
  }
  return undefined;
}

/** DATA-1: core count for duration bar / secondary from op type + HardwareInfo.jsonl. */
function coreCountForOpType(fields: Record<string, number>, opType?: string): number | undefined {
  const t = (opType ?? '').trim().toLowerCase();
  if (t === 'mix') return pickPositiveField(fields, ['ai_core_count', 'aic_core_count']);
  if (t.includes('vector') || t.includes('aiv') || t.includes('vec')) {
    return pickPositiveField(fields, ['ai_vector_count', 'aic_vector_count']);
  }
  if (t.includes('cube') || t.includes('aic')) {
    return pickPositiveField(fields, ['ai_cube_count', 'aic_cube_count']);
  }
  return undefined;
}

function summaryWithHardwareCoreCount(
  summary: SummaryMetrics,
  payloads: Record<string, Uint8Array>,
): SummaryMetrics {
  const jsonl = payloadByName(payloads, ['HardwareInfo.jsonl', 'hardwareinfo.jsonl']);
  if (!jsonl) return summary;
  const coreCount = coreCountForOpType(
    hardwareNumericFieldsFromJsonl(decodeUtf8(jsonl)),
    summary.opType,
  );
  return coreCount == null ? summary : { ...summary, coreCount };
}

/** Pipe family → side-specific CSV columns (docs/views/pipe-occupancy.md Cube/Vector tables). */
const PIPE_COLUMNS: {
  id: string;
  label: string;
  colorKey: string;
  side: 'cube' | 'vector';
  ratioColumns: string[];
  timeColumns?: string[];
}[] = [
  // Cube side (aic_*)
  {
    id: 'cube',
    label: 'Cube',
    colorKey: 'cube',
    side: 'cube',
    ratioColumns: ['aic_cube_ratio'],
    timeColumns: ['aic_cube_time(us)'],
  },
  {
    id: 'mte2',
    label: 'MTE2',
    colorKey: 'mte2',
    side: 'cube',
    ratioColumns: ['aic_mte2_ratio'],
    timeColumns: ['aic_mte2_time(us)'],
  },
  {
    id: 'mte1',
    label: 'MTE1',
    colorKey: 'mte1',
    side: 'cube',
    ratioColumns: ['aic_mte1_ratio'],
    timeColumns: ['aic_mte1_time(us)'],
  },
  {
    id: 'fixp',
    label: 'FixP',
    colorKey: 'fixp',
    side: 'cube',
    ratioColumns: ['aic_fixpipe_ratio'],
    timeColumns: ['aic_fixpipe_time(us)'],
  },
  {
    id: 'scalar',
    label: 'Scalar',
    colorKey: 'scalar',
    side: 'cube',
    ratioColumns: ['aic_scalar_ratio'],
    timeColumns: ['aic_scalar_time(us)'],
  },
  {
    id: 'icache',
    label: 'ICache Miss',
    colorKey: 'default',
    side: 'cube',
    ratioColumns: ['aic_icache_miss_rate'],
  },
  // Vector side (aiv_*)
  {
    id: 'vector',
    label: 'Vector',
    colorKey: 'vector',
    side: 'vector',
    ratioColumns: ['aiv_vec_ratio'],
    timeColumns: ['aiv_vec_time(us)'],
  },
  {
    id: 'mte2',
    label: 'MTE2',
    colorKey: 'mte2',
    side: 'vector',
    ratioColumns: ['aiv_mte2_ratio'],
    timeColumns: ['aiv_mte2_time(us)'],
  },
  {
    id: 'mte3',
    label: 'MTE3',
    colorKey: 'mte3',
    side: 'vector',
    ratioColumns: ['aiv_mte3_ratio'],
    timeColumns: ['aiv_mte3_time(us)'],
  },
  {
    id: 'scalar',
    label: 'Scalar',
    colorKey: 'scalar',
    side: 'vector',
    ratioColumns: ['aiv_scalar_ratio'],
    timeColumns: ['aiv_scalar_time(us)'],
  },
  {
    id: 'icache',
    label: 'ICache Miss',
    colorKey: 'default',
    side: 'vector',
    ratioColumns: ['aiv_icache_miss_rate'],
  },
];

/**
 * DATA-28 / DATA-19: mean non-NA ratios (and times) over the given PipeUtilization rows.
 * `All` passes the `summary.jsonl` category record; a picked block its `PipeUtilization.csv` row.
 */
export function pipeOccupancyFromRows(rows: Record<string, string>[]): PipeOccupancyItem[] {
  if (rows.length === 0) return [];
  const items: PipeOccupancyItem[] = [];
  for (const pipe of PIPE_COLUMNS) {
    const ratio = meanFamily(rows, pipe.ratioColumns);
    if (ratio == null) continue;
    const absoluteValue = pipe.timeColumns
      ? meanFamily(rows, pipe.timeColumns)
      : undefined;
    items.push({
      id: pipe.id,
      label: pipe.label,
      ratio,
      colorKey: pipe.colorKey,
      side: pipe.side,
      ...(absoluteValue != null ? { absoluteValue } : {}),
    });
  }
  return items;
}

function pipeOccupancyFromCsv(payload?: Uint8Array): PipeOccupancyItem[] {
  if (!payload) return [];
  return pipeOccupancyFromRows(parseCsv(decodeUtf8(payload)).rows);
}

/**
 * DATA-19 / DATA-28 / DATA-29: a `summary.jsonl` category record as a CSV-shaped row, so the row-based
 * builders (`pipeOccupancyFromRows`, `rooflineFromRows`, `computeCardFromRows`) serve the `All` scope
 * with the producer's own non-`NA` mean instead of a second aggregation implemented here.
 */
export function categoryRow(category: SummaryCategory): Record<string, string> {
  const row: Record<string, string> = {};
  for (const f of category.fields) row[f.key] = f.value;
  return row;
}

/** Rows for one `summary.jsonl` category id (the `All` scope of DATA-19 / DATA-29). */
export function summaryCategoryRows(
  categories: SummaryCategory[] | undefined,
  id: string,
): Record<string, string>[] {
  const category = categories?.find((c) => c.id === id);
  return category ? [categoryRow(category)] : [];
}

/** Product Sampling.json `ts` is µs (same as PipeTrace); swimlane / overview use ns. */
const SAMPLING_US_TO_NS = 1e3;

/**
 * DATA-39: one OverviewSeries per distinct Chrome Trace `ph:"C"` counter name in Sampling.json.
 * Empty when payload missing, invalid JSON, or no usable counters.
 */
export function overviewSeriesFromSampling(payload: Uint8Array | undefined): OverviewSeries[] {
  if (!payload) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(payload)) as unknown;
  } catch {
    return [];
  }
  const events: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { traceEvents?: unknown }).traceEvents)
      ? ((parsed as { traceEvents: unknown[] }).traceEvents)
      : [];
  const byName = new Map<string, { t: number; v: number }[]>();
  const order: string[] = [];
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as {
      ph?: string;
      name?: string;
      ts?: number;
      args?: { value?: unknown };
    };
    if (e.ph !== 'C' || typeof e.name !== 'string' || e.name.length === 0) continue;
    const rawV = e.args?.value;
    // DATA-39: finite numeric args.value only — Number(null)===0 must not invent a sample.
    if (typeof rawV !== 'number' || !Number.isFinite(rawV)) continue;
    const ts = Number(e.ts);
    if (!Number.isFinite(ts)) continue;
    let points = byName.get(e.name);
    if (!points) {
      points = [];
      byName.set(e.name, points);
      order.push(e.name);
    }
    points.push({ t: ts * SAMPLING_US_TO_NS, v: rawV });
  }
  const series: OverviewSeries[] = [];
  for (const name of order) {
    const points = byName.get(name)!;
    if (points.length === 0) continue;
    points.sort((a, b) => a.t - b.t);
    series.push({ id: name, label: name, points });
  }
  return series;
}

function reportModelFromPayloads(payloads: Record<string, Uint8Array>): ReportViewModel {
  // UI-55: when PipeUtilizationHist is present, project sparse aic_/aiv0_/aiv1_ *_ratio keys
  // for 详情 and omit PipeUtilization.csv.
  const histPayload = payloadByName(payloads, ['PipeUtilizationHist.csv']);
  const histTable = csvTableFromPipeUtilizationHist(histPayload);
  const computeFileNames = histTable
    ? COMPUTE_CSV_FILES.filter((n) => n !== 'PipeUtilization.csv')
    : COMPUTE_CSV_FILES;
  const compute = collectCsvTables(payloads, computeFileNames);
  if (histTable) {
    compute.tables.unshift(histTable);
    // histTable non-null ⇒ histPayload was non-empty and projected. Keep the raw
    // PipeUtilization.csv text for the block-scope SOL pipes (DATA-60): the hist
    // projection serves 详情 / emulate only, but a picked block still needs that CSV.
    compute.texts['PipeUtilizationHist.csv'] = decodeUtf8(histPayload!);
    const utilPayload = payloadByName(payloads, ['PipeUtilization.csv']);
    if (utilPayload) compute.texts['PipeUtilization.csv'] = decodeUtf8(utilPayload);
  }
  const memory = collectCsvTables(payloads, MEMORY_CSV_FILES);
  const hardwareDetails = hardwareDetailsFromPayloads(payloads);
  const summaryJsonl = payloadByName(payloads, ['summary.jsonl', 'Summary.jsonl', 'SUMMARY.jsonl']);
  const summaryCategories = summaryCategoriesFromSummaryJsonl(summaryJsonl);
  const performanceHints = performanceHintsFromSummaryJsonl(summaryJsonl);
  // DATA-19 / DATA-29 `All` scope: PIPE, roofline and the memory diagram read the summary.jsonl
  // category records, so every widget shares the producer's own non-`NA` mean; the CSV means stay
  // as the classic-`.rep` fallback (no `summary.jsonl` ⇒ no aggregate exists).
  const hwJsonl = payloadByName(payloads, ['HardwareInfo.jsonl']);
  const hwText = hwJsonl ? decodeUtf8(hwJsonl) : undefined;
  const summaryText = summaryJsonl ? decodeUtf8(summaryJsonl) : undefined;
  const arithCsv = payloadByName(payloads, ['ArithmeticUtilization.csv']);
  const memCsv = payloadByName(payloads, ['Memory.csv']);
  // DATA-19 All = summary.jsonl categories when both exist; else classic CSV means.
  // Roofline category: HardwareInfo first, then summary.jsonl (DATA-37). parseRooflineJsonl
  // keeps the first Roofline line, so a HardwareInfo category still wins when both exist.
  // Mix still comes from the ArithmeticUtilization + Memory rows passed here.
  const summaryArith = summaryCategoryRows(summaryCategories, 'ArithmeticUtilization');
  const summaryMem = summaryCategoryRows(summaryCategories, 'Memory');
  const useSummaryRoof = summaryArith.length > 0 && summaryMem.length > 0;
  const memCsvRows = memCsv ? parseCsv(decodeUtf8(memCsv)).rows : [];
  const arithRows = useSummaryRoof
    ? summaryArith
    : arithCsv
      ? parseCsv(decodeUtf8(arithCsv)).rows
      : [];
  const memRows = useSummaryRoof ? summaryMem : memCsvRows;
  const roofText = [hwText, summaryText].filter(Boolean).join('\n');
  const roofline = rooflineFromRows(arithRows, memRows, hwText, roofText || undefined);
  const memoryTopology =
    buildMemoryTopologyFromCategories(summaryCategories) ??
    // UI-49: PipeUtilization joins the classic fallback too, so a CSV-only `.rep` that has a
    // drawable link carries its in-box Scalar/Vec/Cube badges as well; the builder only looks files
    // up by name. Badges alone do not make a model drawable — `hasDrawableTopology` still needs a
    // plated link or the L2 plate (PR-VM-018), exactly as before.
    firstLabelledMemoryTopology([...memory.tables, ...compute.tables])?.model;
  const bandwidthCards = summaryJsonl
    ? bandwidthCardsFromSummary(summaryJsonl)
    : bandwidthCardsFromMemory(payloadByName(payloads, ['Memory.csv']));
  // Present OpBasicInfo fields win per field. Derived FLOPS / BW / parallel util
  // always overlay from Summary.jsonl OpInfoSummary.
  const fromCsv = summaryFromOpBasicInfo(payloadByName(payloads, ['OpBasicInfo.csv']));
  const fromJsonl = summaryFromSummaryJsonl(summaryJsonl);
  // Present CSV fields win per field. An absent name must not wipe a jsonl name,
  // and a finite CSV duration still wins when that name is blank / NA (PR-VM-026).
  const taskDurationUs = fromCsv.taskDurationUs ?? fromJsonl.taskDurationUs;
  const summary = summaryWithHardwareCoreCount(
    {
      opName: fromCsv.opName ?? fromJsonl.opName,
      opType: fromCsv.opType ?? fromJsonl.opType,
      currentFreq: fromCsv.currentFreq ?? fromJsonl.currentFreq,
      ratedFreq: fromCsv.ratedFreq ?? fromJsonl.ratedFreq,
      pid: fromCsv.pid ?? fromJsonl.pid,
      blockDim: fromCsv.blockDim ?? fromJsonl.blockDim,
      mixBlockDim: fromCsv.mixBlockDim ?? fromJsonl.mixBlockDim,
      ...(taskDurationUs != null ? { taskDurationUs } : {}),
      durationBreakdown:
        taskDurationUs == null
          ? undefined
          : durationBreakdownFromOpInfo(
              taskDurationUs,
              fromJsonl.durationBreakdown?.communicationUs,
              fromJsonl.durationBreakdown?.overheadUs,
              fromJsonl.durationBreakdown?.overlapUs,
            ),
      aicFlops: fromJsonl.aicFlops,
      aivFlops: fromJsonl.aivFlops,
      aicFlopsTheoretical: fromJsonl.aicFlopsTheoretical,
      aivFlopsTheoretical: fromJsonl.aivFlopsTheoretical,
      gmBwTheoreticalGBs: fromJsonl.gmBwTheoreticalGBs,
      gmReadBw: fromJsonl.gmReadBw,
      gmWriteBw: fromJsonl.gmWriteBw,
      gmBwUsageRate: fromJsonl.gmBwUsageRate,
      parallelUtilization: fromJsonl.parallelUtilization,
      parallelBalance: fromJsonl.parallelBalance,
    },
    payloads,
  );
  // Prefer Product OpInfoSummary FLOPS when present; else interim ArithmeticUtilization.
  const computeCard =
    computeCardFromSummaryMetrics(summary) ??
    computeCardFromPayloads(
      payloadByName(payloads, ['ArithmeticUtilization.csv']),
      payloadByName(payloads, ['HardwareInfo.jsonl', 'hardwareinfo.jsonl']),
      summary,
    );
  const csvOperatorRows = operatorRowsFromOpBasicInfo(payloadByName(payloads, ['OpBasicInfo.csv']));
  const summaryHasRow = summary.opName != null
    || summary.opType != null
    || summary.taskDurationUs != null
    || summary.blockDim != null
    || summary.mixBlockDim != null;
  const operatorRows = csvOperatorRows.length > 0
    ? csvOperatorRows
    : summaryHasRow
      ? [
          {
            opName: summary.opName,
            opType: summary.opType,
            demangledName: signatureFromName(summary.opName),
            taskDurationUs: summary.taskDurationUs,
            blockDim: summary.blockDim,
            mixBlockDim: summary.mixBlockDim,
          },
        ]
      : [];
  const summaryPipes = summaryCategoryRows(summaryCategories, 'PipeUtilization');
  const summaryPipeOccupancy = pipeOccupancyFromRows(summaryPipes);
  const pipeOccupancy = (() => {
    // DATA-19 / DATA-28 / DATA-29 `All` scope: summary.jsonl `PipeUtilization` wins when present
    // (compute aggregate). Emulate production uses adaptEmulate; this cascade mainly serves
    // adaptPayloads + mixed packs. When hist projects for UI-55 详情, occupancy prefers hist
    // too (skip PipeUtilization.csv) — shared with adaptEmulate via `pipeOccupancyPreferHist`.
    if (summaryPipeOccupancy.length > 0) return summaryPipeOccupancy;
    const histPayloadBytes = histPayload;
    const pipesPayload = payloadByName(payloads, ['PipesUtilization.csv']);
    const utilDicts = {
      queueTypes: payloadByName(payloads, ['InstrQueueTypes.csv']),
      coreTypes: payloadByName(payloads, ['CoreTypes.csv']),
    };
    // Flat cascade mirroring adaptEmulate once summary is absent: hist → util.
    // When hist does not project for 详情, try compute PipeUtilization.csv first.
    if (!histTable) {
      const fromCsv = pipeOccupancyFromCsv(payloadByName(payloads, ['PipeUtilization.csv']));
      if (fromCsv.length > 0) return fromCsv;
    }
    return pipeOccupancyPreferHist(histPayloadBytes, pipesPayload, utilDicts);
  })();
  // DATA-60: a real per-path `*_bw_usage_rate(%)` cell outranks the GM fallback
  // even when it is far lower. The All scope reads the summary `Memory` category;
  // only when that category is absent (classic `.rep`) may the CSV path rates
  // speak, and the summary GM values then win before the CSV GM means under the
  // summary chip peak (DATA-19 `All` cascade).
  const speedMemoryBar =
    speedOfLightMemoryFromComputeRows(summaryMem, { allowGmFallback: false }) ??
    (summaryMem.length === 0
      ? speedOfLightMemoryFromComputeRows(memCsvRows, { allowGmFallback: false })
      : undefined) ??
    speedOfLightMemoryFromGm(
      summary.gmReadBw,
      summary.gmWriteBw,
      summary.gmBwTheoreticalGBs,
    ) ??
    speedOfLightMemoryFromComputeRows(memCsvRows, {
      // GM-only: a present summary `Memory` category must keep the CSV path
      // rates out even when every category cell is `NA`. The classic `.rep`
      // fallback must still honour the summary chip peak.
      peakGBs: summary.gmBwTheoreticalGBs,
      gmOnly: true,
    });
  // UI-55 assigns PipeUtilizationHist to emulate only: compute SOL pipes must agree with
  // the same block's PipeUtilization.csv row, so they read the summary category or that
  // CSV — never the hist projection the detail-panel cascade prefers.
  const solPipeOccupancy =
    summaryPipeOccupancy.length > 0
      ? summaryPipeOccupancy
      : pipeOccupancyFromCsv(payloadByName(payloads, ['PipeUtilization.csv']));
  const speedOfLight = speedOfLightModelFromBars([
    ...speedOfLightFromPipeOccupancy(solPipeOccupancy),
    speedMemoryBar,
  ]);
  return {
    summary,
    ...(operatorRows.length > 0 ? { operatorRows } : {}),
    pipeOccupancy,
    overviewSeries: overviewSeriesFromSampling(
      payloadByName(payloads, ['Sampling.json', 'sampling.json']),
    ),
    computeTables: compute.tables,
    memoryTables: memory.tables,
    csvTexts: { ...compute.texts, ...memory.texts },
    ...(bandwidthCards.length > 0 ? { bandwidthCards } : {}),
    ...(computeCard ? { computeCard } : {}),
    ...(roofline ? { roofline } : {}),
    ...(speedOfLight ? { speedOfLight } : {}),
    ...(hardwareDetails ? { hardwareDetails } : {}),
    ...(memoryTopology ? { memoryTopology } : {}),
    ...(performanceHints.length > 0 ? { performanceHints } : {}),
    ...(summaryCategories.length > 0 ? { summaryCategories } : {}),
  };
}

/** Empty analytics model for Chrome Trace–only loads (PROC-3). */
export function emptyReportViewModel(): ReportViewModel {
  return {
    summary: {},
    pipeOccupancy: [],
    overviewSeries: [],
    computeTables: [],
    memoryTables: [],
    csvTexts: {},
  };
}

/** HardwareInfo.jsonl categories (product source); else OpBasicInfo flat fields. */
function hardwareDetailsFromPayloads(payloads: Record<string, Uint8Array>): HardwareDetailsModel | undefined {
  const jsonl = payloadByName(payloads, ['HardwareInfo.jsonl', 'hardwareinfo.jsonl']);
  if (jsonl) {
    const sections = hardwareSectionsFromJsonl(decodeUtf8(jsonl));
    if (sections.length > 0) return { sections };
  }
  const op = payloadByName(payloads, ['OpBasicInfo.csv']);
  if (!op) return undefined;
  const { headers, rows } = parseCsv(decodeUtf8(op));
  const row = rows[0];
  if (!row) return undefined;
  const fields = headers
    .map((h) => ({ key: h, value: (row[h] ?? '').trim() }))
    .filter((f) => f.value !== '');
  if (fields.length === 0) return undefined;
  return {
    sections: [{ id: 'opBasicInfo', title: 'OpBasicInfo', fields }],
  };
}

function hardwareSectionsFromJsonl(text: string): HardwareSection[] {
  const sections: HardwareSection[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(lines[i]) as Record<string, unknown>;
    } catch {
      continue;
    }
    const category = String(obj.category ?? `section-${i}`);
    const fields = Object.entries(obj)
      .filter(([k]) => k !== 'category')
      .map(([key, value]) => ({
        key,
        value:
          value == null
            ? ''
            : Array.isArray(value)
              ? value.join(', ')
              : typeof value === 'object'
                ? JSON.stringify(value)
                : String(value),
      }))
      .filter((f) => f.value !== '');
    if (fields.length === 0) continue;
    sections.push({
      id: category.toLowerCase().replace(/\s+/g, '-'),
      title: category,
      fields,
    });
  }
  return sections;
}
function swimlaneFromClassicTraceJson(
  payloads: Record<string, Uint8Array>,
  pipes: PipeOccupancyItem[],
): SwimlaneModel | null {
  // Classic `.rep` `trace.json` stores genuine nanoseconds (Ascend producer convention).
  // Used only when no §11.14 catalog embed is present (DATA-56).
  const bytes = payloadByName(payloads, ['trace.json']);
  if (!bytes) {
    // Metrics-only pack: no timeline source. Return null so the caller renders
    // the aside without a swimlane instead of hard-erroring (VIEW_DATA_REQUIREMENTS).
    return null;
  }
  let trace: unknown;
  try {
    trace = JSON.parse(decodeUtf8(bytes)) as unknown;
  } catch (cause) {
    const embedName =
      Object.keys(payloads).find((k) => k.toLowerCase() === 'trace.json') ?? 'trace.json';
    throw new Error(`[profiling-report] adaptRep: ${embedName} is not valid JSON`, { cause });
  }
  const model = chromeTraceToSwimlane(trace, { sourceTimeUnit: 'ns' });
  // Util on flat names first (`laneColorKey` uses Core.*/PIPE suffix); nest keeps leaf util.
  // Nesting is producer opt-in (`nestCardTree` in trace.json) — never invent for arbitrary .rep.
  const withUtil = withPipeLaneUtilizations(model, pipes);
  return model.metadata?.nestCardTree === true
    ? nestCardTreeFromFlatCorePipes(withUtil)
    : withUtil;
}

/** Map parsed `.rep` embeds → swimlane + report view-models. */
export function adaptRep(parsed: ParsedRep): AdaptedReport {
  return adaptPayloads(parsed.payloads);
}

/** Map raw payloads (any container: `cann-rep` leaf or `npu-rep` leaf) → swimlane + report. */
export function adaptPayloads(payloads: Record<string, Uint8Array>): AdaptedReport {
  const reportModel = reportModelFromPayloads(payloads);
  const sourceCorrelation = adaptSourceCorrelation(payloads);
  if (sourceCorrelation && !sourceCorrelation.mock) {
    reportModel.sourceCorrelation = sourceCorrelation;
  }
  const heatLayout = payloadByName(payloads, [
    'MemoryHeatmapLayout.csv',
    'memoryheatmaplayout.csv',
  ]);
  const heatCells = payloadByName(payloads, [
    'MemoryHeatmapCells.csv',
    'memoryheatmapcells.csv',
  ]);
  const coreTypes = payloadByName(payloads, ['CoreTypes.csv', 'coretypes.csv']);
  const memoryHeatmap = memoryHeatmapFromTexts({
    'MemoryHeatmapLayout.csv': heatLayout ? decodeUtf8(heatLayout) : undefined,
    'MemoryHeatmapCells.csv': heatCells ? decodeUtf8(heatCells) : undefined,
    'CoreTypes.csv': coreTypes ? decodeUtf8(coreTypes) : undefined,
  });
  if (memoryHeatmap) reportModel.memoryHeatmap = memoryHeatmap;
  // §11.14 catalog (Communication / PipeTrace / SimtWarp) wins over classic trace.json.
  const catalog = buildTimelineTraceBundle(payloads, reportModel.pipeOccupancy);
  const swimlaneModel =
    catalog?.swimlaneModel ?? swimlaneFromClassicTraceJson(payloads, reportModel.pipeOccupancy);
  const capabilities: ReportCapability[] = [];
  // npu-compute §11.8: derive when points exist (host may still pass capabilities to override).
  if ((reportModel.roofline?.points.length ?? 0) > 0) capabilities.push('roofline');
  if (reportModel.hardwareDetails) capabilities.push('hardwareDetails');
  if (reportModel.memoryTopology) capabilities.push('memoryDiagram');
  if (memoryHeatmap) capabilities.push('memoryHeatmap');
  if (swimlaneModel && hasDependencies(swimlaneModel)) capabilities.push('dependencies');
  // UI-37: 源码 only when real source embeds adapted (no mock fallback).
  if (reportModel.sourceCorrelation) capabilities.push('sourceTab');
  // #177: Summary.jsonl PerformanceHints → 性能提示 dock (DATA-30 omit when empty).
  if ((reportModel.performanceHints?.length ?? 0) > 0) capabilities.push('performanceHints');
  return {
    swimlaneModel,
    reportModel,
    capabilities,
    ...(catalog
      ? {
          timelineTraces: catalog.timelineTraces,
          selectedTimelineTraceId: catalog.selectedTimelineTraceId,
          timelineTraceModels: catalog.timelineTraceModels,
        }
      : {}),
  };
}
