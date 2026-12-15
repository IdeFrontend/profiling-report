/**
 * Shared `AnalysisState.csv` gate unit tests (DATA-30 / DATA-57a / DATA-65).
 * One helper serves every analyzer gate; `speedOfLight.spec.ts` and
 * `rooflineEmulate.spec.ts` pin each adapter's analyzer name through its
 * exported wrapper, this file pins the column / latest-row contract directly.
 */
import { describe, expect, it } from 'vitest';
import { analysisPassed } from '../../src/adapters/analysisState';

const stateCsv = (...rows: string[]): string =>
  ['AnalysisName,AnalysisPassed', ...rows].join('\n');

describe('analysisPassed (shared AnalysisState gate)', () => {
  it('requires a matching analyzer whose latest row passed', () => {
    expect(analysisPassed(undefined, 'roofline')).toBe(false);
    expect(analysisPassed(stateCsv('roofline,1'), 'roofline')).toBe(true);
    expect(analysisPassed(stateCsv('roofline,true'), 'roofline')).toBe(true);
    expect(analysisPassed(stateCsv('roofline,0'), 'roofline')).toBe(false);
    expect(analysisPassed(stateCsv('roofline,false'), 'roofline')).toBe(false);
    expect(analysisPassed(stateCsv('roofline,'), 'roofline')).toBe(false);
    // No row for the requested analyzer cannot prove the run passed.
    expect(analysisPassed(stateCsv('arch_diagram,1'), 'roofline')).toBe(false);
  });

  it('takes the latest row for the analyzer and ignores unrelated analyzers', () => {
    // Latest row wins: pass then fail → false; fail then pass → true.
    expect(analysisPassed(stateCsv('roofline,1', 'roofline,0'), 'roofline')).toBe(false);
    expect(analysisPassed(stateCsv('roofline,0', 'roofline,1'), 'roofline')).toBe(true);
    // A later row for another analyzer does not clear a prior pass.
    expect(analysisPassed(stateCsv('roofline,1', 'arch_diagram,0'), 'roofline')).toBe(true);
    // Analyzers never leak into each other: the SOL gate says nothing about roofline.
    expect(analysisPassed(stateCsv('speed_of_light,1'), 'roofline')).toBe(false);
    expect(analysisPassed(stateCsv('speed_of_light,1'), 'speed_of_light')).toBe(true);
  });

  it('matches the analyzer name case-insensitively and accepts lowercase headers', () => {
    expect(analysisPassed(stateCsv('ROOFLINE,1'), 'roofline')).toBe(true);
    expect(analysisPassed(stateCsv('speed_of_light,1'), 'SPEED_OF_LIGHT')).toBe(true);
    expect(
      analysisPassed('analysisname,analysispassed\nspeed_of_light,1', 'speed_of_light'),
    ).toBe(true);
  });
});
