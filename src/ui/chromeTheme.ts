/**
 * Report chrome colours for DOM CSS vars and canvas/WebGL lane fills.
 * Normative values: docs/ui/COLOR_TOKENS.md (dark from 930; light from 1230 LightTheme_*).
 * Category / pipe hues also flip under light — see `LANE_COLOR_HEX_LIGHT` / tokens.css.
 */

export type ReportTheme = 'light' | 'dark';

export type ChromeTheme = {
  laneFill: string;
  laneHover: string;
  cardHeaderFill: string;
  cardHeaderHover: string;
  /** 1px swimlane / gutter row edge (matches `--pr-lane-divider`; adjacent rows stack to 2px). */
  divider: string;
};

/** Dark defaults — same hexes as `.pr-root` / historical `LANE_*` constants. */
export const CHROME_DARK: ChromeTheme = {
  laneFill: '#1f1f1f',
  laneHover: '#363636',
  cardHeaderFill: '#2a2a2a',
  cardHeaderHover: '#323232',
  divider: '#3a3a3a',
};

/**
 * Light chrome from 1230 `LightTheme_*` screens: `#F3F3F3` shell / lane plane
 * (OP算子 + 报告统计), white card headers + hover lift, `rgba(0,0,0,0.04)` lane seams.
 * Category pastels live in `tokens.css` / `LANE_COLOR_HEX_LIGHT`.
 */
export const CHROME_LIGHT: ChromeTheme = {
  laneFill: '#f3f3f3',
  laneHover: '#ffffff',
  cardHeaderFill: '#ffffff',
  cardHeaderHover: '#f3f3f3',
  divider: 'rgba(0, 0, 0, 0.04)',
};

export function chromeThemeFor(theme: ReportTheme | undefined | null): ChromeTheme {
  return theme === 'light' ? CHROME_LIGHT : CHROME_DARK;
}

/**
 * Teleport target for floating chrome. Prefer `.pr-root` so light
 * `[data-theme='light']` tokens inherit; fall back to `body` when the host
 * is outside the report (unit tests, orphan mounts).
 */
export function resolvePrRootPortal(from: Element | null | undefined): HTMLElement | string {
  const root = from?.closest?.('.pr-root');
  return root instanceof HTMLElement ? root : 'body';
}

/** Read live CSS vars from a `.pr-root` (or descendant); falls back to dark constants. */
export function readChromeTheme(el: Element | null | undefined): ChromeTheme {
  if (!el || typeof getComputedStyle !== 'function') return CHROME_DARK;
  const root = el.closest?.('.pr-root') ?? el;
  const s = getComputedStyle(root);
  const pick = (name: string, fallback: string) => {
    const v = s.getPropertyValue(name).trim();
    return v || fallback;
  };
  return {
    laneFill: pick('--pr-lane-fill', CHROME_DARK.laneFill),
    laneHover: pick('--pr-lane-hover', CHROME_DARK.laneHover),
    cardHeaderFill: pick('--pr-card-header-fill', CHROME_DARK.cardHeaderFill),
    cardHeaderHover: pick('--pr-card-header-hover', CHROME_DARK.cardHeaderHover),
    divider: pick('--pr-lane-divider', pick('--pr-divider', CHROME_DARK.divider)),
  };
}
