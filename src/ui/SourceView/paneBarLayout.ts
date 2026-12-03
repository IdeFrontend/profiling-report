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
 * Both pane bars share one wrap. If either the single row (Source + link +
 * Navigate By + pick) or the wrapped row (Navigate By + pick, lead dropped)
 * does not fit, both bars use two lines.
 */
export function paneBarsUseTwoLines(bars: readonly PaneBarMeasure[], gap: number): boolean {
  const laidOut = bars.some((b) => b.available > 0 && b.lead + b.nav > 0);
  if (!laidOut) return false;
  const singleRow = (b: PaneBarMeasure) => b.lead + gap + b.nav + (b.pick ? gap + b.pick : 0);
  const wrappedRow = (b: PaneBarMeasure) => (b.pick ? b.nav + gap + b.pick : 0);
  return bars.some(
    (b) => b.available > 0 && (singleRow(b) > b.available + 1 || wrappedRow(b) > b.available + 1),
  );
}
