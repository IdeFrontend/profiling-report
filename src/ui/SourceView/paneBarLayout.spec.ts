import { describe, expect, it } from 'vitest';
import { paneBarsUseTwoLines } from './paneBarLayout';

describe('paneBarsUseTwoLines', () => {
  it('stays one line while both bars fit', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180, available: 500 },
      { lead: 240, nav: 180, available: 500 },
    ], 10)).toBe(false);
  });

  it('wraps both when only the right bar overflows', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180, available: 500 },
      { lead: 360, nav: 180, available: 500 },
    ], 10)).toBe(true);
  });

  it('wraps both when the pick overflows an otherwise fitting row', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180, pick: 160, available: 500 },
      { lead: 200, nav: 180, pick: 0, available: 500 },
    ], 10)).toBe(true);
  });

  it('stays one line while the pick fits', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180, pick: 80, available: 500 },
      { lead: 240, nav: 180, available: 500 },
    ], 10)).toBe(false);
  });

  it('wraps when the single bar overflows', () => {
    expect(paneBarsUseTwoLines([
      { lead: 100, nav: 200, pick: 150, available: 300 },
    ], 10)).toBe(true);
  });

  it('stays one line when the single bar fits', () => {
    expect(paneBarsUseTwoLines([
      { lead: 120, nav: 180, pick: 60, available: 400 },
    ], 10)).toBe(false);
  });

  it('stays one line when a bar has no pick (pick 0)', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180, pick: 0, available: 395 },
      { lead: 100, nav: 100, pick: 0, available: 395 },
    ], 10)).toBe(false);
  });

  it('ignores bars that have not been laid out', () => {
    expect(paneBarsUseTwoLines([
      { lead: 0, nav: 0, available: 0 },
      { lead: 0, nav: 0, available: 0 },
    ], 10)).toBe(false);
  });

  it('PR-SOURCE-022: a fractional row within 1px still stays on one line', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180.4, available: 390.2 },
    ], 10)).toBe(false);
  });

  it('PR-SOURCE-022: a row more than 1px over the width wraps both', () => {
    expect(paneBarsUseTwoLines([
      { lead: 200, nav: 180.4, available: 389.2 },
    ], 10)).toBe(true);
  });
});
