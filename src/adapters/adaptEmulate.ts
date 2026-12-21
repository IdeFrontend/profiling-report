/**
 * Emulate profile adapter — map npu_emulate leaf embeds into AdaptedReport.
 * @see docs/formats/ADAPTERS.md
 * @see specs/core/adapt-emulate.spec.md
 */

import type {
  AdaptedReport,
  CsvTableModel,
  PerformanceHintItem,
  ReportCapability,
  ReportViewModel,
  SwimlaneModel,
  TimelineTraceOption,
} from '../domain/types';
import { hasDependencies } from '../domain/dependencies';
import { laneColorTheme } from '../domain/laneColors';
import { chromeTraceToSwimlane } from './chromeTraceToSwimlane';
import { emptyReportViewModel } from './adaptRep';
import { topologyFromArchDiagramMetrics } from './emulateMemoryTopology';
import { memoryHeatmapFromTexts } from './emulateMemoryHeatmap';
import { mergeCounterTracksFromTrace } from './counterTracksEmulate';
import { mergeAiCoreUtilizationCard } from './aicoreUtilizationEmulate';
import { mergeSubCoreUtilization } from './unitUtilizationEmulate';
import { parseCsv } from './parseCsv';
import {
  csvTableFromPipeUtilizationHist,
  idNameMap,
  pipeOccupancyPreferHist,
} from './pipeOccupancyEmulate';
import { withPipeLaneUtilizations } from './withPipeLaneUtilizations';
import { adaptSourceCorrelation } from './sourceCorrelation/adaptSourceCorrelation';
import { rooflineFromEmulateTexts } from './rooflineEmulate';
import { speedOfLightFromSources } from './speedOfLight';
import { buildTimelineTraceBundle } from './timelineTraces';
import { nestEmulateHardwareTree } from '../domain/swimTree';

export {
  pipeOccupancyFromHist,
  pipeOccupancyFromPipesUtilization,
  pipeOccupancyPreferHist,
} from './pipeOccupancyEmulate';
export {
  mergeCounterTracksFromTrace,
  counterProcessesFromTrace,
  numericCounterArgs,
  formatCounterArgValue,
  counterTipRows,
} from './counterTracksEmulate';
export {
  mergeAiCoreUtilizationCard,
  aiCoreUtilizationThreadsFromPayloads,
  parseCoveragePercent,
  AICORE_UTIL_CARD_NAME,
  AICORE_UTIL_Y_MAX,
} from './aicoreUtilizationEmulate';
export {
  mergeSubCoreUtilization,
  samplesToUtilCounterPoints,
  unitUtilizationThreadsFromPayloads,
  SUBCORE_UTIL_CARD_ID,
  SUBCORE_UTIL_CARD_NAME,
  SUBCORE_UTIL_Y_MAX,
} from './unitUtilizationEmulate';

