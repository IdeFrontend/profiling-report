import { describe, expect, it } from 'vitest';
import { highlightParts, matchRanges } from './searchHighlight';

describe('highlightParts', () => {
  it('splits case-insensitive substring matches', () => {
    expect(highlightParts('aiv_mte2_ratio', 'MTE2')).toEqual([
      { text: 'aiv_', match: false },
      { text: 'mte2', match: true },
      { text: '_ratio', match: false },
    ]);
  });

  it('returns a single non-match part when query is empty', () => {
    expect(highlightParts('abc', '')).toEqual([{ text: 'abc', match: false }]);
  });

  it('keeps a later match in original units when lowercase expands', () => {
    expect(highlightParts('İ alpha', 'alpha')).toEqual([
      { text: 'İ ', match: false },
      { text: 'alpha', match: true },
    ]);
  });

  it('matches a letter whose lowercase is longer than the query', () => {
    expect(highlightParts('İstanbul', 'i')).toEqual([
      { text: 'İ', match: true },
      { text: 'stanbul', match: false },
    ]);
  });
});

describe('matchRanges', () => {
  it('returns 1-based exclusive-end ranges for case-insensitive hits', () => {
    expect(matchRanges('alpha\nBeta beta\ngamma', 'BE')).toEqual([
      { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 3 },
      { startLineNumber: 2, startColumn: 6, endLineNumber: 2, endColumn: 8 },
    ]);
  });

  it('returns empty for blank query', () => {
    expect(matchRanges('abc', '  ')).toEqual([]);
  });

  it('keeps columns in original units when lowercase expands', () => {
    expect(matchRanges('İ alpha', 'alpha')).toEqual([
      { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 8 },
    ]);
  });

  it('matches a letter whose lowercase is longer than the query', () => {
    expect(matchRanges('İstanbul', 'i')).toEqual([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
    ]);
    expect(matchRanges('İ', 'i\u0307')).toEqual([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
    ]);
  });

  it('sizes the range by the original characters the match covers', () => {
    expect(matchRanges('i\u0307', 'İ')).toEqual([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 3 },
    ]);
    expect(matchRanges('aİ', 'i\u0307')).toEqual([
      { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 3 },
    ]);
    expect(matchRanges('İİ', 'i\u0307')).toEqual([
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
      { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 3 },
    ]);
  });
});
