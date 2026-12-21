import type { SourceFileMismatch, SourceFileModel } from '../../domain/types';

/** How many differing lines a mismatch carries for the notification detail. */
const MISMATCH_SAMPLE_LIMIT = 5;

/** Trailing whitespace is not content drift; CRLF / lone CR is already split away. */
function normalizedLine(text: string): string {
  return text.replace(/\s+$/, '');
}

/**
 * Compare the local text a host / workspace picker supplied with the sparse
 * snippets the pack recorded for that file (`objdump.txt` source annotations).
 * Only recorded lines are compared; a local file may legitimately contain lines
 * the report never sampled.
 */
export function detectSourceMismatch(
  file: SourceFileModel,
  text: string,
): SourceFileMismatch | null {
  const reference = file.referenceLines;
  if (!reference || reference.size === 0) return null;
  const localLines = text.split(/\r\n|\r|\n/);
  let comparedLines = 0;
  let mismatchedLines = 0;
  const samples: SourceFileMismatch['samples'] = [];
  // Content digest over every mismatched line (not only the first few samples),
  // so a dismissed dialog reopens when any differing line's text changes.
  let hashA = 0x811c9dc5;
  let hashB = 5381;
  const mix = (value: string): void => {
    const framed = `${value.length}:${value}`;
    for (let i = 0; i < framed.length; i += 1) {
      const code = framed.charCodeAt(i);
      hashA = Math.imul(hashA ^ code, 0x01000193);
      hashB = (Math.imul(hashB, 33) + code) | 0;
    }
  };
  for (const [line, expected] of reference) {
    if (!Number.isInteger(line) || line < 1) continue;
    comparedLines += 1;
    const actual = line <= localLines.length ? localLines[line - 1]! : null;
    if (actual != null && normalizedLine(actual) === normalizedLine(expected)) continue;
    mismatchedLines += 1;
    mix(String(line));
    mix(expected);
    mix(actual === null ? '\u0000missing' : actual);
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
    signature: `${(hashA >>> 0).toString(16).padStart(8, '0')}${(hashB >>> 0)
      .toString(16)
      .padStart(8, '0')}`,
  };
}