/** Producer `manifest.json` only ([PROC-8]). */
const MANIFEST_NAMES = ['manifest.json', 'Manifest.json'];
const PIPE_TRACE_NAMES = ['PipeTrace.json', 'pipetrace.json'];
const KERNEL_INFO_NAMES = ['KernelInfo.csv', 'kernelinfo.csv'];
const PIPES_UTIL_NAMES = ['PipesUtilization.csv', 'pipesutilization.csv'];
const PIPE_HIST_NAMES = ['PipeUtilizationHist.csv', 'pipeutilizationhist.csv'];
const INSTR_QUEUE_TYPE_NAMES = ['InstrQueueTypes.csv', 'instrqueuetypes.csv'];
const CORE_TYPE_NAMES = ['CoreTypes.csv', 'coretypes.csv'];
const ARCH_DIAGRAM_NAMES = ['ArchDiagramMetrics.csv', 'archdiagrammetrics.csv'];
const HEATMAP_LAYOUT_NAMES = ['MemoryHeatmapLayout.csv', 'memoryheatmaplayout.csv'];
const HEATMAP_CELLS_NAMES = ['MemoryHeatmapCells.csv', 'memoryheatmapcells.csv'];
const HINT_MESSAGES_NAMES = ['HintMessages.csv', 'hintmessages.csv'];
const HINT_TYPES_NAMES = ['HintTypes.csv', 'hinttypes.csv'];
const INSTRUCTION_HINTS_NAMES = ['InstructionHints.csv', 'instructionhints.csv'];
const KERNEL_HINTS_NAMES = ['KernelHints.csv', 'kernelhints.csv'];
const SOURCE_LINE_HINTS_NAMES = ['SourceLineHints.csv', 'sourcelinehints.csv'];
const ANALYSIS_STATE_NAMES = ['AnalysisState.csv', 'analysisstate.csv'];
const ROOFLINE_POINTS_NAMES = ['RooflinePoints.csv', 'rooflinepoints.csv'];
const ROOFLINE_COMPUTE_PEAKS_NAMES = ['RooflineComputePeaks.csv', 'rooflinecomputepeaks.csv'];
const ROOFLINE_BANDWIDTH_PEAKS_NAMES = [
  'RooflineBandwidthPeaks.csv',
  'rooflinebandwidthpeaks.csv',
];
const SPEED_OF_LIGHT_DATA_NAMES = [
  'SpeedOfLightData.csv',
  'speedoflightdata.csv',
];
const ROOFLINE_JSON_NAMES = ['roofline.json', 'Roofline.json'];

/** Hub object names that identify an npu_emulate CSV export catalog. */
const EXPORT_CATALOG_HUBS = new Set(['ExecutedInstructions', 'KernelInfo', 'AnalysisState']);

type EmulateTracePayload = {
  bytes: Uint8Array;
  name: string;
  coreByPid: Map<string, number>;
};

function coreIndexFromFileName(name: string): number | undefined {
  const m = name.match(/core[_-]?(\d+)/i);
  return m ? Number(m[1]) : undefined;
}

function collectPids(bytes: Uint8Array): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(bytes));
  } catch {
    return [];
  }
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const events = Array.isArray(parsed)
    ? parsed
    : Array.isArray(obj?.traceEvents)
      ? (obj!.traceEvents as unknown[])
      : [];
  const pids = new Set<string>();
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const pid = pidAsNumber((raw as { pid?: unknown }).pid);
    if (pid != null) pids.add(String(pid));
  }
  return [...pids];
}

/**
 * Prefer PipeTrace.json; else merge every `*_tracing_report_*.json` (npu_emulate native).
 * Skips critical_path reports. Multiple native cores are concatenated with remapped pids.
 * `coreByPid` keeps the filename core index — it is not inside the trace JSON.
 */
function findEmulateTracePayload(
  payloads: Record<string, Uint8Array>,
): EmulateTracePayload | undefined {
  const preferred = payloadEntry(payloads, PIPE_TRACE_NAMES);
  if (preferred) return { ...preferred, coreByPid: new Map() };
  const native = Object.keys(payloads)
    .filter(
      (n) =>
        /tracing[_-]?report/i.test(n) &&
        /\.json$/i.test(n) &&
        !/critical[_-]?path/i.test(n),
    )
    .sort((a, b) => {
      const ai = a.match(/core[_-]?(\d+)/i);
      const bi = b.match(/core[_-]?(\d+)/i);
      const an = ai ? Number(ai[1]) : Number.POSITIVE_INFINITY;
      const bn = bi ? Number(bi[1]) : Number.POSITIVE_INFINITY;
      return an - bn || a.localeCompare(b);
    });
  if (native.length === 0) return undefined;
  if (native.length === 1) {
    const name = native[0]!;
    const core = coreIndexFromFileName(name);
    const coreByPid = new Map<string, number>();
    if (core != null) {
      for (const pid of collectPids(payloads[name]!)) coreByPid.set(pid, core);
    }
    return { bytes: payloads[name]!, name, coreByPid };
  }
  const merged = mergeNativeChromeTraces(payloads, native);
  return { bytes: merged.bytes, name: native.join('+'), coreByPid: merged.coreByPid };
}

