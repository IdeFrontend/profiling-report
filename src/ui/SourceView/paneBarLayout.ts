/** One pane bar measured as a single row: Source + link, then Navigate By, then the pick. */
export interface PaneBarMeasure {
  lead: number;
  nav: number;
  /** Workspace pick after Navigate By; 0 when the bar has none. */
  pick?: number;
  /** Content box width (padding already removed). */
  available: number;
}

/**
 * Both pane bars share one wrap. If the single row (Source + link + Navigate
 * By + pick) does not fit, both bars use two lines. The wrapped row is nav +
 * gap + pick; it fits because the pick uses a zero flex basis under the
 * two-line class, so it always joins the row, then shrinks with an ellipsis.
 */
export function paneBarsUseTwoLines(bars: readonly PaneBarMeasure[], gap: number): boolean {
  const laidOut = bars.some((b) => b.available > 0 && b.lead + b.nav > 0);
  if (!laidOut) return false;
  const singleRow = (b: PaneBarMeasure) => b.lead + gap + b.nav + (b.pick ? gap + b.pick : 0);
  // Sub-pixel layout rounding must not flip a bar that fits within 1px.
  return bars.some((b) => b.available > 0 && singleRow(b) > b.available + 1);
}
