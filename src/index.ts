/**
 * Public library entry.
 *
 * Host-facing surface stays narrow: shell component, format loaders, and types.
 * Domain helpers and the imperative renderer remain available via deep imports
 * for advanced hosts and tests.
 */

import './ui/tokens.css';

export const LIBRARY_NAME = 'profiling-report' as const;

export {
  adaptChromeTrace,
  adaptCompute,
  adaptEmulate,
  adaptPayloads,
  adaptRep,
  adaptSourceCorrelation,
  applyResolvedSourceText,
  configurePcSamplingSql,
  ensurePcSamplingSql,
  chromeTraceToSwimlane,
  isMissingSourceEmbed,
  mockSourceCorrelation,
  modelNeedsSourceResolve,
  resolveMissingSourceFiles,
  sourceBasename,
  sourceResolveRequests,
  workspaceSourceResolver,
  coreNameToPipeSide,
  csvTableFromPipeUtilizationHist,
  emptyReportViewModel,
  isEmulateLeaf,
  isNpuRep,
  isNestedNpuArchive,
  isNpuRep160,
  isNestedNpuArchive160,
  loadReportSource,
  NPU_REP_TYPE_NESTED,
  NPU_TYPE_NESTED_ARCHIVE,
  npuArchiveStem,
  parseNpuRep,
  parseNpuRep160,
  parseRep,
  pipeOccupancyFromHist,
  pipeOccupancyFromPipesUtilization,
  pipeOccupancyPreferHist,
} from './adapters';

export {
  compareReportSummaries,
  compareReportsDetailed,
  type ComparisonAnomaly,
  type ComparisonDirection,
  type ComparisonMetric,
  type ComparisonMetricKind,
  type ComparisonSuggestion,
  type ReportComparisonDetails,
  type ReportComparisonSummary,
  type ReportSideSummary,
} from './compareSummary';

export type * from './domain/types';
export type {
  PickSourceWorkspace,
  ResolveSourceFile,
  ResolveSourceFileRequest,
  SourceWorkspaceFile,
  SourceWorkspacePick,
} from './adapters';
export {
  DEFAULT_DEPENDENCY_DEPTH,
  MAX_DEPENDENCY_DEPTH,
  normalizeDependencyDepth,
} from './domain/types';

export { newBaselineId } from './domain/baselineId';
export { createBaselinesHost } from './host/baselinesHost';
export type { BaselinesHost } from './host/baselinesHost';

export { buildCannbotPayload, CANNBOT_PROMPT } from './domain/cannbot';
export type {
  CannbotBaselineContext,
  CannbotPayload,
  CannbotReferenceContext,
  CannbotReportMeta,
  CannbotScope,
  CannbotSessionState,
  CannbotSessions,
  CannbotSessionStatus,
} from './domain/cannbot';

export { default as ProfilingReport } from './ui/ProfilingReport/ProfilingReport.vue';
export { DEFAULT_USER_GUIDE_URL } from './ui/userGuide';
export {
  DEFAULT_HTML_EXPORT_TEMPLATE_URL,
  htmlExportFileName,
  stitchHtmlReport,
} from './export/stitchHtmlReport';
