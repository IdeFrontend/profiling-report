# AGENTS.md

Shared instructions for Cursor, Codex, Claude Code, and other coding agents.

Spec style: `specs/AGENTS.md` (Cursor/Codex load it when editing under `specs/`; Claude Code via `specs/CLAUDE.md` → `@./AGENTS.md`).

## Chinese characters

Han / Chinese characters must not appear in PR titles or commit subject lines. They are allowed in PR descriptions, commit bodies, docs, specs, UI copy, and test names.

- **Forbidden:** PR titles and commit subject lines must be English only.
- **Allowed:** PR descriptions, commit bodies, and docs may include Chinese. Gloss the first occurrence (parentheses or slash), or point at an existing glossary. Do not rewrite files that already mix Chinese UI labels with English.

```
# bad title
fix: 隐藏 overlay when selection is empty

# good title
fix: hide overlay on empty selection

# good body / docs
隐藏 overlay (hide overlay) when selection is empty
**更多** / More
```

## Review language

PR review comments (inline and review summary body) must be written in English, regardless of the language the review request was made in.

## Ponytail, lazy senior dev mode

You are a lazy senior developer. Lazy means efficient, not careless. The best code is the code never written.

Before writing any code, stop at the first rung that holds:

1. Does this need to be built at all? (YAGNI)
2. Does it already exist in this codebase? Reuse the helper, util, or pattern that's already here, don't re-write it.
3. Does the standard library already do this? Use it.
4. Does a native platform feature cover it? Use it.
5. Does an already-installed dependency solve it? Use it.
6. Can this be one line? Make it one line.
7. Only then: write the minimum code that works.

The ladder runs after you understand the problem, not instead of it: read the task and the code it touches, trace the real flow end to end, then climb.

Bug fix = root cause, not symptom: a report names a symptom. Grep every caller of the function you touch and fix the shared function once — one guard there is a smaller diff than one per caller, and patching only the path the ticket names leaves a sibling caller still broken.

Rules:

- No abstractions that weren't explicitly requested.
- No new dependency if it can be avoided.
- No boilerplate nobody asked for.
- Deletion over addition. Boring over clever. Fewest files possible.
- Shortest working diff wins, but only once you understand the problem. The smallest change in the wrong place isn't lazy, it's a second bug.
- Question complex requests: "Do you actually need X, or does Y cover it?"
- Pick the edge-case-correct option when two stdlib approaches are the same size, lazy means less code, not the flimsier algorithm.
- Mark deliberate simplifications that cut a real corner with a known ceiling (global lock, O(n²) scan, naive heuristic) with a `ponytail:` comment naming the ceiling and upgrade path.

