import type { SourceFileModel, SourceMetricsColumn } from '../../domain/types';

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
