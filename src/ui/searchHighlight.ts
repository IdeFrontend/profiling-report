/** 1-based document range (Sudu / VS Code style; end column exclusive). */
export type SearchRange = {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
};

/**
 * Next case-insensitive match, in original string units.
 * Characters are folded one at a time until the folded text covers the needle,
 * so a letter whose lowercase grows (`İ` → `i` + dot) still matches a shorter query
 * and later columns stay on the original string.
 */
function findFolded(
  text: string,
  needle: string,
  from: number,
): { index: number; consumed: number } | null {
  for (let i = from; i < text.length; i += 1) {
    let folded = '';
    let consumed = 0;
    for (let k = i; k < text.length && folded.length < needle.length; k += 1) {
      folded += text[k]!.toLowerCase();
      consumed += 1;
    }
    if (folded.startsWith(needle)) return { index: i, consumed };
  }
  return null;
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
    const hit = findFolded(text, needle, i);
    if (!hit) {
      parts.push({ text: text.slice(i), match: false });
      break;
    }
    if (hit.index > i) parts.push({ text: text.slice(i, hit.index), match: false });
    parts.push({ text: text.slice(hit.index, hit.index + hit.consumed), match: true });
    i = hit.index + hit.consumed;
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
    while (from < line.length) {
      const hit = findFolded(line, needle, from);
      if (!hit) break;
      ranges.push({
        startLineNumber: li + 1,
        startColumn: hit.index + 1,
        endLineNumber: li + 1,
        endColumn: hit.index + hit.consumed + 1,
      });
      from = hit.index + hit.consumed;
    }
  }
  return ranges;
}
