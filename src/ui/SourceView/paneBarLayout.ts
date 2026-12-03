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
 * Both pane bars share one wrap. If either single-line row (Source + link +
 * Navigate By + pick) or its wrapped row (Navigate By + pick) does not fit inside
 * the bar, both bars use two lines.
 */
export function paneBarsUseTwoLines(bars: readonly PaneBarMeasure[], gap: number): boolean {
  const laidOut = bars.some((b) => b.available > 0 && b.lead + b.nav > 0);
  if (!laidOut) return false;
  const needed = (b: PaneBarMeasure) => b.lead + gap + b.nav + (b.pick ? gap + b.pick : 0);
  /** Wrapped row: Navigate By + pick on the second line. */
  const wrapped = (b: PaneBarMeasure) => b.nav + (b.pick ? gap + b.pick : 0);
  return bars.some(
    (b) =>
      b.available > 0 &&
      (needed(b) > b.available + 1 || (b.pick ? wrapped(b) > b.available + 1 : false)),
  );
}
