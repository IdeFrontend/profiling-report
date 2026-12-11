/** One instruction row from `objdump.txt`. */
export interface ObjdumpInsn {
  /** Normalized `0x…` PC (lowercase, no leading zeros after `0x` except `0x0`). */
  pc: string;
  /** Hex digits as in the listing (may include leading zeros). */
  pcHex: string;
  assembly: string;
}

const INSN_RE = /^\s+([0-9a-fA-F]+):\s+\S+\s+(.*)$/;

/** Normalize a PC string (`198`, `0x198`, `0X198`) → `0x198`. */
export function normalizePc(raw: string): string {
  const hex = raw.trim().toLowerCase().replace(/^0x/, '').replace(/^0+(?=[0-9a-f])/, '');
  return `0x${hex || '0'}`;
}

/** Parse llvm/objdump-style listing into instruction rows (skips headers / labels). */
export function parseObjdump(text: string): ObjdumpInsn[] {
  const out: ObjdumpInsn[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = INSN_RE.exec(line);
    if (!m) continue;
    const pcHex = m[1]!.toLowerCase();
    const assembly = m[2]!.replace(/\s+/g, ' ').trim();
    out.push({
      pc: normalizePc(pcHex),
      pcHex,
      assembly,
    });
  }
  return out;
}

/** `path/to/file.asc:27` — the source annotation `objdump -S` prints before a line. */
const SOURCE_ANNOTATION_RE = /^(\S.*):(\d+)$/;
/** llvm-objdump leaves the source text out when it has nothing to print. */
const SOURCE_TEXT_SKIP_RE = /^(?:.*\(\):|Disassembly of|\s*$)/;

function sourceBasename(path: string): string {
  return path.replace(/\\/g, '/').split('/').at(-1) || path;
}

/**
 * Source snippets `objdump.txt` records alongside the disassembly: each
 * `file.ext:line` annotation followed by the source text line. Keyed by
 * basename to match the adapter's source-file ids. Annotated paths without
 * printed text are skipped — they would compare against an unknown line.
 */
export function parseObjdumpSourceLines(text: string): Map<string, Map<number, string>> {
  const lines = text.split(/\r?\n/);
  const byFile = new Map<string, Map<number, string>>();
  for (let i = 0; i < lines.length - 1; i += 1) {
    const match = SOURCE_ANNOTATION_RE.exec(lines[i]!);
    if (!match) continue;
    const path = match[1]!.trim();
    if (!/\.[A-Za-z0-9_]+$/.test(path)) continue;
    const lineNumber = Number(match[2]);
    if (!Number.isInteger(lineNumber) || lineNumber < 1) continue;
    const sourceText = lines[i + 1]!;
    if (INSN_RE.test(sourceText) || SOURCE_ANNOTATION_RE.test(sourceText)) continue;
    if (SOURCE_TEXT_SKIP_RE.test(sourceText)) continue;
    const id = sourceBasename(path);
    let byLine = byFile.get(id);
    if (!byLine) {
      byLine = new Map();
      byFile.set(id, byLine);
    }
    if (!byLine.has(lineNumber)) byLine.set(lineNumber, sourceText);
  }
  return byFile;
}