/** Coerce Chrome Trace pid (number or numeric string) to a finite number. */
function pidAsNumber(pid: unknown): number | undefined {
  if (typeof pid === 'number' && Number.isFinite(pid)) return pid;
  if (typeof pid === 'string' && pid.trim() !== '') {
    const n = Number(pid);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/**
 * Concatenate Chrome Trace Event lists from several native core reports.
 * Remap pids so cores that reuse pid 0 stay distinct, and record remapped pid → core index.
 */
function mergeNativeChromeTraces(
  payloads: Record<string, Uint8Array>,
  names: string[],
): { bytes: Uint8Array; coreByPid: Map<string, number> } {
  const mergedEvents: Record<string, unknown>[] = [];
  const coreByPid = new Map<string, number>();
  let displayTimeUnit: string | undefined;
  let pidOffset = 0;
  for (const name of names) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeUtf8(payloads[name]));
    } catch {
      throw new Error(`[profiling-report] adaptEmulate: ${name} is not valid JSON`);
    }
    const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    const events = Array.isArray(parsed)
      ? parsed
      : Array.isArray(obj?.traceEvents)
        ? (obj!.traceEvents as unknown[])
        : null;
    if (!events) {
      throw new Error(
        `[profiling-report] adaptEmulate: ${name} must be Chrome Trace JSON (traceEvents[])`,
      );
    }
    if (typeof obj?.displayTimeUnit === 'string' && displayTimeUnit == null) {
      displayTimeUnit = obj.displayTimeUnit;
    }
    const core = coreIndexFromFileName(name) ?? 0;
    let localMaxPid = 0;
    for (const raw of events) {
      if (!raw || typeof raw !== 'object') continue;
      const e = { ...(raw as Record<string, unknown>) };
      const pid = pidAsNumber(e.pid);
      if (pid != null) {
        localMaxPid = Math.max(localMaxPid, pid);
        const remapped = pid + pidOffset;
        e.pid = remapped;
        coreByPid.set(String(remapped), core);
      }
      mergedEvents.push(e);
    }
    pidOffset += localMaxPid + 1;
  }
  const out: Record<string, unknown> = { traceEvents: mergedEvents };
  if (displayTimeUnit != null) out.displayTimeUnit = displayTimeUnit;
  return { bytes: new TextEncoder().encode(JSON.stringify(out)), coreByPid };
}

/**
 * KernelInfo identity for the tab-strip brand (`summary.opName`).
 * Card folder under Simulator stays `Card0` (UI-71); aside cards/meta stay off (DATA-47).
 */
function opNameFromKernelInfo(payloads: Record<string, Uint8Array>): string | undefined {
  const raw = payloadByName(payloads, KERNEL_INFO_NAMES);
  if (!raw) return undefined;
  const { rows } = parseCsv(decodeUtf8(raw));
  for (const row of rows) {
    const key = (row.KernelInfoAttr ?? row.kernelinfoattr ?? '').trim().toLowerCase();
    const val = (row.KernelInfoVal ?? row.kernelinfoval ?? '').trim();
    if (
      (key === 'name' ||
        key === 'op_name' ||
        key === 'op name' ||
        key === 'kernel_name' ||
        key === 'kernel name') &&
      val
    ) {
      return val;
    }
  }
  return undefined;
}

