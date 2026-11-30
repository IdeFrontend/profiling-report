/** 1-based document range (Sudu / VS Code style; end column exclusive). */
export type SearchRange = {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
};

/**
 * Next case-insensitive match, in original string units.
 * Folding the whole line first shifts later columns when one character expands.
 */
function findFolded(text: string, query: string, needle: string, from: number): number {
  const last = text.length - query.length;
  for (let i = from; i <= last; i += 1) {
    if (text.slice(i, i + query.length).toLowerCase() === needle) return i;
  }
  return -1;
}

/** Split `text` into runs for UI-43 substring chips (case-insensitive). */
export function highlightParts(
  text: string,
  query: string,
): { text: string; match: boolean }[] {
  if (!query) return [{ text, match: false }];
  const needle = query.toLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    const j = findFolded(text, query, needle, i);
    if (j === -1) {
      parts.push({ text: text.slice(i), match: false });
      break;
    }
    if (j > i) parts.push({ text: text.slice(i, j), match: false });
    parts.push({ text: text.slice(j, j + query.length), match: true });
    i = j + query.length;
  }
  return parts;
}

/**
 * Case-insensitive substring matches as Sudu `highlightRanges` / `IRange`s.
 * Empty query → []. End column is exclusive (1-based).
 */
export function matchRanges(text: string, query: string): SearchRange[] {
  const q = query.trim();
  if (!q) return [];
  const needle = q.toLowerCase();
  const ranges: SearchRange[] = [];
  const lines = text.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    let from = 0;
    while (from <= line.length - q.length) {
      const idx = findFolded(line, q, needle, from);
      if (idx < 0) break;
      ranges.push({
        startLineNumber: li + 1,
        startColumn: idx + 1,
        endLineNumber: li + 1,
        endColumn: idx + q.length + 1,
      });
      from = idx + q.length;
    }
  }
  return ranges;
}
