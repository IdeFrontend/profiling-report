import { describe, expect, it } from 'vitest';
import {
  CHROME_DARK,
  CHROME_LIGHT,
  chromeThemeFor,
  readChromeTheme,
  resolvePrRootPortal,
} from '../../src/ui/chromeTheme';
import { LANE_FILL, LANE_GROUP_HEADER_FILL, LANE_HOVER_FILL } from '../../src/swimlane/layout';

describe('chromeTheme (#395)', () => {
  it('dark table matches historical LANE_* constants', () => {
    expect(CHROME_DARK.laneFill).toBe(LANE_FILL);
    expect(CHROME_DARK.laneHover).toBe(LANE_HOVER_FILL);
    expect(CHROME_DARK.cardHeaderFill).toBe(LANE_GROUP_HEADER_FILL);
  });

  it('light table uses 1230 white / F3 / EE surfaces', () => {
    expect(CHROME_LIGHT.laneFill).toBe('#f3f3f3');
    expect(CHROME_LIGHT.laneHover).toBe('#ffffff');
    expect(CHROME_LIGHT.cardHeaderFill).toBe('#ffffff');
    expect(CHROME_LIGHT.cardHeaderHover).toBe('#f3f3f3');
    expect(CHROME_LIGHT.divider).toBe('rgba(0, 0, 0, 0.04)');
  });

  it('chromeThemeFor picks light only for theme=light', () => {
    expect(chromeThemeFor('light')).toBe(CHROME_LIGHT);
    expect(chromeThemeFor('dark')).toBe(CHROME_DARK);
    expect(chromeThemeFor(undefined)).toBe(CHROME_DARK);
    expect(chromeThemeFor(null)).toBe(CHROME_DARK);
  });

  it('dark chrome hexes stay the pre-light 930 values', () => {
    expect(CHROME_DARK).toEqual({
      laneFill: '#1f1f1f',
      laneHover: '#363636',
      cardHeaderFill: '#2a2a2a',
      cardHeaderHover: '#323232',
      divider: '#3a3a3a',
    });
  });

  it('readChromeTheme falls back to dark without an element', () => {
    expect(readChromeTheme(null)).toEqual(CHROME_DARK);
  });

  it('resolvePrRootPortal prefers .pr-root, else body', () => {
    expect(resolvePrRootPortal(null)).toBe('body');
    const root = document.createElement('div');
    root.className = 'pr-root';
    const child = document.createElement('span');
    root.appendChild(child);
    document.body.appendChild(root);
    expect(resolvePrRootPortal(child)).toBe(root);
    root.remove();
  });
});