/** Detection marker only — no unused producer/tick fields (YAGNI). */
export interface EmulateManifest {
  profile: string;
  schemaVersion: number;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function payloadEntry(
  payloads: Record<string, Uint8Array>,
  names: string[],
): { bytes: Uint8Array; name: string } | undefined {
  for (const name of names) {
    if (payloads[name]) return { bytes: payloads[name], name };
    const found = Object.keys(payloads).find((k) => k.toLowerCase() === name.toLowerCase());
    if (found) return { bytes: payloads[found], name: found };
  }
  return undefined;
}

function payloadByName(
  payloads: Record<string, Uint8Array>,
  names: string[],
): Uint8Array | undefined {
  return payloadEntry(payloads, names)?.bytes;
}

function isExportCatalog(obj: Record<string, unknown>): boolean {
  if (!Array.isArray(obj.objects) || obj.objects.length === 0) return false;
  return obj.objects.some(
    (entry) =>
      entry != null &&
      typeof entry === 'object' &&
      typeof (entry as { name?: unknown }).name === 'string' &&
      EXPORT_CATALOG_HUBS.has((entry as { name: string }).name),
  );
}

/** True when leaf payloads include a valid emulate `manifest.json`. */
export function isEmulateLeaf(payloads: Record<string, Uint8Array>): boolean {
  return readEmulateManifest(payloads) != null;
}

/**
 * Read emulate marker from `manifest.json`.
 * Accepts thin `{ profile: "emulate", schemaVersion }` or export-catalog `{ objects: [...] }` with a hub table.
 * Parse/shape failures return `null` so leaf dispatch can fall through to compute adapt.
 */
export function readEmulateManifest(
  payloads: Record<string, Uint8Array>,
): EmulateManifest | null {
  const raw = payloadByName(payloads, MANIFEST_NAMES);
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(raw));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;

  if (obj.profile === 'emulate') {
    if (typeof obj.schemaVersion !== 'number' || !Number.isFinite(obj.schemaVersion)) {
      return null;
    }
    return { profile: 'emulate', schemaVersion: obj.schemaVersion };
  }

  // profile present but not emulate → not our leaf (e.g. mistaken compute marker)
  if (typeof obj.profile === 'string') return null;

  if (isExportCatalog(obj)) {
    return { profile: 'emulate', schemaVersion: 1 };
  }

  return null;
}

/**
 * Join the five performance-hint CSVs into `PerformanceHintItem[]` (M4
 * 性能提示 dock; docs/views/performance-hints.md). Rows whose `HintMsgId`
 * does not resolve to a message are skipped; when the join is empty the
 * caller omits the field and the capability ([DATA-30]). `HintPassed` is
 * ignored (all 1 on gelu). CSV order is preserved (instruction →
 * source-line → kernel, matching the gelu pack).
 */
function performanceHintsFromPayloads(
  payloads: Record<string, Uint8Array>,
): PerformanceHintItem[] {
  const messages = idNameMap(payloadByName(payloads, HINT_MESSAGES_NAMES), [
    'HintMsgId',
    'HintMsgText',
  ]);
  const types = idNameMap(payloadByName(payloads, HINT_TYPES_NAMES), [
    'HintTypeId',
    'HintTypeName',
  ]);

  const hints: PerformanceHintItem[] = [];
  const pushRows = (
    payload: Uint8Array | undefined,
    origin: PerformanceHintItem['origin'],
  ): void => {
    if (!payload) return;
    const { rows } = parseCsv(decodeUtf8(payload));
    for (const row of rows) {
      const msgId = (row.HintMsgId ?? '').trim();
      const message = messages.get(msgId);
      if (!message) continue;
      const item: PerformanceHintItem = { message, origin };
      const typeName = types.get((row.HintTypeId ?? '').trim());
      if (typeName) item.typeName = typeName;
      if (origin === 'instruction') {
        const pc = (row.PC ?? '').trim();
        if (pc) item.pc = pc;
      } else if (origin === 'sourceLine') {
        const sourceLineId = (row.SourceLineId ?? '').trim();
        if (sourceLineId) item.sourceLineId = sourceLineId;
      }
      hints.push(item);
    }
  };

  pushRows(payloadByName(payloads, INSTRUCTION_HINTS_NAMES), 'instruction');
  pushRows(payloadByName(payloads, SOURCE_LINE_HINTS_NAMES), 'sourceLine');
  pushRows(payloadByName(payloads, KERNEL_HINTS_NAMES), 'kernel');
  return hints;
}

