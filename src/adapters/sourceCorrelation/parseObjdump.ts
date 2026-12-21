/** Source position from an `objdump.txt` annotation line (`…/file.asc:25`). */
export interface ObjdumpSourceRef {
  path: string;
  line: number;
}

/** One instruction row from `objdump.txt`. */
export interface ObjdumpInsn {
  /** Normalized `0x…` PC (lowercase, no leading zeros after `0x` except `0x0`). */
  pc: string;
  /** Hex digits as in the listing (may include leading zeros). */
  pcHex: string;
  assembly: string;
  /** Annotation in force for this row; absent when the listing has no `file:line`. */
  source?: ObjdumpSourceRef;
}

const INSN_RE = /^\s+([0-9a-fA-F]+):\s+\S+\s+(.*)$/;
/** Column-0 `path:line` annotation, e.g. `/home/x/gather_2d.asc:25`. */
const ANNOTATION_RE = /^(\S.*):([1-9]\d*)$/;

/** Normalize a PC string (`198`, `0x198`, `0X198`) → `0x198`. */
export function normalizePc(raw: string): string {
  const hex = raw.trim().toLowerCase().replace(/^0x/, '').replace(/^0+(?=[0-9a-f])/, '');
  return `0x${hex || '0'}`;
}

/** Parse llvm/objdump-style listing into instruction rows (skips headers / labels). */
export function parseObjdump(text: string): ObjdumpInsn[] {
  const out: ObjdumpInsn[] = [];
  let current: ObjdumpSourceRef | undefined;
  for (const line of text.split(/\r?\n/)) {
    const annotation = ANNOTATION_RE.exec(line);
    if (annotation) {
      current = { path: annotation[1]!, line: Number(annotation[2]) };
      continue;
    }
    const m = INSN_RE.exec(line);
    if (!m) continue;
    const pcHex = m[1]!.toLowerCase();
    const assembly = m[2]!.replace(/\s+/g, ' ').trim();
    out.push({
      pc: normalizePc(pcHex),
      pcHex,
      assembly,
      ...(current ? { source: current } : {}),
    });
  }
  return out;
}

/** llvm-objdump leaves the source text out when it has nothing to print. */
const SOURCE_TEXT_SKIP_RE = /^(?:.*\(\):|Disassembly of|\s*$)/;

/**
 * Source snippets `objdump.txt` records alongside the disassembly: each
 * `file.ext:line` annotation followed by the source text line. Keyed by the
 * annotation path; the adapter matches it to its source-file paths (with a
 * unique-basename fallback). Annotated paths without printed text are skipped —
 * they would compare against an unknown line.
 */
export function parseObjdumpSourceLines(text: string): Map<string, Map<number, string>> {
  const lines = text.split(/\r?\n/);
  const byFile = new Map<string, Map<number, string>>();
  for (let i = 0; i < lines.length - 1; i += 1) {
    const match = ANNOTATION_RE.exec(lines[i]!);
    if (!match) continue;
    const path = match[1]!.trim();
    if (!/\.[A-Za-z0-9_]+$/.test(path)) continue;
    const lineNumber = Number(match[2]);
    if (!Number.isInteger(lineNumber) || lineNumber < 1) continue;
    const sourceText = lines[i + 1]!;
    if (INSN_RE.test(sourceText) || ANNOTATION_RE.test(sourceText)) continue;
    if (SOURCE_TEXT_SKIP_RE.test(sourceText)) continue;
    let byLine = byFile.get(path);
    if (!byLine) {
      byLine = new Map();
      byFile.set(path, byLine);
    }
    if (!byLine.has(lineNumber)) byLine.set(lineNumber, sourceText);
  }
  return byFile;
}
