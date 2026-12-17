#!/usr/bin/env node

/**
 * Validate the open-question / decision stores and every cross-reference to them.
 *
 * Invariants (see docs/context/questions/):
 *   1. No `resolved` status row is left on the open list.
 *   2. Every DATA-/UI-/PROC-/PKG- id cited in the repo resolves to a known id in
 *      docs/context/questions/ ∪ docs/context/decisions/ (resolved + interim).
 *   3. Every decision entry (in docs/context/decisions/*.md) links at least one owning spec.
 *   4. Only the canonical status enum (open|partial|interim|deferred) is used on the open list.
 *   5. Registry ids are unique: no duplicate heading in questions or decisions, and no
 *      same bare id as both an open-question heading and a decision heading.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const QUESTIONS_DIR = resolve(ROOT, 'docs/context/questions');
const QUESTION_FILES = ['DATA.md', 'UI.md', 'PROC.md', 'PKG.md'];
const DEFERRED = resolve(QUESTIONS_DIR, 'deferred.md');
const INTERIM_DIR = resolve(ROOT, 'docs/context/decisions/interim');
const INTERIM_FILES = ['DATA.md', 'UI.md', 'PROC.md', 'PKG.md'];
const DECISIONS_DIR = resolve(ROOT, 'docs/context/decisions');
const DECISION_FILES = ['DATA.md', 'UI.md', 'PROC.md', 'PKG.md'];

const errors = [];
const warnings = [];

const ID_RE = /(?<!PR-)\b((?:DATA|UI|PROC|PKG)-\d+[a-z]?)\b/g;

/** Collect all defined ids from the three stores (structural positions only). */
function definedIds() {
  const set = new Set();
  for (const file of QUESTION_FILES) {
    const q = readFileSync(join(QUESTIONS_DIR, file), 'utf8');
    for (const m of q.matchAll(/^###\s+((?:DATA|UI|PROC|PKG)-\d+)\b/gm)) set.add(m[1]);
  }
  if (existsSync(DEFERRED)) {
    const d = readFileSync(DEFERRED, 'utf8');
    for (const m of d.matchAll(/^###\s+((?:DATA|UI|PROC|PKG)-\d+)\b/gm)) set.add(m[1]);
  }
  for (const file of DECISION_FILES) {
    const dec = readFileSync(join(DECISIONS_DIR, file), 'utf8');
    for (const m of dec.matchAll(/^##\s+((?:DATA|UI|PROC|PKG)-\d+)\b/gm)) set.add(m[1]);
  }
  for (const file of INTERIM_FILES) {
    const i = readFileSync(join(INTERIM_DIR, file), 'utf8');
    for (const m of i.matchAll(/^###\s+((?:DATA|UI|PROC|PKG)-\d+[a-z]?)\b/gm)) set.add(m[1]);
  }
  return set;
}

// ---- Check 1 + 4: status on the open list ----
function checkOpenStatus() {
  const allowed = new Set(['open', 'partial', 'interim', 'deferred']);
  let count = 0;
  const files = [...QUESTION_FILES.map((f) => join(QUESTIONS_DIR, f))];
  if (existsSync(DEFERRED)) files.push(DEFERRED);
  for (const path of files) {
    const q = readFileSync(path, 'utf8');
    const name = path.slice(QUESTIONS_DIR.length + 1);
    for (const line of q.split('\n')) {
      if (!line.includes('**Status:**')) continue;
      count++;
      const ticks = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      for (const t of ticks) {
        if (!allowed.has(t)) {
          errors.push(`${name}: status \`${t}\` is not in the open-list enum (open|partial|interim|deferred) — ${line.trim()}`);
        }
      }
    }
  }
  if (count === 0) errors.push('questions/: no `**Status:**` rows found (expected one per question)');
}

// ---- Check 3: decision → spec link ----
function checkDecisionLinks() {
  for (const file of DECISION_FILES) {
    const dec = readFileSync(join(DECISIONS_DIR, file), 'utf8');
    const sections = dec.split(/\n##\s+/).slice(1); // drop preamble
    for (const section of sections) {
      const id = section.match(/^(DATA|UI|PROC|PKG)-\d+/)?.[0];
      if (!id) {
        warnings.push(`${file}: section with no parseable id: ${section.split('\n')[0]}`);
        continue;
      }
      const hasSpecs = section.includes('**Specs:**');
      const hasLink = /\*\*Specs:\*\*[^\n]*\]\([^)]+\)/.test(section);
      if (!hasSpecs) errors.push(`${file}: ${id} has no \`**Specs:**\` field`);
      else if (!hasLink) errors.push(`${file}: ${id} \`**Specs:**\` field has no markdown link`);
    }
  }
}

// ---- Check 2: cited ids resolve ----
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.claude', '.worktrees', 'playwright-report', 'test-results']);
const SCAN_EXTS = /\.(md|mdc|ts|vue|mjs|py|tsx)$/;

function walk(dir, acc) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = full.slice(ROOT.length + 1);
    if (SKIP_DIRS.has(name)) continue;
    if (rel === 'docs/archive') continue;
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, acc);
    else if (SCAN_EXTS.test(name)) acc.push(rel);
  }
  return acc;
}

function checkIdResolution() {
  const defined = definedIds();
  // Scan the whole repo (docs, specs, src, tests, playground, data, scripts,
  // .cursor, and root markdown) so every cross-reference resolves — including
  // citations inside the question/decision stores themselves.
  const files = walk(ROOT, []);

  const undefinedIds = new Map();
  for (const rel of files) {
    const content = readFileSync(join(ROOT, rel), 'utf8');
    for (const m of content.matchAll(ID_RE)) {
      if (!defined.has(m[0])) {
        if (!undefinedIds.has(m[0])) undefinedIds.set(m[0], new Set());
        undefinedIds.get(m[0]).add(rel);
      }
    }
  }
  for (const [id, refs] of undefinedIds) {
    errors.push(`undefined question id "${id}" cited in: ${[...refs].sort().join(', ')}`);
  }
}

function headingIds(path, pattern) {
  const hits = [];
  if (!existsSync(path)) return hits;
  const text = readFileSync(path, 'utf8');
  for (const m of text.matchAll(pattern)) hits.push(m[1]);
  return hits;
}

function checkIdUniqueness() {
  const qPattern = /^###\s+((?:DATA|UI|PROC|PKG)-\d+)\b/gm;
  const dPattern = /^##\s+((?:DATA|UI|PROC|PKG)-\d+)\b/gm;
  const iPattern = /^###\s+((?:DATA|UI|PROC|PKG)-\d+[a-z]?)\b/gm;

  const questions = new Map();
  for (const file of QUESTION_FILES) {
    const rel = `docs/context/questions/${file}`;
    for (const id of headingIds(join(QUESTIONS_DIR, file), qPattern)) {
      if (!questions.has(id)) questions.set(id, []);
      questions.get(id).push(rel);
    }
  }
  if (existsSync(DEFERRED)) {
    const rel = 'docs/context/questions/deferred.md';
    for (const id of headingIds(DEFERRED, qPattern)) {
      if (!questions.has(id)) questions.set(id, []);
      questions.get(id).push(rel);
    }
  }

  const decisions = new Map();
  for (const file of DECISION_FILES) {
    const rel = `docs/context/decisions/${file}`;
    for (const id of headingIds(join(DECISIONS_DIR, file), dPattern)) {
      if (!decisions.has(id)) decisions.set(id, []);
      decisions.get(id).push(rel);
    }
  }

  const interim = new Map();
  for (const file of INTERIM_FILES) {
    const rel = `docs/context/decisions/interim/${file}`;
    for (const id of headingIds(join(INTERIM_DIR, file), iPattern)) {
      if (!interim.has(id)) interim.set(id, []);
      interim.get(id).push(rel);
    }
  }

  for (const [id, files] of questions) {
    if (files.length > 1) errors.push(`duplicate question heading "${id}" in: ${files.join(', ')}`);
  }
  for (const [id, files] of decisions) {
    if (files.length > 1) errors.push(`duplicate decision heading "${id}" in: ${files.join(', ')}`);
  }
  for (const [id, files] of interim) {
    if (files.length > 1) errors.push(`duplicate interim heading "${id}" in: ${files.join(', ')}`);
  }
  for (const [id, qFiles] of questions) {
    if (decisions.has(id)) {
      errors.push(
        `colliding registry id "${id}": open question in ${qFiles.join(', ')} and decision in ${decisions.get(id).join(', ')} — assign a new id; never reuse master's`,
      );
    }
  }
}

checkOpenStatus();
checkDecisionLinks();
checkIdUniqueness();
checkIdResolution();

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`ERROR: ${e}`);
  console.error(`\ncheck-questions: ${errors.length} error(s), ${warnings.length} warning(s)`);
  process.exit(1);
}
console.log(`check-questions: ok (${warnings.length} warning(s))`);
