/**
 * Speed Of Light view-model (DATA-65).
 *
 * SOL is the producer's own analyzer output: the `SpeedOfLightData` table is
 * packed as `SpeedOfLightData.csv`, one row per metric (`SolType` =
 * `CUBE` / `VECTOR` / `MEMORY`) with `SolThroughput` = percentage of the
 * corresponding hardware peak. Only the emulate profile (npu_emulate) produces
 * it; npu-compute reports carry no SOL and never read this table, so their SOL
 * section stays hidden (issue #384). The viewer never re-derives these metrics
 * from Roofline, pipe utilization, or bandwidth rows — see the producer
 * contract:
 * https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/docs/sol_data_format.md
 *
 * A metric that could not be computed has no row (never a 0 sentinel); a real
 * 0 is valid data. When `AnalysisState.csv` is packed, the latest
 * `speed_of_light` entry must have passed, otherwise rows left from an earlier
 * snapshot are not rendered.
 */

import type { SpeedOfLightBar, SpeedOfLightBarId, SpeedOfLightModel } from '../domain/types';
import { analysisPassed } from './analysisState';
import { parseCsv } from './parseCsv';

export interface SpeedOfLightSources {
  /** `SpeedOfLightData.csv` raw text. */
  dataCsv?: string;
  /** `AnalysisState.csv` raw text — gates a stale snapshot when packed. */
  analysisState?: string;
}

/** Producer `SolType` spelling → canonical bar id. */
const SOL_TYPE: Record<string, SpeedOfLightBarId> = {
  CUBE: 'cube',
  VECTOR: 'vector',
  MEMORY: 'memory',
};

/** Canonical card order (1130 design), independent of the CSV row order. */
const SOL_ORDER: SpeedOfLightBarId[] = ['cube', 'vector', 'memory'];

/** `NA` / blank / non-numeric are absent, never 0 (DATA-8). */
function finite(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const text = raw.trim();
  if (text === '' || text.toUpperCase() === 'NA') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Latest `AnalysisState` row for `speed_of_light` must pass (producer contract:
 * a failed entry must not be rendered using rows left from an earlier snapshot).
 */
export function speedOfLightAnalysisPassed(analysisStateCsv?: string): boolean {
  return analysisPassed(analysisStateCsv, 'speed_of_light');
}

/**
 * DATA-65: `SpeedOfLightData.csv` → Cube / Vector / Memory bars, canonical
 * order. `ratio = SolThroughput / 100` stays raw (it may exceed 1; the view
 * clamps only the painted width and integer label). A negative throughput is
 * invalid telemetry and is skipped; a real 0 is kept. No usable row → no model.
 *
 * A packed `AnalysisState` whose latest `speed_of_light` entry failed omits the
 * model; an absent `AnalysisState` still adapts (same rule as the Roofline CSVs).
 */
export function speedOfLightFromSources(
  sources: SpeedOfLightSources,
): SpeedOfLightModel | undefined {
  if (
    sources.analysisState != null &&
    !speedOfLightAnalysisPassed(sources.analysisState)
  ) {
    return undefined;
  }
  if (!sources.dataCsv) return undefined;
  const { rows } = parseCsv(sources.dataCsv);
  const byId = new Map<SpeedOfLightBarId, number>();
  for (const row of rows) {
    const type = (row.SolType ?? row.soltype ?? '').trim().toUpperCase();
    const id = SOL_TYPE[type];
    if (!id) continue;
    const percent = finite(row.SolThroughput ?? row.solthroughput);
    if (percent == null || percent < 0) continue;
    // One row per SolType is the producer contract; a repeated row keeps the
    // last finite value rather than blending snapshots.
    byId.set(id, percent / 100);
  }
  const bars: SpeedOfLightBar[] = SOL_ORDER.flatMap((id) => {
    const ratio = byId.get(id);
    return ratio == null ? [] : [{ id, ratio }];
  });
  return bars.length > 0 ? { bars } : undefined;
}
