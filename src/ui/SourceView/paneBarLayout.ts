/** One pane bar measured as a single row: Source + link, then Navigate By, then the pick. */
export interface PaneBarMeasure {
  lead: number;
  nav: number;
  /** Right-edge workspace pick; 0 when the bar has none. */
  pick?: number;
  /** Content box width (padding already removed). */
  available: number;
}

/**
 * Both pane bars share one wrap. If the single row (Source + link + Navigate
 * By + pick) does not fit, both bars use two lines. The wrapped row is nav +
 * gap + pick, which is the single row minus lead and one gap, so it never
 * exceeds the single row.
 */
export function paneBarsUseTwoLines(bars: readonly PaneBarMeasure[], gap: number): boolean {
  const laidOut = bars.some((b) => b.available > 0 && b.lead + b.nav > 0);
  if (!laidOut) return false;
  const singleRow = (b: PaneBarMeasure) => b.lead + gap + b.nav + (b.pick ? gap + b.pick : 0);
  return bars.some((b) => b.available > 0 && singleRow(b) > b.available + 1);
}