function csvTableFromPayload(
  payloads: Record<string, Uint8Array>,
  names: string[],
): CsvTableModel | undefined {
  const entry = payloadEntry(payloads, names);
  if (!entry) return undefined;
  const { headers, rows } = parseCsv(decodeUtf8(entry.bytes));
  if (headers.length === 0) return undefined;
  return { fileName: entry.name, headers, rows, blockIds: [] };
}

/**
 * Adapt an emulate-profile leaf (marker already validated or present).
 * Does not invent compute-shaped metric CSVs (DATA-45).
 * Pass `manifest` from detection to avoid a second parse.
 */
export function adaptEmulate(
  payloads: Record<string, Uint8Array>,
  manifest?: EmulateManifest | null,
): AdaptedReport {
  const resolved = manifest ?? readEmulateManifest(payloads);
  if (!resolved) {
    throw new Error(
      '[profiling-report] adaptEmulate: manifest.json (emulate profile or export catalog) required',
    );
  }

  const opName = opNameFromKernelInfo(payloads);
  const summary = opName ? { opName } : {};

  const pipeOccupancy = pipeOccupancyPreferHist(
    payloadByName(payloads, PIPE_HIST_NAMES),
    payloadByName(payloads, PIPES_UTIL_NAMES),
    {
      queueTypes: payloadByName(payloads, INSTR_QUEUE_TYPE_NAMES),
      coreTypes: payloadByName(payloads, CORE_TYPE_NAMES),
    },
  );

  // Trace optional: §11.14 catalog (PipeTrace / Communication / AicoreOccupancy / SimtWarp) when
  // present; else PipeTrace.json or native core_*_tracing_report_*.json merge.
  // Absent → null swimlane; corrupt → throw. Values are µs (DATA-46); override
  // misleading displayTimeUnit:"ns" on native emulate traces.
  let swimlaneModel: SwimlaneModel | null = null;
  let counterTraceJson: unknown | null = null;
  let traceSource: EmulateTracePayload | undefined;
  /** Producer basename of the native fallback trace (`a+b` when cores are merged). */
  let nativeTraceName: string | null = null;
  const catalog = buildTimelineTraceBundle(payloads, pipeOccupancy);
  if (catalog) {
    swimlaneModel = catalog.swimlaneModel;
  } else {
    traceSource = findEmulateTracePayload(payloads);
    if (traceSource) {
      nativeTraceName = traceSource.name;
      try {
        counterTraceJson = JSON.parse(decodeUtf8(traceSource.bytes));
      } catch {
        throw new Error(
          `[profiling-report] adaptEmulate: ${traceSource.name} is not valid JSON`,
        );
      }
      swimlaneModel = withPipeLaneUtilizations(
        chromeTraceToSwimlane(counterTraceJson, { sourceTimeUnit: 'us' }),
        pipeOccupancy,
      );
    }
  }

  // DATA-57 / #180 / #181: decorate every catalog swim model so CounterTracks, AICore Card,
  // and Sub-Core bars survive `onTimelineTraceChange` (selected-only merge is not enough).
  if (swimlaneModel && counterTraceJson == null) {
    traceSource = findEmulateTracePayload(payloads);
    if (traceSource) {
      try {
        counterTraceJson = JSON.parse(decodeUtf8(traceSource.bytes));
      } catch {
        throw new Error(
          `[profiling-report] adaptEmulate: ${traceSource.name} is not valid JSON`,
        );
      }
    }
  }

  // CounterTracks come from PipeTrace/native Trace bytes — attach only to the selected
  // catalog model (Communication / occupancy / warp must not inherit PipeTrace ph:C).
  // AICore + Sub-Core are pack-level cards and must survive every timeline switch.
  // After extras, fold parsed emulate names into Simulator → Card → Core → Unit → Pipe → Slot (UI-71).
  const decorateSwimExtras = (
    model: SwimlaneModel | null,
    withCounters: boolean,
  ): SwimlaneModel | null => {
    let m = model;
    if (withCounters && m && counterTraceJson != null) {
      m = mergeCounterTracksFromTrace(m, counterTraceJson, {
        sourceTimeUnit: 'us',
        laneColorTheme: laneColorTheme(),
      });
    }
    // #180 / DATA-60: AICore coverage Card (JSON preferred, else Occupancy CSV).
    if (m) m = mergeAiCoreUtilizationCard(m, payloads);
    // #181: Sub-Core utilization CounterTrack Card (UnitUtilization.csv → step-after).
    if (m) m = mergeSubCoreUtilization(m, payloads);
    if (m) {
      m = nestEmulateHardwareTree(m, {
        coreByPid: traceSource?.coreByPid,
        cardName: 'Card0',
      });
    }
    return m;
  };

  let timelineTraceModelsDecorated = catalog?.timelineTraceModels;
  if (timelineTraceModelsDecorated) {
    const sel = catalog!.selectedTimelineTraceId;
    const next: Record<string, SwimlaneModel> = {};
    for (const [id, model] of Object.entries(timelineTraceModelsDecorated)) {
      next[id] = decorateSwimExtras(model, id === sel) ?? model;
    }
    timelineTraceModelsDecorated = next;
    swimlaneModel = (sel && next[sel]) || decorateSwimExtras(swimlaneModel, true);
  } else {
    swimlaneModel = decorateSwimExtras(swimlaneModel, true);
  }

  // UI-55: prefer projected hist (aic_/aiv0_/aiv1_ *_ratio); omit raw PipesUtilization when hist exists.
  const computeTables: CsvTableModel[] = [];
  const histPayload = payloadByName(payloads, PIPE_HIST_NAMES);
  const histTable = csvTableFromPipeUtilizationHist(histPayload);
  if (histTable) {
    computeTables.push(histTable);
  } else {
    const pipesTable = csvTableFromPayload(payloads, PIPES_UTIL_NAMES);
    if (pipesTable) computeTables.push(pipesTable);
  }

  const memoryTables: CsvTableModel[] = [];
  const archTable = csvTableFromPayload(payloads, ARCH_DIAGRAM_NAMES);
  if (archTable) memoryTables.push(archTable);

  const csvTexts: Record<string, string> = {};
  for (const name of [
    ...PIPES_UTIL_NAMES,
    ...PIPE_HIST_NAMES,
    ...KERNEL_INFO_NAMES,
    ...ARCH_DIAGRAM_NAMES,
    ...ANALYSIS_STATE_NAMES,
    ...ROOFLINE_POINTS_NAMES,
    ...ROOFLINE_COMPUTE_PEAKS_NAMES,
    ...ROOFLINE_BANDWIDTH_PEAKS_NAMES,
    // RooflineMetadata is not read by the mapper (DATA-57a); omit from csvTexts.
    ...ROOFLINE_JSON_NAMES,
  ]) {
    const p = payloadByName(payloads, [name]);
    if (p) csvTexts[name] = decodeUtf8(p);
  }

  const archBytes = payloadByName(payloads, ARCH_DIAGRAM_NAMES);
  const memoryTopology = topologyFromArchDiagramMetrics(
    archBytes ? decodeUtf8(archBytes) : undefined,
  );

  // §11.2.3.2 heat grid; Layout+Cells only (DATA-50). Omitted when nothing is drawable (DATA-30).
  const layoutBytes = payloadByName(payloads, HEATMAP_LAYOUT_NAMES);
  const cellsBytes = payloadByName(payloads, HEATMAP_CELLS_NAMES);
  const coreTypeBytes = payloadByName(payloads, CORE_TYPE_NAMES);
  const memoryHeatmap = memoryHeatmapFromTexts({
    'MemoryHeatmapLayout.csv': layoutBytes ? decodeUtf8(layoutBytes) : undefined,
    'MemoryHeatmapCells.csv': cellsBytes ? decodeUtf8(cellsBytes) : undefined,
    'CoreTypes.csv': coreTypeBytes ? decodeUtf8(coreTypeBytes) : undefined,
  });

  const performanceHints = performanceHintsFromPayloads(payloads);

  const sourceCorrelation = adaptSourceCorrelation(payloads);

  // DATA-57a: Roofline*.csv (AnalysisState-gated) → shared RooflinePanel VM.
  // Reuse csvTexts already decoded above (no second UTF-8 pass).
  const pickText = (names: string[]) => {
    for (const n of names) if (csvTexts[n]) return csvTexts[n];
    return undefined;
  };
  const roofline = rooflineFromEmulateTexts({
    analysisState: pickText(ANALYSIS_STATE_NAMES),
    pointsCsv: pickText(ROOFLINE_POINTS_NAMES),
    computeCsv: pickText(ROOFLINE_COMPUTE_PEAKS_NAMES),
    bandwidthCsv: pickText(ROOFLINE_BANDWIDTH_PEAKS_NAMES),
    json: pickText(ROOFLINE_JSON_NAMES),
  });
  // DATA-65 / #384: SOL is the producer's own `SpeedOfLightData.csv` table —
  // never derived from pipe occupancy or the Roofline CSVs. The packed
  // AnalysisState gates a stale snapshot (absent still adapts).
  const solPayload = payloadEntry(payloads, SPEED_OF_LIGHT_DATA_NAMES);
  const speedOfLight = speedOfLightFromSources({
    dataCsv: solPayload ? decodeUtf8(solPayload.bytes) : undefined,
    analysisState: pickText(ANALYSIS_STATE_NAMES),
  });

  const reportModel: ReportViewModel = {
    ...emptyReportViewModel(),
    profile: 'emulate',
    summary,
    pipeOccupancy,
    computeTables,
    memoryTables,
    csvTexts,
    ...(sourceCorrelation && !sourceCorrelation.mock ? { sourceCorrelation } : {}),
    ...(memoryTopology ? { memoryTopology } : {}),
    ...(memoryHeatmap ? { memoryHeatmap } : {}),
    ...(performanceHints.length > 0 ? { performanceHints } : {}),
    ...(roofline ? { roofline } : {}),
    ...(speedOfLight ? { speedOfLight } : {}),
  };

  const capabilities: ReportCapability[] = [];
  if (hasDependencies(swimlaneModel)) capabilities.push('dependencies');
  if (memoryTopology) capabilities.push('archDiagram');
  if (memoryHeatmap) capabilities.push('memoryHeatmap');
  if (performanceHints.length > 0) capabilities.push('performanceHints');
  if (roofline && roofline.points.length > 0) capabilities.push('roofline');
  // UI-37: 源码 only when a real Source pack adapted (no mock fallback).
  if (reportModel.sourceCorrelation) capabilities.push('sourceTab');

  // mergeCounterTracksFromTrace returns a new model. The catalog map still
  // holds the pre-merge object, and the trace selector installs that object.
  // Prefer fully decorated catalog entries; keep selected identical to swimlaneModel.
  // Without a catalog the native producer trace is the pipe trace, exposed as the
  // one 流水视图显示 row so the toolbar control stays visible (#336).
  const nativeTraces: TimelineTraceOption[] | undefined =
    !catalog && swimlaneModel && nativeTraceName
      ? [{ id: 'pipeTrace', embedName: nativeTraceName }]
      : undefined;
  const timelineTraces = catalog?.timelineTraces ?? nativeTraces;
  const selectedTimelineTraceId =
    catalog?.selectedTimelineTraceId ?? (nativeTraces ? 'pipeTrace' : undefined);
  const timelineTraceModels =
    timelineTraceModelsDecorated ??
    (catalog && swimlaneModel
      ? {
          ...catalog.timelineTraceModels,
          [catalog.selectedTimelineTraceId]: swimlaneModel,
        }
      : catalog?.timelineTraceModels ??
        (nativeTraces && swimlaneModel ? { pipeTrace: swimlaneModel } : undefined));

  return {
    swimlaneModel,
    reportModel,
    capabilities,
    ...(timelineTraces && selectedTimelineTraceId && timelineTraceModels
      ? { timelineTraces, selectedTimelineTraceId, timelineTraceModels }
      : {}),
  };
}
