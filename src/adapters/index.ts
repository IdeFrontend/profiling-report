export { parseRep } from './parseRep';
export {
  isNpuRep,
  isNestedNpuArchive,
  npuArchiveStem,
  parseNpuRep,
  NPU_TYPE_NESTED_ARCHIVE,
} from './parseNpuRep';
export {
  isNpuRep160,
  isNestedNpuArchive160,
  parseNpuRep160,
  NPU_REP_TYPE_NESTED,
} from './parseNpuRep160';
export {
  adaptRep,
  adaptPayloads,
  bandwidthCardsFromRows,
  categoryRow,
  computeCardFromRows,
  emptyReportViewModel,
  overviewSeriesFromSampling,
  pipeOccupancyFromRows,
  rooflineFromRows,
  summaryCategoryRows,
} from './adaptRep';
/** Compute profile entry (alias of today's adaptPayloads). */
export { adaptPayloads as adaptCompute } from './adaptRep';
export {
  speedOfLightFromPipeOccupancy,
  speedOfLightFromRows,
  speedOfLightMemoryFromComputeRows,
  speedOfLightMemoryFromGm,
  speedOfLightMemoryFromRooflineTexts,
  speedOfLightModelFromBars,
} from './speedOfLight';
export type {
  SpeedOfLightMemoryOptions,
  SpeedOfLightRooflineTexts,
} from './speedOfLight';
export {
  adaptEmulate,
  isEmulateLeaf,
  readEmulateManifest,
  mergeCounterTracksFromTrace,
  counterProcessesFromTrace,
  numericCounterArgs,
  formatCounterArgValue,
  counterTipRows,
  mergeAiCoreUtilizationCard,
  aiCoreUtilizationThreadsFromPayloads,
  parseCoveragePercent,
  AICORE_UTIL_CARD_NAME,
  AICORE_UTIL_Y_MAX,
  mergeSubCoreUtilization,
  samplesToUtilCounterPoints,
  unitUtilizationThreadsFromPayloads,
  SUBCORE_UTIL_CARD_ID,
  SUBCORE_UTIL_CARD_NAME,
  SUBCORE_UTIL_Y_MAX,
} from './adaptEmulate';
export { topologyFromArchDiagramMetrics } from './emulateMemoryTopology';
export { memoryHeatmapFromTexts } from './emulateMemoryHeatmap';
export type { ArchDiagramMetricMode } from './emulateMemoryTopology';
export {
  ARCH_DIAGRAM_METRIC_MODES,
  ARCH_DIAGRAM_DEFAULT_METRIC_MODE,
  ARCH_DIAGRAM_EDGE_MAP,
  ARCH_DIAGRAM_L2_PEAK_PARAM,
  ARCH_DIAGRAM_UNPLATED_HTML_BASES,
  archDiagramCsvFromTexts,
  combineArchDiagramValues,
} from './emulateMemoryTopology';
export { buildMemoryTopology, buildMemoryTopologyFromCategories } from './memoryTopology';
export { chromeTraceToSwimlane } from './chromeTraceToSwimlane';
export { loadReportSource, adaptChromeTrace } from './loadReportSource';
export {
  coreNameToPipeSide,
  csvTableFromPipeUtilizationHist,
  pipeOccupancyFromHist,
  pipeOccupancyFromPipesUtilization,
  pipeOccupancyPreferHist,
} from './pipeOccupancyEmulate';
export {
  adaptSourceCorrelation,
  SOURCE_CORRELATION_EMBED_NAMES,
} from './sourceCorrelation/adaptSourceCorrelation';
export { mockSourceCorrelation } from './sourceCorrelation/mockSourceCorrelation';
export {
  configurePcSamplingSql,
  ensurePcSamplingSql,
  isPcSamplingSqlReady,
  readPcSamplingDb,
  readPcSamplingDbSync,
  type PcSamplingRow,
} from './sourceCorrelation/readPcSamplingDb';
export {
  adaptComputeSourceCorrelation,
  hasComputeSourcePack,
  COMPUTE_SOURCE_EMBED_NAMES,
} from './sourceCorrelation/adaptComputeSourceCorrelation';
export {
  adaptEmulateSourceCorrelation,
  hasEmulateSourcePack,
  EMULATE_SOURCE_EMBED_NAMES,
} from './sourceCorrelation/adaptEmulateSourceCorrelation';
export {
  MISSING_SOURCE_EMBED_PREFIX,
  isMissingSourceEmbed,
  fileNeedsSourceResolve,
  applyResolvedSourceText,
  modelNeedsSourceResolve,
  resolveMissingSourceFiles,
  sourceBasename,
  sourceResolveRequests,
  workspaceSourceResolver,
  type PickSourceWorkspace,
  type ResolveSourceFile,
  type ResolveSourceFileRequest,
  type SourceWorkspaceFile,
  type SourceWorkspacePick,
} from './sourceCorrelation/resolveSourceFile';
