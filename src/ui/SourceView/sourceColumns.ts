import type { SourceFileModel, SourceMetricsColumn } from '../../domain/types';
import { t, type MessageKey } from '../../i18n';

const SOURCE_COLUMN_LABEL_KEYS: Record<string, MessageKey> = {
  address: 'sourceColumnAddress',
  assembly: 'sourceColumnAssembly',
  instructionsExecuted: 'sourceColumnInstructionsExecuted',
  executionCount: 'sourceColumnInstructionsExecuted',
  samplingStall: 'sourceColumnSamplingStall',
  warpOccupancy: 'sourceColumnWarpOccupancy',
  simdStallSampling: 'sourceColumnSimdStallSampling',
  tickCount: 'sourceColumnInstructionTicks',
  relTime: 'sourceColumnRelativeTime',
  vectorUtilization: 'sourceColumnVectorUtilization',
  cacheLineCount: 'sourceColumnCacheLineCount',
  cacheLineUtilization: 'sourceColumnCacheLineUtilization',
  ubBankConflict: 'sourceColumnUbBankConflict',
  activeThreads: 'sourceColumnActiveThreads',
  ubCrossInstructionBankConflicts: 'sourceColumnCrossInstructionBankConflicts',
};

const SOURCE_NAV_LABEL_KEYS: Record<string, MessageKey> = {
  instructionsExecuted: 'sourceNavInstructionsExecuted',
  executionCount: 'sourceNavInstructionsExecuted',
};

/** Localized Source/SASS header or Navigate By label (1230 v215 design). */
export function sourceColumnLabel(
  column: Pick<SourceMetricsColumn, 'id' | 'label'>,
  locale?: string,
  forNavigate = false,
): string {
  const key = (forNavigate ? SOURCE_NAV_LABEL_KEYS[column.id] : undefined)
    ?? SOURCE_COLUMN_LABEL_KEYS[column.id];
  return key ? t(key, locale) : column.label;
}

/**
 * True when at least one row reports a value for this column. A recorded
 * numeric `0` is data; `null`, a missing cell and an empty string are not.
 */
export function columnHasData(file: Pick<SourceFileModel, 'lines'>, columnId: string): boolean {
  for (const row of file.lines) {
    const value = row.values[columnId];
    if (typeof value === 'number') {
      if (Number.isFinite(value)) return true;
    } else if (typeof value === 'string' && value.trim() !== '') {
      return true;
    }
  }
  return false;
}

/** Columns with at least one reported value; empty metrics are not rendered. */
export function visibleMetricsColumns(
  file: Pick<SourceFileModel, 'lines' | 'metricsColumns'>,
): SourceMetricsColumn[] {
  return file.metricsColumns.filter((column) => columnHasData(file, column.id));
}

/** Navigate By cell counts as data. A numeric 0 does not; a missing cell does not. */
export function hasNavigateData(v: number | string | null | undefined): boolean {
  return typeof v === 'number' ? v !== 0 : v != null && v !== '';
}

/** Visible columns with at least one row Navigate By can step through. */
export function navigableMetricsColumns(
  file: Pick<SourceFileModel, 'lines' | 'metricsColumns'>,
): SourceMetricsColumn[] {
  return visibleMetricsColumns(file).filter((column) =>
    file.lines.some((row) => hasNavigateData(row.values[column.id])),
  );
}
