import { describe, expect, it } from 'vitest';
import type { SourceFileModel } from '../../domain/types';
import { columnHasData, sourceColumnLabel, visibleMetricsColumns } from './sourceColumns';

function fileWith(values: Record<string, (number | string | null)[]>): SourceFileModel {
  const ids = Object.keys(values);
  return {
    id: 'f',
    path: 'f.asc',
    text: '',
    metricsColumns: ids.map((id) => ({ id, label: id, kind: 'number' as const })),
    lines: Array.from({ length: Math.max(...ids.map((id) => values[id]!.length)) }, (_, i) => ({
      line: i + 1,
      values: Object.fromEntries(ids.map((id) => [id, values[id]![i] ?? null])),
    })),
  };
}

describe('visibleMetricsColumns', () => {
  it('PR-SOURCE-034: hides a column only when every row is empty', () => {
    const file = fileWith({
      numeric: [0, 2],
      zeroOnly: [0, 0],
      emptyOnly: [null, null],
      blankText: ['', '  '],
      text: ['', 'copy'],
    });
    expect(visibleMetricsColumns(file).map((column) => column.id)).toEqual([
      'numeric',
      'zeroOnly',
      'text',
    ]);
    expect(columnHasData(file, 'zeroOnly')).toBe(true);
    expect(columnHasData(file, 'emptyOnly')).toBe(false);
  });

  it('PR-SOURCE-034b: a file with no rows hides every metric column', () => {
    const file = fileWith({ numeric: [], text: [] });
    expect(visibleMetricsColumns(file)).toEqual([]);
  });

  it('PR-SOURCE-052: localizes v215 metric headers and Navigate By labels', () => {
    expect(sourceColumnLabel({ id: 'instructionsExecuted', label: 'Instructions Executed' }, 'zh-CN')).toBe(
      '指令执行',
    );
    expect(
      sourceColumnLabel({ id: 'instructionsExecuted', label: 'Instructions Executed' }, 'zh-CN', true),
    ).toBe('指令已执行');
    expect(sourceColumnLabel({ id: 'samplingStall', label: 'Sampling Stall' }, 'zh-CN')).toBe('采样停滞');
    expect(sourceColumnLabel({ id: 'warpOccupancy', label: 'Warp Occupancy' }, 'zh-CN')).toBe('Warp占用率');
    expect(sourceColumnLabel({ id: 'vfCall', label: 'VFCALL' }, 'zh-CN')).toBe('VFCALL');
    expect(sourceColumnLabel({ id: 'instructionsExecuted', label: 'Instructions Executed' }, 'en')).toBe(
      'Instructions Executed',
    );
  });
});
