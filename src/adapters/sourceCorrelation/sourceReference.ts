import type { SourceFileMismatch, SourceFileModel } from '../../domain/types';

/** How many differing lines a mismatch carries for the notification detail. */
const MISMATCH_SAMPLE_LIMIT = 5;

/** Trailing whitespace is not content drift; CRLF / lone CR is already split away. */
function normalizedLine(text: string): string {
  return text.replace(/\s+$/, '');
}

/**
 * Compare the local text a host / workspace picker supplied with the sparse
 * snippets the pack recorded for that file (`objdump.txt` source annotations or
 * `SourceLines.csv` rows). Only recorded lines are compared; a local file may
 * legitimately contain lines the report never sampled.
 */
export function detectSourceMismatch(
  file: SourceFileModel,
  text: string,
): SourceFileMismatch | null {
  const reference = file.referenceLines;
  if (!reference || reference.size === 0) return null;
  const localLines = text.split(/\r?\n/);
  let comparedLines = 0;
  let mismatchedLines = 0;
  const samples: SourceFileMismatch['samples'] = [];
  for (const [line, expected] of reference) {
    if (!Number.isInteger(line) || line < 1) continue;
    comparedLines += 1;
    const actual = line <= localLines.length ? localLines[line - 1]! : null;
    if (actual != null && normalizedLine(actual) === normalizedLine(expected)) continue;
    mismatchedLines += 1;
    if (samples.length < MISMATCH_SAMPLE_LIMIT) {
      samples.push({ line, expected, actual });
    }
  }
  if (mismatchedLines === 0) return null;
  return {
    fileId: file.id,
    path: file.path,
    comparedLines,
    mismatchedLines,
    samples,
  };
}