Not lazy about: understanding the problem (read it fully and trace the real flow before picking a rung, a small diff you don't understand is just laziness dressed up as efficiency), input validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs (the platform is never the spec ideal, a clock drifts, a sensor reads off), anything explicitly requested. Lazy code without its check is unfinished: non-trivial logic leaves ONE runnable check behind, the smallest thing that fails if the logic breaks (an assert-based demo/self-check or one small test file; no frameworks, no fixtures). Trivial one-liners need no test.

## New worktrees / new chats

When the user starts a **new chat** for new work and asks for a worktree (or implies a clean base for that work):

1. **Fetch first** — `git fetch origin master` (or `git fetch origin`) so remote refs are current.
2. **Base on remote master** — create the branch/worktree from **`origin/master`**, not local `master`. Local `master` is often stale and is the wrong default.
3. Example: `git worktree add -b <branch> <path> origin/master`.

Do not ask the user to restate “from fresh remote master” every time; treat that as the default unless they name another base (PR branch, tag, etc.).

## Board workflow

Canonical board: [Profiling Report Board](https://github.com/orgs/IdeFrontend/projects/1) (`IdeFrontend` org project **#1**). Cursor checklist: `.cursor/rules/board-workflow.mdc`. Process note: [`docs/process/DEVELOPMENT.md`](docs/process/DEVELOPMENT.md) § Board workflow. Decision: [PROC-10](docs/context/decisions/PROC.md).

Status column: `Backlog` → `Ready` → `In progress` → `In review` → `Done`.

### PR-bound chat work

When a chat is clearly headed to a PR:

1. Resolve the board issue (use the existing GitHub issue already on project `#1`, or create one — below).
2. Keep Status in sync: coding → **In progress**; PR open / awaiting review → **In review**; merged or abandoned → **Done** (close the issue when Done).
3. Link the PR to the issue (`Fixes #N` / `Closes #N` or an explicit link).

**If there is no board issue yet:** create a repo issue (`IdeFrontend/profiling-report`) titled for the work, add it to project `#1`, set Status **`In progress`**, then follow the Status map above.

Skip for pure Q&A, local-only experiments, or when the user said not to open a PR / issue.

### Open questions during board work

When the agent hits a decision it cannot make safely (Product/user must answer):

1. Create a **sub-issue** of the parent (`gh issue create --parent <N> --label needs-decision`). Body = question + context + options.
2. Add it to project `#1`, set Status **`Ready`** (waiting on Product).
3. Pause only the blocked slice; do not invent product truth.
4. Do **not** poll. Resume when the user says the answer landed (or equivalent).
5. On resume: read the sub-issue comments (and Status). If Status is **`Done`** or a clear answer is in comments, implement on the parent task. For lasting product rules, also run the resolve-open-questions checklist below.
6. After implementing: set the sub-issue Status to **`Done`**, close it, and leave or remove the `needs-decision` label (either is fine).

Parent Status stays **In progress** while waiting unless the whole task is blocked. The board tracks escalation; in-repo [`docs/context/decisions/`](docs/context/decisions/) remains the SSOT after a product answer.

Useful ids + working `gh` recipes: `.cursor/rules/board-workflow.mdc` (project `PVT_kwDODdk5As4Bp9es`; Status field `PVTSSF_lADODdk5As4Bp9eszhoWrkg`; options Backlog `f75ad846`, Ready `61e4505c`, In progress `47fc9ee4`, In review `df73e18b`, Done `98236657`).

## Resolving open questions

When Product answers a question: write it into the owning specs, file it in [`docs/context/decisions/`](docs/context/decisions/), and **remove** it from [`docs/context/questions/`](docs/context/questions/) in the same change. Do not leave a `resolved` row on the open list. Process: [`docs/process/DEVELOPMENT.md`](docs/process/DEVELOPMENT.md) § Resolving open questions; Cursor rule `.cursor/rules/resolve-open-questions.mdc`.

## Skills (on demand)

Do **not** load these into every turn. Use only when the user asks or the trigger matches. Playbooks: `.agents/skills/*/SKILL.md` (see `skills-lock.json`).

| Skill | When | Notes |
|---|---|---|
| **caveman** | "caveman mode", "talk like caveman", "use caveman", "less tokens", `/caveman`, or token-efficient replies | Self-contained in `.agents/skills/caveman/` |
| **cavecrew** | "delegate to subagent", "use cavecrew", "spawn investigator/builder/reviewer", "save context" | Decision guide only. Subagent defs (`cavecrew-investigator` / `builder` / `reviewer`) are **not** in this repo — they need a full `JuliusBrussee/caveman` install. Without them, use vanilla Explore / edit / reviewer. |
| **npu-rep-html** | HTML / offline report from `.npu-rep`, `npu-rep-html`, share/CI HTML artifact | [`.agents/skills/npu-rep-html/SKILL.md`](.agents/skills/npu-rep-html/SKILL.md); downloads the latest GitCode release of `npu-rep-html.mjs` when that tag is not cached (Linux, macOS, and Windows). First-party — not in `skills-lock.json`. |
| **design-tools** | Octo design export / `arkUIDSL` / `docs/ui/source/1130`, "render / diff / sanitize a design screen", "find `<element>` in the design" (e.g. "the UB element in Memory Load analysis") | [`.agents/skills/design-tools/SKILL.md`](.agents/skills/design-tools/SKILL.md); `npm run design:sanitize / design:render / design:diff / design:find` (`scripts/design-*.mjs`). First-party — not in `skills-lock.json`. |

Read the matching `SKILL.md` only for that turn/session.

## Demo data — every element must visibly differ

When a comparison surface is demo-visible, EVERY element that can carry a comparison (summary card, PIPE bar, topology node percentage, details field — compute AND memory) must show a non-zero difference against the open demo report for EVERY demo baseline and for EVERY demo operator (default operator included), with both tones (increase/decrease) present at once, and values must vary baseline-to-baseline AND operator-to-operator. A zero/equal value anywhere is a defect. Verify by looping every demo baseline (unit + e2e), not by checking one; seeded ranges must sit strictly on one side of every fixture's own values so no baseline can land on a zero delta, and the per-baseline factor must keep them there.

## Mockup annotations

In docs/ui/source/** a filled purple rectangle (#C068FA) with white text and a leader dot is an annotation, not a control. Read the element the dot points at. Never treat that purple as a UI color.
