/**
 * Producer `AnalysisState.csv` gate (DATA-30 / DATA-57a / DATA-65).
 *
 * One row per analyzer; the latest row for a named analyzer is the one that
 * counts. A failed entry must not render data left from an earlier snapshot.
 * Shared by every adapter that gates a CSV snapshot on its analyzer, so the
 * column / passed-value contract lives in one place.
 */

import { parseCsv } from './parseCsv';

/**
 * Latest `AnalysisState` row for `analysisName` must pass. The analyzer name
 * matches case-insensitively; `AnalysisPassed` accepts `1` / `true`; a later
 * row for another analyzer does not clear a prior pass. An absent or
 * unreadable state row cannot prove the run passed.
 */
export function analysisPassed(
  analysisStateCsv: string | undefined,
  analysisName: string,
): boolean {
  if (!analysisStateCsv) return false;
  const name = analysisName.trim().toLowerCase();
  const { rows } = parseCsv(analysisStateCsv);
  let passed: boolean | undefined;
  for (const row of rows) {
    const rowName = (row.AnalysisName ?? row.analysisname ?? '').trim();
    if (rowName.toLowerCase() !== name) continue;
    const raw = (row.AnalysisPassed ?? row.analysispassed ?? '').trim();
    passed = raw === '1' || raw.toLowerCase() === 'true';
  }
  return passed === true;
}
