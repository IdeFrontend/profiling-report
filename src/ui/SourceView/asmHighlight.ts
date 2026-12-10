/**
 * SASS / Ascend disassembly tokenizer for the Assembly column (#299).
 *
 * The 1130 sketch has no asm syntax colours, so the palette is the editor's
 * (see `docs/ui/COLOR_TOKENS.md` § Assembly syntax). Three roles are the ones
 * Product asked for — instruction name, instruction type, operands — with the
 * operands split into register / immediate so a scan can skip the literals.
 *
 * Formats this has to survive (both are in the packs):
 *   - SASS:      `LDG.E.64 R40, [R42.64]`, `ISETP.GE.U32.AND P0, PT, R32, UR4, PT`
 *   - Ascend SASS: `MOVK  X0, #0, #3`, `ADD.s64  X29, X29, X15`, `LDP.b32  X10, X9, [X0], #-24`
 */

import { highlightParts } from '../searchHighlight';

export type AsmTokenKind =
  | 'plain'
  | 'mnemonic'
  | 'type'
  | 'operand'
  | 'register'
  | 'number'
  | 'punct';

export interface AsmToken {
  text: string;
  kind: AsmTokenKind;
}

/** One painted run: syntax kind plus whether the search query covers it (UI-43 chip). */
export interface AsmRun extends AsmToken {
  match: boolean;
}

/**
 * `R4`, `S10`, `X29`, `UR4`, `P0`, `UP0`, `PT`, `RZ`, `SR_CTAID.X`, `R42.64` (memory
 * operand), `R4.H0` / `R4.reuse`, barrier / scoreboard registers (`B0`, `SB1`, `SRZ`).
 */
const REGISTER_RE =
  /^(?:(?:U?R|U?P|V|W|X|SB|S|B)\d+(?:\.[A-Za-z0-9]+)?|RZ|URZ|SRZ|UPT|PT|SP|LR|PC|SR_[A-Za-z0-9_.]+)$/i;

/** `0x4`, `#0`, `#-24`, `-24`, `65184`. */
const NUMBER_RE = /^#?[+-]?(?:0x[0-9a-f]+|\d+)$/i;

const PUNCT_RE = /^\s+$|^[,.[\](){}`<>|+]$/;

/**
 * Split one disassembly line into instruction name, type/modifier suffix, and
 * operand runs. Whitespace stays `plain` so cell text (and its ellipsis) is
 * unchanged — only colours are added.
 */
export function highlightAsm(text: string): AsmToken[] {
  const tokens: AsmToken[] = [];
  const push = (chunk: string, kind: AsmTokenKind) => {
    if (!chunk) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += chunk;
    else tokens.push({ text: chunk, kind });
  };

  const lead = /^\s*/.exec(text)?.[0] ?? '';
  push(lead, 'plain');
  let rest = text.slice(lead.length);

  // Predicated SASS: `@P0 BRA …` — the guard modifies the instruction, not a name.
  const pred = /^(@!?U?P(?:T|\d+))\s+/.exec(rest);
  if (pred) {
    push(pred[1]!, 'type');
    push(pred[0]!.slice(pred[1]!.length), 'plain');
    rest = rest.slice(pred[0]!.length);
  }

  // nvdisasm also prints the guard at the end of the line:
  // `… stall:0 @P0`. Hold it back so the operand loop cannot paint it.
  const tail = /(\s+)(@!?U?P(?:T|\d+))$/.exec(rest);
  if (tail) rest = rest.slice(0, tail.index);

  // `LDG.E.64` → `LDG` + `.E.64`; `ADD.s64` → `ADD` + `.s64`.
  const head = /^([^.,\s[\]()]+)((?:\.[^.,\s[\]()]+)*)/.exec(rest);
  if (head) {
    push(head[1]!, 'mnemonic');
    push(head[2]!, 'type');
    rest = rest.slice(head[0]!.length);
  }

  // `+` splits only when a register or immediate follows, so `[R2+0x8]` and
  // `<entry+0x148>` paint the base, the plus, and the offset instead of one operand.
  for (const part of rest.split(/(\s+|[,[\](){}`<>|]|\+(?=[A-Za-z0-9_]))/)) {
    if (!part) continue;
    if (PUNCT_RE.test(part)) {
      push(part, part.trim() ? 'punct' : 'plain');
      continue;
    }
    // `-24` / `#-24` are one immediate; anything else that starts with a sign or
    // negation paints that prefix as punctuation and keeps the operand kind.
    if (NUMBER_RE.test(part)) {
      push(part, 'number');
      continue;
    }
    let word = part;
    const prefix = /^[!+-]+/.exec(word)?.[0] ?? '';
    if (prefix) {
      push(prefix, 'punct');
      word = word.slice(prefix.length);
      if (!word) continue;
    }
    if (REGISTER_RE.test(word)) push(word, 'register');
    else if (NUMBER_RE.test(word)) push(word, 'number');
    else push(word, 'operand');
  }

  if (tail) {
    push(tail[1]!, 'plain');
    push(tail[2]!, 'type');
  }

  return tokens;
}

/**
 * Tokens for one line, with the search query marked across token boundaries
 * (a hit may run from a mnemonic into its modifier). Empty query → plain tokens.
 */
export function asmRuns(text: string, query = ''): AsmRun[] {
  const tokens = highlightAsm(text);
  const q = query.trim();
  if (!q || tokens.length === 0) return tokens.map((tok) => ({ ...tok, match: false }));

  const flags = new Array<boolean>(text.length).fill(false);
  let offset = 0;
  for (const part of highlightParts(text, q)) {
    if (part.match) flags.fill(true, offset, offset + part.text.length);
    offset += part.text.length;
  }

  const runs: AsmRun[] = [];
  let pos = 0;
  for (const tok of tokens) {
    for (let i = 0; i < tok.text.length; i += 1) {
      const match = flags[pos + i] === true;
      // A hit paints the chip ink, so its syntax kind no longer shows: one run
      // per hit keeps a match that crosses a token boundary one continuous pill.
      const kind = match ? 'plain' : tok.kind;
      const last = runs[runs.length - 1];
      if (last && last.kind === kind && last.match === match) last.text += tok.text[i]!;
      else runs.push({ text: tok.text[i]!, kind, match });
    }
    pos += tok.text.length;
  }
  return runs;
}
