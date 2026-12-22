# Review-fix prompt and severity

The parent fills the bracketed fields. The subagent does not see the parent conversation, so this prompt has to stand alone.

## Severity

| Leftover | Another pass | Examples |
| --- | --- | --- |
| **Must-fix** | Yes | Wrong user-visible behavior against the intent brief. A regression of existing behavior. A rebase resolution that drops a `master` behavior this pull request does not replace, or drops the feature behavior. Conflict-marker lines left in a file. A spec or test that no longer matches the code this branch touched. A red `npm run check:specs`, unit, component, or e2e check caused by this branch. A public API change without types exported from the library entry. A comparison surface this branch touched that paints a zero or equal demo delta. |
| **Nit** | No | Formatting, comment tone, renames that do not change behavior. A refactor the brief does not ask for. A failure that already exists on `origin/master` in a file this branch does not change. A suggestion that contradicts the intent brief. |

The parent re-tags anything the subagent called a nit that matches a must-fix row.

## Subagent prompt

```
Run one review-fix pass on the profiling-report checkout.

Branch: <branch> (checked out, tracks origin). Base: origin/master.
The branch already contains origin/master. Do not rebase.
Pull request: <url>. Intent of this pull request:
<intent brief, at most 15 lines>

Earlier passes, if any (re-check these; revert a fix that contradicts the intent):
<SHA + one line each, or "none">

Bugs a previous pass missed, if any:
<list, or "none">

Rebase resolutions already in the branch, if any (re-check these; a resolution that drops master behavior or the feature intent is a must-fix):
<file, what each side changed, what was kept — or "none">

This pass:
1. Review the full diff `origin/master...HEAD` for must-fix issues: incorrect behavior against the intent, regressions, a rebase resolution that drops master behavior or the feature intent, leftover conflict markers, specs or tests that no longer match the code, and a check this branch made red. Leave nits: style, renames, optional refactors, pre-existing failures on files this branch does not change, and ideas that contradict the intent.
2. Fix every must-fix you are confident is in this diff. Stay inside the intent. Do not broaden into refactors.
3. Re-read your own fixes once. Fix a new must-fix they introduced.
4. Run the tests you touched. When you change TypeScript or Vue, run `npm run lint` and `npm run typecheck` when they are practical; do not add new type errors. When the change can affect spec coverage, also run `npm run check:specs`.
5. When you changed files, commit with a subject that matches recent master history (`fix: …`, `feat(ui): …`), in English, and push with `git push -u origin HEAD`. When you changed nothing, do not create an empty commit.

Constraints: stay on this branch. Do not open or edit the pull request. Do not fast-forward `master`, and do not create a merge commit. Do not edit plan files. Do not commit lockfiles unless a dependency change you made requires it. Do not force-push.

Return:
- Fixed: file, what was wrong, what you changed, commit SHA. Or "no code changes".
- Left: each item tagged must-fix or nit, with why.
- Commands and results.
```

## Short-pass prompt

Use this prompt for `review_fix: short` — a single pass focused on rebase resolutions and regressions. The parent fills the bracketed fields.

```
Run one focused review-fix pass on the profiling-report checkout.

Branch: <branch> (checked out, tracks origin). Base: origin/master.
The branch already contains origin/master. Do not rebase.
Pull request: <url>. Intent of this pull request:
<intent brief, at most 15 lines>

Rebase resolutions already in the branch (verify these first):
<file, what each side changed, what was kept — or "none">

Scope: This pass is limited to:
1. **Rebase resolutions** — verify each resolution kept master behavior and feature behavior. A resolution that drops either is a must-fix.
2. **Regressions vs intent** — behavior that contradicts the intent brief.

Do NOT review for general code quality, style, naming, or optional improvements. Leave those as nits.

This pass:
1. Review the diff `origin/master...HEAD` for only the scoped issues above.
2. Fix every must-fix you find in scope. Stay inside the intent.
3. Run quick validation: `npm run lint` and `npm run typecheck` if practical, plus the tests this pass touched.
4. When you changed files, commit with a subject that matches recent master history (`fix: …`, `feat(ui): …`), in English, and push with `git push -u origin HEAD`. When you changed nothing, do not create an empty commit.

Constraints: stay on this branch. Do not open or edit the pull request. Do not fast-forward `master`, and do not create a merge commit. Do not edit plan files. Do not commit lockfiles unless a dependency change you made requires it. Do not force-push.

Return:
- Fixed: file, what was wrong, what you changed, commit SHA. Or "no code changes".
- Left: each item tagged must-fix or nit, with why. Must-fix only for scoped issues (resolutions, regressions).
- Commands and results.
```
